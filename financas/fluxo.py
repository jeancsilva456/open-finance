"""Cálculo do fluxo mensal: Recebidos - (Faturas + Dívidas)."""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal

from .db import Database
from .util import D


@dataclass
class Fluxo:
    competencia: str
    total_entradas: Decimal
    entradas_recebidas: Decimal
    entradas_pendentes: Decimal
    total_faturas: Decimal
    total_dividas: Decimal
    saidas_pagas: Decimal
    total_saidas: Decimal
    saldo_projetado: Decimal

    @property
    def comprometimento(self) -> Decimal | None:
        """Fração da renda comprometida (0.85 = 85%). None se não há entradas."""
        if self.total_entradas <= 0:
            return None
        return self.total_saidas / self.total_entradas

    @property
    def deficit(self) -> Decimal:
        return max(D(0), self.total_saidas - self.total_entradas)


def calcular_fluxo(db: Database, competencia: str, modo_entradas: str = "previstos",
                   incluir_pagos: bool = False) -> Fluxo:
    r = db.fetchone(
        """SELECT
             COALESCE(SUM(COALESCE(NULLIF(valor_recebido, 0), valor_previsto)), 0)                   AS previstos,
             COALESCE(SUM(CASE WHEN status = 'recebido'
                               THEN COALESCE(NULLIF(valor_recebido, 0), valor_previsto) ELSE 0 END), 0) AS recebidos
           FROM recebimentos WHERE competencia = ?""",
        [competencia],
    )
    f = db.fetchone(
        """SELECT COALESCE(SUM(CASE WHEN status <> 'paga' THEN valor_total ELSE 0 END), 0) AS pendente,
                  COALESCE(SUM(CASE WHEN status =  'paga' THEN valor_total ELSE 0 END), 0) AS pago
             FROM faturas_cartao WHERE competencia = ?""",
        [competencia],
    )
    d = db.fetchone(
        """SELECT COALESCE(SUM(CASE WHEN status <> 'pago' THEN valor ELSE 0 END), 0) AS pendente,
                  COALESCE(SUM(CASE WHEN status =  'pago' THEN valor ELSE 0 END), 0) AS pago
             FROM dividas_compromissos WHERE competencia = ?""",
        [competencia],
    )
    previstos, recebidos = D(r["previstos"]), D(r["recebidos"])
    entradas = recebidos if modo_entradas == "recebidos" else previstos
    faturas, dividas = D(f["pendente"]), D(d["pendente"])
    pagas = D(f["pago"]) + D(d["pago"])
    saidas = faturas + dividas + (pagas if incluir_pagos else D(0))
    return Fluxo(
        competencia=competencia,
        total_entradas=entradas,
        entradas_recebidas=recebidos,
        entradas_pendentes=previstos - recebidos,
        total_faturas=faturas,
        total_dividas=dividas,
        saidas_pagas=pagas,
        total_saidas=saidas,
        saldo_projetado=entradas - saidas,
    )
