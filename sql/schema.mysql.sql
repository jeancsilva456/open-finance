-- Schema MySQL 8.0.16+ / MariaDB 10.4+ (CHECK constraints exigem essas versões).
-- Índices declarados dentro do CREATE TABLE porque o MySQL não aceita CREATE INDEX IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS contas_conectadas (
    id                   BIGINT AUTO_INCREMENT PRIMARY KEY,
    pluggy_item_id       VARCHAR(64)  NOT NULL,
    pluggy_account_id    VARCHAR(64)  NOT NULL UNIQUE,
    instituicao          VARCHAR(120),
    nome                 VARCHAR(160),
    tipo                 VARCHAR(20)  NOT NULL CHECK (tipo IN ('CHECKING', 'CREDIT_CARD')),
    saldo                DECIMAL(14,2),
    limite_total         DECIMAL(14,2),
    limite_disponivel    DECIMAL(14,2),
    pagamento_minimo     DECIMAL(14,2),
    ultima_sincronizacao DATETIME
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS recebimentos (
    id             BIGINT AUTO_INCREMENT PRIMARY KEY,
    competencia    CHAR(7)       NOT NULL,
    descricao      VARCHAR(200)  NOT NULL,
    categoria      VARCHAR(60),
    origem         VARCHAR(10)   NOT NULL DEFAULT 'manual' CHECK (origem IN ('manual', 'pluggy')),
    valor_previsto DECIMAL(14,2) NOT NULL DEFAULT 0,
    valor_recebido DECIMAL(14,2) DEFAULT 0,
    data_prevista  DATE,
    data_efetiva   DATE,
    recorrente     BOOLEAN       NOT NULL DEFAULT FALSE,
    status         VARCHAR(10)   NOT NULL DEFAULT 'previsto' CHECK (status IN ('previsto', 'recebido', 'atrasado')),
    pluggy_tx_id   VARCHAR(64)   UNIQUE,
    INDEX idx_receb_comp (competencia)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS faturas_cartao (
    id              BIGINT AUTO_INCREMENT PRIMARY KEY,
    conta_id        BIGINT        NOT NULL,
    pluggy_bill_id  VARCHAR(64)   UNIQUE,
    competencia     CHAR(7)       NOT NULL,
    data_fechamento DATE,
    data_vencimento DATE,
    valor_total     DECIMAL(14,2) NOT NULL DEFAULT 0,
    status          VARCHAR(10)   NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'fechada', 'paga', 'atrasada')),
    UNIQUE KEY uq_fatura_conta_comp (conta_id, competencia),
    INDEX idx_fatura_comp (competencia),
    INDEX idx_fatura_venc (data_vencimento),
    CONSTRAINT fk_fatura_conta FOREIGN KEY (conta_id) REFERENCES contas_conectadas(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS transacoes_cartao (
    id              BIGINT AUTO_INCREMENT PRIMARY KEY,
    fatura_id       BIGINT        NOT NULL,
    pluggy_tx_id    VARCHAR(64)   NOT NULL UNIQUE,
    data_compra     DATE,
    estabelecimento VARCHAR(200),
    categoria       VARCHAR(60),
    valor           DECIMAL(14,2) NOT NULL,
    parcela_atual   INT,
    total_parcelas  INT,
    INDEX idx_tx_fatura (fatura_id),
    CONSTRAINT fk_tx_fatura FOREIGN KEY (fatura_id) REFERENCES faturas_cartao(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dividas_compromissos (
    id                BIGINT AUTO_INCREMENT PRIMARY KEY,
    competencia       CHAR(7)       NOT NULL,
    descricao         VARCHAR(200)  NOT NULL,
    categoria         VARCHAR(60),
    credor            VARCHAR(120),
    valor             DECIMAL(14,2) NOT NULL,
    data_vencimento   DATE          NOT NULL,
    parcela_atual     INT,
    total_parcelas    INT,
    taxa_juros_mensal DECIMAL(7,4)  DEFAULT 0,
    forma_pagamento   VARCHAR(40),
    status            VARCHAR(10)   NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'pago', 'atrasado')),
    recorrente        BOOLEAN       NOT NULL DEFAULT FALSE,
    grupo_id          VARCHAR(36),
    data_pagamento    DATE,
    INDEX idx_divida_comp (competencia),
    INDEX idx_divida_venc (data_vencimento)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS historico_alertas (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    competencia CHAR(7)      NOT NULL,
    tipo_alerta VARCHAR(20)  NOT NULL CHECK (tipo_alerta IN ('DEFICIT', 'LIMITE_85', 'VENCIMENTO_PROXIMO')),
    chave_dedup VARCHAR(120) NOT NULL UNIQUE,
    enviado_em  DATETIME     NOT NULL,
    canais      VARCHAR(60)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
