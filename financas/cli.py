"""Interface de linha de comando.  Uso:  python -m financas <comando> [opções]   (veja --help)"""
from __future__ import annotations

import argparse
import logging
import sys

from . import alertas, lancamentos
from .categorizador import Categorizador
from .config import get_settings
from .db import conectar
from .fluxo import calcular_fluxo
from .formatacao import brl, comp_br, data_br, pct
from .notificadores import criar_dispatcher
from .util import competencia_de, parse_data, parse_valor, validar_competencia


def _tabela(linhas: list[dict], colunas: list[tuple[str, str]]) -> None:
    if not linhas:
        print("  (nenhum registro)")
        return
    dados = [[str(l.get(k) if l.get(k) is not None else "") for k, _ in colunas] for l in linhas]
    larg = [max(len(t), *(len(d[i]) for d in dados)) for i, (_, t) in enumerate(colunas)]
    print("  " + "  ".join(t.ljust(larg[i]) for i, (_, t) in enumerate(colunas)))
    print("  " + "  ".join("-" * w for w in larg))
    for d in dados:
        print("  " + "  ".join(v.ljust(larg[i]) for i, v in enumerate(d)))


def _fmt(linhas, dinheiro=(), datas=()):
    for l in linhas:
        for k in dinheiro:
            l[k] = brl(l[k])
        for k in datas:
            l[k] = data_br(l[k])
    return linhas


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="financas", description="Controle financeiro pessoal com Meu Pluggy e alertas.")
    p.add_argument("-v", "--verbose", action="store_true")
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("init-db", help="Cria as tabelas no banco configurado")
    sub.add_parser("sync", help="Sincroniza contas, cartões e faturas do Meu Pluggy")

    r = sub.add_parser("recebimento", help="Lança um recebimento (salário, entrada prevista/realizada)")
    r.add_argument("descricao")
    r.add_argument("valor", help="ex.: 6500 ou 6.500,00")
    r.add_argument("data", help="data prevista (DD/MM/YYYY)")
    r.add_argument("--categoria", default="Salário")
    r.add_argument("--recorrente", action="store_true", help="repete todo mês (gerar-recorrentes)")
    r.add_argument("--recebido", action="store_true", help="já foi recebido")
    r.add_argument("--competencia", help="YYYY-MM (padrão: mês da data)")

    d = sub.add_parser("divida", help="Lança dívida/compromisso (conta fixa, boleto, parcela...)")
    d.add_argument("descricao")
    d.add_argument("valor")
    d.add_argument("vencimento", help="DD/MM/YYYY (da primeira parcela a lançar)")
    d.add_argument("--credor")
    d.add_argument("--categoria")
    d.add_argument("--juros", default="0", help="taxa de juros mensal em %% (ex.: 2,99)")
    d.add_argument("--forma", help="boleto, débito automático, pix...")
    d.add_argument("--parcelas", type=int, help="total de parcelas do contrato")
    d.add_argument("--parcela-atual", type=int, default=1, help="nº da parcela deste vencimento")
    d.add_argument("--recorrente", action="store_true", help="conta fixa mensal sem fim")

    pg = sub.add_parser("pagar", help="Marca dívida ou fatura como paga")
    pg.add_argument("tipo", choices=["divida", "fatura"])
    pg.add_argument("id", type=int)
    pg.add_argument("--data", help="data do pagamento (padrão: hoje)")

    rc = sub.add_parser("receber", help="Marca recebimento como recebido")
    rc.add_argument("id", type=int)
    rc.add_argument("--valor", help="valor efetivo (padrão: previsto)")
    rc.add_argument("--data", help="data efetiva (padrão: hoje)")

    lm = sub.add_parser("limite", help="Ajusta manualmente o limite de um cartão (ID de 'listar contas')")
    lm.add_argument("id", type=int)
    lm.add_argument("total", help="limite total")
    lm.add_argument("disponivel", nargs="?", help="limite disponível")

    sub.add_parser("cartoes", help="Mostra limite total, usado e disponível de cada cartão")

    ls = sub.add_parser("listar", help="Lista lançamentos da competência")
    ls.add_argument("o_que", choices=["recebimentos", "dividas", "faturas", "contas", "alertas"])
    ls.add_argument("--competencia")

    rel = sub.add_parser("relatorio", help="Mostra o fluxo da competência")
    rel.add_argument("--competencia")

    al = sub.add_parser("alertas", help="Avalia regras e envia alertas novos")
    al.add_argument("--competencia")
    al.add_argument("--dry-run", action="store_true", help="mostra a mensagem sem enviar nem registrar")
    al.add_argument("--forcar", action="store_true", help="reenvia mesmo se já alertado")

    gr = sub.add_parser("gerar-recorrentes", help="Copia recorrentes do mês anterior")
    gr.add_argument("--competencia")

    sub.add_parser("atualizar-status", help="Marca atrasados conforme a data de hoje")

    ro = sub.add_parser("rotina", help="Rotina diária (cron): status + recorrentes + sync + alertas")
    ro.add_argument("--sem-sync", action="store_true")
    ro.add_argument("--dry-run", action="store_true")

    de = sub.add_parser("demo", help="Cria (ou remove) dados simulados para testar")
    de.add_argument("--remover", action="store_true")
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s", stream=sys.stderr)
    s = get_settings()
    db = conectar(s.database_url)
    hoje = s.hoje()
    comp = validar_competencia(getattr(args, "competencia", None) or competencia_de(hoje))

    rc = 0
    try:
        if args.cmd == "init-db":
            print(f"Tabelas prontas em {db.dialect}.")

        elif args.cmd == "sync":
            from .sync import sincronizar
            print(sincronizar(db, s, hoje=hoje))

        elif args.cmd == "recebimento":
            dt = parse_data(args.data)
            rid = lancamentos.lancar_recebimento(db, args.descricao, parse_valor(args.valor), dt, args.categoria,
                                                 args.recorrente, args.recebido, args.competencia)
            print(f"Recebimento #{rid} lançado.")

        elif args.cmd == "divida":
            ids = lancamentos.lancar_divida(
                db, args.descricao, parse_valor(args.valor), parse_data(args.vencimento), credor=args.credor,
                categoria=args.categoria, taxa_juros_mensal=parse_valor(args.juros), forma_pagamento=args.forma,
                total_parcelas=args.parcelas, parcela_inicial=args.parcela_atual, recorrente=args.recorrente,
                categorizador=Categorizador(s.categorias_path))
            print(f"{len(ids)} lançamento(s) criado(s): #{ids[0]}" + (f" a #{ids[-1]}" if len(ids) > 1 else ""))

        elif args.cmd == "pagar":
            dt = parse_data(args.data) if args.data else hoje
            ok = (lancamentos.marcar_divida_paga(db, args.id, dt) if args.tipo == "divida"
                  else lancamentos.marcar_fatura_paga(db, args.id))
            print("Marcado como pago." if ok else "ID não encontrado.")

        elif args.cmd == "receber":
            ok = lancamentos.marcar_recebido(db, args.id, parse_data(args.data) if args.data else hoje,
                                             parse_valor(args.valor) if args.valor else None)
            print("Marcado como recebido." if ok else "ID não encontrado.")

        elif args.cmd == "limite":
            ok = lancamentos.definir_limite(db, args.id, parse_valor(args.total),
                                            parse_valor(args.disponivel) if args.disponivel else None)
            print("Limite atualizado." if ok else "Cartão não encontrado (use o ID de 'listar contas').")

        elif args.cmd == "cartoes":
            _cartoes(db, s)

        elif args.cmd == "listar":
            _listar(db, args.o_que, comp)

        elif args.cmd == "relatorio":
            _relatorio(db, s, comp)

        elif args.cmd == "alertas":
            rc = _alertas(db, s, comp, hoje, args.dry_run, args.forcar)

        elif args.cmd == "gerar-recorrentes":
            print(lancamentos.gerar_recorrentes(db, comp))

        elif args.cmd == "atualizar-status":
            print(lancamentos.atualizar_status(db, hoje))

        elif args.cmd == "rotina":
            print("status:", lancamentos.atualizar_status(db, hoje))
            print("recorrentes:", lancamentos.gerar_recorrentes(db, comp))
            if s.pluggy_configurado and not args.sem_sync:
                from .sync import sincronizar
                try:
                    print("sync:", sincronizar(db, s, hoje=hoje))
                except Exception as exc:  # falha no sync não impede os alertas
                    db.rollback()
                    logging.error("Sincronização falhou: %s", exc)
                lancamentos.atualizar_status(db, hoje)
            rc = _alertas(db, s, comp, hoje, args.dry_run, False)

        elif args.cmd == "demo":
            if args.remover:
                lancamentos.remover_demo(db)
                print("Dados de demonstração removidos.")
            else:
                c = lancamentos.criar_demo(db, hoje)
                print(f"Dados simulados criados em {comp_br(c)}. Agora rode:\n"
                      f"  python -m financas relatorio\n  python -m financas alertas --dry-run")
    finally:
        db.close()
    return rc


def _listar(db, o_que, comp):
    print(f"\n{o_que.upper()} – {comp_br(comp)}")
    if o_que == "recebimentos":
        rows = db.fetchall("SELECT id, descricao, categoria, valor_previsto, valor_recebido, data_prevista, status, "
                           "origem FROM recebimentos WHERE competencia = ? ORDER BY data_prevista", [comp])
        _tabela(_fmt(rows, ("valor_previsto", "valor_recebido"), ("data_prevista",)),
                [("id", "ID"), ("descricao", "Descrição"), ("categoria", "Categoria"), ("valor_previsto", "Previsto"),
                 ("valor_recebido", "Recebido"), ("data_prevista", "Data"), ("status", "Status"), ("origem", "Origem")])
    elif o_que == "dividas":
        rows = db.fetchall("SELECT id, descricao, credor, valor, data_vencimento, parcela_atual, total_parcelas, "
                           "taxa_juros_mensal, status FROM dividas_compromissos WHERE competencia = ? "
                           "ORDER BY data_vencimento", [comp])
        for r in rows:
            r["parcela"] = f"{r['parcela_atual']}/{r['total_parcelas']}" if r["total_parcelas"] else ""
            r["juros"] = f"{float(r['taxa_juros_mensal'] or 0):.2f}%".replace(".", ",")
        _tabela(_fmt(rows, ("valor",), ("data_vencimento",)),
                [("id", "ID"), ("descricao", "Descrição"), ("credor", "Credor"), ("valor", "Valor"),
                 ("data_vencimento", "Vencimento"), ("parcela", "Parcela"), ("juros", "Juros a.m."), ("status", "Status")])
    elif o_que == "faturas":
        rows = db.fetchall("SELECT f.id, c.nome, f.data_fechamento, f.data_vencimento, f.valor_total, f.status "
                           "FROM faturas_cartao f JOIN contas_conectadas c ON c.id = f.conta_id "
                           "WHERE f.competencia = ? ORDER BY f.data_vencimento", [comp])
        _tabela(_fmt(rows, ("valor_total",), ("data_fechamento", "data_vencimento")),
                [("id", "ID"), ("nome", "Cartão"), ("data_fechamento", "Fechamento"), ("data_vencimento", "Vencimento"),
                 ("valor_total", "Total"), ("status", "Status")])
    elif o_que == "contas":
        rows = db.fetchall("SELECT id, instituicao, nome, tipo, saldo, limite_total, limite_disponivel, "
                           "ultima_sincronizacao FROM contas_conectadas ORDER BY tipo, nome")
        for r in rows:
            for k in ("saldo", "limite_total", "limite_disponivel"):
                r[k] = brl(r[k]) if r[k] is not None else ""
        _tabela(rows, [("id", "ID"), ("instituicao", "Instituição"), ("nome", "Nome"), ("tipo", "Tipo"),
                       ("saldo", "Saldo"), ("limite_total", "Limite"), ("limite_disponivel", "Disponível"),
                       ("ultima_sincronizacao", "Última sync")])
    elif o_que == "alertas":
        rows = db.fetchall("SELECT id, competencia, tipo_alerta, chave_dedup, enviado_em, canais FROM historico_alertas "
                           "ORDER BY enviado_em DESC")
        _tabela(rows, [("id", "ID"), ("competencia", "Comp."), ("tipo_alerta", "Tipo"), ("chave_dedup", "Chave"),
                       ("enviado_em", "Enviado em"), ("canais", "Canais")])


def _relatorio(db, s, comp):
    f = calcular_fluxo(db, comp, s.fluxo_entradas, s.fluxo_incluir_pagos)
    print(f"\nFLUXO {comp_br(comp)}  (entradas: {s.fluxo_entradas})")
    print(f"  Entradas consideradas : {brl(f.total_entradas):>15}")
    print(f"    já recebidas        : {brl(f.entradas_recebidas):>15}")
    print(f"    ainda previstas     : {brl(f.entradas_pendentes):>15}")
    print(f"  Faturas não pagas     : {brl(f.total_faturas):>15}")
    print(f"  Dívidas não pagas     : {brl(f.total_dividas):>15}")
    print(f"  (já pagos no mês)     : {brl(f.saidas_pagas):>15}")
    print(f"  Total de saídas       : {brl(f.total_saidas):>15}")
    print(f"  SALDO PROJETADO       : {brl(f.saldo_projetado):>15}")
    print(f"  Comprometimento       : {pct(f.comprometimento):>15}")
    cats = db.fetchall("SELECT t.categoria, SUM(t.valor) AS total FROM transacoes_cartao t JOIN faturas_cartao fa "
                       "ON fa.id = t.fatura_id WHERE fa.competencia = ? GROUP BY t.categoria ORDER BY total DESC", [comp])
    _cartoes(db, s)
    if cats:
        print("\n  Gastos no cartão por categoria:")
        for c in cats:
            print(f"    {c['categoria'] or 'Outros':<20} {brl(c['total']):>15}")


def _cartoes(db, s):
    cartoes = alertas.limites_cartoes(db)
    print("\nLIMITES DOS CARTÕES")
    if not cartoes:
        print("  (nenhum cartão conectado)")
        return
    linhas = []
    for c in cartoes:
        linhas.append({
            "id": c["id"], "nome": c["nome"],
            "total": brl(c["limite_total"]) if c["limite_total"] is not None else "n/d",
            "usado": brl(c["limite_usado"]) if c["limite_usado"] is not None else "n/d",
            "disp": brl(c["limite_disponivel"]) if c["limite_disponivel"] is not None else "n/d",
            "uso": pct(c["uso"]) + (" ⚠" if c["uso"] is not None and c["uso"] >= s.limiar_cartao else ""),
            "min": brl(c["pagamento_minimo"]) if c["pagamento_minimo"] is not None else "",
        })
    _tabela(linhas, [("id", "ID"), ("nome", "Cartão"), ("total", "Limite total"), ("usado", "Usado"),
                     ("disp", "Disponível"), ("uso", "% uso"), ("min", "Pag. mínimo")])
    com = [c for c in cartoes if c["limite_total"] is not None]
    if len(com) > 1:
        tot = sum(c["limite_total"] for c in com)
        disp = sum(c["limite_disponivel"] or 0 for c in com)
        print(f"\n  Total: {brl(disp)} disponíveis de {brl(tot)} ({pct((tot - disp) / tot)} usado)")


def _alertas(db, s, comp, hoje, dry_run, forcar):
    res = alertas.executar(db, s, criar_dispatcher(s), comp, hoje, forcar=forcar, dry_run=dry_run)
    if not res["alertas"]:
        print("Nenhuma regra de alerta disparada.")
    elif not res["novos"]:
        print(f"{len(res['alertas'])} alerta(s) ativo(s), todos já enviados antes (use --forcar para reenviar).")
    elif dry_run:
        print(f"[dry-run] Assunto: {res['mensagem'].assunto}\n\n{res['mensagem'].whatsapp}")
    elif res["canais"]:
        print(f"Enviado via: {', '.join(res['canais'])}")
    else:
        print("Nenhum canal conseguiu enviar (veja os logs). O alerta será tentado de novo na próxima execução.")
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
