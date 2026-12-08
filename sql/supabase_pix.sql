-- Migração "pix_pagamento" (Supabase): campos de Pix e limpeza do histórico de alertas.
alter table public.dividas_compromissos add column if not exists pix_chave text, add column if not exists pix_codigo text;
alter table public.faturas_cartao add column if not exists pix_codigo text;

-- o histórico não aparece mais no app: remove testes e lembretes; o resto fica só como controle interno de repetição
delete from public.historico_alertas where tipo_alerta in ('TESTE','COBRANCA');

CREATE OR REPLACE FUNCTION public.rotina_diaria()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  comp text := to_char(hoje, 'YYYY-MM');
  comp_ant text := to_char(hoje - interval '1 month', 'YYYY-MM');
  n1 int; n2 int; n3 int; n4 int; r1 int; r2 int; h int;
begin
  update dividas_compromissos set status = 'atrasado' where status = 'pendente' and data_vencimento < hoje;
  get diagnostics n1 = row_count;
  update recebimentos set status = 'atrasado' where status = 'previsto' and data_prevista < hoje;
  get diagnostics n2 = row_count;
  update faturas_cartao set status = 'fechada' where status = 'aberta' and data_fechamento < hoje;
  get diagnostics n3 = row_count;
  update faturas_cartao set status = 'atrasada' where status in ('aberta','fechada') and data_vencimento < hoje;
  get diagnostics n4 = row_count;

  insert into recebimentos (competencia, descricao, categoria, origem, valor_previsto, valor_recebido,
                            data_prevista, recorrente, status)
  select comp, r.descricao, r.categoria, 'manual', r.valor_previsto, 0,
         (r.data_prevista + interval '1 month')::date, true, 'previsto'
    from recebimentos r
   where r.competencia = comp_ant and r.recorrente
     and not exists (select 1 from recebimentos x where x.competencia = comp and x.descricao = r.descricao);
  get diagnostics r1 = row_count;

  -- a chave Pix fixa acompanha a conta recorrente; o código copia e cola é de cada mês
  insert into dividas_compromissos (competencia, descricao, categoria, credor, valor, data_vencimento,
                                    taxa_juros_mensal, forma_pagamento, status, recorrente, pix_chave)
  select comp, d.descricao, d.categoria, d.credor, d.valor, (d.data_vencimento + interval '1 month')::date,
         d.taxa_juros_mensal, d.forma_pagamento, 'pendente', true, d.pix_chave
    from dividas_compromissos d
   where d.competencia = comp_ant and d.recorrente
     and not exists (select 1 from dividas_compromissos x where x.competencia = comp and x.descricao = d.descricao);
  get diagnostics r2 = row_count;

  delete from historico_alertas where enviado_em < now() - interval '120 days' or tipo_alerta in ('TESTE','COBRANCA');
  get diagnostics h = row_count;

  return jsonb_build_object('dividas_atrasadas', n1, 'recebimentos_atrasados', n2, 'faturas_fechadas', n3,
                            'faturas_atrasadas', n4, 'recebimentos_recorrentes', r1, 'dividas_recorrentes', r2,
                            'historico_limpo', h);
end $function$;
