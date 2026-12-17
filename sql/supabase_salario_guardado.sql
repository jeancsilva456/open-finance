-- Salário do mês (cálculo no app) e dinheiro guardado/investido (Open Finance + manual)
create table if not exists public.salario_mes (
  competencia    char(7) primary key,               -- AAAA-MM
  base           numeric(12,2) not null default 10500,
  cert_pct       numeric(5,2)  not null default 5,  -- bônus de certificação, % do salário
  plantao_horas  numeric(7,2)  not null default 0,  -- sobreaviso: ((base/160)/3) * horas
  he_horas       numeric(7,2)  not null default 0,  -- hora extra: (base/160) * (1 + he_pct/100) * horas
  he_pct         numeric(5,2)  not null default 50,
  extras         jsonb not null default '[]',       -- [{descricao, valor}] recebimentos esporádicos
  descontos      jsonb not null default '[]',       -- [{descricao, valor}]
  bruto          numeric(12,2),
  liquido        numeric(12,2),
  data_pagamento date,
  recebimento_id bigint references public.recebimentos(id) on delete set null,
  atualizado_em  timestamptz not null default now()
);
alter table public.salario_mes enable row level security;
drop policy if exists app_tudo on public.salario_mes;
create policy app_tudo on public.salario_mes for all to authenticated
  using (privado.app_autorizado()) with check (privado.app_autorizado());

create table if not exists public.investimentos (
  id                   bigserial primary key,
  pluggy_investment_id text unique,                 -- null = lançado à mão
  pluggy_item_id       text,
  nome                 text not null,
  instituicao          text,
  tipo                 text,                        -- FIXED_INCOME, MUTUAL_FUND, EQUITY, ... / CAIXINHA, POUPANCA, OUTRO
  subtipo              text,
  saldo                numeric(14,2) not null default 0,
  valor_aplicado       numeric(14,2),
  rendimento           numeric(14,2),
  taxa                 text,
  vencimento           date,
  finalidade           text not null default 'reserva', -- reserva | investimento | objetivo
  manual               boolean not null default false,
  ativo                boolean not null default true,
  atualizado_em        timestamptz not null default now()
);
alter table public.investimentos enable row level security;
drop policy if exists app_tudo on public.investimentos;
create policy app_tudo on public.investimentos for all to authenticated
  using (privado.app_autorizado()) with check (privado.app_autorizado());

alter table public.contas_conectadas add column if not exists subtipo text;  -- CHECKING_ACCOUNT, SAVINGS_ACCOUNT...

-- entradas criadas pela aba Salário usam origem 'salario'
alter table public.recebimentos drop constraint if exists recebimentos_origem_check;
alter table public.recebimentos add constraint recebimentos_origem_check
  check (origem::text = any (array['manual','pluggy','salario']::text[]));
