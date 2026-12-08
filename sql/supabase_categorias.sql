-- Tradução automática das categorias da Pluggy (aplicada no Supabase).
-- Para adicionar/alterar: insert into public.categorias_traducao values ('nome em ingles minusculo','Categoria') on conflict (origem) do update set destino = excluded.destino;
-- Ver migration "traducao_categorias" no projeto: tabela categorias_traducao + trigger trg_traduz_categoria em transacoes_cartao.

-- Migration "cartoes_manuais_e_correcoes" (aplicada no Supabase):
--  * contas_conectadas: dia_fechamento, dia_vencimento, manual
--  * trigger trg_total_fatura: total das faturas sem bill do banco = soma das compras
--  * políticas RLS para o app criar/excluir cartões e compras manuais (pluggy_*_id com prefixo 'manual-')
--  * correção: remove linhas "TOTAL DA FATURA ANTERIOR", ajusta vencimentos e marca faturas antigas como pagas

-- Migration "ajustes_manuais_valores": faturas_cartao.valor_manual e transacoes_cartao.{valor,categoria,estabelecimento}_manual
-- com triggers que fazem o ajuste do usuário prevalecer sobre o que a sincronização gravar.

-- Migrations "alertas_push", "enviar_ntfy_pelo_banco", "status_ntfy": canal ntfy em config_interna,
-- envio das notificações pelo banco (pg_net) para não esbarrar na cota compartilhada do ntfy.sh.
