# Controle Financeiro Pessoal + Alertas via Open Finance (Meu Pluggy)

Sistema em Python que sincroniza contas e cartões pelo **Meu Pluggy**, recebe lançamentos manuais de
**recebimentos** e **dívidas/compromissos**, calcula o fluxo do mês e envia **alertas por e-mail e WhatsApp**
quando as saídas passam das entradas, quando o comprometimento chega a 85% ou quando há contas vencendo em até 3 dias.

Tudo funciona com custo zero: o núcleo usa só a biblioteca padrão do Python (nenhum `pip install` obrigatório
para o modo SQLite local).

---

## 1. Arquitetura e escolhas gratuitas

```
financas-openfinance/
├── financas/
│   ├── cli.py              # comandos (python -m financas ...)
│   ├── config.py           # leitura de .env / variáveis de ambiente
│   ├── db.py               # camada de banco portátil: SQLite | PostgreSQL | MySQL
│   ├── pluggy_client.py    # cliente HTTP da API Pluggy (auth, items, accounts, transactions, bills)
│   ├── sync.py             # sincronização idempotente Meu Pluggy -> banco
│   ├── categorizador.py    # categoria Pluggy traduzida + fallback por palavras-chave
│   ├── fluxo.py            # Recebidos - (Faturas + Dívidas)
│   ├── alertas.py          # motor de regras, sugestões e deduplicação
│   ├── formatacao.py       # mensagens: WhatsApp, e-mail texto e e-mail HTML
│   ├── lancamentos.py      # lançar/baixar, parcelas, recorrências, status, dados demo
│   └── notificadores/
│       ├── __init__.py     # Dispatcher + fábrica de providers
│       ├── email_smtp.py   # SMTP (Gmail, Brevo, Resend, próprio)
│       └── whatsapp.py     # Evolution API | CallMeBot | Webhook | Console
├── sql/
│   ├── schema.sqlite.sql   # DDL SQLite / Turso
│   ├── schema.postgres.sql # DDL Supabase / Neon / Postgres
│   ├── schema.mysql.sql    # DDL MySQL 8 / MariaDB
│   ├── queries.sql         # consultas de consolidação e alerta (SQL padrão)
│   └── supabase_app.sql    # RLS e permissões para o app Android
├── config/
│   ├── categorias.json     # dicionário de categorias editável
│   └── crontab.example
├── android/                       # app Android (WebView + interface em assets/www)
├── .github/workflows/rotina.yml   # agendamento gratuito no GitHub Actions
├── .github/workflows/android.yml  # build gratuito do .APK + Release
├── tests/test_financas.py         # testes com SQLite em memória e Pluggy falso
└── .env.example
```

| Peça | Escolha | Por quê |
|---|---|---|
| Open Finance | **Meu Pluggy** + conector `MeuPluggy` | Gratuito para ler os próprios dados pela API. |
| Banco local | **SQLite** (padrão) | Arquivo único, sem servidor, já vem no Python. Ideal com `cron` numa máquina sua. |
| Banco nuvem | **Neon** ou **Supabase** (PostgreSQL free tier) | Necessário se rodar no GitHub Actions (o runner é apagado após cada execução). |
| E-mail | **SMTP** (Gmail com senha de app, Brevo ou Resend) | Um único código atende os três: só muda host/porta/credencial. |
| WhatsApp | **Evolution API** self-hosted, **CallMeBot** ou **webhook** | Sem API comercial paga. Canal desacoplado: e-mail funciona sozinho e o WhatsApp entra depois sem mexer nas regras. |
| Agendamento | `cron` ou **GitHub Actions** | Ambos gratuitos. |

**Portabilidade do banco:** o código escreve SQL com `?` e converte para `%s` no Postgres/MySQL; o upsert é feito
em Python (SELECT + UPDATE/INSERT), então nenhuma sintaxe específica de engine (`ON CONFLICT`, `ON DUPLICATE KEY`)
é necessária. Para trocar de banco basta mudar `DATABASE_URL`.

### Campos adicionados à especificação
Para garantir idempotência e as mensagens pedidas, o schema tem alguns campos a mais:

- `contas_conectadas.nome`, `saldo` — o alerta de vencimento mostra o **saldo disponível** em conta corrente.
- `contas_conectadas.limite_total`, `limite_disponivel`, `pagamento_minimo` — visão de limite dos cartões.
  Bancos criados na versão anterior recebem essas colunas automaticamente (ALTER TABLE) na próxima execução.
- `faturas_cartao.pluggy_bill_id` (UNIQUE) e `UNIQUE (conta_id, competencia)` — evita fatura duplicada.
- `recebimentos.pluggy_tx_id` (UNIQUE) — um crédito bancário nunca é conciliado duas vezes.
- `dividas_compromissos.recorrente`, `grupo_id`, `data_pagamento` — contas fixas mensais e parcelamentos.

---

## 2. Regras implementadas

**Fluxo da competência (`YYYY-MM`)**
- `total_entradas` = Σ `COALESCE(NULLIF(valor_recebido,0), valor_previsto)` (ou só recebidos com `FLUXO_ENTRADAS=recebidos`).
- `total_saidas` = faturas não pagas + dívidas não pagas do mês.
- `saldo_projetado` = entradas − saídas.

> Observação: pela fórmula da especificação, ao pagar uma conta ela sai de `total_saidas`, mas o salário que a pagou
> continua em `total_entradas`. Isso mede "quanto ainda falta pagar frente à renda do mês". Se você preferir medir o
> comprometimento total do mês (pagos + pendentes), use `FLUXO_INCLUIR_PAGOS=true`.

**Alertas** (um envio consolidado por execução)

| Tipo | Gatilho | Deduplicação |
|---|---|---|
| `DEFICIT` | saídas > entradas | 1x por competência (`DEFICIT:2026-12`) |
| `LIMITE_85` | saídas ≥ `LIMIAR_ATENCAO` × entradas (sem déficit) | 1x por competência |
| `VENCIMENTO_PROXIMO` | dívida `pendente` ou fatura `aberta`/`fechada` vencendo entre hoje e hoje+`DIAS_VENCIMENTO` | 1x por item e data de vencimento |

O déficit traz sugestões práticas: dívidas ordenadas por `taxa_juros_mensal` decrescente, maiores categorias e
estabelecimentos do cartão para cortar, e dicas calculadas (ex.: "reduzir R$ 320,00 em Compras cobre o déficit").
Se nenhum canal conseguir enviar, nada é gravado em `historico_alertas` e o alerta é tentado de novo na próxima execução.

**Categorização:** usa a categoria da Pluggy, traduzida pelo `mapa_pluggy` de `config/categorias.json`; sem categoria,
procura palavras-chave na descrição (ordem importa: a primeira categoria que casar vence).

**Sincronização do cartão:** faturas fechadas vêm de `/bills`; compras sem `billId` são alocadas à fatura certa pela
data de fechamento do cartão (`creditData`). Estornos entram negativos, pagamentos da fatura são usados para marcar a
fatura como `paga` automaticamente.

**Limites do cartão:** a cada sync são gravados o limite total (`creditLimit`), o limite disponível
(`availableCreditLimit`) e o pagamento mínimo da Pluggy. Se o banco não informar o disponível, ele é estimado como
limite total − saldo devedor. Todo alerta enviado traz um bloco "💳 Limites dos cartões" (total, usado, disponível,
% de uso por cartão) e avisa quando um cartão passa de `LIMIAR_CARTAO` (padrão 80%). Cartões sem limite informado
podem ser ajustados à mão com `limite ID TOTAL [DISPONIVEL]`.

**Conta corrente:** em `PLUGGY_RECEBIMENTOS=conciliar` (padrão), um crédito de valor parecido (±5%) com um recebimento
previsto do mesmo mês marca esse recebimento como `recebido`. Transferências entre suas próprias contas são ignoradas.

---

## 3. Configuração inicial

### 3.1 Projeto
```bash
cd financas-openfinance
cp .env.example .env          # edite com seus dados
mkdir -p logs
python3 -m financas init-db   # cria as tabelas (SQLite por padrão em data/financas.db)
python3 -m unittest discover -s tests -t .   # 13 testes devem passar
```
Requer Python 3.10+. Para Postgres: `pip install "psycopg[binary]"`. Para MySQL: `pip install pymysql`.

### 3.2 Meu Pluggy (Open Finance)
1. Crie sua conta em **https://meu.pluggy.ai** e conecte seus bancos e cartões (consentimento Open Finance).
2. Crie uma conta em **https://dashboard.pluggy.ai** (isso abre um trial; faça os passos abaixo enquanto ele estiver ativo).
   Em **Applications**, crie uma aplicação e copie **Client ID** e **Client Secret** → `PLUGGY_CLIENT_ID` / `PLUGGY_CLIENT_SECRET`.
3. Em **Customization / Connectors**, inclua o conector **MeuPluggy** na lista.
4. Abra a aplicação **Demo** do dashboard, escolha **MeuPluggy**, faça login com sua conta do meu.pluggy.ai e autorize
   cada banco. Cada autorização gera um **itemId** (também dá para copiar em meu.pluggy.ai, menu ⋮ → *Copiar Item ID*).
5. Coloque os itemIds em `PLUGGY_ITEM_IDS=id1,id2`.
6. Teste: `python3 -m financas sync` e depois `python3 -m financas listar contas`.

> Os itens criados pelo conector MeuPluggy não se atualizam sozinhos na sua aplicação (o item original no Meu Pluggy é
> atualizado diariamente). Por isso o sync dispara `PATCH /items/{id}` antes de ler (`PLUGGY_FORCAR_ATUALIZACAO=true`).
> Se o status voltar `LOGIN_ERROR`/`OUTDATED`, reautorize o banco no Meu Pluggy.

### 3.3 Banco na nuvem (opcional)
- **Neon:** crie o projeto em neon.tech → *Connection Details* → copie a URI com `sslmode=require`.
- **Supabase:** Project Settings → Database → Connection string (URI, pooler *Session* porta 5432).
- Coloque em `DATABASE_URL=postgresql://...` e rode `python3 -m financas init-db` (ou execute `sql/schema.postgres.sql` no SQL Editor).

### 3.4 E-mail
- **Gmail:** ative verificação em duas etapas → Conta Google → Segurança → *Senhas de app* → gere uma senha e use em
  `SMTP_PASSWORD` (`smtp.gmail.com`, 587, `starttls`).
- **Brevo:** `smtp-relay.brevo.com`, 587, `starttls`, login e chave SMTP do painel (remetente precisa estar verificado).
- **Resend:** `smtp.resend.com`, 465, `ssl`, usuário `resend`, senha = API key (exige domínio verificado).

### 3.5 WhatsApp (escolha um)
- **Evolution API (self-hosted):** suba via Docker numa máquina sua, crie a instância, leia o QR Code com um número de
  WhatsApp (de preferência um chip secundário) e preencha `EVOLUTION_API_URL`, `EVOLUTION_API_KEY`, `EVOLUTION_INSTANCE`.
  `WHATSAPP_PROVIDER=evolution`. Use `EVOLUTION_API_VERSAO=v1` se sua instalação for antiga.
- **CallMeBot (mais simples, só para o seu número):** siga a ativação em callmebot.com (você manda uma mensagem ao bot
  e recebe a apikey). `WHATSAPP_PROVIDER=callmebot`, `CALLMEBOT_APIKEY=...`.
- **Webhook:** aponte para um fluxo n8n/Node-RED/bot próprio que receba `POST {to, subject, text}`. `WHATSAPP_PROVIDER=webhook`.

Depois ative o canal: `NOTIF_CANAIS=email,whatsapp`.

> A Evolution API usa uma sessão do WhatsApp Web, que não é uma API oficial da Meta: há risco de bloqueio do número,
> por isso o chip secundário. Para alertas só para você, o CallMeBot costuma ser suficiente.

---

## 4. Uso no dia a dia

```bash
# Recebimentos
python3 -m financas recebimento "Salário" 6500 05/12/2026 --recorrente --recebido
python3 -m financas recebimento "Freela site" "1.500,00" 20/12/2026 --categoria "Renda extra"
python3 -m financas receber 7 --valor 1480 --data 21/12/2026

# Dívidas e compromissos
python3 -m financas divida "Aluguel" 2200 10/12/2026 --credor Imobiliária --recorrente
python3 -m financas divida "Financiamento carro" 1350 18/12/2026 --juros 1,49 --parcelas 48 --parcela-atual 18
python3 -m financas divida "Empréstimo pessoal" 800 07/12/2026 --juros 4,9 --parcelas 12 --parcela-atual 7
python3 -m financas pagar divida 12            # ou: pagar fatura 3

# Consultas
python3 -m financas listar dividas --competencia 2026-12   # recebimentos | dividas | faturas | contas | alertas
python3 -m financas relatorio                    # inclui os limites dos cartões
python3 -m financas cartoes                      # limite total, usado, disponível, % e pagamento mínimo
python3 -m financas limite 2 8000 3500           # ajuste manual: cartão ID 2, total R$ 8.000, disponível R$ 3.500

# Alertas
python3 -m financas alertas --dry-run           # mostra a mensagem sem enviar
python3 -m financas alertas                     # envia só o que é novo
python3 -m financas alertas --forcar            # reenvia mesmo já alertado

# Manutenção
python3 -m financas gerar-recorrentes --competencia 2027-01
python3 -m financas atualizar-status
python3 -m financas rotina                      # tudo junto (usado no agendamento)
```

Parcelamentos: `--parcelas 48 --parcela-atual 18` cria as parcelas 18 a 48, uma por mês a partir do vencimento informado.
Contas fixas com `--recorrente` são copiadas para o mês seguinte por `gerar-recorrentes` (a `rotina` faz isso sozinha).

---

## 5. Testes com dados simulados

Use um banco separado para não misturar com os dados reais:
```bash
export DATABASE_URL=sqlite:///data/demo.db NOTIF_CANAIS=console
python3 -m financas demo          # cenário de déficit: R$ 8.000 de entradas x R$ 8.320 de saídas
python3 -m financas relatorio
python3 -m financas alertas --dry-run
python3 -m financas alertas       # imprime e grava no histórico; rodar de novo não repete
python3 -m financas demo --remover
```
Para testar o envio real, troque `NOTIF_CANAIS=email` (ou `email,whatsapp`) e rode `alertas --forcar`.

---

## 6. Agendamento

**cron (máquina própria, SQLite ou Postgres):** veja `config/crontab.example`.
```
10 8 * * * cd /caminho/financas-openfinance && /usr/bin/python3 -m financas rotina >> logs/rotina.log 2>&1
```

**GitHub Actions (grátis, exige banco na nuvem):**
1. Suba o projeto num repositório **privado** (o `.env` está no `.gitignore`).
2. Em *Settings → Secrets and variables → Actions*, cadastre os secrets usados em `.github/workflows/rotina.yml`
   (`DATABASE_URL`, `PLUGGY_*`, `SMTP_*`, `EMAIL_*`, e os de WhatsApp se usar).
   Em *Variables*, defina `NOTIF_CANAIS` e `WHATSAPP_PROVIDER`.
3. Aba *Actions* → *rotina-financeira* → *Run workflow* para testar. Depois roda todo dia às 08:17 (Brasília).

> Evolution API em `localhost` não é acessível pelo GitHub Actions; nesse caso use CallMeBot/webhook público ou rode via cron.

---

## 8. App Android (.APK)

O app fica em `android/`: uma interface leve (HTML/JS, sem dependências) dentro de um WebView nativo. Ele **não
guarda credenciais da Pluggy**: lê e grava direto no **Supabase** com o seu login, protegido por RLS. A sincronização
e os alertas continuam rodando no GitHub Actions (seção 6).

**Telas:** Mês (saldo projetado, comprometimento, cartões, próximos vencimentos, gastos por categoria) · Cartões
(limite total, usado, disponível, pagamento mínimo, fatura, ajuste manual) · ➕ Lançar (dívida com parcelas/juros ou
recebimento) · Contas (dívidas e recebimentos do mês com Pagar/Recebi, toque no item para editar, desfazer baixa ou
excluir) · Alertas (vencimentos em 3 dias x saldo em conta, atrasados, histórico de alertas enviados).

### 8.1 Preparar o Supabase (uma vez)
1. Use o Supabase como banco do sistema (`DATABASE_URL` do Supabase, seção 3.3) e rode `python -m financas init-db`.
2. **Authentication → Users → Add user**: crie seu usuário (e-mail + senha). Em **Authentication → Providers/Sign In**,
   desligue *Allow new users to sign up* para ninguém mais criar conta.
3. Abra `sql/supabase_app.sql`, troque `voce@email.com` pelo seu e-mail e rode no **SQL Editor**.
4. Anote em **Project Settings → API**: a *Project URL* e a chave pública (*anon* / *publishable*). Essa chave é
   pública por natureza; quem protege os dados é o login + RLS. **Nunca** use a chave `service_role` no app.

### 8.2 Gerar o APK (grátis, pelo GitHub Actions)
1. Suba o projeto num repositório **privado** no GitHub.
2. Opcional: em *Settings → Secrets and variables → Actions → Variables*, crie `SUPABASE_URL` e `SUPABASE_ANON_KEY`
   para o app já vir configurado (senão ele pergunta no primeiro login).
3. Aba **Actions → app-android → Run workflow**. Em ~5 minutos aparece uma **Release** "App Finanças N" com o `.apk`.
4. No celular, abra a Release (logado no GitHub), baixe o `.apk` e instale, permitindo "instalar apps desconhecidos"
   para o navegador quando o Android pedir.

Cada novo build instala por cima do anterior porque o APK é assinado sempre com `android/app/financas-debug.keystore`.
Para usar uma chave só sua: `keytool -genkeypair -keystore minha.jks -alias financas -keyalg RSA -validity 10000`,
depois cadastre os secrets `KEYSTORE_BASE64` (`base64 -w0 minha.jks`), `KEYSTORE_PASSWORD`, `KEY_ALIAS` e
`KEY_PASSWORD`. Atenção: ao trocar a chave, desinstale o app antigo uma vez.

### 8.3 Testar a interface no computador
Os arquivos de `android/app/src/main/assets/www/` também funcionam num navegador servidos por HTTPS ou localhost
(ex.: `python -m http.server -d android/app/src/main/assets/www 8000` e abra `http://localhost:8000`).

---

## 8.4 Sincronização dentro do Supabase (modo atual)

A sincronização diária roda no próprio Supabase, sem GitHub Actions nem senha do banco:
- `supabase/functions/sync-pluggy`: Edge Function (port de `financas/sync.py`) com contas, limites, faturas e transações.
- `pg_cron`: `rotina-diaria` (00h10), `pluggy-atualizar` (07h20) e `pluggy-sync` (07h55), horário de Brasília.
- Secrets em **Edge Functions → Secrets**: `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET`, `PLUGGY_ITEM_IDS`.
- Histórico em `sync_log`; o app mostra a última execução e tem o botão **Sincronizar bancos agora**.

---

## 9. Limitações conhecidas
- Compras parceladas no cartão: só entram as parcelas que a Pluggy já reporta; parcelas futuras não são projetadas.
- Boletos pagos pela conta corrente não dão baixa automática nas dívidas manuais: use `pagar divida ID`.
- A fatura aberta é calculada pela soma das transações; pode diferir do valor do app do banco até o fechamento.
- Turso/libSQL: o DDL SQLite é compatível, mas o driver remoto não está incluído (use o SQLite local ou Postgres).
