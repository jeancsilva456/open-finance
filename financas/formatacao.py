"""Formatação das mensagens: WhatsApp (texto curto), e-mail texto e e-mail HTML. Valores em R$, datas DD/MM/YYYY."""
from __future__ import annotations

import html
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from .util import D, to_date


@dataclass
class Mensagem:
    assunto: str
    texto: str      # e-mail texto puro
    html: str       # e-mail HTML
    whatsapp: str   # texto curto com *negrito* do WhatsApp


def brl(valor) -> str:
    v = D(valor)
    corpo = f"{abs(v):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"{'-' if v < 0 else ''}R$ {corpo}"


def data_br(valor) -> str:
    d = to_date(valor)
    return d.strftime("%d/%m/%Y") if d else "-"


def comp_br(comp: str) -> str:
    ano, mes = comp.split("-")
    return f"{mes}/{ano}"


def pct(fracao) -> str:
    if fracao is None:
        return "-"
    return f"{Decimal(str(fracao)) * 100:.1f}%".replace(".", ",")


def juros(taxa) -> str:
    """Taxa em % ao mês (2.5 -> '2,50% a.m.')."""
    t = Decimal(str(taxa or 0))
    return f"{t:.2f}% a.m.".replace(".", ",", 1) if t else "sem juros"


def _quando(dias: int) -> str:
    return "hoje" if dias == 0 else "amanhã" if dias == 1 else f"em {dias} dias"


# ---------------------------------------------------------------------- blocos
def _blocos(fluxo, alertas, cartoes=None, limiar_cartao=None) -> list[dict]:
    """Gera blocos neutros (titulo, linhas, listas) reaproveitados por todos os formatos."""
    blocos = []
    resumo = [
        ("Entradas", brl(fluxo.total_entradas)),
        ("Saídas pendentes", brl(fluxo.total_saidas)),
        ("Saldo projetado", brl(fluxo.saldo_projetado)),
        ("Comprometimento", pct(fluxo.comprometimento)),
    ]
    for a in alertas:
        if a.tipo == "DEFICIT":
            sug = a.dados["sugestoes"]
            b = {"emoji": "🚨", "titulo": f"Déficit de {brl(fluxo.deficit)} em {comp_br(fluxo.competencia)}",
                 "pares": resumo, "listas": []}
            if sug["dividas"]:
                b["listas"].append(("Priorize (maior juros primeiro)", [
                    f"{d['descricao']} – {brl(d['valor'])} – {juros(d['taxa_juros_mensal'])} – "
                    f"vence {data_br(d['data_vencimento'])}" for d in sug["dividas"][:6]]))
            if sug["categorias"]:
                b["listas"].append(("Maiores gastos no cartão (categoria)",
                                    [f"{c['categoria']}: {brl(c['total'])}" for c in sug["categorias"]]))
            if sug["estabelecimentos"]:
                b["listas"].append(("Maiores estabelecimentos", [
                    f"{e['estabelecimento']}: {brl(e['total'])} ({e['qtd']}x)" for e in sug["estabelecimentos"][:3]]))
            b["listas"].append(("Sugestões", sug["dicas"]))
            blocos.append(b)
        elif a.tipo == "LIMITE_85":
            blocos.append({"emoji": "⚠️", "titulo": f"{pct(fluxo.comprometimento)} da renda comprometida em "
                                                   f"{comp_br(fluxo.competencia)}",
                           "pares": resumo,
                           "listas": [("Atenção", [f"Você passou do limite de {pct(a.dados['limiar'])}. "
                                                   f"Sobram só {brl(fluxo.saldo_projetado)} no mês: "
                                                   f"evite novas compras parceladas e gastos não essenciais."])]})
        elif a.tipo == "VENCIMENTO_PROXIMO":
            saldo = a.dados.get("saldo_disponivel")
            itens = a.dados["itens"]
            total = sum((i["valor"] for i in itens), D(0))
            pares = [("Total a pagar", brl(total)),
                     ("Saldo em conta", brl(saldo) if saldo is not None else "não sincronizado")]
            if saldo is not None and saldo < total:
                pares.append(("Falta", brl(total - saldo)))
            blocos.append({"emoji": "📅", "titulo": f"Vencimentos nos próximos {a.dados['dias']} dias",
                           "pares": pares,
                           "listas": [("Contas", [f"{data_br(i['vencimento'])} ({_quando(i['dias'])}) – "
                                                  f"{i['descricao']} – {brl(i['valor'])}" for i in itens])]})
    bloco = bloco_cartoes(cartoes or [], limiar_cartao)
    if bloco:
        blocos.append(bloco)
    return blocos


def bloco_cartoes(cartoes: list[dict], limiar=None) -> dict | None:
    """Bloco "💳 Limites dos cartões" (só cartões com limite conhecido)."""
    com_limite = [c for c in cartoes if c["limite_total"] is not None]
    if not com_limite:
        return None
    total = sum((c["limite_total"] for c in com_limite), D(0))
    disp = sum((c["limite_disponivel"] or D(0) for c in com_limite), D(0))
    pares = [("Limite total", brl(total)), ("Disponível", brl(disp)), ("Usado", f"{brl(total - disp)} ({pct((total - disp) / total if total else None)})")]
    linhas, avisos = [], []
    for c in com_limite:
        linhas.append(f"{c['nome']}: {brl(c['limite_disponivel'])} livres de {brl(c['limite_total'])} "
                      f"({pct(c['uso'])} usado)")
        if limiar is not None and c["uso"] is not None and c["uso"] >= limiar:
            avisos.append(f"{c['nome']} está com {pct(c['uso'])} do limite usado (acima de {pct(limiar)}).")
    listas = [("Por cartão", linhas)]
    if avisos:
        listas.append(("Atenção ao limite", avisos))
    return {"emoji": "💳", "titulo": "Limites dos cartões", "pares": pares, "listas": listas, "resumo": True}


def montar_mensagem(fluxo, alertas, hoje: date, cartoes=None, limiar_cartao=None) -> Mensagem:
    blocos = _blocos(fluxo, alertas, cartoes, limiar_cartao)
    assunto = "[Finanças] " + " | ".join(f"{b['emoji']} {b['titulo']}" for b in blocos if not b.get("resumo"))

    # WhatsApp
    wa = []
    for b in blocos:
        wa.append(f"{b['emoji']} *{b['titulo']}*")
        wa += [f"{k}: {v}" for k, v in b["pares"]]
        for titulo, itens in b["listas"]:
            wa.append(f"\n*{titulo}:*")
            numerar = titulo.startswith("Priorize")
            wa += [f"{n}. {t}" if numerar else f"• {t}" for n, t in enumerate(itens, 1)]
        wa.append("")
    wa.append(f"_Gerado em {data_br(hoje)}_")
    whatsapp = "\n".join(wa).strip()

    # E-mail texto
    tx = [f"Resumo financeiro – {data_br(hoje)}", ""]
    for b in blocos:
        tx += [b["titulo"].upper(), "-" * len(b["titulo"])]
        tx += [f"{k}: {v}" for k, v in b["pares"]]
        for titulo, itens in b["listas"]:
            tx += ["", f"{titulo}:"] + [f"  - {t}" for t in itens]
        tx.append("")
    texto = "\n".join(tx)

    # E-mail HTML
    e = html.escape
    partes = []
    cores = {"🚨": "#b42318", "⚠️": "#b54708", "📅": "#175cd3", "💳": "#344054"}
    for b in blocos:
        cor = cores.get(b["emoji"], "#344054")
        linhas = "".join(f"<tr><td style='padding:4px 12px 4px 0;color:#475467'>{e(k)}</td>"
                         f"<td style='padding:4px 0;font-weight:600'>{e(v)}</td></tr>" for k, v in b["pares"])
        listas = "".join(
            f"<p style='margin:14px 0 4px;font-weight:600'>{e(t)}</p>"
            f"<{'ol' if t.startswith('Priorize') else 'ul'} style='margin:0;padding-left:20px'>"
            + "".join(f"<li style='margin:2px 0'>{e(i)}</li>" for i in itens)
            + f"</{'ol' if t.startswith('Priorize') else 'ul'}>"
            for t, itens in b["listas"])
        partes.append(
            f"<div style='border-left:4px solid {cor};padding:8px 16px;margin:0 0 20px'>"
            f"<h2 style='margin:0 0 8px;font-size:18px;color:{cor}'>{b['emoji']} {e(b['titulo'])}</h2>"
            f"<table style='border-collapse:collapse;font-size:14px'>{linhas}</table>{listas}</div>")
    corpo_html = (
        "<!doctype html><html><body style='font-family:Arial,Helvetica,sans-serif;color:#101828;"
        "max-width:640px;margin:0 auto;padding:16px'>"
        f"<p style='color:#667085;font-size:13px'>Resumo financeiro – {data_br(hoje)}</p>"
        + "".join(partes)
        + "<p style='color:#98a2b3;font-size:12px'>Enviado automaticamente pelo seu sistema de controle financeiro.</p>"
        "</body></html>")
    return Mensagem(assunto=assunto, texto=texto, html=corpo_html, whatsapp=whatsapp)
