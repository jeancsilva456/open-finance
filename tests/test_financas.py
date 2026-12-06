"""Testes com SQLite em memória e cliente Pluggy falso.  Rodar:  python -m unittest -v"""
import unittest
from datetime import date, timedelta
from decimal import Decimal

from financas import alertas, lancamentos
from financas.config import Settings
from financas.db import conectar
from financas.fluxo import calcular_fluxo
from financas.formatacao import brl
from financas.sync import sincronizar
from financas.util import D

HOJE = date(2026, 12, 6)


class FakeDispatcher:
    def __init__(self, ok=True):
        self.ok, self.enviadas = ok, []

    def enviar(self, msg):
        self.enviadas.append(msg)
        return ["email"] if self.ok else []


class FakePluggy:
    def atualizar_item(self, item_id):
        return {"id": item_id, "status": "UPDATED", "connector": {"name": "MeuPluggy"}}

    get_item = atualizar_item

    def list_accounts(self, item_id):
        return [
            {"id": "acc-cc", "type": "BANK", "subtype": "CHECKING_ACCOUNT", "name": "Conta", "balance": 2500.0},
            {"id": "acc-card", "type": "CREDIT", "subtype": "CREDIT_CARD", "name": "Cartão X", "balance": 900.0,
             "creditData": {"balanceCloseDate": "2026-12-03", "balanceDueDate": "2026-12-10",
                            "creditLimit": 5000, "availableCreditLimit": 4100, "minimumPayment": 90}},
        ]

    def list_transactions(self, account_id, desde, ate):
        if account_id == "acc-cc":
            return [{"id": "tx-sal", "type": "CREDIT", "amount": 6480.0, "date": "2026-12-05T00:00:00.000Z",
                     "description": "SALARIO EMPRESA", "category": "Salary"}]
        return [
            {"id": "tx1", "type": "DEBIT", "amount": 300.0, "date": "2026-11-20T00:00:00.000Z",
             "description": "CARREFOUR 123", "category": None},
            {"id": "tx2", "type": "DEBIT", "amount": 150.0, "date": "2026-11-25T00:00:00.000Z",
             "description": "NETFLIX.COM", "category": "Video streaming"},
            {"id": "tx3", "type": "DEBIT", "amount": 80.0, "date": "2026-12-04T00:00:00.000Z",
             "description": "UBER *TRIP", "category": None},
            {"id": "tx4", "type": "CREDIT", "amount": 50.0, "date": "2026-11-28T00:00:00.000Z",
             "description": "ESTORNO LOJA", "category": None},
        ]

    def list_bills(self, account_id):
        return []


class Base(unittest.TestCase):
    def setUp(self):
        self.db = conectar("sqlite:///:memory:")
        self.s = Settings(pluggy_client_id="x", pluggy_client_secret="y", pluggy_item_ids=["item-1"])

    def tearDown(self):
        self.db.close()


class TestFluxoEAlertas(Base):
    def _base(self, renda="5000"):
        lancamentos.lancar_recebimento(self.db, "Salário", D(renda), date(2026, 12, 5), recebido=True)

    def test_fluxo_formula(self):
        self._base()
        lancamentos.lancar_recebimento(self.db, "Freela", D("1000"), date(2026, 12, 20))
        lancamentos.lancar_divida(self.db, "Aluguel", D("2000"), date(2026, 12, 15))
        pago = lancamentos.lancar_divida(self.db, "Luz", D("200"), date(2026, 12, 12))[0]
        lancamentos.marcar_divida_paga(self.db, pago, HOJE)
        f = calcular_fluxo(self.db, "2026-12")
        self.assertEqual(f.total_entradas, D("6000"))
        self.assertEqual(f.total_saidas, D("2000"))
        self.assertEqual(f.saldo_projetado, D("4000"))
        self.assertEqual(calcular_fluxo(self.db, "2026-12", "recebidos").total_entradas, D("5000"))
        self.assertEqual(calcular_fluxo(self.db, "2026-12", incluir_pagos=True).total_saidas, D("2200"))

    def test_deficit_com_sugestoes_ordenadas_por_juros(self):
        self._base()
        lancamentos.lancar_divida(self.db, "Aluguel", D("3000"), date(2026, 12, 20))
        lancamentos.lancar_divida(self.db, "Empréstimo", D("1500"), date(2026, 12, 22), taxa_juros_mensal=4.5)
        lancamentos.lancar_divida(self.db, "Rotativo", D("800"), date(2026, 12, 25), taxa_juros_mensal=12)
        fluxo, al = alertas.avaliar(self.db, self.s, "2026-12", HOJE)
        self.assertEqual([a.tipo for a in al], ["DEFICIT"])
        self.assertEqual(fluxo.deficit, D("300"))
        nomes = [d["descricao"] for d in al[0].dados["sugestoes"]["dividas"]]
        self.assertEqual(nomes[:2], ["Rotativo", "Empréstimo"])

    def test_limite_85(self):
        self._base()
        lancamentos.lancar_divida(self.db, "Aluguel", D("4300"), date(2026, 12, 20))
        _, al = alertas.avaliar(self.db, self.s, "2026-12", HOJE)
        self.assertEqual([a.tipo for a in al], ["LIMITE_85"])

    def test_sem_alerta(self):
        self._base()
        lancamentos.lancar_divida(self.db, "Aluguel", D("2000"), date(2026, 12, 20))
        _, al = alertas.avaliar(self.db, self.s, "2026-12", HOJE)
        self.assertEqual(al, [])

    def test_vencimento_proximo_d3_e_dedup(self):
        self._base("10000")
        lancamentos.lancar_divida(self.db, "Internet", D("120"), HOJE + timedelta(days=2))
        lancamentos.lancar_divida(self.db, "Longe", D("120"), HOJE + timedelta(days=10))
        disp = FakeDispatcher()
        r1 = alertas.executar(self.db, self.s, disp, "2026-12", HOJE)
        self.assertEqual([a.tipo for a in r1["novos"]], ["VENCIMENTO_PROXIMO"])
        self.assertEqual(len(r1["novos"][0].dados["itens"]), 1)
        self.assertIn("Internet", r1["mensagem"].whatsapp)
        r2 = alertas.executar(self.db, self.s, disp, "2026-12", HOJE)
        self.assertEqual(r2["novos"], [])          # não repete
        self.assertEqual(len(disp.enviadas), 1)

    def test_falha_de_envio_nao_registra(self):
        self._base()
        lancamentos.lancar_divida(self.db, "Aluguel", D("6000"), date(2026, 12, 20))
        alertas.executar(self.db, self.s, FakeDispatcher(ok=False), "2026-12", HOJE)
        self.assertEqual(self.db.scalar("SELECT COUNT(*) FROM historico_alertas"), 0)
        alertas.executar(self.db, self.s, FakeDispatcher(), "2026-12", HOJE)
        self.assertEqual(self.db.scalar("SELECT COUNT(*) FROM historico_alertas"), 1)

    def test_parcelas_e_recorrentes(self):
        ids = lancamentos.lancar_divida(self.db, "Carro", D("1000"), date(2026, 12, 31), total_parcelas=4,
                                        parcela_inicial=2)
        self.assertEqual(len(ids), 3)
        ult = self.db.fetchone("SELECT competencia, data_vencimento, parcela_atual FROM dividas_compromissos WHERE id = ?",
                               [ids[-1]])
        self.assertEqual((ult["competencia"], ult["data_vencimento"], ult["parcela_atual"]), ("2027-02", "2027-02-28", 4))
        lancamentos.lancar_recebimento(self.db, "Salário", D("5000"), date(2026, 12, 5), recorrente=True)
        lancamentos.lancar_divida(self.db, "Aluguel", D("2000"), date(2026, 12, 10), recorrente=True)
        self.assertEqual(lancamentos.gerar_recorrentes(self.db, "2027-01"), {"recebimentos": 1, "dividas": 1})
        self.assertEqual(lancamentos.gerar_recorrentes(self.db, "2027-01"), {"recebimentos": 0, "dividas": 0})

    def test_atualizar_status(self):
        lancamentos.lancar_divida(self.db, "Velha", D("10"), HOJE - timedelta(days=1))
        r = lancamentos.atualizar_status(self.db, HOJE)
        self.assertEqual(r["dividas_atrasadas"], 1)

    def test_brl(self):
        self.assertEqual(brl(Decimal("1234567.8")), "R$ 1.234.567,80")
        self.assertEqual(brl(-5), "-R$ 5,00")


class TestSync(Base):
    def test_sync_idempotente_e_conciliacao(self):
        lancamentos.lancar_recebimento(self.db, "Salário", D("6500"), date(2026, 12, 5))
        r1 = sincronizar(self.db, self.s, FakePluggy(), HOJE)
        r2 = sincronizar(self.db, self.s, FakePluggy(), HOJE)
        self.assertEqual(r1["recebimentos_conciliados"], 1)
        self.assertEqual(r2["recebimentos_conciliados"], 0)
        self.assertEqual(self.db.scalar("SELECT COUNT(*) FROM transacoes_cartao"), 4)
        self.assertEqual(self.db.scalar("SELECT COUNT(*) FROM contas_conectadas"), 2)
        rec = self.db.fetchone("SELECT status, valor_recebido FROM recebimentos")
        self.assertEqual((rec["status"], D(rec["valor_recebido"])), ("recebido", D("6480")))
        # compras até 03/12 -> fatura que vence 10/12 ; compra de 04/12 -> fatura de janeiro
        dez = self.db.fetchone("SELECT valor_total, status FROM faturas_cartao WHERE competencia = '2026-12'")
        jan = self.db.fetchone("SELECT valor_total, status FROM faturas_cartao WHERE competencia = '2027-01'")
        self.assertEqual(D(dez["valor_total"]), D("400"))   # 300 + 150 - 50 (estorno)
        self.assertEqual(D(jan["valor_total"]), D("80"))
        self.assertEqual(jan["status"], "aberta")
        cats = {r["pluggy_tx_id"]: r["categoria"] for r in self.db.fetchall("SELECT pluggy_tx_id, categoria FROM transacoes_cartao")}
        self.assertEqual(cats["tx1"], "Supermercado")       # palavra-chave
        self.assertEqual(cats["tx2"], "Assinaturas")        # categoria Pluggy traduzida
        self.assertEqual(cats["tx3"], "Transporte")

    def test_sync_grava_limites(self):
        sincronizar(self.db, self.s, FakePluggy(), HOJE)
        c = alertas.limites_cartoes(self.db)[0]
        self.assertEqual((c["limite_total"], c["limite_disponivel"], c["limite_usado"]), (D(5000), D(4100), D(900)))
        self.assertEqual(c["uso"], D(900) / D(5000))
        self.assertEqual(c["pagamento_minimo"], D(90))


class TestLimites(Base):
    def test_bloco_de_limites_na_mensagem_e_ajuste_manual(self):
        cid = self.db.insert("contas_conectadas", {"pluggy_item_id": "i", "pluggy_account_id": "c1",
                                                   "nome": "Visa", "tipo": "CREDIT_CARD"})
        self.assertTrue(lancamentos.definir_limite(self.db, cid, D("3000"), D("300")))
        lancamentos.lancar_recebimento(self.db, "Salário", D("1000"), date(2026, 12, 5), recebido=True)
        lancamentos.lancar_divida(self.db, "Aluguel", D("2000"), date(2026, 12, 20))
        r = alertas.executar(self.db, self.s, FakeDispatcher(), "2026-12", HOJE, dry_run=True)
        wa = r["mensagem"].whatsapp
        self.assertIn("Limites dos cartões", wa)
        self.assertIn("R$ 300,00 livres de R$ 3.000,00", wa)
        self.assertIn("Atenção ao limite", wa)                # 90% usado > 80%
        self.assertNotIn("Limites", r["mensagem"].assunto)    # bloco informativo fora do assunto

    def test_migracao_de_banco_antigo(self):
        import sqlite3, tempfile, os
        caminho = os.path.join(tempfile.mkdtemp(), "antigo.db")
        con = sqlite3.connect(caminho)
        con.execute("CREATE TABLE contas_conectadas (id INTEGER PRIMARY KEY AUTOINCREMENT, pluggy_item_id TEXT, "
                    "pluggy_account_id TEXT UNIQUE, instituicao TEXT, nome TEXT, tipo TEXT, saldo NUMERIC, "
                    "ultima_sincronizacao TIMESTAMP)")
        con.commit(); con.close()
        db = conectar("sqlite:///" + caminho)
        cols = [r["name"] for r in db.fetchall("PRAGMA table_info(contas_conectadas)")]
        self.assertIn("limite_disponivel", cols)
        db.close()


if __name__ == "__main__":
    unittest.main()
