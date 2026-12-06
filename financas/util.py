"""Funções utilitárias: dinheiro (Decimal), datas e parsing de entrada no padrão brasileiro."""
from __future__ import annotations

import calendar
import re
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

CENT = Decimal("0.01")


def D(valor) -> Decimal:
    """Converte qualquer valor (None, int, float, str, Decimal) para Decimal com 2 casas."""
    if valor is None or valor == "":
        return Decimal("0.00")
    if not isinstance(valor, Decimal):
        valor = Decimal(str(valor))
    return valor.quantize(CENT, rounding=ROUND_HALF_UP)


def to_date(valor) -> date | None:
    """Aceita date, datetime, 'YYYY-MM-DD', 'YYYY-MM-DDTHH:MM:SSZ' ou None."""
    if valor is None or valor == "":
        return None
    if isinstance(valor, datetime):
        return valor.date()
    if isinstance(valor, date):
        return valor
    return date.fromisoformat(str(valor)[:10])


def add_months(d: date, n: int) -> date:
    """Soma n meses mantendo o dia (limitado ao último dia do mês)."""
    total = d.month - 1 + n
    ano, mes = d.year + total // 12, total % 12 + 1
    ultimo = calendar.monthrange(ano, mes)[1]
    return date(ano, mes, min(d.day, ultimo))


def competencia_de(d: date) -> str:
    return d.strftime("%Y-%m")


def competencia_anterior(comp: str) -> str:
    ano, mes = map(int, comp.split("-"))
    return competencia_de(add_months(date(ano, mes, 1), -1))


def validar_competencia(comp: str) -> str:
    try:
        datetime.strptime(comp, "%Y-%m")
    except ValueError as exc:
        raise ValueError(f"Competência inválida: {comp!r} (use YYYY-MM)") from exc
    return comp


def parse_valor(texto: str) -> Decimal:
    """'1.234,56' | '1234,56' | '1234.56' | 'R$ 1.234,56' -> Decimal('1234.56')."""
    s = str(texto).replace("R$", "").replace(" ", "").strip()
    if "," in s:
        s = s.replace(".", "").replace(",", ".")
    elif re.fullmatch(r"-?\d{1,3}(\.\d{3})+", s):  # "5.000" = cinco mil
        s = s.replace(".", "")
    try:
        return D(s)
    except InvalidOperation as exc:
        raise ValueError(f"Valor inválido: {texto!r}") from exc


def parse_data(texto: str) -> date:
    """'DD/MM/YYYY' ou 'YYYY-MM-DD' -> date."""
    s = str(texto).strip()
    for fmt in ("%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    raise ValueError(f"Data inválida: {texto!r} (use DD/MM/YYYY)")
