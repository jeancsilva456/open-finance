// Motor de alertas -> push no celular via Pushover.
// Chamada por pg_cron (x-cron-token) ou pelo app (JWT do usuário autorizado).
// corpo: { "modo": "rotina" | "teste" | "simular" | "cobranca" | "semanal", "simular"?: true }
// semanal: toda segunda, resumo da semana (gastos, categorias, orçamento, o que vence e como está o mês).
// cobranca: a cada 2h, lembra tudo que venceu (hoje ou antes) e ainda não foi marcado como pago.
// Canal: Pushover (config_interna pushover_token/pushover_user ou secrets).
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

const fimMes = (c: string) => new Date(Date.UTC(+c.slice(0, 4), +c.slice(5, 7), 0)).toISOString().slice(0, 10);
/** Gastos (view v_gastos: cartão pela data da compra + débitos da conta que são gasto) entre duas datas. */
async function gastosEntre(db: SupabaseClient, de: string, ate: string): Promise<Json[]> {
  return chk(db.from("v_gastos").select("origem,data,descricao,categoria,valor").gte("data", de).lte("data", ate).limit(10000));
}
const somaV = (l: Json[]) => l.reduce((s, g) => s + N(g.valor), 0);
function porCategoria(l: Json[]): Record<string, number> {
  const o: Record<string, number> = {};
  for (const g of l) o[g.categoria] = (o[g.categoria] ?? 0) + N(g.valor);
  return o;
}

async function resumoMes(db: SupabaseClient, comp: string) {
  const [receb, divs, fats, deb] = await Promise.all([
    chk(db.from("recebimentos").select("valor_previsto,valor_recebido,status").eq("competencia", comp)),
    chk(db.from("dividas_compromissos").select("id,descricao,valor,data_vencimento,taxa_juros_mensal,status").eq("competencia", comp)),
    chk(db.from("faturas_cartao").select("valor_total,status").eq("competencia", comp)),
    chk(db.from("v_gastos").select("valor").eq("origem", "conta").gte("data", comp + "-01").lte("data", fimMes(comp))),
  ]);
  const entradas = receb.reduce((s: number, r: Json) => s + (N(r.valor_recebido) || N(r.valor_previsto)), 0);
  const divPend = divs.filter((d: Json) => d.status !== "pago");
  // saídas do mês inteiro (pagas e pendentes) + débito/Pix/boletos da conta que são gasto, como no app
  const saidas = fats.reduce((s: number, f: Json) => s + N(f.valor_total), 0) + divs.reduce((s: number, d: Json) => s + N(d.valor), 0) + somaV(deb);
  return { entradas, saidas, divPend };
}

/** Orçamento por categoria (planejamento.orcamentos) x gastos do mês. */
async function orcamentoMes(db: SupabaseClient, comp: string) {
  const lim = (await db.from("planejamento").select("valor").eq("chave", "orcamentos").maybeSingle()).data?.valor ?? {};
  const cats = Object.entries(lim as Record<string, number>).filter(([, v]) => N(v) > 0);
  if (!cats.length) return [];
  const pc = porCategoria(await gastosEntre(db, comp + "-01", fimMes(comp)));
  return cats.map(([cat, v]) => ({ cat, limite: N(v), gasto: pc[cat] ?? 0, fr: (pc[cat] ?? 0) / N(v) })).sort((a, b) => b.fr - a.fr);
}

/** Cartões com o limite perto do fim. Aviso quando o disponível fica abaixo do valor escolhido no app
 *  (planejamento.alertas_limite[id]; padrão: 20% do limite) e outro, urgente, abaixo de 40% desse valor.
 *  Quando o disponível volta para cima do valor, o aviso é rearmado. */
async function limitesCartao(db: SupabaseClient, contas: Json[]): Promise<Alerta[]> {
  const comp = hojeSP().slice(0, 7);
  const cfg = (await db.from("planejamento").select("valor").eq("chave", "alertas_limite").maybeSingle()).data?.valor ?? {};
  const out: Alerta[] = [];
  for (const c of contas.filter((x: Json) => x.tipo === "CREDIT_CARD" && N(x.limite_total) > 1 && x.limite_disponivel != null)) {
    const lt = N(c.limite_total), ld = N(c.limite_disponivel);
    const alvo = cfg[c.id] != null ? N(cfg[c.id]) : Math.round(lt * (1 - LIM_CARTAO));
    if (!(alvo > 0)) continue;
    const urg = Math.round(alvo * 0.4), uso = (lt - ld) / lt;
    const quando = c.ultima_sincronizacao ? ` Dados do banco de ${ddmm(String(c.ultima_sincronizacao).slice(0, 10))}.` : "";
    if (ld > alvo) {
      await db.from("historico_alertas").delete().like("chave_dedup", `LIMCART:${c.id}:%`);
      continue;
    }
    const n = ld <= urg ? 2 : 1;
    out.push({ tipo: "LIMITE_CARTAO", chaves: [`LIMCART:${c.id}:${n}`], comp, prioridade: n === 2 ? 4 : 3, tags: ["credit_card"],
      titulo: n === 2 ? `🚨 ${nomeCartao(c)}: limite quase no fim, restam ${brl(ld)}` : `💳 ${nomeCartao(c)}: restam ${brl(ld)} de limite`,
      msg: `Usado ${pct(uso)} de ${brl(lt)}. Aviso configurado para quando sobrar menos de ${brl(alvo)}.` +
        (n === 2 ? " Pare de usar este cartão até pagar a fatura." : " Segure novas compras neste cartão.") + quando });
  }
  return out;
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
    chk(db.from("contas_conectadas").select("id,nome,instituicao,tipo,saldo,limite_total,limite_disponivel,manual,ultima_sincronizacao")),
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

  // 4) cartões perto do fim do limite
  alertas.push(...await limitesCartao(db, contas));
  // 5) orçamento por categoria: 80% ou mais do limite do mês
  const orc = (await orcamentoMes(db, comp)).filter((o) => o.fr >= 0.8);
  if (orc.length) {
    const estourou = orc.filter((o) => o.fr >= 1);
    alertas.push({ tipo: "ORCAMENTO", chaves: orc.map((o) => `ORC:${o.cat}:${comp}`), comp, prioridade: estourou.length ? 4 : 3, tags: ["dart"],
      titulo: estourou.length ? `Orçamento estourado: ${estourou.map((o) => o.cat).join(", ")}` : `Orçamento perto do limite: ${orc.map((o) => o.cat).join(", ")}`,
      msg: listar(orc.map((o) => `• ${o.cat}: ${brl(o.gasto)} de ${brl(o.limite)} (${pct(o.fr)})${o.fr >= 1 ? ` · passou ${brl(o.gasto - o.limite)}` : ` · restam ${brl(o.limite - o.gasto)}`}`)) });
  }
  return alertas;
}

/** Resumo da semana (segunda a domingo anteriores), enviado às segundas. */
async function semanal(db: SupabaseClient): Promise<Msg> {
  const hoje = hojeSP(), ate = addDias(hoje, -1), de = addDias(hoje, -7), antDe = addDias(hoje, -14), antAte = addDias(hoje, -8);
  const comp = hoje.slice(0, 7);
  const [sem, ant, divV, fatV, orc, mes] = await Promise.all([
    gastosEntre(db, de, ate), gastosEntre(db, antDe, antAte),
    chk(db.from("dividas_compromissos").select("descricao,valor,data_vencimento").eq("status", "pendente").gte("data_vencimento", hoje).lte("data_vencimento", addDias(hoje, 7))),
    chk(db.from("faturas_cartao").select("valor_total,data_vencimento,contas_conectadas(nome,instituicao)").in("status", ["aberta", "fechada"])
      .gte("data_vencimento", hoje).lte("data_vencimento", addDias(hoje, 7))),
    orcamentoMes(db, comp), resumoMes(db, comp),
  ]);
  const tot = somaV(sem), totAnt = somaV(ant);
  const cats = Object.entries(porCategoria(sem)).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const maiores = [...sem].sort((a, b) => N(b.valor) - N(a.valor)).slice(0, 3);
  const venc = [...divV.map((d: Json) => ({ v: d.data_vencimento, nome: d.descricao, valor: N(d.valor) })),
    ...fatV.filter((f: Json) => N(f.valor_total) > 0).map((f: Json) => ({ v: f.data_vencimento, nome: `Fatura ${nomeCartao(f.contas_conectadas)}`, valor: N(f.valor_total) }))]
    .sort((a, b) => a.v.localeCompare(b.v));
  const varia = totAnt > 0 ? tot / totAnt - 1 : null;
  const L: string[] = [];
  L.push(`Gastou ${brl(tot)} de ${ddmm(de)} a ${ddmm(ate)}` + (varia == null ? "" : Math.abs(varia) < 0.05 ? " (igual à semana anterior)."
    : ` (${varia > 0 ? "▲" : "▼"} ${pct(Math.abs(varia))} vs. semana anterior: ${brl(totAnt)}).`));
  if (cats.length) L.push(`\nOnde foi:\n${cats.map(([c, v]) => `• ${c}: ${brl(v)}`).join("\n")}`);
  if (maiores.length) L.push(`\nMaiores:\n${maiores.map((g) => `• ${ddmm(g.data)} ${String(g.descricao ?? "").slice(0, 34)}: ${brl(g.valor)}`).join("\n")}`);
  const orcAlerta = orc.filter((o) => o.fr >= 0.8);
  if (orcAlerta.length) L.push(`\nOrçamento do mês:\n${orcAlerta.map((o) => `• ${o.cat}: ${pct(o.fr)} (${brl(o.gasto)} de ${brl(o.limite)})`).join("\n")}`);
  L.push(venc.length ? `\nVence nos próximos 7 dias (${brl(venc.reduce((s, i) => s + i.valor, 0))}):\n${listar(venc.map((i) => `• ${ddmm(i.v)} ${i.nome}: ${brl(i.valor)}`))}`
    : "\nNada vence nos próximos 7 dias.");
  const res = mes.entradas - mes.saidas;
  L.push(`\n${mesNome(comp)}: entradas ${brl(mes.entradas)} · saídas ${brl(mes.saidas)} · ${res >= 0 ? "sobra" : "falta"} ${brl(Math.abs(res))}`);
  return { titulo: `🗓️ Sua semana · gastou ${brl(tot)}`, msg: L.join("\n"), prioridade: 3, tags: ["calendar"] };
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

// Pushover: canal único de notificação (limite por aplicação, não por IP)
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

const temPushover = () => !!(PO.token && PO.user);

async function enviarPush(_db: SupabaseClient, a: Msg): Promise<string> {
  if (!temPushover()) throw new Error("Pushover não configurado (config_interna pushover_token/pushover_user)");
  await enviarPushover(a);
  return "pushover";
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
      const t = { titulo: "✅ Pushover conectado", prioridade: 3, tags: ["white_check_mark"],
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

    // Logo depois de cada sincronização: avisa na hora quando um cartão passa do ponto (uma vez por nível)
    if (corpo.modo === "limites") {
      const contas = await chk(db.from("contas_conectadas").select("id,nome,instituicao,tipo,limite_total,limite_disponivel,ultima_sincronizacao"));
      const al = await limitesCartao(db, contas), chaves = al.flatMap((a) => a.chaves);
      const ja = new Set(chaves.length ? (await chk(db.from("historico_alertas").select("chave_dedup").in("chave_dedup", chaves))).map((h: Json) => h.chave_dedup) : []);
      const novos = al.filter((a) => a.chaves.some((k) => !ja.has(k)));
      if (corpo.simular) return resp(200, { simulacao: al.map((a) => ({ tipo: a.tipo, titulo: a.titulo, msg: a.msg })), novos: novos.length });
      const enviados: string[] = [], falhas: string[] = [];
      for (const a of novos) {
        try {
          await enviarPush(db, a); enviados.push(a.titulo);
          await db.from("historico_alertas").insert(a.chaves.map((k) => ({ competencia: a.comp, tipo_alerta: a.tipo, chave_dedup: k, canais: "push", mensagem: a.titulo })));
        } catch (e: any) { falhas.push(`${a.titulo}: ${e.message}`); }
      }
      return resp(falhas.length && !enviados.length ? 502 : 200, { enviados: enviados.length, alertas: enviados, falhas });
    }

    if (corpo.modo === "semanal") {
      const m = await semanal(db);
      if (m.msg.length > 1024) m.msg = m.msg.slice(0, 1000).replace(/\n[^\n]*$/, "") + "\n… (veja no app)";
      if (corpo.simular) return resp(200, { simulacao: [{ tipo: "SEMANAL", titulo: m.titulo, msg: m.msg }] });
      const canal = await enviarPush(db, m);
      return resp(200, { enviados: 1, canal, alertas: [m.titulo] });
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
