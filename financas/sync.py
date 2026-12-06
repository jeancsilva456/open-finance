"""Sincronização Meu Pluggy -> banco local (idempotente pelos IDs externos da Pluggy)."""
from __future__ import annotations

import logging
from datetime import date, timedelta

from .categorizador import Categorizador, normalizar
from .config import Settings
from .db import Database
from .pluggy_client import PluggyClient, PluggyError
from .util import D, add_months, competencia_de, to_date

log = logging.getLogger(__name__)

PALAVRAS_PAGAMENTO = ("pagamento", "pgto", "pag fatura", "pagto")


def _eh_pagamento_fatura(descricao: str, categoria: str | None) -> bool:
    d = normalizar(descricao)
    return normalizar(categoria) == "credit card payment" or any(p in d for p in PALAVRAS_PAGAMENTO)


def sincronizar(db: Database, s: Settings, client: PluggyClient | None = None, hoje: date | None = None) -> dict:
    if not s.pluggy_configurado:
        raise RuntimeError("Pluggy não configurado: defina PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET e PLUGGY_ITEM_IDS.")
    client = client or PluggyClient(s.pluggy_client_id, s.pluggy_client_secret, s.pluggy_base_url)
    hoje = hoje or s.hoje()
    desde = hoje - timedelta(days=s.pluggy_dias_sync)
    cat = Categorizador(s.categorias_path)
    resumo = {"contas": 0, "transacoes_cartao": 0, "faturas": 0, "recebimentos_conciliados": 0,
              "recebimentos_importados": 0, "avisos": []}

    for item_id in s.pluggy_item_ids:
        try:
            item = client.atualizar_item(item_id) if s.pluggy_forcar_atualizacao else client.get_item(item_id)
        except PluggyError as exc:
            resumo["avisos"].append(f"Item {item_id}: não foi possível atualizar ({exc}); usando últimos dados.")
            item = client.get_item(item_id)
        if item.get("status") not in ("UPDATED", None):
            resumo["avisos"].append(f"Item {item_id} com status {item.get('status')} ({item.get('statusDetail') or ''}).")
        instituicao = (item.get("connector") or {}).get("name") or "MeuPluggy"

        for acc in client.list_accounts(item_id):
            eh_cartao = acc.get("type") == "CREDIT" or acc.get("subtype") == "CREDIT_CARD"
            credit = acc.get("creditData") or {}
            limite_total = D(credit["creditLimit"]) if credit.get("creditLimit") is not None else None
            if credit.get("availableCreditLimit") is not None:
                limite_disp = D(credit["availableCreditLimit"])
            elif limite_total is not None and acc.get("balance") is not None:
                limite_disp = limite_total - D(acc["balance"])  # estimativa se o banco não informar
            else:
                limite_disp = None
            conta_id, _, _ = db.upsert(
                "contas_conectadas",
                {"pluggy_account_id": acc["id"]},
                {
                    "pluggy_item_id": item_id,
                    "instituicao": acc.get("marketingName") or instituicao,
                    "nome": acc.get("name"),
                    "tipo": "CREDIT_CARD" if eh_cartao else "CHECKING",
                    "saldo": D(acc.get("balance")) if not eh_cartao else None,
                    "limite_total": limite_total if eh_cartao else None,
                    "limite_disponivel": limite_disp if eh_cartao else None,
                    "pagamento_minimo": D(credit["minimumPayment"]) if eh_cartao and credit.get("minimumPayment") is not None else None,
                    "ultima_sincronizacao": s.agora(),
                },
            )
            resumo["contas"] += 1
            txs = client.list_transactions(acc["id"], desde, hoje)
            if eh_cartao:
                _sync_cartao(db, client, cat, conta_id, acc, txs, hoje, resumo)
            else:
                _sync_conta_corrente(db, s, txs, resumo)
        db.commit()
    return resumo


# ---------------------------------------------------------------------- cartão
def _sync_cartao(db, client, cat, conta_id, acc, txs, hoje, resumo) -> None:
    credit = acc.get("creditData") or {}
    venc_aberta = to_date(credit.get("balanceDueDate"))
    fech_aberta = to_date(credit.get("balanceCloseDate"))
    gap = (venc_aberta - fech_aberta).days if venc_aberta and fech_aberta else None
    comp_aberta = competencia_de(venc_aberta) if venc_aberta else None

    # 1) Faturas fechadas informadas pela Pluggy
    fatura_por_bill: dict[str, int] = {}
    try:
        bills = client.list_bills(acc["id"])
    except PluggyError as exc:
        bills = []
        resumo["avisos"].append(f"Cartão {acc.get('name')}: /bills indisponível ({exc}).")
    for b in bills:
        venc = to_date(b.get("dueDate"))
        if not venc:
            continue
        fid, criado, anterior = db.upsert(
            "faturas_cartao",
            {"conta_id": conta_id, "competencia": competencia_de(venc)},
            {
                "pluggy_bill_id": b["id"],
                "data_vencimento": venc,
                "data_fechamento": venc - timedelta(days=gap) if gap is not None else None,
                "valor_total": D(b.get("totalAmount")),
                "status": "fechada",
            },
            # nunca rebaixa uma fatura marcada como paga/atrasada
            preservar={"status"},
        )
        if not criado and anterior["status"] == "aberta":
            db.update("faturas_cartao", fid, {"status": "fechada"})
        fatura_por_bill[b["id"]] = fid
        resumo["faturas"] += 1

    # 2) Função que descobre a fatura de uma compra pela data de fechamento
    def fatura_da_compra(dt: date) -> int:
        if fech_aberta and gap is not None:
            k = (dt.year - fech_aberta.year) * 12 + dt.month - fech_aberta.month
            fechamento = add_months(fech_aberta, k)
            if dt > fechamento:
                fechamento = add_months(fech_aberta, k + 1)
            vencimento = fechamento + timedelta(days=gap)
        else:  # sem dados do cartão: assume vencimento no mês seguinte, dia 10
            fechamento = None
            vencimento = add_months(dt.replace(day=10), 1)
        comp = competencia_de(vencimento)
        existente = db.fetchone("SELECT id FROM faturas_cartao WHERE conta_id = ? AND competencia = ?", [conta_id, comp])
        if existente:
            return existente["id"]
        status = "aberta" if (comp == comp_aberta or (fechamento and fechamento >= hoje)) else "fechada"
        resumo["faturas"] += 1
        return db.insert("faturas_cartao", {
            "conta_id": conta_id, "competencia": comp, "data_fechamento": fechamento,
            "data_vencimento": vencimento, "valor_total": D(0), "status": status,
        })

    # 3) Transações
    pagamentos: list[tuple[date, object]] = []
    for tx in txs:
        dt = to_date(tx.get("date"))
        valor = D(abs(tx.get("amount") or 0))
        desc = tx.get("description") or ""
        cat_pluggy = tx.get("category")
        if tx.get("type") == "CREDIT":
            if _eh_pagamento_fatura(desc, cat_pluggy):
                pagamentos.append((dt, valor))
                continue
            valor = -valor  # estorno / crédito na fatura
        meta = tx.get("creditCardMetadata") or {}
        fid = fatura_por_bill.get(meta.get("billId")) or fatura_da_compra(dt)
        merchant = tx.get("merchant") or {}
        db.upsert("transacoes_cartao", {"pluggy_tx_id": tx["id"]}, {
            "fatura_id": fid,
            "data_compra": dt,
            "estabelecimento": (merchant.get("name") or merchant.get("businessName") or desc)[:200],
            "categoria": cat.categorizar(desc, cat_pluggy),
            "valor": valor,
            "parcela_atual": meta.get("installmentNumber"),
            "total_parcelas": meta.get("totalInstallments"),
        })
        resumo["transacoes_cartao"] += 1

    # 4) Total das faturas sem bill da Pluggy = soma das transações
    db.execute(
        """UPDATE faturas_cartao
              SET valor_total = (SELECT COALESCE(SUM(t.valor), 0) FROM transacoes_cartao t WHERE t.fatura_id = faturas_cartao.id)
            WHERE conta_id = ? AND pluggy_bill_id IS NULL""",
        [conta_id],
    )

    # 5) Detecta pagamento de faturas fechadas (créditos "pagamento" perto do vencimento)
    for f in db.fetchall(
        "SELECT id, data_vencimento, valor_total FROM faturas_cartao WHERE conta_id = ? AND status IN ('fechada', 'atrasada')",
        [conta_id],
    ):
        venc, total = to_date(f["data_vencimento"]), D(f["valor_total"])
        if not venc or total <= 0:
            continue
        pago = sum((v for d, v in pagamentos if d and venc - timedelta(days=25) <= d <= venc + timedelta(days=5)), D(0))
        if pago >= total * D("0.99"):
            db.update("faturas_cartao", f["id"], {"status": "paga"})


# ---------------------------------------------------------------------- conta corrente
def _sync_conta_corrente(db: Database, s: Settings, txs: list[dict], resumo: dict) -> None:
    """Créditos na conta corrente: concilia com recebimentos previstos (ou importa, se configurado)."""
    if s.pluggy_recebimentos == "off":
        return
    ignorar = {normalizar(c) for c in s.pluggy_receb_ignorar}
    minimo = D(s.pluggy_receb_valor_min)
    for tx in txs:
        if tx.get("type") != "CREDIT":
            continue
        valor = D(abs(tx.get("amount") or 0))
        if valor < minimo or normalizar(tx.get("category")) in ignorar:
            continue
        if db.fetchone("SELECT id FROM recebimentos WHERE pluggy_tx_id = ?", [tx["id"]]):
            continue
        dt = to_date(tx.get("date"))
        comp = competencia_de(dt)
        candidatos = db.fetchall(
            """SELECT id, valor_previsto FROM recebimentos
                WHERE competencia = ? AND status IN ('previsto', 'atrasado') AND pluggy_tx_id IS NULL""",
            [comp],
        )
        melhor, menor_dif = None, None
        for c in candidatos:
            prev = D(c["valor_previsto"])
            dif = abs(prev - valor)
            if prev > 0 and dif <= prev * D(s.pluggy_receb_tolerancia) and (menor_dif is None or dif < menor_dif):
                melhor, menor_dif = c, dif
        if melhor:
            db.update("recebimentos", melhor["id"], {
                "status": "recebido", "valor_recebido": valor, "data_efetiva": dt, "pluggy_tx_id": tx["id"],
            })
            resumo["recebimentos_conciliados"] += 1
        elif s.pluggy_recebimentos == "importar":
            db.insert("recebimentos", {
                "competencia": comp, "descricao": (tx.get("description") or "Crédito em conta")[:200],
                "categoria": "Entrada", "origem": "pluggy", "valor_previsto": valor, "valor_recebido": valor,
                "data_prevista": dt, "data_efetiva": dt, "recorrente": False, "status": "recebido",
                "pluggy_tx_id": tx["id"],
            })
            resumo["recebimentos_importados"] += 1
