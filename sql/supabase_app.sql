-- =====================================================================
-- Segurança para o app Android no Supabase  (rode no SQL Editor, depois de criar as tabelas)
--
-- * Liga Row Level Security (RLS) em todas as tabelas: sem login, a API não devolve nada.
-- * Só e-mails cadastrados em app_usuarios conseguem ler/gravar pelo app.
-- * O sistema Python (sync/alertas) conecta como usuário "postgres" e não é afetado pelo RLS.
--
-- ANTES DE RODAR: troque 'voce@email.com' pelo e-mail que você vai usar para entrar no app.
-- =====================================================================

create table if not exists public.app_usuarios (email text primary key);
insert into public.app_usuarios (email) values ('voce@email.com') on conflict do nothing;

create schema if not exists privado;
revoke all on schema privado from public, anon;
grant usage on schema privado to authenticated;

create or replace function privado.app_autorizado() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_usuarios where lower(email) = lower(auth.jwt() ->> 'email'));
$$;
revoke execute on function privado.app_autorizado() from public, anon;
grant execute on function privado.app_autorizado() to authenticated;

-- RLS em tudo (app_usuarios fica sem política = inacessível pela API)
alter table public.app_usuarios          enable row level security;
alter table public.contas_conectadas     enable row level security;
alter table public.recebimentos          enable row level security;
alter table public.faturas_cartao        enable row level security;
alter table public.transacoes_cartao     enable row level security;
alter table public.dividas_compromissos  enable row level security;
alter table public.historico_alertas     enable row level security;

-- Privilégios: anônimo não acessa nada; autenticado passa pelas políticas abaixo
revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Leitura
drop policy if exists app_le on public.contas_conectadas;
create policy app_le on public.contas_conectadas for select to authenticated using (privado.app_autorizado());
drop policy if exists app_le on public.faturas_cartao;
create policy app_le on public.faturas_cartao for select to authenticated using (privado.app_autorizado());
drop policy if exists app_le on public.transacoes_cartao;
create policy app_le on public.transacoes_cartao for select to authenticated using (privado.app_autorizado());
drop policy if exists app_le on public.historico_alertas;
create policy app_le on public.historico_alertas for select to authenticated using (privado.app_autorizado());

-- Limite manual do cartão e baixa de fatura pelo app
drop policy if exists app_atualiza on public.contas_conectadas;
create policy app_atualiza on public.contas_conectadas for update to authenticated
  using (privado.app_autorizado()) with check (privado.app_autorizado());
drop policy if exists app_atualiza on public.faturas_cartao;
create policy app_atualiza on public.faturas_cartao for update to authenticated
  using (privado.app_autorizado()) with check (privado.app_autorizado());

-- Recebimentos e dívidas: o app lança, edita, dá baixa e exclui
drop policy if exists app_tudo on public.recebimentos;
create policy app_tudo on public.recebimentos for all to authenticated
  using (privado.app_autorizado()) with check (privado.app_autorizado());
drop policy if exists app_tudo on public.dividas_compromissos;
create policy app_tudo on public.dividas_compromissos for all to authenticated
  using (privado.app_autorizado()) with check (privado.app_autorizado());
