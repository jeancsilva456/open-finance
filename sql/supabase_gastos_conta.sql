-- Gastos da conta corrente (débito, Pix, boletos) vindos do Open Finance + visão única de gastos do mês
create table if not exists public.transacoes_conta (
  id               bigserial primary key,
  pluggy_tx_id     text unique not null,
  conta_id         bigint not null references public.contas_conectadas(id) on delete cascade,
  data             date not null,
  descricao        text,
  categoria        text,             -- categoria do app (mapeada da Pluggy / palavras-chave)
  categoria_pluggy text,
  categoria_manual text,
  valor            numeric(14,2) not null,  -- sempre positivo
  tipo             text not null,    -- DEBIT | CREDIT
  natureza         text not null default 'gasto', -- gasto | fatura | transferencia | investimento | divida | entrada
  ignorar          boolean not null default false, -- usuário marcou "não é gasto"
  divida_id        bigint references public.dividas_compromissos(id) on delete set null,
  criado_em        timestamptz not null default now()
);
create index if not exists transacoes_conta_data on public.transacoes_conta (data);
alter table public.transacoes_conta enable row level security;
drop policy if exists app_tudo on public.transacoes_conta;
create policy app_tudo on public.transacoes_conta for all to authenticated
  using (privado.app_autorizado()) with check (privado.app_autorizado());

-- Gastos do mês pela data da compra: cartão (à vista e parceladas pelo total, na 1ª parcela) + débitos da conta que são gasto
create or replace view public.v_gastos with (security_invoker = true) as
select 'cartao'::text as origem, t.id, t.data_compra as data,
       coalesce(t.estabelecimento_manual, t.estabelecimento)::text as descricao,
       coalesce(nullif(trim(coalesce(t.categoria_manual, t.categoria)), ''), 'Outros')::text as categoria,
       round(coalesce(t.valor_manual, t.valor) * greatest(coalesce(t.total_parcelas, 1), 1), 2) as valor,
       f.conta_id, coalesce(t.total_parcelas, 1) as parcelas
  from public.transacoes_cartao t join public.faturas_cartao f on f.id = t.fatura_id
 where t.data_compra is not null and coalesce(t.parcela_atual, 1) <= 1
union all
select 'conta', c.id, c.data, c.descricao,
       coalesce(nullif(trim(coalesce(c.categoria_manual, c.categoria)), ''), 'Outros'), c.valor, c.conta_id, 1
  from public.transacoes_conta c
 where c.tipo = 'DEBIT' and c.natureza = 'gasto' and not c.ignorar;

-- Débito numa conta + crédito do mesmo valor em outra conta sua (até 1 dia depois) = transferência entre contas próprias
create or replace function public.marcar_transferencias() returns integer
language sql security definer set search_path = public as $$
  with m as (
    update transacoes_conta d set natureza = 'transferencia'
     where d.tipo = 'DEBIT' and d.natureza = 'gasto' and d.data >= current_date - 90
       and exists (select 1 from transacoes_conta c where c.tipo = 'CREDIT' and c.conta_id <> d.conta_id
                    and c.valor = d.valor and c.data between d.data and d.data + 1)
    returning 1)
  select count(*)::int from m;
$$;
revoke all on function public.marcar_transferencias() from public, anon, authenticated;
