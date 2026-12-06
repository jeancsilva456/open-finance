"""Motor de alertas: DEFICIT, LIMITE_85 (limiar configurável) e VENCIMENTO_PROXIMO, com deduplicação."""
from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal

from .config import Settings
from .db import Database
from .fluxo import Fluxo, calcular_fluxo
from .formatacao import Mensagem, brl, juros, montar_mensagem
from .util import D, competencia_de, to_date

log = logging.getLogger(__name__)


@dataclass
class Alerta:
    tipo: str                       # DEFICIT | LIMITE_85 | VENCIMENTO_PROXIMO
    competencia: str
    chaves: list[tuple[str, str]]   # (chave_dedup, competencia) — uma por evento
    dados: dict = field(default_factory=dict)


# ---------------------------------------------------------------------- consultas
def saldo_disponivel(db: Database) -> Decimal | None:
    r = db.fetchone(
        "SELECT COUNT(*) AS n, COALESCE(SUM(saldo), 0) AS total FROM contas_conectadas "
        "WHERE tipo = 'CHECKING' AND saldo IS NOT NULL"
    )
    return D(r["total"]) if r and r["n"] else None


def limites_cartoes(db: Database) -> list[dict]:
    """Limite total, usado, disponível e % de uso de cada cartão."""
    cartoes = []
    for r in db.fetchall(
        """SELECT id, instituicao, nome, limite_total, limite_disponivel, pagamento_minimo
             FROM contas_conectadas WHERE tipo = 'CREDIT_CARD' ORDER BY nome"""
    ):
        total = D(r["limite_total"]) if r["limite_total"] is not None else None
        disp = D(r["limite_disponivel"]) if r["limite_disponivel"] is not None else None
        usado = total - disp if total is not None and disp is not None else None
        cartoes.append({
            "id": r["id"], "nome": r["nome"] or r["instituicao"] or "Cartão", "limite_total": total,
            "limite_disponivel": disp, "limite_usado": usado,
            "uso": (usado / total) if usado is not None and total else None,
            "pagamento_minimo": D(r["pagamento_minimo"]) if r["pagamento_minimo"] is not None else None,
        })
    return cartoes


def vencimentos_proximos(db: Database, hoje: date, dias: int) -> list[dict]:
    limite = hoje + timedelta(days=dias)
    itens = []
    for r in db.fetchall(
        """SELECT id, competencia, descricao, credor, valor, data_vencimento FROM dividas_compromissos
            WHERE status = 'pendente' AND data_vencimento >= ? AND data_vencimento <= ?""",
        [hoje, limite],
    ):
        itens.append({"tipo": "divida", "id": r["id"], "competencia": r["competencia"],
                      "descricao": r["descricao"] + (f" ({r['credor']})" if r["credor"] else ""),
                      "valor": D(r["valor"]), "vencimento": to_date(r["data_vencimento"])})
    for r in db.fetchall(
        """SELECT f.id, f.competencia, f.valor_total, f.data_vencimento, c.instituicao, c.nome
             FROM faturas_cartao f JOIN contas_conectadas c ON c.id = f.conta_id
            WHERE f.status IN ('aberta', 'fechada') AND f.data_vencimento >= ? AND f.data_vencimento <= ?""",
        [hoje, limite],
    ):
        itens.append({"tipo": "fatura", "id": r["id"], "competencia": r["competencia"],
                      "descricao": f"Fatura {r['nome'] or r['instituicao'] or 'cartão'}",
                      "valor": D(r["valor_total"]), "vencimento": to_date(r["data_vencimento"])})
    for i in itens:
        i["dias"] = (i["vencimento"] - hoje).days
        i["chave"] = f"VENC:{i['tipo']}:{i['id']}:{i['vencimento'].isoformat()}"
    return sorted(itens, key=lambda i: (i["vencimento"], -i["valor"]))


def gerar_sugestoes(db: Database, competencia: str, deficit: Decimal) -> dict:
    dividas = db.fetchall(
        """SELECT id, descricao, credor, valor, data_vencimento, taxa_juros_mensal FROM dividas_compromissos
            WHERE competencia = ? AND status <> 'pago'
            ORDER BY COALESCE(taxa_juros_mensal, 0) DESC, valor DESC""",
        [competencia],
    )
    for d in dividas:
        d["valor"], d["taxa_juros_mensal"] = D(d["valor"]), Decimal(str(d["taxa_juros_mensal"] or 0))
        d["data_vencimento"] = to_date(d["data_vencimento"])
    categorias = db.fetchall(
        """SELECT t.categoria, SUM(t.valor) AS total FROM transacoes_cartao t
             JOIN faturas_cartao f ON f.id = t.fatura_id
            WHERE f.competencia = ? AND t.valor > 0
            GROUP BY t.categoria ORDER BY total DESC LIMIT 5""",
        [competencia],
    )
    estabelecimentos = db.fetchall(
        """SELECT t.estabelecimento, SUM(t.valor) AS total, COUNT(*) AS qtd FROM transacoes_cartao t
             JOIN faturas_cartao f ON f.id = t.fatura_id
            WHERE f.competencia = ? AND t.valor > 0
            GROUP BY t.estabelecimento ORDER BY total DESC LIMIT 5""",
        [competencia],
    )
    for linha in categorias + estabelecimentos:
        linha["total"] = D(linha["total"])
    pendentes = D(db.scalar(
        "SELECT COALESCE(SUM(valor_previsto), 0) FROM recebimentos WHERE competencia = ? AND status <> 'recebido'",
        [competencia],
    ))
    faturas_abertas = D(db.scalar(
        "SELECT COALESCE(SUM(valor_total), 0) FROM faturas_cartao WHERE competencia = ? AND status <> 'paga'",
        [competencia],
    ))

    dicas: list[str] = []
    com_juros = [d for d in dividas if d["taxa_juros_mensal"] > 0]
    if com_juros:
        d0 = com_juros[0]
        dicas.append(f"Priorize ou renegocie \"{d0['descricao']}\" ({juros(d0['taxa_juros_mensal'])}): "
                     f"é o compromisso mais caro do mês.")
        caras = [d for d in com_juros if d["taxa_juros_mensal"] >= 5]
        if caras:
            dicas.append("Taxas acima de 5% a.m.: avalie portabilidade de crédito ou trocar por uma linha mais "
                         "barata (consignado, antecipação do FGTS) para quitar.")
    if faturas_abertas > 0:
        dicas.append("Evite pagar só o mínimo da fatura: o rotativo do cartão costuma ter os juros mais altos. "
                     "Se não der para pagar tudo, compare o parcelamento da fatura com um empréstimo pessoal.")
    if categorias:
        c0 = categorias[0]
        if c0["total"] >= deficit > 0:
            dicas.append(f"Reduzir {brl(deficit)} em \"{c0['categoria']}\" ({brl(c0['total'])} no cartão) "
                         f"já cobre o déficit.")
        elif deficit > 0:
            dicas.append(f"Maior gasto variável: \"{c0['categoria']}\" ({brl(c0['total'])}). "
                         f"Combine cortes nas categorias listadas para chegar a {brl(deficit)}.")
    if pendentes > 0:
        dicas.append(f"Há {brl(pendentes)} em recebimentos ainda não confirmados; se atrasarem, o déficit aumenta.")
    dicas.append("Segure novas compras parceladas até a competência voltar ao azul.")
    return {"dividas": dividas, "categorias": categorias, "estabelecimentos": estabelecimentos, "dicas": dicas}


# ---------------------------------------------------------------------- motor
def avaliar(db: Database, s: Settings, competencia: str, hoje: date) -> tuple[Fluxo, list[Alerta]]:
    fluxo = calcular_fluxo(db, competencia, s.fluxo_entradas, s.fluxo_incluir_pagos)
    alertas: list[Alerta] = []
    if fluxo.total_saidas > fluxo.total_entradas:
        alertas.append(Alerta("DEFICIT", competencia, [(f"DEFICIT:{competencia}", competencia)],
                              {"sugestoes": gerar_sugestoes(db, competencia, fluxo.deficit)}))
    elif fluxo.total_entradas > 0 and fluxo.total_saidas >= Decimal(str(s.limiar_atencao)) * fluxo.total_entradas:
        alertas.append(Alerta("LIMITE_85", competencia, [(f"LIMITE_85:{competencia}", competencia)],
                              {"limiar": Decimal(str(s.limiar_atencao))}))
    itens = vencimentos_proximos(db, hoje, s.dias_vencimento)
    if itens:
        alertas.append(Alerta("VENCIMENTO_PROXIMO", competencia, [(i["chave"], i["competencia"]) for i in itens],
                              {"itens": itens, "saldo_disponivel": saldo_disponivel(db), "dias": s.dias_vencimento}))
    return fluxo, alertas


def _ja_enviada(db: Database, chave: str) -> bool:
    return db.fetchone("SELECT id FROM historico_alertas WHERE chave_dedup = ?", [chave]) is not None


def filtrar_nao_enviados(db: Database, alertas: list[Alerta]) -> list[Alerta]:
    novos = []
    for a in alertas:
        if a.tipo == "VENCIMENTO_PROXIMO":
            itens = [i for i in a.dados["itens"] if not _ja_enviada(db, i["chave"])]
            if itens:
                novos.append(Alerta(a.tipo, a.competencia, [(i["chave"], i["competencia"]) for i in itens],
                                    {**a.dados, "itens": itens}))
        elif not any(_ja_enviada(db, k) for k, _ in a.chaves):
            novos.append(a)
    return novos


def registrar_envio(db: Database, alertas: list[Alerta], canais: list[str], quando) -> None:
    for a in alertas:
        for chave, comp in a.chaves:
            db.upsert("historico_alertas", {"chave_dedup": chave},
                      {"competencia": comp, "tipo_alerta": a.tipo, "enviado_em": quando, "canais": ",".join(canais)})
    db.commit()


def executar(db: Database, s: Settings, dispatcher, competencia: str | None = None, hoje: date | None = None,
             forcar: bool = False, dry_run: bool = False) -> dict:
    hoje = hoje or s.hoje()
    competencia = competencia or competencia_de(hoje)
    fluxo, alertas = avaliar(db, s, competencia, hoje)
    novos = alertas if forcar else filtrar_nao_enviados(db, alertas)
    resultado = {"fluxo": fluxo, "alertas": alertas, "novos": novos, "canais": [], "mensagem": None}
    if not novos:
        return resultado
    msg: Mensagem = montar_mensagem(fluxo, novos, hoje, limites_cartoes(db), Decimal(str(s.limiar_cartao)))
    resultado["mensagem"] = msg
    if dry_run:
        return resultado
    canais = dispatcher.enviar(msg)
    resultado["canais"] = canais
    if canais:  # só registra se ao menos um canal entregou; senão tenta de novo na próxima execução
        registrar_envio(db, novos, canais, s.agora())
    return resultado
