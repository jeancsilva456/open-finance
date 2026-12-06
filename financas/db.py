"""Camada de banco de dados com uma API mínima e portátil (SQLite, PostgreSQL, MySQL).

- SQL escrito com placeholders '?' e convertido para '%s' em PostgreSQL/MySQL.
- Upsert feito em Python (SELECT + UPDATE/INSERT) para funcionar igual nas três engines.
- SQLite usa só a biblioteca padrão; PostgreSQL exige `psycopg`, MySQL exige `pymysql`.
"""
from __future__ import annotations

import sqlite3
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from urllib.parse import unquote, urlparse

from .config import ROOT

# Adaptadores explícitos para o SQLite (os padrões do Python estão depreciados).
sqlite3.register_adapter(date, lambda d: d.isoformat())
sqlite3.register_adapter(datetime, lambda d: d.isoformat(sep=" "))
sqlite3.register_adapter(Decimal, lambda d: str(d))


class Database:
    def __init__(self, url: str):
        self.url = url
        if url.startswith("sqlite"):
            self.dialect = "sqlite"
            caminho = url.split("sqlite:///", 1)[1] if "sqlite:///" in url else ":memory:"
            if caminho != ":memory:":
                p = Path(caminho)
                if not p.is_absolute():
                    p = ROOT / p
                p.parent.mkdir(parents=True, exist_ok=True)
                caminho = str(p)
            self.conn = sqlite3.connect(caminho)
            self.conn.row_factory = sqlite3.Row
            self.conn.execute("PRAGMA foreign_keys = ON")
        elif url.startswith(("postgres://", "postgresql://")):
            self.dialect = "postgres"
            try:
                import psycopg
                from psycopg.rows import dict_row
            except ImportError as exc:
                raise RuntimeError("Para PostgreSQL instale: pip install 'psycopg[binary]'") from exc
            self.conn = psycopg.connect(url, row_factory=dict_row)
        elif url.startswith("mysql"):
            self.dialect = "mysql"
            try:
                import pymysql
                import pymysql.cursors
            except ImportError as exc:
                raise RuntimeError("Para MySQL instale: pip install pymysql") from exc
            u = urlparse(url)
            self.conn = pymysql.connect(
                host=u.hostname,
                port=u.port or 3306,
                user=unquote(u.username or ""),
                password=unquote(u.password or ""),
                database=u.path.lstrip("/"),
                cursorclass=pymysql.cursors.DictCursor,
                charset="utf8mb4",
                autocommit=False,
            )
        else:
            raise ValueError(f"DATABASE_URL não suportada: {url}")

    # ------------------------------------------------------------------ básico
    def _sql(self, sql: str) -> str:
        if self.dialect == "sqlite":
            return sql
        return sql.replace("%", "%%").replace("?", "%s")

    def execute(self, sql: str, params=()):
        cur = self.conn.cursor()
        cur.execute(self._sql(sql), tuple(params))
        return cur

    def fetchall(self, sql: str, params=()) -> list[dict]:
        return [dict(r) for r in self.execute(sql, params).fetchall()]

    def fetchone(self, sql: str, params=()) -> dict | None:
        row = self.execute(sql, params).fetchone()
        return dict(row) if row else None

    def scalar(self, sql: str, params=()):
        row = self.execute(sql, params).fetchone()
        if row is None:
            return None
        return list(dict(row).values())[0] if not isinstance(row, tuple) else row[0]

    def commit(self) -> None:
        self.conn.commit()

    def rollback(self) -> None:
        self.conn.rollback()

    def close(self) -> None:
        self.conn.close()

    # ------------------------------------------------------------------ CRUD
    def insert(self, tabela: str, dados: dict) -> int:
        cols = list(dados)
        sql = f"INSERT INTO {tabela} ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})"
        if self.dialect == "postgres":
            return self.execute(sql + " RETURNING id", list(dados.values())).fetchone()["id"]
        return self.execute(sql, list(dados.values())).lastrowid

    def update(self, tabela: str, id_: int, dados: dict) -> None:
        if not dados:
            return
        sets = ", ".join(f"{c} = ?" for c in dados)
        self.execute(f"UPDATE {tabela} SET {sets} WHERE id = ?", [*dados.values(), id_])

    def upsert(self, tabela: str, chave: dict, dados: dict, preservar: set[str] = frozenset()):
        """Insere ou atualiza pela chave natural. Retorna (id, criado, linha_anterior)."""
        where = " AND ".join(f"{c} = ?" for c in chave)
        atual = self.fetchone(f"SELECT * FROM {tabela} WHERE {where}", list(chave.values()))
        if atual:
            self.update(tabela, atual["id"], {k: v for k, v in dados.items() if k not in preservar})
            return atual["id"], False, atual
        return self.insert(tabela, {**chave, **dados}), True, None

    # ------------------------------------------------------------------ schema
    def init_schema(self) -> None:
        arquivo = ROOT / "sql" / f"schema.{self.dialect}.sql"
        texto = "\n".join(
            linha for linha in arquivo.read_text(encoding="utf-8").splitlines() if not linha.strip().startswith("--")
        )
        for stmt in texto.split(";"):
            if stmt.strip():
                self.execute(stmt)
        self.commit()
        self._migrar()

    # Colunas adicionadas depois da versão 1.0 (bancos já existentes recebem via ALTER TABLE).
    MIGRACOES = [
        ("contas_conectadas", "limite_total", "NUMERIC(14,2)"),
        ("contas_conectadas", "limite_disponivel", "NUMERIC(14,2)"),
        ("contas_conectadas", "pagamento_minimo", "NUMERIC(14,2)"),
    ]

    def _migrar(self) -> None:
        for tabela, coluna, tipo in self.MIGRACOES:
            try:
                self.execute(f"SELECT {coluna} FROM {tabela} LIMIT 1").fetchall()
            except Exception:
                self.rollback()
                tipo_sql = tipo.replace("NUMERIC", "DECIMAL") if self.dialect == "mysql" else tipo
                self.execute(f"ALTER TABLE {tabela} ADD COLUMN {coluna} {tipo_sql}")
                self.commit()


def conectar(url: str, criar_schema: bool = True) -> Database:
    db = Database(url)
    if criar_schema:
        db.init_schema()
    return db
