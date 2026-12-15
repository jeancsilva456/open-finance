// Motor de alertas -> push no celular via Pushover. Versão Edge Function de financas/alertas.py.
// Chamada por pg_cron (x-cron-token) ou pelo app (JWT do usuário autorizado).
// corpo: { "modo": "rotina" | "teste" | "simular" | "cobranca", "simular"?: true }
// cobranca: a cada 2h, lembra tudo que venceu (hoje ou antes) e ainda não foi marcado como pago.
// Canal: Pushover (config_interna pushover_token/pushover_user ou secrets); ntfy só enquanto o Pushover não estiver configurado.
import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@2";

type Json = Record<string, any>;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-cron-token, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const LIMIAR = Number(Deno.env.get("LIMIAR_ATENCAO") ?? 0.85);
const DIAS = Number(Deno.env.get("DIAS_VENCIMENTO") ?? 3);
const LIM_CARTAO = Number(Deno.env.get("LIMIAR_CARTAO") ?? 0.8);
const MAX_ITENS = 8;

const N = (v: unknown) => Number(v ?? 0);
const fmt = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const brl = (v: unknown) => fmt.format(N(v)).replace(/\u00a0/g, " ");
const pct = (f: number) => `${(f * 100).toFixed(0)}%`;
const dataBR = (s?: string | null) => (s ? s.slice(0, 10).split("-").reverse().join("/") : "-");
const ddmm = (s: string) => dataBR(s).slice(0, 5);
const hojeSP = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const addDias = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const difDias = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const mesNome = (c: string) => `${MESES[+c.slice(5, 7) - 1]}/${c.slice(0, 4)}`;
const addMes = (c: string, n: number) => new Date(Date.UTC(+c.slice(0, 4), +c.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
const quando = (d: number) => (d === 0 ? "HOJE" : d === 1 ? "amanhã" : `em ${d} dias`);
const nomeCartao = (c?: Json | null) => String(c?.nome || c?.instituicao || "cartão").trim();

interface Alerta { tipo: string; chaves: string[]; comp: string; titulo: string; msg: string; prioridade: number; tags: string[] }

async function chk(p: PromiseLike<{ data: any; error: any }>): Promise<any> {
  const { data, error } = await p;
  if (error) throw new Error(error.message ?? JSON.stringify(error));
  return data;
}

function listar(itens: string[]): string {
  const extra = itens.length - MAX_ITENS;
  return itens.slice(0, MAX_ITENS).join("\n") + (extra > 0 ? `\n… e mais ${extra}` : "");
}

async function resumoMes(db: SupabaseClient, comp: string) {
  const [receb, divs, fats] = await Promise.all([
    chk(db.from("recebimentos").select("valor_previsto,valor_recebido,status").eq("competencia", comp)),
    chk(db.from("dividas_compromissos").select("id,descricao,valor,data_vencimento,taxa_juros_mensal,status").eq("competencia", comp)),
    chk(db.from("faturas_cartao").select("valor_total,status").eq("competencia", comp)),
  ]);
  const entradas = receb.reduce((s: number, r: Json) => s + (N(r.valor_recebido) || N(r.valor_previsto)), 0);
  const divPend = divs.filter((d: Json) => d.status !== "pago");
  // saídas do mês inteiro (pagas e pendentes), como no app: o comprometimento é sobre o mês todo
  const saidas = fats.reduce((s: number, f: Json) => s + N(f.valor_total), 0) + divs.reduce((s: number, d: Json) => s + N(d.valor), 0);
  return { entradas, saidas, divPend };
}

async function avaliar(db: SupabaseClient): Promise<Alerta[]> {
  const hoje = hojeSP(), amanha = addDias(hoje, 1), comp = hoje.slice(0, 7), lim = addDias(hoje, DIAS), mes = mesNome(comp);
  const alertas: Alerta[] = [];
  const { entradas, saidas, divPend } = await resumoMes(db, comp);

  // 1) fluxo do mês
  if (entradas <= 0 && saidas > 0) {
    alertas.push({ tipo: "SEM_ENTRADAS", chaves: [`SEM_ENTRADAS:${comp}`], comp, prioridade: 3, tags: ["moneybag"],
      titulo: `Lance suas entradas de ${mes}`,
      msg: `Há ${brl(saidas)} em contas e faturas neste mês, mas nenhuma entrada lançada.\n` +
        `Cadastre salário e receitas no app para eu calcular saldo e déficit.` });
  } else if (saidas > entradas) {
    const caras = [...divPend].sort((a, b) => N(b.taxa_juros_mensal) - N(a.taxa_juros_mensal) || N(b.valor) - N(a.valor))
      .slice(0, 3).map((d) => `• ${d.descricao}: ${brl(d.valor)}${N(d.taxa_juros_mensal) ? ` (${N(d.taxa_juros_mensal).toFixed(2).replace(".", ",")}% a.m.)` : ""}`);
    alertas.push({ tipo: "DEFICIT", chaves: [`DEFICIT:${comp}`], comp, prioridade: 4, tags: ["rotating_light"],
      titulo: `Déficit de ${brl(saidas - entradas)} em ${mes}`,
      msg: `Entradas: ${brl(entradas)}\nSaídas do mês: ${brl(saidas)}` +
        (caras.length ? `\n\nPriorize (juros mais altos):\n${caras.join("\n")}` : "") });
  } else if (entradas > 0 && saidas >= LIMIAR * entradas) {
    alertas.push({ tipo: "LIMITE_85", chaves: [`LIMITE_85:${comp}`], comp, prioridade: 3, tags: ["warning"],
      titulo: `${pct(saidas / entradas)} da renda comprometida`,
      msg: `Entradas: ${brl(entradas)}\nSaídas do mês: ${brl(saidas)}\nSobram ${brl(entradas - saidas)} em ${mes}. Evite novas compras parceladas.` });
  }

  // 1b) próximos 2 meses: contas e faturas já lançadas acima da renda (a do mês ou, sem lançamento, a deste mês)
  for (const k of [1, 2]) {
    const c = addMes(comp, k), r = await resumoMes(db, c);
    const renda = r.entradas > 0 ? r.entradas : entradas;
    if (renda > 0 && r.saidas > renda) {
      alertas.push({ tipo: "DEFICIT", chaves: [`DEFICIT:${c}`], comp: c, prioridade: 3, tags: ["rotating_light"],
        titulo: `${mesNome(c)}: dívidas acima da renda`,
        msg: `Contas e faturas já lançadas: ${brl(r.saidas)}\nRenda${r.entradas > 0 ? "" : " (estimada pela deste mês)"}: ${brl(renda)}\n` +
          `Faltam ${brl(r.saidas - renda)}, sem contar novos gastos no cartão. Ajuste agora: troque vencimentos, corte gastos ou veja o plano "Pagar com cartão" no app.` });
    }
  }

  // 2) vencimentos próximos (amanhã até hoje+DIAS); o dia do vencimento e os atrasos ficam com a cobrança a cada 2h
  const [divV, fatV, contas] = await Promise.all([
    chk(db.from("dividas_compromissos").select("id,competencia,descricao,credor,valor,data_vencimento")
      .eq("status", "pendente").gte("data_vencimento", amanha).lte("data_vencimento", lim)),
    chk(db.from("faturas_cartao").select("id,competencia,valor_total,data_vencimento,contas_conectadas(nome,instituicao)")
      .in("status", ["aberta", "fechada"]).gte("data_vencimento", amanha).lte("data_vencimento", lim)),
    chk(db.from("contas_conectadas").select("id,nome,instituicao,tipo,saldo,limite_total,limite_disponivel,manual")),
  ]);
  const venc = [
    ...divV.map((d: Json) => ({ chave: `VENC:divida:${d.id}:${d.data_vencimento}`, comp: d.competencia, v: d.data_vencimento,
      valor: N(d.valor), nome: d.descricao + (d.credor ? ` (${d.credor})` : "") })),
    ...fatV.filter((f: Json) => N(f.valor_total) > 0).map((f: Json) => ({ chave: `VENC:fatura:${f.id}:${f.data_vencimento}`,
      comp: f.competencia, v: f.data_vencimento, valor: N(f.valor_total), nome: `Fatura ${nomeCartao(f.contas_conectadas)}` })),
  ].sort((a, b) => a.v.localeCompare(b.v));
  if (venc.length) {
    const total = venc.reduce((s, i) => s + i.valor, 0);
    const cc = contas.filter((c: Json) => c.tipo === "CHECKING" && c.saldo != null);
    const saldo = cc.length ? cc.reduce((s: number, c: Json) => s + N(c.saldo), 0) : null;
    const urgente = venc.some((i) => difDias(i.v, hoje) <= 1);
    alertas.push({ tipo: "VENCIMENTO_PROXIMO", chaves: venc.map((i) => i.chave), comp, prioridade: urgente ? 4 : 3, tags: ["calendar"],
      titulo: `${venc.length === 1 ? "1 conta vence" : `${venc.length} contas vencem`} até ${ddmm(lim)} · ${brl(total)}`,
      msg: listar(venc.map((i) => `• ${ddmm(i.v)} (${quando(difDias(i.v, hoje))}) ${i.nome}: ${brl(i.valor)}`)) +
        (saldo != null ? `\n\nSaldo em conta: ${brl(saldo)}${saldo < total ? ` (faltam ${brl(total - saldo)})` : ""}` : ""),
      _itens: venc } as Alerta & Json);
  }

  // 3) atrasos: cobertos pela cobrança a cada 2h (modo "cobranca")

  // 4) cartões perto do limite
  for (const c of contas.filter((x: Json) => x.tipo === "CREDIT_CARD" && N(x.limite_total) > 0 && x.limite_disponivel != null)) {
    const uso = (N(c.limite_total) - N(c.limite_disponivel)) / N(c.limite_total);
    if (uso >= LIM_CARTAO) {
      alertas.push({ tipo: "LIMITE_CARTAO", chaves: [`LIMCART:${c.id}:${comp}`], comp, prioridade: 3, tags: ["credit_card"],
        titulo: `${nomeCartao(c)}: ${pct(uso)} do limite usado`,
        msg: `Disponível ${brl(c.limite_disponivel)} de ${brl(c.limite_total)}. Segure novas compras neste cartão.` });
    }
  }
  return alertas;
}

/** Cobrança: um aviso por conta que vence hoje ou já venceu (últimos 45 dias) e não está paga,
 *  com o botão "Pagar no Mercado Pago" (abre o app Finanças em financas://pagar/<tipo>/<id>). */
async function cobranca(db: SupabaseClient, alvo?: string): Promise<(Msg & { comp: string; chave: string })[]> {
  const hoje = hojeSP(), desde = addDias(hoje, -45);
  const [tipoAlvo, idAlvo] = (alvo ?? "").split(":");
  const [divs, fats] = alvo ? await Promise.all([ // teste: só a conta escolhida, qualquer data
    tipoAlvo === "divida" ? chk(db.from("dividas_compromissos").select("*").eq("id", +idAlvo)) : [],
    tipoAlvo === "fatura" ? chk(db.from("faturas_cartao").select("*,contas_conectadas(nome,instituicao)").eq("id", +idAlvo)) : [],
  ]) : await Promise.all([
    chk(db.from("dividas_compromissos").select("*")
      .in("status", ["pendente", "atrasado"]).gte("data_vencimento", desde).lte("data_vencimento", hoje)),
    chk(db.from("faturas_cartao").select("*,contas_conectadas(nome,instituicao)")
      .in("status", ["aberta", "fechada", "atrasada"]).gte("data_vencimento", desde).lte("data_vencimento", hoje)),
  ]);
  const itens = [
    ...divs.map((d: Json) => ({ tipo: "divida", id: d.id, v: d.data_vencimento, valor: N(d.valor),
      nome: d.descricao + (d.credor ? ` (${d.credor})` : ""), pix: !!(d.pix_chave || d.pix_codigo) })),
    ...fats.filter((f: Json) => N(f.valor_total) > 0).map((f: Json) => ({ tipo: "fatura", id: f.id, v: f.data_vencimento,
      valor: N(f.valor_total), nome: `Fatura ${nomeCartao(f.contas_conectadas)}`, pix: !!f.pix_codigo })),
  ].sort((a, b) => a.v.localeCompare(b.v));
  return itens.map((i) => {
    const d = difDias(hoje, i.v);
    const como = i.pix ? "O botão copia o Pix e abre o Mercado Pago."
      : i.tipo === "fatura" ? "O botão abre o Mercado Pago: a fatura está em Contas e serviços › A pagar."
      : "O botão abre o Mercado Pago (Contas e serviços › A pagar).";
    return {
      comp: i.v.slice(0, 7), chave: `${i.tipo}:${i.id}`, prioridade: 4, tags: ["bell"],
      titulo: `${alvo ? "🧪 TESTE · " : "🔔 "}${d <= 0 ? (d === 0 ? "Vence HOJE" : `Vence ${ddmm(i.v)}`) : `Venceu há ${d === 1 ? "1 dia" : `${d} dias`}`}: ${i.nome} · ${brl(i.valor)}`,
      msg: `${i.nome}\n${brl(i.valor)} · vencimento ${ddmm(i.v)}\n\n${como}\nDepois, marque como paga no app para parar os lembretes.`,
      url: `financas://pagar/${i.tipo}/${i.id}`, url_title: "💸 Pagar no Mercado Pago",
    };
  });
}

type Msg = { titulo: string; msg: string; prioridade: number; tags: string[]; url?: string; url_title?: string };
const limpa = (v?: string) => (v ?? "").trim().replace(/^["'\s]+|["'\s]+$/g, "");

// Credenciais do Pushover: secrets PUSHOVER_TOKEN/PUSHOVER_USER ou config_interna (pushover_token/pushover_user)
const PO = { token: "", user: "" };
async function carregarPushover(db: SupabaseClient) {
  const cfg = Object.fromEntries(((await db.from("config_interna").select("chave,valor")
    .in("chave", ["pushover_token", "pushover_user"])).data || []).map((r: Json) => [r.chave, r.valor]));
  PO.token = limpa(Deno.env.get("PUSHOVER_TOKEN")) || limpa(cfg.pushover_token);
  PO.user = limpa(Deno.env.get("PUSHOVER_USER")) || limpa(cfg.pushover_user);
}

// Pushover: canal principal quando configurado (limite por aplicação, não por IP)
async function enviarPushover(a: Msg) {
  const { token, user } = PO;
  const r = await fetch("https://api.pushover.net/1/messages.json", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ token, user, title: a.titulo.slice(0, 250), message: a.msg.slice(0, 1024),
      priority: a.prioridade >= 4 ? 1 : 0, ...(a.url ? { url: a.url.slice(0, 512), url_title: (a.url_title ?? "").slice(0, 100) } : {}), ...(Deno.env.get("PUSHOVER_SOM") ? { sound: Deno.env.get("PUSHOVER_SOM") } : {}) }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.status !== 1) {
    const motivo = (j.errors || []).join("; ") || "falha";
    throw new Error(`pushover ${r.status}: ${/token/i.test(motivo) ? "API Token inválido (precisa ser o token da aplicação, começa com 'a')" : motivo}`);
  }
}

// ntfy pelo banco (pg_net): os IPs compartilhados das Edge Functions estouram a cota diária do ntfy.sh
async function enviarNtfy(db: SupabaseClient, a: Msg) {
  const id = await chk(db.rpc("enviar_ntfy", { p_titulo: a.titulo, p_msg: a.msg, p_prioridade: a.prioridade, p_tags: a.tags }));
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const st = await chk(db.rpc("status_ntfy", { p_id: id }));
    if (st?.status && st.status < 400) return;
    if (st?.status >= 400 || st?.erro) throw new Error(`ntfy ${st.status ?? ""}: ${st.erro ?? ""}`.trim());
  }
}

const temPushover = () => !!(PO.token && PO.user);

/** Pushover é o canal único quando configurado; o ntfy só é usado enquanto o Pushover não estiver configurado. */
async function enviarPush(db: SupabaseClient, a: Msg): Promise<string> {
  if (temPushover()) { await enviarPushover(a); return "pushover"; }
  await enviarNtfy(db, a);
  return "ntfy";
}

function chaveAdmin(): string {
  try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default; if (k) return k; } catch { /* legada */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}
const resp = (status: number, body: Json) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, chaveAdmin(), { auth: { persistSession: false } });

  let origem = "";
  const tokenCron = req.headers.get("x-cron-token");
  if (tokenCron) {
    const cfg = await db.from("config_interna").select("valor").eq("chave", "cron_token").maybeSingle();
    if (cfg.data?.valor === tokenCron) origem = "agendamento";
  } else {
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data } = jwt ? await db.auth.getUser(jwt) : { data: { user: null } };
    const email = data.user?.email?.toLowerCase();
    if (email && (await db.from("app_usuarios").select("email").ilike("email", email).maybeSingle()).data) origem = "app";
  }
  if (!origem) return resp(401, { erro: "não autorizado" });

  const corpo = await req.json().catch(() => ({}));
  await carregarPushover(db);

  try {
    if (corpo.modo === "teste") {
      const comp = hojeSP().slice(0, 7);
      const { entradas, saidas } = await resumoMes(db, comp);
      const t = { titulo: temPushover() ? "✅ Pushover conectado" : "✅ Notificações funcionando", prioridade: 3, tags: ["white_check_mark"],
        msg: `Você vai receber aqui os alertas de vencimento, atraso, déficit e limite.\n` +
          `${mesNome(comp)}: entradas ${brl(entradas)} · saídas ${brl(saidas)}` };
      const canal = await enviarPush(db, t);
      return resp(200, { enviados: 1, canal, alertas: [t.titulo] });
    }

    if (corpo.modo === "cobranca") {
      const alvo = /^(divida|fatura):\d+$/.test(String(corpo.item ?? "")) ? String(corpo.item) : undefined;
      const msgs = await cobranca(db, alvo);
      if (!msgs.length) return resp(200, { enviados: 0, motivo: "nada vencido em aberto" });
      if (corpo.simular) return resp(200, { simulacao: msgs.map((m) => ({ tipo: "COBRANCA", titulo: m.titulo, msg: m.msg, url: m.url })) });
      const enviados: string[] = [], falhas: string[] = [];
      for (const m of msgs) {
        try { await enviarPush(db, m); enviados.push(m.titulo); } catch (e: any) { falhas.push(`${m.titulo}: ${e.message}`); }
      }
      return resp(falhas.length && !enviados.length ? 502 : 200, { enviados: enviados.length, alertas: enviados, falhas });
    }

    const alertas = await avaliar(db);
    if (corpo.modo === "simular") {
      return resp(200, { simulacao: alertas.map((a) => ({ tipo: a.tipo, titulo: a.titulo, msg: a.msg, novos: a.chaves.length })) });
    }
    // Resumo diário (10h e 16h): sempre envia, mesmo que os avisos já tenham saído antes
    const comp = hojeSP().slice(0, 7);
    let titulo: string, msg: string;
    if (alertas.length) {
      titulo = `📋 Resumo de hoje · ${alertas.length === 1 ? "1 aviso" : `${alertas.length} avisos`}`;
      msg = alertas.map((a) => `▸ ${a.titulo}\n${a.msg}`).join("\n\n");
    } else {
      const { entradas, saidas } = await resumoMes(db, comp);
      titulo = "✅ Tudo em dia";
      msg = `Nada vence nos próximos ${DIAS} dias.\n` +
        `${mesNome(comp)}: entradas ${brl(entradas)} · saídas ${brl(saidas)}`;
    }
    if (msg.length > 1024) msg = msg.slice(0, 1000).replace(/\n[^\n]*$/, "") + "\n… (veja no app)";
    const prioridade = Math.max(3, ...alertas.map((a) => a.prioridade));
    try {
      const canal = await enviarPush(db, { titulo, msg, prioridade, tags: ["clipboard"] });
      return resp(200, { avaliados: alertas.length, enviados: 1, canal, alertas: [titulo] });
    } catch (e: any) {
      return resp(502, { avaliados: alertas.length, enviados: 0, falhas: [e.message] });
    }
  } catch (e: any) {
    return resp(500, { erro: String(e.message ?? e) });
  }
});
