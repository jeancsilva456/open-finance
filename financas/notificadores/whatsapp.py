"""Providers de WhatsApp sem custo de API comercial.

- EvolutionAPI : self-hosted (Docker), usa sua própria sessão do WhatsApp.
- CallMeBot    : serviço gratuito para mensagens para o PRÓPRIO número (ativação manual).
- Webhook      : POST genérico (n8n, Node-RED, bot próprio, etc.).
- Console      : imprime no terminal (testes).
"""
from __future__ import annotations

import json
import urllib.parse
import urllib.request


def _http(url: str, metodo: str = "GET", corpo: dict | None = None, headers: dict | None = None) -> str:
    dados = json.dumps(corpo).encode() if corpo is not None else None
    h = {"Content-Type": "application/json", **(headers or {})}
    req = urllib.request.Request(url, data=dados, headers=h, method=metodo)
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read().decode("utf-8", errors="replace")


def _numero(n: str) -> str:
    return "".join(ch for ch in n if ch.isdigit())  # formato 55DDDNUMERO


class EvolutionAPI:
    nome = "whatsapp"

    def __init__(self, base_url: str, apikey: str, instancia: str, destinos: list[str], versao: str = "v2"):
        if not (base_url and apikey and instancia and destinos):
            raise ValueError("Evolution API: defina EVOLUTION_API_URL, EVOLUTION_API_KEY, EVOLUTION_INSTANCE e WHATSAPP_TO.")
        self.base_url, self.apikey, self.instancia = base_url.rstrip("/"), apikey, instancia
        self.destinos, self.versao = destinos, versao

    def enviar(self, msg) -> None:
        url = f"{self.base_url}/message/sendText/{urllib.parse.quote(self.instancia)}"
        for destino in self.destinos:
            numero = _numero(destino)
            corpo = ({"number": numero, "text": msg.whatsapp} if self.versao == "v2"
                     else {"number": numero, "options": {"delay": 0}, "textMessage": {"text": msg.whatsapp}})
            _http(url, "POST", corpo, {"apikey": self.apikey})


class CallMeBot:
    nome = "whatsapp"
    URL = "https://api.callmebot.com/whatsapp.php"

    def __init__(self, destinos: list[str], apikey: str):
        if not (destinos and apikey):
            raise ValueError("CallMeBot: defina WHATSAPP_TO e CALLMEBOT_APIKEY.")
        self.destinos, self.apikey = destinos, apikey

    def enviar(self, msg) -> None:
        for destino in self.destinos:
            q = urllib.parse.urlencode({"phone": "+" + _numero(destino), "text": msg.whatsapp, "apikey": self.apikey})
            _http(f"{self.URL}?{q}")


class WebhookWhatsApp:
    nome = "whatsapp"

    def __init__(self, url: str, destinos: list[str], token: str = ""):
        if not url:
            raise ValueError("Webhook: defina WHATSAPP_WEBHOOK_URL.")
        self.url, self.destinos, self.token = url, destinos, token

    def enviar(self, msg) -> None:
        headers = {"Authorization": f"Bearer {self.token}"} if self.token else {}
        _http(self.url, "POST", {"to": [_numero(d) for d in self.destinos], "subject": msg.assunto,
                                 "text": msg.whatsapp}, headers)


class ConsoleWhatsApp:
    nome = "whatsapp"

    def enviar(self, msg) -> None:
        print(f"\n----- [WhatsApp simulado] -----\n{msg.whatsapp}\n-------------------------------\n")
