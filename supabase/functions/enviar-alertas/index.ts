// Motor de alertas -> push no celular via ntfy (https://ntfy.sh). Versão Edge Function de financas/alertas.py.
// Chamada por pg_cron (x-cron-token) ou pelo app (JWT do usuário autorizado).
// corpo: { "modo": "rotina" | "teste" }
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
const brl = (v: unknown) => fmt.format(N(v)).replace(/ /g, " ");
const pct = (f: number) => `${(f * 100).toFixed(0)}%`;
const dataBR = (s?: string | null) => (s ? s.slice(0, 10).split("-").reverse().join("/") : "-");
const ddmm = (s: string) => dataBR(s).slice(0, 5);
const hojeSP = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const addDias = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const difDias = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const mesNome = (c: string) => `${MESES[+c.slice(5, 7) - 1]}/${c.slice(0, 4)}`;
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
  const saidas = fats.filter((f: Json) => f.status !== "paga").reduce((s: number, f: Json) => s + N(f.valor_total), 0) +
    divPend.reduce((s: number, d: Json) => s + N(d.valor), 0);
  return { entradas, saidas, divPend };
}

async function avaliar(db: SupabaseClient): Promise<Alerta[]> {
  const hoje = hojeSP(), comp = hoje.slice(0, 7), lim = addDias(hoje, DIAS), mes = mesNome(comp);
  const alertas: Alerta[] = [];
  const { entradas, saidas, divPend } = await resumoMes(db, comp);

  // 1) fluxo do mês
  if (entradas <= 0 && saidas > 0) {
    alertas.push({ tipo: "SEM_ENTRADAS", chaves: [`SEM_ENTRADAS:${comp}`], comp, prioridade: 3, tags: ["moneybag"],
      titulo: `Lance suas entradas de ${mes}`,
      msg: `Há ${brl(saidas)} em contas e faturas pendentes neste mês, mas nenhuma entrada lançada.\n` +
        `Cadastre salário e receitas no app para eu calcular saldo e déficit.` });
  } else if (saidas > entradas) {
    const caras = [...divPend].sort((a, b) => N(b.taxa_juros_mensal) - N(a.taxa_juros_mensal) || N(b.valor) - N(a.valor))
      .slice(0, 3).map((d) => `• ${d.descricao}: ${brl(d.valor)}${N(d.taxa_juros_mensal) ? ` (${N(d.taxa_juros_mensal).toFixed(2).replace(".", ",")}% a.m.)` : ""}`);
    alertas.push({ tipo: "DEFICIT", chaves: [`DEFICIT:${comp}`], comp, prioridade: 4, tags: ["rotating_light"],
      titulo: `Déficit de ${brl(saidas - entradas)} em ${mes}`,
      msg: `Entradas: ${brl(entradas)}\nSaídas pendentes: ${brl(saidas)}` +
        (caras.length ? `\n\nPriorize (juros mais altos):\n${caras.join("\n")}` : "") });
  } else if (entradas > 0 && saidas >= LIMIAR * entradas) {
    alertas.push({ tipo: "LIMITE_85", chaves: [`LIMITE_85:${comp}`], comp, prioridade: 3, tags: ["warning"],
      titulo: `${pct(saidas / entradas)} da renda comprometida`,
      msg: `Entradas: ${brl(entradas)}\nSaídas pendentes: ${brl(saidas)}\nSobram ${brl(entradas - saidas)} em ${mes}. Evite novas compras parceladas.` });
  }

  // 2) vencimentos próximos (hoje até hoje+DIAS)
  const [divV, fatV, contas] = await Promise.all([
    chk(db.from("dividas_compromissos").select("id,competencia,descricao,credor,valor,data_vencimento")
      .eq("status", "pendente").gte("data_vencimento", hoje).lte("data_vencimento", lim)),
    chk(db.from("faturas_cartao").select("id,competencia,valor_total,data_vencimento,contas_conectadas(nome,instituicao)")
      .in("status", ["aberta", "fechada"]).gte("data_vencimento", hoje).lte("data_vencimento", lim)),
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

  // 3) contas em atraso (últimos 45 dias)
  const desde = addDias(hoje, -45);
  const [divA, fatA] = await Promise.all([
    chk(db.from("dividas_compromissos").select("id,competencia,descricao,valor,data_vencimento")
      .in("status", ["pendente", "atrasado"]).lt("data_vencimento", hoje).gte("data_vencimento", desde)),
    chk(db.from("faturas_cartao").select("id,competencia,valor_total,data_vencimento,contas_conectadas(nome,instituicao)")
      .eq("status", "atrasada").gte("data_vencimento", desde)),
  ]);
  const atr = [
    ...divA.map((d: Json) => ({ chave: `ATRASO:divida:${d.id}:${d.data_vencimento}`, v: d.data_vencimento, valor: N(d.valor), nome: d.descricao })),
    ...fatA.filter((f: Json) => N(f.valor_total) > 0).map((f: Json) => ({ chave: `ATRASO:fatura:${f.id}:${f.data_vencimento}`,
      v: f.data_vencimento, valor: N(f.valor_total), nome: `Fatura ${nomeCartao(f.contas_conectadas)}` })),
  ].sort((a, b) => a.v.localeCompare(b.v));
  if (atr.length) {
    alertas.push({ tipo: "ATRASO", chaves: atr.map((i) => i.chave), comp, prioridade: 4, tags: ["exclamation"],
      titulo: `${atr.length === 1 ? "1 conta em atraso" : `${atr.length} contas em atraso`} · ${brl(atr.reduce((s, i) => s + i.valor, 0))}`,
      msg: listar(atr.map((i) => `• venceu ${ddmm(i.v)}: ${i.nome} ${brl(i.valor)}`)) +
        "\n\nSe já pagou, marque como paga no app.", _itens: atr } as Alerta & Json);
  }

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

// Envio pelo banco (pg_net): os IPs compartilhados das Edge Functions estouram a cota diária do ntfy.sh.
async function enviarPush(db: SupabaseClient, a: { titulo: string; msg: string; prioridade: number; tags: string[] }) {
  const id = await chk(db.rpc("enviar_ntfy", { p_titulo: a.titulo, p_msg: a.msg, p_prioridade: a.prioridade, p_tags: a.tags }));
  for (let i = 0; i < 12; i++) { // a requisição sai quando a transação termina; aguarda a resposta do ntfy
    await new Promise((r) => setTimeout(r, 1000));
    const st = await chk(db.rpc("status_ntfy", { p_id: id }));
    if (st?.status && st.status < 400) return;
    if (st?.status >= 400 || st?.erro) throw new Error(`ntfy ${st.status ?? ""}: ${st.erro ?? ""}`.trim());
  }
  // sem resposta em 12 s: a fila do banco envia em seguida; considera enviado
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
  const cfg = Object.fromEntries((await chk(db.from("config_interna").select("chave,valor")
    .in("chave", ["ntfy_topico", "ntfy_servidor"]))).map((r: Json) => [r.chave, r.valor]));
  const topico = cfg.ntfy_topico, servidor = cfg.ntfy_servidor || "https://ntfy.sh";
  if (!topico) return resp(500, { erro: "canal ntfy não configurado" });
  const agora = new Date().toISOString();

  try {
    if (corpo.modo === "teste") {
      const comp = hojeSP().slice(0, 7);
      const { entradas, saidas } = await resumoMes(db, comp);
      const t = { titulo: "✅ Notificações funcionando", prioridade: 3, tags: ["white_check_mark"],
        msg: `Você vai receber aqui os alertas de vencimento, atraso, déficit e limite.\n` +
          `${mesNome(comp)}: entradas ${brl(entradas)} · saídas pendentes ${brl(saidas)}` };
      await enviarPush(db, t);
      await db.from("historico_alertas").insert({ competencia: comp, tipo_alerta: "TESTE", chave_dedup: `TESTE:${agora}`,
        enviado_em: agora, canais: "push", mensagem: t.titulo });
      return resp(200, { enviados: 1, alertas: [t.titulo] });
    }

    const alertas = await avaliar(db);
    if (corpo.modo === "simular") {
      return resp(200, { simulacao: alertas.map((a) => ({ tipo: a.tipo, titulo: a.titulo, msg: a.msg, novos: a.chaves.length })) });
    }
    const todas = alertas.flatMap((a) => a.chaves);
    const ja = new Set(todas.length
      ? (await chk(db.from("historico_alertas").select("chave_dedup").in("chave_dedup", todas))).map((r: Json) => r.chave_dedup)
      : []);
    const enviados: string[] = [], falhas: string[] = [];
    for (const a of alertas as (Alerta & Json)[]) {
      const novas = a.chaves.filter((k) => !ja.has(k));
      if (!novas.length) continue;
      try {
        await enviarPush(db, a);
        await chk(db.from("historico_alertas").upsert(novas.map((k) => ({ competencia: a.comp, tipo_alerta: a.tipo,
          chave_dedup: k, enviado_em: agora, canais: "push", mensagem: a.titulo })), { onConflict: "chave_dedup" }));
        enviados.push(a.titulo);
      } catch (e: any) { falhas.push(`${a.titulo}: ${e.message}`); }
    }
    return resp(falhas.length && !enviados.length ? 502 : 200,
      { avaliados: alertas.length, enviados: enviados.length, alertas: enviados, falhas });
  } catch (e: any) {
    return resp(500, { erro: String(e.message ?? e) });
  }
});
