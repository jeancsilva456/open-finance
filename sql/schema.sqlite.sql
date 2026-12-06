-- Schema SQLite (também serve para Turso/libSQL).
-- Valores monetários em NUMERIC(14,2); datas em DATE (texto ISO 'YYYY-MM-DD' no SQLite).
-- Taxa de juros em % ao mês (ex.: 2.5 = 2,5% a.m.).

CREATE TABLE IF NOT EXISTS contas_conectadas (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    pluggy_item_id       VARCHAR(64)  NOT NULL,
    pluggy_account_id    VARCHAR(64)  NOT NULL UNIQUE,
    instituicao          VARCHAR(120),
    nome                 VARCHAR(160),
    tipo                 VARCHAR(20)  NOT NULL CHECK (tipo IN ('CHECKING', 'CREDIT_CARD')),
    saldo                NUMERIC(14,2),
    limite_total         NUMERIC(14,2),
    limite_disponivel    NUMERIC(14,2),
    pagamento_minimo     NUMERIC(14,2),
    ultima_sincronizacao TIMESTAMP
);

CREATE TABLE IF NOT EXISTS recebimentos (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    competencia    CHAR(7)       NOT NULL,
    descricao      VARCHAR(200)  NOT NULL,
    categoria      VARCHAR(60),
    origem         VARCHAR(10)   NOT NULL DEFAULT 'manual' CHECK (origem IN ('manual', 'pluggy')),
    valor_previsto NUMERIC(14,2) NOT NULL DEFAULT 0,
    valor_recebido NUMERIC(14,2) DEFAULT 0,
    data_prevista  DATE,
    data_efetiva   DATE,
    recorrente     BOOLEAN       NOT NULL DEFAULT FALSE,
    status         VARCHAR(10)   NOT NULL DEFAULT 'previsto' CHECK (status IN ('previsto', 'recebido', 'atrasado')),
    pluggy_tx_id   VARCHAR(64)   UNIQUE
);

CREATE TABLE IF NOT EXISTS faturas_cartao (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    conta_id        INTEGER       NOT NULL REFERENCES contas_conectadas(id),
    pluggy_bill_id  VARCHAR(64)   UNIQUE,
    competencia     CHAR(7)       NOT NULL,
    data_fechamento DATE,
    data_vencimento DATE,
    valor_total     NUMERIC(14,2) NOT NULL DEFAULT 0,
    status          VARCHAR(10)   NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'fechada', 'paga', 'atrasada')),
    UNIQUE (conta_id, competencia)
);

CREATE TABLE IF NOT EXISTS transacoes_cartao (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    fatura_id       INTEGER       NOT NULL REFERENCES faturas_cartao(id),
    pluggy_tx_id    VARCHAR(64)   NOT NULL UNIQUE,
    data_compra     DATE,
    estabelecimento VARCHAR(200),
    categoria       VARCHAR(60),
    valor           NUMERIC(14,2) NOT NULL,
    parcela_atual   INTEGER,
    total_parcelas  INTEGER
);

CREATE TABLE IF NOT EXISTS dividas_compromissos (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    competencia       CHAR(7)       NOT NULL,
    descricao         VARCHAR(200)  NOT NULL,
    categoria         VARCHAR(60),
    credor            VARCHAR(120),
    valor             NUMERIC(14,2) NOT NULL,
    data_vencimento   DATE          NOT NULL,
    parcela_atual     INTEGER,
    total_parcelas    INTEGER,
    taxa_juros_mensal NUMERIC(7,4)  DEFAULT 0,
    forma_pagamento   VARCHAR(40),
    status            VARCHAR(10)   NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'pago', 'atrasado')),
    recorrente        BOOLEAN       NOT NULL DEFAULT FALSE,
    grupo_id          VARCHAR(36),
    data_pagamento    DATE
);

CREATE TABLE IF NOT EXISTS historico_alertas (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    competencia CHAR(7)      NOT NULL,
    tipo_alerta VARCHAR(20)  NOT NULL CHECK (tipo_alerta IN ('DEFICIT', 'LIMITE_85', 'VENCIMENTO_PROXIMO')),
    chave_dedup VARCHAR(120) NOT NULL UNIQUE,
    enviado_em  TIMESTAMP    NOT NULL,
    canais      VARCHAR(60)
);

CREATE INDEX IF NOT EXISTS idx_receb_comp   ON recebimentos (competencia);
CREATE INDEX IF NOT EXISTS idx_fatura_comp  ON faturas_cartao (competencia);
CREATE INDEX IF NOT EXISTS idx_fatura_venc  ON faturas_cartao (data_vencimento);
CREATE INDEX IF NOT EXISTS idx_tx_fatura    ON transacoes_cartao (fatura_id);
CREATE INDEX IF NOT EXISTS idx_divida_comp  ON dividas_compromissos (competencia);
CREATE INDEX IF NOT EXISTS idx_divida_venc  ON dividas_compromissos (data_vencimento);
