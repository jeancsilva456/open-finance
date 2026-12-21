# Finanças: controle pessoal com Open Finance

App Android pessoal (custo zero) que junta contas e cartões do **Meu Pluggy** com lançamentos manuais, calcula o mês,
o salário e o plano de dívidas, e avisa no celular pelo **Pushover**.

## Arquitetura

```
android/                         app (WebView + HTML/JS em app/src/main/assets/www)
supabase/functions/
  sync-pluggy/                   sincroniza contas, cartões, faturas, transações e investimentos (Pluggy)
  enviar-alertas/                resumo diário, cobrança a cada 2h e resumo semanal no Pushover
  assistente/                    chat do app com o Claude (pago por uso) ou o Gemini (grátis, também reserva)
sql/                             esquema e migrations do Supabase (referência)
.github/workflows/android.yml    gera o APK e publica a Release app-vN a cada push na main
```

- **Banco:** Supabase (Postgres) com RLS; só e-mails em `app_usuarios` acessam.
- **Agendamentos (pg_cron, horário de Brasília):** rotina diária 00h10 · Pluggy atualizar 07h20 e sincronizar 07h55 e 19h20 ·
  resumo 10h e 16h · cobrança de vencidos a cada 2h (08h às 22h) · resumo semanal segunda 09h07.
- **Segredos:** `config_interna` (cron token, Pushover, Claude, Gemini) e Edge Function secrets (`PLUGGY_CLIENT_ID`,
  `PLUGGY_CLIENT_SECRET`, `PLUGGY_ITEM_IDS`). Nunca ficam no app.

## O app

| Aba | O que tem |
|---|---|
| **Resumo** | saldo atual, contas do próximo mês, salário do próximo mês e dinheiro guardado |
| **Início** | saldo agora (banco ou informado + o que foi recebido/pago depois), a pagar em 7 dias, o que cada salário paga, gastos do mês e cartões |
| **Contas** | contas e faturas por mês (anteriores, mês, futuros) e recebimentos |
| **Cartões** | qual cartão usar hoje, melhor dia de compra, limite com aviso no celular (quando sobrar menos de X, padrão 20%; checado após cada sincronização), faturas, lançamentos, parcelados, cartões manuais |
| **Salário** | cálculo do mês, o que o salário paga, programação dos próximos meses |
| **Plano** | resumo (saúde, 6 meses, sugestões) · guardar (reserva e aplicações) · quitar dívidas · usar cartão |
| **+** | lançar dívida/conta ou recebimento |

No topo: assistente (Claude ou Gemini, com confirmação antes de lançar ou dar baixa) e Ajustes (sincronizar bancos, chaves do assistente e gasto do mês).

## Gerar e instalar o APK
Cada push na `main` roda **Actions › app-android** e publica a Release `app-vN` com `financas-N.apk`.
Baixe no celular e instale por cima (assinatura fixa em `android/app/financas-debug.keystore`).

## Testar a interface no computador
`python3 -m http.server -d android/app/src/main/assets/www 8000` e abra `http://localhost:8000`.

## Limitações
- Parcelas futuras do cartão são projetadas a partir das que a Pluggy já informou; compras muito antigas podem faltar.
- Taxas de juros das dívidas sem contrato cadastrado são estimadas no plano de quitação (edite em Plano › Quitar dívidas).
- O plano grátis do Gemini pode ficar sobrecarregado; o assistente tenta outros modelos automaticamente.

A versão inicial em Python (CLI, e-mail/WhatsApp, SQLite/MySQL) foi aposentada em 12/2026 e continua no histórico do Git.
