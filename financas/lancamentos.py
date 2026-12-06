"""Operações de negócio: lançar recebimentos/dívidas, baixar pagamentos, status, recorrências e dados de demonstração."""
from __future__ import annotations

import uuid
from datetime import date, timedelta
from decimal import Decimal

from .categorizador import Categorizador
from .db import Database
from .util import D, add_months, competencia_anterior, competencia_de, to_date


# ---------------------------------------------------------------------- lançamentos
def lancar_recebimento(db: Database, descricao: str, valor: Decimal, data_prevista: date, categoria: str = "Salário",
                       recorrente: bool = False, recebido: bool = False, competencia: str | None = None) -> int:
    rid = db.insert("recebimentos", {
        "competencia": competencia or competencia_de(data_prevista),
        "descricao": descricao, "categoria": categoria, "origem": "manual",
        "valor_previsto": D(valor), "valor_recebido": D(valor) if recebido else D(0),
        "data_prevista": data_prevista, "data_efetiva": data_prevista if recebido else None,
        "recorrente": recorrente, "status": "recebido" if recebido else "previsto",
    })
    db.commit()
    return rid


def lancar_divida(db: Database, descricao: str, valor: Decimal, vencimento: date, credor: str | None = None,
                  categoria: str | None = None, taxa_juros_mensal: Decimal | float = 0, forma_pagamento: str | None = None,
                  total_parcelas: int | None = None, parcela_inicial: int = 1, recorrente: bool = False,
                  categorizador: Categorizador | None = None) -> list[int]:
    """Lança uma dívida. Com total_parcelas, gera uma linha por parcela restante (uma por mês)."""
    if categoria is None and categorizador:
        categoria = categorizador.por_palavra_chave(descricao) or "Dívidas"
    parcelas = range(parcela_inicial, total_parcelas + 1) if total_parcelas else [None]
    grupo = str(uuid.uuid4()) if total_parcelas else None
    ids = []
    for i, parcela in enumerate(parcelas):
        venc = add_months(vencimento, i)
        ids.append(db.insert("dividas_compromissos", {
            "competencia": competencia_de(venc), "descricao": descricao, "categoria": categoria or "Dívidas",
            "credor": credor, "valor": D(valor), "data_vencimento": venc,
            "parcela_atual": parcela, "total_parcelas": total_parcelas,
            "taxa_juros_mensal": Decimal(str(taxa_juros_mensal or 0)), "forma_pagamento": forma_pagamento,
            "status": "pendente", "recorrente": recorrente and not total_parcelas, "grupo_id": grupo,
        }))
    db.commit()
    return ids


def marcar_divida_paga(db: Database, divida_id: int, data_pag: date) -> bool:
    cur = db.execute("UPDATE dividas_compromissos SET status = 'pago', data_pagamento = ? WHERE id = ?", [data_pag, divida_id])
    db.commit()
    return cur.rowcount > 0


def marcar_fatura_paga(db: Database, fatura_id: int) -> bool:
    cur = db.execute("UPDATE faturas_cartao SET status = 'paga' WHERE id = ?", [fatura_id])
    db.commit()
    return cur.rowcount > 0


def marcar_recebido(db: Database, receb_id: int, data_ef: date, valor: Decimal | None = None) -> bool:
    atual = db.fetchone("SELECT valor_previsto FROM recebimentos WHERE id = ?", [receb_id])
    if not atual:
        return False
    db.update("recebimentos", receb_id, {
        "status": "recebido", "data_efetiva": data_ef,
        "valor_recebido": D(valor) if valor is not None else D(atual["valor_previsto"]),
    })
    db.commit()
    return True


def definir_limite(db: Database, conta_id: int, total: Decimal, disponivel: Decimal | None = None) -> bool:
    """Ajuste manual (cartões sem limite informado pelo banco). O próximo sync sobrescreve se a Pluggy enviar."""
    dados = {"limite_total": D(total)}
    if disponivel is not None:
        dados["limite_disponivel"] = D(disponivel)
    cur = db.execute(f"UPDATE contas_conectadas SET {', '.join(k + ' = ?' for k in dados)} "
                     "WHERE id = ? AND tipo = 'CREDIT_CARD'", [*dados.values(), conta_id])
    db.commit()
    return cur.rowcount > 0


# ---------------------------------------------------------------------- manutenção
def atualizar_status(db: Database, hoje: date) -> dict:
    r = {
        "dividas_atrasadas": db.execute(
            "UPDATE dividas_compromissos SET status = 'atrasado' WHERE status = 'pendente' AND data_vencimento < ?",
            [hoje]).rowcount,
        "recebimentos_atrasados": db.execute(
            "UPDATE recebimentos SET status = 'atrasado' WHERE status = 'previsto' AND data_prevista < ?",
            [hoje]).rowcount,
        "faturas_fechadas": db.execute(
            "UPDATE faturas_cartao SET status = 'fechada' WHERE status = 'aberta' AND data_fechamento < ?",
            [hoje]).rowcount,
        "faturas_atrasadas": db.execute(
            "UPDATE faturas_cartao SET status = 'atrasada' WHERE status IN ('aberta', 'fechada') AND data_vencimento < ?",
            [hoje]).rowcount,
    }
    db.commit()
    return r


def gerar_recorrentes(db: Database, competencia: str) -> dict:
    """Copia recebimentos e dívidas recorrentes da competência anterior (idempotente por descrição)."""
    origem = competencia_anterior(competencia)
    criados = {"recebimentos": 0, "dividas": 0}
    for r in db.fetchall("SELECT * FROM recebimentos WHERE competencia = ? AND recorrente = ?", [origem, True]):
        if db.fetchone("SELECT id FROM recebimentos WHERE competencia = ? AND descricao = ?", [competencia, r["descricao"]]):
            continue
        dp = to_date(r["data_prevista"])
        db.insert("recebimentos", {
            "competencia": competencia, "descricao": r["descricao"], "categoria": r["categoria"], "origem": "manual",
            "valor_previsto": D(r["valor_previsto"]), "valor_recebido": D(0),
            "data_prevista": add_months(dp, 1) if dp else None, "data_efetiva": None,
            "recorrente": True, "status": "previsto",
        })
        criados["recebimentos"] += 1
    for d in db.fetchall("SELECT * FROM dividas_compromissos WHERE competencia = ? AND recorrente = ?", [origem, True]):
        if db.fetchone("SELECT id FROM dividas_compromissos WHERE competencia = ? AND descricao = ?",
                       [competencia, d["descricao"]]):
            continue
        db.insert("dividas_compromissos", {
            "competencia": competencia, "descricao": d["descricao"], "categoria": d["categoria"], "credor": d["credor"],
            "valor": D(d["valor"]), "data_vencimento": add_months(to_date(d["data_vencimento"]), 1),
            "taxa_juros_mensal": Decimal(str(d["taxa_juros_mensal"] or 0)), "forma_pagamento": d["forma_pagamento"],
            "status": "pendente", "recorrente": True,
        })
        criados["dividas"] += 1
    db.commit()
    return criados


# ---------------------------------------------------------------------- demonstração
DEMO = "[DEMO]"


def remover_demo(db: Database) -> None:
    db.execute("DELETE FROM transacoes_cartao WHERE pluggy_tx_id LIKE 'demo-%'")
    db.execute("DELETE FROM faturas_cartao WHERE conta_id IN (SELECT id FROM contas_conectadas WHERE pluggy_account_id LIKE 'demo-%')")
    db.execute("DELETE FROM contas_conectadas WHERE pluggy_account_id LIKE 'demo-%'")
    db.execute("DELETE FROM recebimentos WHERE descricao LIKE ?", [DEMO + "%"])
    db.execute("DELETE FROM dividas_compromissos WHERE descricao LIKE ?", [DEMO + "%"])
    db.commit()


def criar_demo(db: Database, hoje: date) -> str:
    """Cenário simulado de déficit na competência atual, com fatura vencendo em 2 dias."""
    remover_demo(db)
    comp = competencia_de(hoje)
    dia = lambda n: hoje + timedelta(days=n)  # noqa: E731

    lancar_recebimento(db, f"{DEMO} Salário", D("6500"), dia(-3), "Salário", recorrente=True, recebido=True)
    lancar_recebimento(db, f"{DEMO} Freela", D("1500"), dia(8), "Renda extra")

    lancar_divida(db, f"{DEMO} Aluguel", D("2200"), dia(5), credor="Imobiliária", categoria="Moradia", recorrente=True)
    lancar_divida(db, f"{DEMO} Financiamento carro", D("1350"), dia(12), credor="Banco X", categoria="Financiamento",
                  taxa_juros_mensal=1.49, total_parcelas=48, parcela_inicial=18)
    lancar_divida(db, f"{DEMO} Empréstimo pessoal", D("800"), dia(1), credor="Banco Y", categoria="Empréstimo",
                  taxa_juros_mensal=4.9, total_parcelas=12, parcela_inicial=7)
    lancar_divida(db, f"{DEMO} Cartão loja (rotativo)", D("450"), dia(9), credor="Loja Z", categoria="Cartão",
                  taxa_juros_mensal=12.9)
    lancar_divida(db, f"{DEMO} Internet", D("120"), dia(3), credor="Operadora", categoria="Telecom", recorrente=True)

    conta_cc = db.insert("contas_conectadas", {"pluggy_item_id": "demo", "pluggy_account_id": "demo-cc",
                                               "instituicao": "Banco Demo", "nome": "Conta corrente",
                                               "tipo": "CHECKING", "saldo": D("1830.40")})
    cartao = db.insert("contas_conectadas", {"pluggy_item_id": "demo", "pluggy_account_id": "demo-cartao",
                                             "instituicao": "Banco Demo", "nome": "Cartão Demo", "tipo": "CREDIT_CARD",
                                             "limite_total": D("6000"), "limite_disponivel": D("1100"),
                                             "pagamento_minimo": D("510")})
    assert conta_cc
    fatura = db.insert("faturas_cartao", {"conta_id": cartao, "competencia": comp, "data_fechamento": dia(-5),
                                          "data_vencimento": dia(2), "valor_total": D(0), "status": "fechada"})
    compras = [("Supermercado Bom Preço", "Supermercado", "612.30"), ("iFood", "Alimentação", "389.90"),
               ("Restaurante Sabor", "Alimentação", "248.00"), ("Posto Shell", "Combustível", "320.00"),
               ("Drogasil", "Farmácia", "142.75"), ("Netflix", "Assinaturas", "55.90"),
               ("Spotify", "Assinaturas", "21.90"), ("Amazon", "Compras", "689.25"),
               ("Uber", "Transporte", "176.40"), ("Mercado Livre", "Compras", "743.60")]
    for n, (estab, cat, valor) in enumerate(compras):
        db.insert("transacoes_cartao", {"fatura_id": fatura, "pluggy_tx_id": f"demo-{n}", "data_compra": dia(-20 + n),
                                        "estabelecimento": estab, "categoria": cat, "valor": D(valor)})
    db.execute("UPDATE faturas_cartao SET valor_total = (SELECT SUM(valor) FROM transacoes_cartao WHERE fatura_id = ?) "
                "WHERE id = ?", [fatura, fatura])
    db.commit()
    return comp
