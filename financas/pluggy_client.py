"""Cliente mínimo da API Pluggy (https://api.pluggy.ai) usando apenas a biblioteca padrão.

Fluxo Meu Pluggy (uso pessoal, gratuito):
  1. Você conecta seus bancos em https://meu.pluggy.ai (Open Finance).
  2. No dashboard.pluggy.ai você cria uma aplicação e autoriza o conector "MeuPluggy",
     gerando um *item* para cada banco. Esses itemIds vão em PLUGGY_ITEM_IDS.
  3. Itens "proxy" do MeuPluggy não se atualizam sozinhos na sua aplicação: por isso
     `atualizar_item()` dispara um PATCH /items/{id} antes de ler os dados.
"""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date


class PluggyError(RuntimeError):
    pass


class PluggyClient:
    def __init__(self, client_id: str, client_secret: str, base_url: str = "https://api.pluggy.ai", timeout: int = 30):
        self.client_id = client_id
        self.client_secret = client_secret
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self._api_key: str | None = None
        self._api_key_ts = 0.0

    # ------------------------------------------------------------------ HTTP
    def _api_key_valida(self) -> str:
        # A apiKey da Pluggy vale 2h; renovamos com folga.
        if self._api_key and time.time() - self._api_key_ts < 90 * 60:
            return self._api_key
        data = self._request("POST", "/auth", body={"clientId": self.client_id, "clientSecret": self.client_secret}, auth=False)
        if "apiKey" not in data:
            raise PluggyError("Resposta de /auth sem apiKey — confira PLUGGY_CLIENT_ID/SECRET.")
        self._api_key, self._api_key_ts = data["apiKey"], time.time()
        return self._api_key

    def _request(self, method: str, path: str, params: dict | None = None, body: dict | None = None,
                 auth: bool = True, tentativas: int = 4) -> dict:
        url = self.base_url + path + ("?" + urllib.parse.urlencode(params) if params else "")
        payload = json.dumps(body).encode() if body is not None else None
        for t in range(tentativas):
            headers = {"Accept": "application/json", "Content-Type": "application/json"}
            if auth:
                headers["X-API-KEY"] = self._api_key_valida()
            req = urllib.request.Request(url, data=payload, headers=headers, method=method)
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                    texto = resp.read().decode("utf-8")
                    return json.loads(texto) if texto else {}
            except urllib.error.HTTPError as exc:
                detalhe = exc.read().decode("utf-8", errors="replace")[:400]
                if exc.code in (401, 403) and auth and t == 0:
                    self._api_key = None  # apiKey expirada: renova e tenta de novo
                    continue
                if exc.code in (429, 500, 502, 503, 504) and t < tentativas - 1:
                    time.sleep(2 ** t * 2)
                    continue
                raise PluggyError(f"{method} {path} -> HTTP {exc.code}: {detalhe}") from None
            except urllib.error.URLError as exc:
                if t < tentativas - 1:
                    time.sleep(2 ** t * 2)
                    continue
                raise PluggyError(f"{method} {path} -> falha de rede: {exc.reason}") from None
        raise PluggyError(f"{method} {path} -> esgotadas as tentativas")

    # ------------------------------------------------------------------ recursos
    def get_item(self, item_id: str) -> dict:
        return self._request("GET", f"/items/{item_id}")

    def atualizar_item(self, item_id: str, esperar_seg: int = 180) -> dict:
        """Dispara a atualização do item e espera terminar (status UPDATED / LOGIN_ERROR / OUTDATED)."""
        item = self._request("PATCH", f"/items/{item_id}", body={})
        inicio = time.time()
        while item.get("status") in ("UPDATING", "CREATING", None) and time.time() - inicio < esperar_seg:
            time.sleep(5)
            item = self.get_item(item_id)
        return item

    def list_accounts(self, item_id: str) -> list[dict]:
        return self._request("GET", "/accounts", {"itemId": item_id}).get("results", [])

    def list_transactions(self, account_id: str, desde: date, ate: date) -> list[dict]:
        resultados, pagina = [], 1
        while True:
            data = self._request("GET", "/transactions", {
                "accountId": account_id, "from": desde.isoformat(), "to": ate.isoformat(),
                "pageSize": 500, "page": pagina,
            })
            resultados.extend(data.get("results", []))
            if pagina >= (data.get("totalPages") or 1):
                return resultados
            pagina += 1

    def list_bills(self, account_id: str) -> list[dict]:
        """Faturas fechadas do cartão de crédito."""
        return self._request("GET", "/bills", {"accountId": account_id}).get("results", [])
