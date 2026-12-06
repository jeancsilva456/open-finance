-- Queries de consolidação e alerta (SQL padrão: rodam em PostgreSQL, MySQL e SQLite).
-- Substitua :competencia (ex.: '2026-12'), :hoje e :limite (hoje + 3 dias) pelos valores desejados.
-- O código Python usa exatamente estas consultas (financas/fluxo.py e financas/alertas.py).

-- 1) Fluxo da competência ------------------------------------------------------
-- total_entradas  = soma de COALESCE(NULLIF(valor_recebido,0), valor_previsto)
-- total_saidas    = faturas não pagas + dívidas não pagas
-- saldo_projetado = total_entradas - total_saidas
SELECT
    e.total_entradas,
    s_f.total_faturas + s_d.total_dividas                     AS total_saidas,
    e.total_entradas - (s_f.total_faturas + s_d.total_dividas) AS saldo_projetado,
    CASE WHEN e.total_entradas > 0
         THEN (s_f.total_faturas + s_d.total_dividas) / e.total_entradas END AS comprometimento
FROM
    (SELECT COALESCE(SUM(COALESCE(NULLIF(valor_recebido, 0), valor_previsto)), 0) AS total_entradas
       FROM recebimentos WHERE competencia = :competencia) e,
    (SELECT COALESCE(SUM(valor_total), 0) AS total_faturas
       FROM faturas_cartao WHERE competencia = :competencia AND status <> 'paga') s_f,
    (SELECT COALESCE(SUM(valor), 0) AS total_dividas
       FROM dividas_compromissos WHERE competencia = :competencia AND status <> 'pago') s_d;

-- Variante "somente recebidos" (FLUXO_ENTRADAS=recebidos)
SELECT COALESCE(SUM(valor_recebido), 0) AS total_entradas
  FROM recebimentos
 WHERE competencia = :competencia AND status = 'recebido';

-- 2) Gatilho DEFICIT / LIMITE_85 -------------------------------------------------
-- DEFICIT   : total_saidas >  total_entradas
-- LIMITE_85 : total_saidas >= 0.85 * total_entradas (e não é déficit)
-- (use o resultado da query 1)

-- 3) Sugestões em caso de déficit: dívidas por juros (maior primeiro) -------------
SELECT id, descricao, credor, valor, data_vencimento, taxa_juros_mensal
  FROM dividas_compromissos
 WHERE competencia = :competencia AND status <> 'pago'
 ORDER BY COALESCE(taxa_juros_mensal, 0) DESC, valor DESC;

-- 3b) Maiores gastos variáveis por categoria na fatura da competência
SELECT t.categoria, SUM(t.valor) AS total
  FROM transacoes_cartao t
  JOIN faturas_cartao f ON f.id = t.fatura_id
 WHERE f.competencia = :competencia AND t.valor > 0
 GROUP BY t.categoria
 ORDER BY total DESC
 LIMIT 5;

-- 3c) Maiores estabelecimentos
SELECT t.estabelecimento, SUM(t.valor) AS total, COUNT(*) AS qtd
  FROM transacoes_cartao t
  JOIN faturas_cartao f ON f.id = t.fatura_id
 WHERE f.competencia = :competencia AND t.valor > 0
 GROUP BY t.estabelecimento
 ORDER BY total DESC
 LIMIT 5;

-- 4) Vencimentos próximos (D-3) --------------------------------------------------
SELECT 'divida' AS tipo, id, competencia, descricao, valor, data_vencimento
  FROM dividas_compromissos
 WHERE status = 'pendente' AND data_vencimento BETWEEN :hoje AND :limite
UNION ALL
SELECT 'fatura' AS tipo, f.id, f.competencia, c.instituicao, f.valor_total, f.data_vencimento
  FROM faturas_cartao f
  JOIN contas_conectadas c ON c.id = f.conta_id
 WHERE f.status IN ('aberta', 'fechada') AND f.data_vencimento BETWEEN :hoje AND :limite
ORDER BY data_vencimento;

-- 5) Saldo disponível em conta corrente -----------------------------------------
SELECT COALESCE(SUM(saldo), 0) AS saldo_disponivel
  FROM contas_conectadas
 WHERE tipo = 'CHECKING' AND saldo IS NOT NULL;

-- 6) Atualização de status (rodada diariamente pela rotina) --------------------
UPDATE dividas_compromissos SET status = 'atrasado'
 WHERE status = 'pendente' AND data_vencimento < :hoje;
UPDATE recebimentos SET status = 'atrasado'
 WHERE status = 'previsto' AND data_prevista < :hoje;
UPDATE faturas_cartao SET status = 'atrasada'
 WHERE status IN ('aberta', 'fechada') AND data_vencimento < :hoje;

-- 7) Deduplicação: um alerta já foi enviado? ------------------------------------
SELECT 1 FROM historico_alertas WHERE chave_dedup = :chave;
