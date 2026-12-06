"""Categorização: usa a categoria da Pluggy (traduzida) e, na falta dela, palavras-chave configuráveis."""
from __future__ import annotations

import json
import unicodedata
from pathlib import Path


def normalizar(texto: str | None) -> str:
    sem_acento = unicodedata.normalize("NFKD", texto or "").encode("ascii", "ignore").decode()
    return " ".join(sem_acento.lower().split())


class Categorizador:
    def __init__(self, caminho: Path | str | None = None, config: dict | None = None):
        if config is None:
            config = json.loads(Path(caminho).read_text(encoding="utf-8")) if caminho and Path(caminho).is_file() else {}
        self.padrao = config.get("categoria_padrao", "Outros")
        self.mapa_pluggy = {normalizar(k): v for k, v in config.get("mapa_pluggy", {}).items()}
        # Ordem importa: a primeira categoria com palavra encontrada vence.
        self.palavras = [(cat, [normalizar(p) for p in ps]) for cat, ps in config.get("palavras_chave", {}).items()]

    def por_palavra_chave(self, descricao: str | None) -> str | None:
        d = f" {normalizar(descricao)} "
        for categoria, palavras in self.palavras:
            if any(p in d for p in palavras):
                return categoria
        return None

    def categorizar(self, descricao: str | None, categoria_pluggy: str | None = None) -> str:
        if categoria_pluggy:
            return self.mapa_pluggy.get(normalizar(categoria_pluggy), categoria_pluggy)
        return self.por_palavra_chave(descricao) or self.padrao
