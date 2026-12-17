// Sincronização Meu Pluggy -> banco (versão Edge Function de financas/sync.py).
//
// Chamada por:
//  - pg_cron (header x-cron-token = config_interna.cron_token), modos "atualizar" e "sync"
//  - app Android (Authorization: Bearer <JWT do usuário autorizado em app_usuarios>), modo "sync"
//
// Secrets necessários (Edge Functions > Secrets): PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET, PLUGGY_ITEM_IDS
import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@2";
import CATS from "./categorias.ts";

type Json = Record<string, any>;
const PLUGGY = "https://api.pluggy.ai";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-cron-token, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const RECEB_MODO = (Deno.env.get("PLUGGY_RECEBIMENTOS") ?? "conciliar").toLowerCase(); // off|conciliar|importar
const RECEB_MIN = Number(Deno.env.get("PLUGGY_RECEB_VALOR_MIN") ?? 100);
const RECEB_TOL = Number(Deno.env.get("PLUGGY_RECEB_TOLERANCIA") ?? 0.05);
const DIAS_SYNC = Number(Deno.env.get("PLUGGY_DIAS_SYNC") ?? 60);
const IGNORAR_RECEB = new Set(
  ["Same person transfer", "Transfer - Same ownership", "Credit card payment", "Investments",
    "Proceeds interests and dividends"].map(norm),
);

// ------------------------------------------------------------------ utilidades
function norm(s?: string | null): string {
  return (s ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/\s+/).filter(Boolean)
    .join(" ");
}
const D = (v: unknown) => Math.round(Number(v ?? 0) * 100) / 100;
const dia = (s?: string | null) => (s ? String(s).slice(0, 10) : null);
const comp = (iso: string) => iso.slice(0, 7);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function addMeses(iso: string, n: number): string {
  const [a, m, d] = iso.split("-").map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + n, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(d, ultimo));
  return alvo.toISOString().slice(0, 10);
}
const addDias = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const difDias = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
const hojeSP = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const agoraSP = () => new Date().toLocaleString("sv-SE", { timeZone: "America/Sao_Paulo" });

const mapaPluggy = new Map(Object.entries(CATS.mapa_pluggy).map(([k, v]) => [norm(k), v]));
const palavras = Object.entries(CATS.palavras_chave).map(([c, ps]) => [c, ps.map(norm)] as const);
function categorizar(desc: string, catPluggy?: string | null): string {
  if (catPluggy) return mapaPluggy.get(norm(catPluggy)) ?? catPluggy;
  const d = ` ${norm(desc)} `;
  for (const [c, ps] of palavras) if (ps.some((p) => d.includes(p))) return c;
  return CATS.categoria_padrao;
}
// Linhas informativas que alguns bancos mandam como "transação" (não são compras)
const ehLinhaInformativa = (desc: string) =>
  /(total da fatura anterior|saldo (da )?fatura anterior|saldo anterior|pagamento (da )?fatura anterior)/i.test(desc);
const ehPagamentoFatura = (desc: string, cat?: string | null) =>
  norm(cat) === "credit card payment" || ["pagamento", "pgto", "pag fatura", "pagto"].some((p) => norm(desc).includes(p));

// ------------------------------------------------------------------ Pluggy
class Pluggy {
  private apiKey = "";
  constructor(private id: string, private secret: string) {}
  private async auth() {
    const r = await fetch(`${PLUGGY}/auth`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId: this.id, clientSecret: this.secret }),
    });
    if (!r.ok) throw new Error(`Pluggy /auth ${r.status}: ${(await r.text()).slice(0, 200)}`);
    this.apiKey = (await r.json()).apiKey;
  }
  async req(method: string, path: string, params?: Record<string, string | number>, body?: Json): Promise<any> {
    if (!this.apiKey) await this.auth();
    const qs = params ? "?" + new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])) : "";
    for (let t = 0; t < 3; t++) {
      const r = await fetch(PLUGGY + path + qs, {
        method, headers: { "X-API-KEY": this.apiKey, "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      if ((r.status === 401 || r.status === 403) && t === 0) { await this.auth(); continue; }
      if ([429, 500, 502, 503, 504].includes(r.status) && t < 2) { await sleep(2000 * (t + 1)); continue; }
      const txt = await r.text();
      if (!r.ok) throw new Error(`${method} ${path} -> ${r.status}: ${txt.slice(0, 200)}`);
      return txt ? JSON.parse(txt) : {};
    }
  }
  item = (id: string) => this.req("GET", `/items/${id}`);
  atualizar = (id: string) => this.req("PATCH", `/items/${id}`, undefined, {});
  contas = async (item: string) => (await this.req("GET", "/accounts", { itemId: item })).results ?? [];
  investimentos = async (item: string) => (await this.req("GET", "/investments", { itemId: item, pageSize: 500 })).results ?? [];
  faturas = async (conta: string) => (await this.req("GET", "/bills", { accountId: conta })).results ?? [];
  // GET /v2/transactions: paginação por cursor; "next" é a query pronta da próxima página (ou null)
  async transacoes(conta: string, de: string, ate: string): Promise<Json[]> {
    const out: Json[] = [];
    let d = await this.req("GET", "/v2/transactions", {
      accountId: conta, dateFrom: `${de}T00:00:00.000Z`, dateTo: `${ate}T23:59:59.999Z`,
    });
    out.push(...(d.results ?? []));
    for (let pag = 0; d.next && pag < 100; pag++) {
      const q = String(d.next);
      d = await this.req("GET", "/v2/transactions" + (q.startsWith("?") ? q : "?" + q));
      out.push(...(d.results ?? []));
    }
    return out;
  }
}

// ------------------------------------------------------------------ sincronização
async function chk(p: PromiseLike<{ data: any; error: any }>): Promise<any> {
  const { data, error } = await p;
  if (error) throw new Error(error.message ?? JSON.stringify(error));
  return data;
}

async function sincronizar(db: SupabaseClient, pg: Pluggy, itens: string[], resumo: Json) {
  const hoje = hojeSP(), desde = addDias(hoje, -DIAS_SYNC);
  for (const itemId of itens) {
    let item: Json;
    try { item = await pg.item(itemId); } catch (e: any) { resumo.avisos.push(`Item ${itemId}: ${e.message}`); continue; }
    if (item.status && item.status !== "UPDATED" && item.status !== "UPDATING") {
      resumo.avisos.push(`Item ${itemId} (${item.connector?.name ?? ""}) com status ${item.status}`);
    }
    const instituicao = item.connector?.name ?? "MeuPluggy";
    for (const acc of await pg.contas(itemId)) {
      try {
        const cartao = acc.type === "CREDIT" || acc.subtype === "CREDIT_CARD";
        const cd = acc.creditData ?? {};
        const row: Json = {
          pluggy_account_id: acc.id, pluggy_item_id: itemId, instituicao: acc.marketingName ?? instituicao,
          nome: acc.name, tipo: cartao ? "CREDIT_CARD" : "CHECKING", saldo: cartao ? null : D(acc.balance), subtipo: acc.subtype ?? null,
          ultima_sincronizacao: agoraSP(),
        };
        if (cartao) { // só grava limites informados (não apaga ajuste manual)
          if (cd.creditLimit != null) row.limite_total = D(cd.creditLimit);
          if (cd.availableCreditLimit != null) row.limite_disponivel = D(cd.availableCreditLimit);
          else if (cd.creditLimit != null && acc.balance != null) row.limite_disponivel = D(cd.creditLimit - acc.balance);
          if (cd.minimumPayment != null) row.pagamento_minimo = D(cd.minimumPayment);
        }
        const conta = await chk(db.from("contas_conectadas").upsert(row, { onConflict: "pluggy_account_id" })
          .select("id,dia_vencimento,dia_fechamento").single());
        resumo.contas++;
        const txs = await pg.transacoes(acc.id, desde, hoje);
        if (cartao) await syncCartao(db, pg, conta, acc, txs, hoje, desde, resumo);
        else await syncContaCorrente(db, conta.id, txs, resumo);
      } catch (e: any) {
        resumo.avisos.push(`Conta ${acc.name ?? acc.id}: ${e.message}`);
      }
    }
    await syncInvestimentos(db, pg, itemId, instituicao, resumo);
  }
}

/** Investimentos do item (CDB, caixinhas, fundos, Tesouro, ações...) para a aba Guardado. */
async function syncInvestimentos(db: SupabaseClient, pg: Pluggy, itemId: string, instituicao: string, resumo: Json) {
  let lista: Json[];
  try { lista = await pg.investimentos(itemId); } catch (e: any) {
    resumo.avisos.push(`Investimentos ${instituicao}: ${e.message}`); return;
  }
  const agora = new Date().toISOString();
  const linhas = lista.map((v: Json) => ({
    pluggy_investment_id: v.id, pluggy_item_id: itemId,
    nome: String(v.name ?? v.code ?? "Investimento").trim(),
    instituicao: v.institution?.name ?? v.issuer ?? instituicao,
    tipo: v.type ?? null, subtipo: v.subtype ?? null,
    saldo: D(v.balance ?? v.amount ?? 0),
    valor_aplicado: v.amountOriginal != null ? D(v.amountOriginal) : null,
    rendimento: v.amountProfit != null ? D(v.amountProfit) : null,
    taxa: v.rate != null ? `${v.rate}${v.rateType ? " " + v.rateType : ""}` : (v.annualRate != null ? `${v.annualRate}% a.a.` : null),
    vencimento: v.dueDate ? String(v.dueDate).slice(0, 10) : null,
    ativo: v.status !== "TOTAL_WITHDRAWAL" && D(v.balance ?? v.amount ?? 0) > 0,
    atualizado_em: agora,
  }));
  if (linhas.length) await chk(db.from("investimentos").upsert(linhas, { onConflict: "pluggy_investment_id" }));
  // o que sumiu do banco foi resgatado
  await chk(db.from("investimentos").update({ ativo: false }).eq("pluggy_item_id", itemId).eq("manual", false).lt("atualizado_em", agora));
  resumo.investimentos = (resumo.investimentos ?? 0) + linhas.length;
}

async function syncCartao(db: SupabaseClient, pg: Pluggy, conta: Json, acc: Json, txs: Json[], hoje: string,
  desde: string, resumo: Json) {
  const contaId: number = conta.id;
  const cd = acc.creditData ?? {};
  const vencAberta = dia(cd.balanceDueDate), fechAberta = dia(cd.balanceCloseDate);
  const gap = vencAberta && fechAberta ? difDias(vencAberta, fechAberta) : null;
  const compAberta = vencAberta ? comp(vencAberta) : null;
  const porComp = new Map<string, number>();
  for (const f of await chk(db.from("faturas_cartao").select("id,competencia").eq("conta_id", contaId))) {
    porComp.set(f.competencia, f.id);
  }

  // 1) faturas fechadas informadas pela Pluggy
  const porBill = new Map<string, number>();
  let bills: Json[] = [];
  try { bills = await pg.faturas(acc.id); } catch (e: any) { resumo.avisos.push(`Faturas de ${acc.name}: ${e.message}`); }
  for (const b of bills) {
    const venc = dia(b.dueDate);
    if (!venc) continue;
    const c = comp(venc);
    const dados = {
      pluggy_bill_id: b.id, data_vencimento: venc, valor_total: D(b.totalAmount),
      data_fechamento: gap != null ? addDias(venc, -gap) : null,
    };
    const existente = porComp.get(c);
    if (existente) {
      await chk(db.from("faturas_cartao").update(dados).eq("id", existente));
      await chk(db.from("faturas_cartao").update({ status: "fechada" }).eq("id", existente).eq("status", "aberta"));
      porBill.set(b.id, existente);
    } else {
      const st = venc < addDias(desde, 25) ? "paga" : "fechada"; // antigas: o pagamento ficou fora da janela lida
      const n = await chk(db.from("faturas_cartao").insert({ ...dados, conta_id: contaId, competencia: c, status: st })
        .select("id").single());
      porComp.set(c, n.id); porBill.set(b.id, n.id);
    }
    resumo.faturas++;
  }

  // 2) fatura de cada compra pela data de fechamento do cartão
  const ultimoBill = bills.map((b) => dia(b.dueDate)).filter(Boolean).sort().at(-1) as string | undefined;
  const diaVenc: number = conta.dia_vencimento ?? (ultimoBill ? Number(ultimoBill.slice(8, 10)) : 10);
  const diaFech: number = conta.dia_fechamento ?? (((diaVenc - 7 - 1 + 31) % 31) + 1); // estimativa: 7 dias antes
  const naData = (iso: string, d: number) => addMeses(iso.slice(0, 8) + "01", 0).slice(0, 8) +
    String(Math.min(d, new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7), 0)).getUTCDate())).padStart(2, "0");
  async function faturaDaCompra(dt: string): Promise<number> {
    let fechamento: string | null = null, vencimento: string;
    if (!(fechAberta && gap != null)) {
      fechamento = naData(dt, diaFech);
      if (dt > fechamento) fechamento = naData(addMeses(dt.slice(0, 8) + "01", 1), diaFech);
      const mesVenc = diaVenc > diaFech ? fechamento : addMeses(fechamento.slice(0, 8) + "01", 1);
      vencimento = naData(mesVenc, diaVenc);
    } else if (fechAberta && gap != null) {
      const k = (Number(dt.slice(0, 4)) - Number(fechAberta.slice(0, 4))) * 12 + Number(dt.slice(5, 7)) -
        Number(fechAberta.slice(5, 7));
      fechamento = addMeses(fechAberta, k);
      if (dt > fechamento) fechamento = addMeses(fechAberta, k + 1);
      vencimento = addDias(fechamento, gap);
    } else {
      vencimento = addMeses(dt.slice(0, 8) + "10", 1);
    }
    const c = comp(vencimento!);
    const ex = porComp.get(c);
    if (ex) return ex;
    const status = vencimento! < addDias(desde, 25) ? "paga"
      : c === compAberta || (fechamento && fechamento >= hoje) ? "aberta" : "fechada";
    const n = await chk(db.from("faturas_cartao").insert({
      conta_id: contaId, competencia: c, data_fechamento: fechamento, data_vencimento: vencimento, valor_total: 0, status,
    }).select("id").single());
    porComp.set(c, n.id); resumo.faturas++;
    return n.id;
  }

  // 3) transações
  const pagamentos: [string, number][] = [];
  const linhas: Json[] = [];
  for (const tx of txs) {
    const dt = dia(tx.date)!, desc = tx.description ?? "";
    if (ehLinhaInformativa(desc)) continue;
    let valor = D(Math.abs(tx.amount ?? 0));
    if (tx.type === "CREDIT") {
      if (ehPagamentoFatura(desc, tx.category)) { pagamentos.push([dt, valor]); continue; }
      valor = -valor; // estorno
    }
    const meta = tx.creditCardMetadata ?? {};
    const fid = porBill.get(meta.billId) ?? await faturaDaCompra(dt);
    linhas.push({
      pluggy_tx_id: tx.id, fatura_id: fid, data_compra: dt,
      estabelecimento: String(tx.merchant?.name ?? tx.merchant?.businessName ?? desc).slice(0, 200),
      categoria: categorizar(desc, tx.category), valor,
      parcela_atual: meta.installmentNumber ?? null, total_parcelas: meta.totalInstallments ?? null,
    });
  }
  for (let i = 0; i < linhas.length; i += 500) {
    await chk(db.from("transacoes_cartao").upsert(linhas.slice(i, i + 500), { onConflict: "pluggy_tx_id" }));
  }
  resumo.transacoes_cartao += linhas.length;

  // 4) total das faturas sem bill = soma das transações
  await chk(db.rpc("recalcular_faturas", { p_conta: contaId }));

  // 5) pagamento detectado perto do vencimento -> fatura paga
  for (const f of await chk(db.from("faturas_cartao").select("id,data_vencimento,valor_total").eq("conta_id", contaId)
    .in("status", ["fechada", "atrasada"]))) {
    const venc = dia(f.data_vencimento), total = D(f.valor_total);
    if (!venc || total <= 0) continue;
    const pago = pagamentos.filter(([d]) => d >= addDias(venc, -25) && d <= addDias(venc, 5)).reduce((s, [, v]) => s + v, 0);
    if (pago >= total * 0.99) await chk(db.from("faturas_cartao").update({ status: "paga" }).eq("id", f.id));
  }
}

/** Guarda débitos e créditos da conta. A classificação (gasto, fatura, transferência, investimento, conta lançada)
 *  e a baixa automática ficam na função do banco classificar_transacoes_conta(), chamada no fim da sincronização. */
async function guardarTransacoesConta(db: SupabaseClient, contaId: number, txs: Json[], resumo: Json) {
  if (!txs.length) return;
  const existentes = new Set((await chk(db.from("transacoes_conta").select("pluggy_tx_id").eq("conta_id", contaId)))
    .map((r: Json) => r.pluggy_tx_id));
  const novas: Json[] = [], atualiza: Json[] = [];
  for (const tx of txs) {
    const valor = D(Math.abs(tx.amount ?? 0)), desc = String(tx.description ?? "").slice(0, 200);
    if (!valor) continue;
    const base = { pluggy_tx_id: tx.id, conta_id: contaId, data: dia(tx.date)!, descricao: desc, valor,
      tipo: tx.type === "CREDIT" ? "CREDIT" : "DEBIT", categoria_pluggy: tx.category ?? null, categoria: categorizar(desc, tx.category) };
    if (existentes.has(tx.id)) atualiza.push(base); // natureza, vínculos e ajustes do usuário ficam como estão
    else novas.push({ ...base, natureza: "nova" });
  }
  for (let i = 0; i < novas.length; i += 500) await chk(db.from("transacoes_conta").insert(novas.slice(i, i + 500)));
  for (let i = 0; i < atualiza.length; i += 500) {
    await chk(db.from("transacoes_conta").upsert(atualiza.slice(i, i + 500), { onConflict: "pluggy_tx_id" }));
  }
  resumo.transacoes_conta = (resumo.transacoes_conta ?? 0) + novas.length;
}

async function syncContaCorrente(db: SupabaseClient, contaId: number, txs: Json[], resumo: Json) {
  await guardarTransacoesConta(db, contaId, txs, resumo);
  if (RECEB_MODO === "off") return;
  for (const tx of txs) {
    if (tx.type !== "CREDIT") continue;
    const valor = D(Math.abs(tx.amount ?? 0));
    if (valor < RECEB_MIN || IGNORAR_RECEB.has(norm(tx.category))) continue;
    const ja = await chk(db.from("recebimentos").select("id").eq("pluggy_tx_id", tx.id).maybeSingle());
    if (ja) continue;
    const dt = dia(tx.date)!;
    const cands = await chk(db.from("recebimentos").select("id,valor_previsto").eq("competencia", comp(dt))
      .in("status", ["previsto", "atrasado"]).is("pluggy_tx_id", null));
    let melhor: Json | null = null, menor = Infinity;
    for (const c of cands) {
      const prev = D(c.valor_previsto), dif = Math.abs(prev - valor);
      if (prev > 0 && dif <= prev * RECEB_TOL && dif < menor) { melhor = c; menor = dif; }
    }
    if (melhor) {
      await chk(db.from("recebimentos").update({
        status: "recebido", valor_recebido: valor, data_efetiva: dt, pluggy_tx_id: tx.id,
      }).eq("id", melhor.id));
      resumo.recebimentos_conciliados++;
    } else if (RECEB_MODO === "importar") {
      await chk(db.from("recebimentos").insert({
        competencia: comp(dt), descricao: String(tx.description ?? "Crédito em conta").slice(0, 200),
        categoria: "Entrada", origem: "pluggy", valor_previsto: valor, valor_recebido: valor, data_prevista: dt,
        data_efetiva: dt, recorrente: false, status: "recebido", pluggy_tx_id: tx.id,
      }));
      resumo.recebimentos_importados++;
    }
  }
}

// ------------------------------------------------------------------ HTTP
function chaveAdmin(): string {
  try {
    const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default;
    if (k) return k;
  } catch { /* usa a legada */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}
const resp = (status: number, body: Json) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, chaveAdmin(), { auth: { persistSession: false } });

  // Autorização: token do agendamento OU usuário autorizado do app
  let origem = "";
  const tokenCron = req.headers.get("x-cron-token");
  if (tokenCron) {
    const cfg = await db.from("config_interna").select("valor").eq("chave", "cron_token").maybeSingle();
    if (cfg.data?.valor === tokenCron) origem = "agendamento";
  } else {
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data } = jwt ? await db.auth.getUser(jwt) : { data: { user: null } };
    const email = data.user?.email?.toLowerCase();
    if (email) {
      const ok = await db.from("app_usuarios").select("email").ilike("email", email).maybeSingle();
      if (ok.data) origem = "app";
    }
  }
  if (!origem) return resp(401, { erro: "não autorizado" });

  const corpo = await req.json().catch(() => ({}));
  const modo = corpo.modo === "atualizar" ? "atualizar" : "sync";
  const limpa = (v?: string) => (v ?? "").trim().replace(/^["'\s]+|["'\s]+$/g, "");
  const UUID_NO_TEXTO = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  const extrai = (v: string) => v.match(UUID_NO_TEXTO)?.[0] ?? v; // tolera rótulos/sobras coladas junto
  const id = extrai(limpa(Deno.env.get("PLUGGY_CLIENT_ID"))), secret = extrai(limpa(Deno.env.get("PLUGGY_CLIENT_SECRET")));
  const itens = limpa(Deno.env.get("PLUGGY_ITEM_IDS")).split(/[,;\s"']+/).filter(Boolean);
  const log = await db.from("sync_log").insert({ modo, origem }).select("id").single();
  const resumo: Json = { contas: 0, faturas: 0, transacoes_cartao: 0, recebimentos_conciliados: 0,
    recebimentos_importados: 0, avisos: [] as string[] };
  let status = "ok";
  try {
    if (!id || !secret || !itens.length) {
      throw new Error("Configure os secrets PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET e PLUGGY_ITEM_IDS");
    }
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!UUID.test(id)) {
      throw new Error(`PLUGGY_CLIENT_ID inválido: precisa ser um UUID (36 caracteres, com hífens). ` +
        `O valor salvo tem ${id.length} caracteres${UUID.test(secret) ? " e parece trocado com o CLIENT_SECRET" : ""}.`);
    }
    const pg = new Pluggy(id, secret);
    await pg.req("GET", "/connectors", { pageSize: 1 }); // valida as credenciais uma vez antes de tudo
    if (modo === "atualizar") {
      for (const it of itens) {
        try { await pg.atualizar(it); } catch (e: any) { resumo.avisos.push(`Atualizar ${it}: ${e.message}`); }
      }
    } else {
      await sincronizar(db, pg, itens, resumo);
      const cl = await db.rpc("classificar_transacoes_conta");
      if (cl.error) resumo.avisos.push(`Classificar gastos da conta: ${cl.error.message}`); else resumo.conta = cl.data;
      resumo.rotina = (await db.rpc("rotina_diaria")).data;
    }
    if (resumo.avisos.length) status = "parcial";
  } catch (e: any) {
    status = "erro"; resumo.erro = String(e.message ?? e);
  }
  if (log.data) {
    await db.from("sync_log").update({ status, resumo, finalizado_em: new Date().toISOString() }).eq("id", log.data.id);
  }
  return resp(status === "erro" ? 500 : 200, { status, modo, resumo });
});
