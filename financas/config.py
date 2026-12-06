"""Configuração via variáveis de ambiente. Lê um arquivo .env opcional sem dependências externas."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_dotenv(path: Path | str | None = None) -> None:
    """Carrega KEY=VALUE de um .env sem sobrescrever variáveis já definidas no ambiente."""
    p = Path(path) if path else Path(os.environ.get("FINANCAS_ENV_FILE", ROOT / ".env"))
    if not p.is_file():
        return
    for raw in p.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip().removeprefix("export ").strip()
        val = val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in "'\"":
            val = val[1:-1]
        else:
            val = val.split(" #", 1)[0].strip()
        os.environ.setdefault(key, val)


def _s(name: str, default: str = "") -> str:
    # Variável vazia (ex.: secret não cadastrado no GitHub Actions) conta como ausente.
    return os.environ.get(name, "").strip() or default


def _b(name: str, default: bool = False) -> bool:
    v = os.environ.get(name, "").strip().lower()
    if not v:
        return default
    return v in ("1", "true", "sim", "yes", "on")


def _f(name: str, default: float) -> float:
    v = _s(name)
    return float(v.replace(",", ".")) if v else default


def _i(name: str, default: int) -> int:
    v = _s(name)
    return int(v) if v else default


def _l(name: str, default: str = "") -> list[str]:
    return [x.strip() for x in _s(name, default).split(",") if x.strip()]


@dataclass
class Settings:
    database_url: str = "sqlite:///data/financas.db"
    timezone: str = "America/Sao_Paulo"

    # Pluggy / Meu Pluggy
    pluggy_base_url: str = "https://api.pluggy.ai"
    pluggy_client_id: str = ""
    pluggy_client_secret: str = ""
    pluggy_item_ids: list[str] = field(default_factory=list)
    pluggy_dias_sync: int = 60
    pluggy_forcar_atualizacao: bool = True
    pluggy_recebimentos: str = "conciliar"  # off | conciliar | importar
    pluggy_receb_valor_min: float = 100.0
    pluggy_receb_tolerancia: float = 0.05
    pluggy_receb_ignorar: list[str] = field(default_factory=list)

    # Regras de fluxo e alerta
    fluxo_entradas: str = "previstos"  # previstos (recebidos + previstos) | recebidos
    fluxo_incluir_pagos: bool = False
    limiar_atencao: float = 0.85
    dias_vencimento: int = 3
    limiar_cartao: float = 0.80

    # Notificações
    canais: list[str] = field(default_factory=lambda: ["email"])
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_seguranca: str = "starttls"  # starttls | ssl | none
    email_from: str = ""
    email_to: list[str] = field(default_factory=list)

    whatsapp_provider: str = "none"  # evolution | callmebot | webhook | console | none
    whatsapp_to: list[str] = field(default_factory=list)
    evolution_url: str = ""
    evolution_apikey: str = ""
    evolution_instance: str = ""
    evolution_versao: str = "v2"
    callmebot_apikey: str = ""
    whatsapp_webhook_url: str = ""
    whatsapp_webhook_token: str = ""

    categorias_path: Path = ROOT / "config" / "categorias.json"

    @property
    def pluggy_configurado(self) -> bool:
        return bool(self.pluggy_client_id and self.pluggy_client_secret and self.pluggy_item_ids)

    def agora(self) -> datetime:
        try:
            from zoneinfo import ZoneInfo

            return datetime.now(ZoneInfo(self.timezone)).replace(tzinfo=None, microsecond=0)
        except Exception:  # tzdata ausente (ex.: Windows sem pacote tzdata)
            return datetime.now().replace(microsecond=0)

    def hoje(self) -> date:
        return self.agora().date()


def get_settings(carregar_env: bool = True) -> Settings:
    if carregar_env:
        load_dotenv()
    cat_path = _s("CATEGORIAS_PATH")
    return Settings(
        database_url=_s("DATABASE_URL", "sqlite:///data/financas.db"),
        timezone=_s("TZ_APP", "America/Sao_Paulo"),
        pluggy_base_url=_s("PLUGGY_BASE_URL", "https://api.pluggy.ai").rstrip("/"),
        pluggy_client_id=_s("PLUGGY_CLIENT_ID"),
        pluggy_client_secret=_s("PLUGGY_CLIENT_SECRET"),
        pluggy_item_ids=_l("PLUGGY_ITEM_IDS"),
        pluggy_dias_sync=_i("PLUGGY_DIAS_SYNC", 60),
        pluggy_forcar_atualizacao=_b("PLUGGY_FORCAR_ATUALIZACAO", True),
        pluggy_recebimentos=_s("PLUGGY_RECEBIMENTOS", "conciliar").lower(),
        pluggy_receb_valor_min=_f("PLUGGY_RECEB_VALOR_MIN", 100.0),
        pluggy_receb_tolerancia=_f("PLUGGY_RECEB_TOLERANCIA", 0.05),
        pluggy_receb_ignorar=_l(
            "PLUGGY_RECEB_IGNORAR_CATEGORIAS",
            "Same person transfer,Transfer - Same ownership,Credit card payment,Investments,Proceeds interests and dividends",
        ),
        fluxo_entradas=_s("FLUXO_ENTRADAS", "previstos").lower(),
        fluxo_incluir_pagos=_b("FLUXO_INCLUIR_PAGOS", False),
        limiar_atencao=_f("LIMIAR_ATENCAO", 0.85),
        dias_vencimento=_i("DIAS_VENCIMENTO", 3),
        limiar_cartao=_f("LIMIAR_CARTAO", 0.80),
        canais=[c.lower() for c in _l("NOTIF_CANAIS", "email")],
        smtp_host=_s("SMTP_HOST"),
        smtp_port=_i("SMTP_PORT", 587),
        smtp_user=_s("SMTP_USER"),
        smtp_password=_s("SMTP_PASSWORD"),
        smtp_seguranca=_s("SMTP_SEGURANCA", "starttls").lower(),
        email_from=_s("EMAIL_FROM") or _s("SMTP_USER"),
        email_to=_l("EMAIL_TO"),
        whatsapp_provider=_s("WHATSAPP_PROVIDER", "none").lower(),
        whatsapp_to=_l("WHATSAPP_TO"),
        evolution_url=_s("EVOLUTION_API_URL").rstrip("/"),
        evolution_apikey=_s("EVOLUTION_API_KEY"),
        evolution_instance=_s("EVOLUTION_INSTANCE"),
        evolution_versao=_s("EVOLUTION_API_VERSAO", "v2").lower(),
        callmebot_apikey=_s("CALLMEBOT_APIKEY"),
        whatsapp_webhook_url=_s("WHATSAPP_WEBHOOK_URL"),
        whatsapp_webhook_token=_s("WHATSAPP_WEBHOOK_TOKEN"),
        categorias_path=Path(cat_path) if cat_path else ROOT / "config" / "categorias.json",
    )
