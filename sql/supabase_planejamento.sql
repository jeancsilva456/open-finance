-- Migração "planejamento" (Supabase): preferências do planejamento e gastos por categoria.

-- Preferências editadas pelo app (reserva de emergência, metas)
create table if not exists public.planejamento (
  chave text primary key,
  valor jsonb not null,
  atualizado_em timestamptz not null default now()
);
alter table public.planejamento enable row level security;
drop policy if exists app_tudo on public.planejamento;
create policy app_tudo on public.planejamento for all to authenticated
  using (privado.app_autorizado()) with check (privado.app_autorizado());
grant select, insert, update, delete on public.planejamento to authenticated;

-- Gastos do cartão por competência e categoria (respeita o RLS das tabelas de origem)
create or replace view public.v_gastos_categoria with (security_invoker = true) as
select f.competencia, coalesce(nullif(trim(t.categoria), ''), 'Outros') as categoria,
       round(sum(t.valor), 2) as total, count(*)::int as n
  from public.transacoes_cartao t
  join public.faturas_cartao f on f.id = t.fatura_id
 where t.valor > 0
 group by 1, 2;
grant select on public.v_gastos_categoria to authenticated;
