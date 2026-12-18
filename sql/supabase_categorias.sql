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

-- (Removido em 12/2026: o canal ntfy foi substituído pelo Pushover; enviar_ntfy e status_ntfy não existem mais.)

-- Migrations "estimar_fechamento_cartoes" (+ peso_recente, desempate): contas_conectadas.fech_gap/fech_gap_min/fech_gap_max/
-- fech_conf/fech_amostras/fech_erros e função estimar_fechamento_cartoes(), que deduz o fechamento de cada cartão do
-- Open Finance pelas compras à vista (a Pluggy não informa). Cron "fechamento-cartoes" às 08h20 (depois da sincronização).
-- Melhor dia de compra = dia seguinte ao fechamento. dia_fechamento informado pelo usuário tem prioridade.

-- Migration "faturas_data_pagamento_saldo_agora": faturas_cartao.data_pagamento e forma_pagamento (preenchidas ao marcar
-- como paga no app ou pela classificação automática do extrato). O "Saldo agora" do app soma ao saldo do banco o que foi
-- recebido/pago depois do último dia lido do extrato; pagamentos no cartão ou entre contas próprias não mudam o saldo.

-- Migrations "contas_fora_do_saldo", "v_gastos_parcela_no_mes" e "reclassificar_conta_e_gastos_consumo":
-- contas_conectadas.fora_do_saldo; v_gastos conta cada parcela do cartão no mês em que cai, pelo valor da parcela,
-- e deixa de fora pagamento de dívida, contas/boletos e impostos (já estão em Contas). Cópia de segurança em
-- privado.snap_status_20261218. planejamento.saldo_real guarda o saldo informado pelo usuário (valor, data, itens já incluídos).
