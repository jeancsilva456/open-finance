-- Classificação dos débitos da conta (roda no fim de cada sincronização). Só mexe nas linhas novas (natureza = 'nova').
alter table public.transacoes_conta add column if not exists fatura_id bigint references public.faturas_cartao(id) on delete set null;

create or replace function public.norm_txt(t text) returns text language sql immutable as $$
  select lower(translate(coalesce(t, ''), 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç', 'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc'))
$$;

create or replace function public.classificar_transacoes_conta() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r record; v_fat bigint; v_fat_st text; v_div bigint; v_div_st text;
  n_fat int := 0; n_div int := 0; n_baixa int := 0; n_fat_paga int := 0; n_transf int;
  comuns text[] := array['conta','contas','pagamento','parcela','fatura','cartao','banco','boleto','mensal','servico','servicos',
    'financiamento','emprestimo','imposto','impostos','taxa','taxas','outros','compra','debito','credito','transferencia','enviado','recebido'];
begin
  update transacoes_conta set natureza = case
      when tipo = 'CREDIT' then 'entrada'
      when norm_txt(categoria_pluggy) = 'credit card payment'
        or norm_txt(descricao) ~ '(fatura|cartao de credito|pag(to|amento)? cartao|pgto cart)' then 'fatura'
      when norm_txt(categoria_pluggy) ~ '^(investments?|fixed income|mutual funds|variable income|savings)'
        or norm_txt(descricao) ~ '(dinheiro reservado|aplicacao|aplic |resgate|cdb|rdb|tesouro|poupanca|invest|caixinha|cofrinho|porquinho)' then 'investimento'
      when norm_txt(categoria_pluggy) like 'same person transfer%' or norm_txt(categoria_pluggy) = 'transfer - same ownership'
        or norm_txt(descricao) ~ 'dinheiro retirado' then 'transferencia'
      else 'avaliar' end
   where natureza = 'nova';

  for r in select * from transacoes_conta where natureza = 'avaliar' order by data, id loop
    -- 1) fatura de cartão paga por Pix/boleto: mesmo valor, até 15 dias antes / 5 depois do vencimento
    select f.id, f.status into v_fat, v_fat_st from faturas_cartao f
     where abs(f.valor_total - r.valor) <= 0.05 and r.data between f.data_vencimento - 15 and f.data_vencimento + 5
       and not exists (select 1 from transacoes_conta x where x.fatura_id = f.id)
     order by abs(f.data_vencimento - r.data) limit 1;
    if v_fat is not null then
      update transacoes_conta set natureza = 'fatura', fatura_id = v_fat where id = r.id;
      n_fat := n_fat + 1;
      if v_fat_st <> 'paga' then update faturas_cartao set status = 'paga' where id = v_fat; n_fat_paga := n_fat_paga + 1; end if;
      continue;
    end if;
    -- 2) conta lançada: mesmo valor, ou mesmo nome (ex.: "Vitta", "Andresa") com valor entre metade e o dobro
    select d.id, d.status into v_div, v_div_st from dividas_compromissos d
     where r.data between d.data_vencimento - 10 and d.data_vencimento + 5
       and not exists (select 1 from transacoes_conta x where x.divida_id = d.id)
       and (abs(d.valor - r.valor) <= 0.05
         or (d.valor > 0 and r.valor / d.valor between 0.5 and 2 and exists (
              select 1 from regexp_split_to_table(norm_txt(d.descricao || ' ' || coalesce(d.credor, '')), '[^a-z0-9]+') w
               where length(w) >= 4 and not (w = any(comuns)) and position(w in norm_txt(r.descricao)) > 0)))
     order by abs(d.valor - r.valor) limit 1;
    if v_div is not null then
      update transacoes_conta set natureza = 'divida', divida_id = v_div where id = r.id;
      n_div := n_div + 1;
      if v_div_st <> 'pago' then
        update dividas_compromissos set status = 'pago', data_pagamento = r.data, forma_pagamento = 'conta (automático)' where id = v_div;
        n_baixa := n_baixa + 1;
      end if;
      continue;
    end if;
    update transacoes_conta set natureza = 'gasto' where id = r.id;
  end loop;

  n_transf := marcar_transferencias();
  return jsonb_build_object('faturas', n_fat, 'faturas_pagas', n_fat_paga, 'dividas', n_div, 'dividas_baixadas', n_baixa, 'transferencias', n_transf);
end $$;
revoke all on function public.classificar_transacoes_conta() from public, anon, authenticated;
