"""Despachante de notificações com providers plugáveis.

Para criar um provider novo de WhatsApp (ou outro canal), basta uma classe com:
    nome: str            -> nome do canal gravado em historico_alertas.canais
    enviar(msg) -> None  -> levanta exceção em caso de falha
e registrá-la em `criar_dispatcher`.
"""
from __future__ import annotations

import logging
import sys
from typing import Protocol

from ..config import Settings
from ..formatacao import Mensagem
from .email_smtp import EmailSMTP
from .whatsapp import CallMeBot, ConsoleWhatsApp, EvolutionAPI, WebhookWhatsApp

log = logging.getLogger(__name__)


class Notificador(Protocol):
    nome: str

    def enviar(self, msg: Mensagem) -> None: ...


class Console:
    nome = "console"

    def enviar(self, msg: Mensagem) -> None:
        print(f"\n===== {msg.assunto} =====\n{msg.whatsapp}\n", file=sys.stdout)


class Dispatcher:
    def __init__(self, notificadores: list[Notificador]):
        self.notificadores = notificadores

    def enviar(self, msg: Mensagem) -> list[str]:
        ok = []
        for n in self.notificadores:
            try:
                n.enviar(msg)
                ok.append(n.nome)
                log.info("Alerta enviado via %s", n.nome)
            except Exception as exc:  # um canal falhar não derruba os outros
                log.error("Falha ao enviar via %s: %s", n.nome, exc)
        return ok


def criar_whatsapp(s: Settings) -> Notificador | None:
    p = s.whatsapp_provider
    if p == "evolution":
        return EvolutionAPI(s.evolution_url, s.evolution_apikey, s.evolution_instance, s.whatsapp_to, s.evolution_versao)
    if p == "callmebot":
        return CallMeBot(s.whatsapp_to, s.callmebot_apikey)
    if p == "webhook":
        return WebhookWhatsApp(s.whatsapp_webhook_url, s.whatsapp_to, s.whatsapp_webhook_token)
    if p == "console":
        return ConsoleWhatsApp()
    return None


def criar_dispatcher(s: Settings) -> Dispatcher:
    notificadores: list[Notificador] = []
    for canal in s.canais:
        if canal == "email":
            if s.smtp_host and s.email_to:
                notificadores.append(EmailSMTP(s.smtp_host, s.smtp_port, s.smtp_user, s.smtp_password,
                                               s.email_from, s.email_to, s.smtp_seguranca))
            else:
                log.warning("Canal 'email' ignorado: defina SMTP_HOST e EMAIL_TO.")
        elif canal == "whatsapp":
            try:
                wa = criar_whatsapp(s)
            except ValueError as exc:
                log.warning("Canal 'whatsapp' ignorado: %s", exc)
                continue
            if wa:
                notificadores.append(wa)
            else:
                log.warning("Canal 'whatsapp' ignorado: WHATSAPP_PROVIDER=%s", s.whatsapp_provider)
        elif canal == "console":
            notificadores.append(Console())
        else:
            log.warning("Canal desconhecido: %s", canal)
    return Dispatcher(notificadores)
