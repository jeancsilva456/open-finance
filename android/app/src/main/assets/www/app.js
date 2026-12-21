/* Finanças — app Android (WebView) sobre Supabase. Sem dependências.
 * Auth: Supabase Auth (GoTrue) por e-mail/senha.  Dados: PostgREST (/rest/v1) com RLS.
 * As regras de fluxo replicam financas/fluxo.py e financas/alertas.py. */
"use strict";

const LIMIAR_ATENCAO = 0.85, LIMIAR_CARTAO = 0.8, DIAS_VENC = 3;
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtBRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const brl = (v) => fmtBRL.format(Number(v || 0));
const pct = (f) => (f == null || !isFinite(f) ? "—" : (f * 100).toFixed(1).replace(".", ",") + "%");
const num = (v) => Number(v || 0);
const cent = (v) => Math.round(num(v) * 100) / 100;
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hojeISO = () => iso(new Date());
const dataBR = (s) => (s ? s.slice(0, 10).split("-").reverse().join("/") : "—");
const compDe = (s) => s.slice(0, 7);
const diasAte = (s) => Math.round((new Date(s + "T00:00:00") - new Date(hojeISO() + "T00:00:00")) / 864e5);
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const compTitulo = (c) => `${MESES[+c.slice(5, 7) - 1]} ${c.slice(0, 4)}`;
function addMeses(isoData, n) {
  const [a, m, d] = isoData.split("-").map(Number);
  const alvo = new Date(a, m - 1 + n, 1);
  const ultimo = new Date(alvo.getFullYear(), alvo.getMonth() + 1, 0).getDate();
  alvo.setDate(Math.min(d, ultimo));
  return iso(alvo);
}
function parseValor(t) {
  let s = String(t).replace(/R\$|\s/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ""); // "5.000" = cinco mil
  const v = Number(s);
  if (!isFinite(v)) throw new Error("Valor inválido");
  return cent(v);
}
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "g-" + Date.now() + "-" + Math.random().toString(16).slice(2));

/* ------------------------------------------------------------------ ícones, categorias e bancos */
const ICONES = {
  inicio: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  cartao: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6 15h4"/>',
  lista: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3.5 6 1 1 2-2M3.5 12l1 1 2-2M3.5 18l1 1 2-2"/>',
  plano: '<circle cx="12" cy="12" r="9"/><path d="M12 3v9l6.4 6.4"/>',
  mais: '<path d="M12 5v14M5 12h14"/>',
  ajustes: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14.6-4.5L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.6 4.5L20 16"/><path d="M20 20v-4h-4"/>',
  esq: '<path d="m15 18-6-6 6-6"/>',
  dir: '<path d="m9 18 6-6-6-6"/>',
  calendario: '<rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  alerta: '<path d="M10.3 4.3 2.6 18a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0z"/><path d="M12 10v4M12 17.5v.01"/>',
  grafico: '<path d="M4 20V11M10 20V5M16 20v-6M21 20H3"/>',
  escudo: '<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.6 7.5 9.5 4.3-.9 7.5-4.9 7.5-9.5V6z"/><path d="m8.8 12 2.3 2.3 4.2-4.6"/>',
  invest: '<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  dica: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3z"/>',
  relogio: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  ok: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.8 2.8L16 9.5"/>',
  carteira: '<path d="M4 7V6a2 2 0 0 1 2-2h11v3"/><rect x="3" y="7" width="18" height="13" rx="2.5"/><path d="M16 13.5h2"/>',
  receber: '<path d="M12 3v12m-4.5-4.5L12 15l4.5-4.5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  pagar: '<path d="M12 21V9m-4.5 4.5L12 9l4.5 4.5"/><path d="M4 7V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2"/>',
  alvo: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>',
  banco: '<path d="M3 10h18L12 4z"/><path d="M5 10v8M9.7 10v8M14.3 10v8M19 10v8M3 20.5h18"/>',
  sino: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  pizza: '<path d="M12 3a9 9 0 1 0 9 9h-9z"/><path d="M15 3.5A9 9 0 0 1 20.5 9H15z"/>',
  sair: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l5-5-5-5M15 12H4"/>',
  chat: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
  lixo: '<path d="M4 7h16M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  folga: '<path d="M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z"/><path d="M8.5 12h7M12 8.5v7"/>',
};
const ic = (n, cls = "") => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONES[n] || ""}</svg>`;
/** Cabeçalho de card com ícone. */
const cab = (icone, titulo, extra = "") =>
  `<div class="card-cab"><span class="card-ic">${ic(icone)}</span><h2>${titulo}</h2>${extra}</div>`;

// categoria -> [emoji, grupo]; grupo: ess (essencial) | est (estilo de vida) | out (outros)
const CATS = {
  "pix e transferências": ["💸", "out"], "contas e boletos": ["🧾", "ess"],
  "supermercado": ["🛒", "ess"], "combustível": ["⛽", "ess"], "farmácia": ["💊", "ess"], "saúde": ["🩺", "ess"],
  "moradia": ["🏠", "ess"], "educação": ["🎓", "ess"], "telecom": ["📱", "ess"], "transporte": ["🚌", "ess"],
  "seguros": ["🛡️", "ess"], "impostos e taxas": ["🏛️", "ess"], "impostos": ["🏛️", "ess"], "serviços": ["🧾", "ess"],
  "veículo": ["🚗", "ess"], "pets": ["🐾", "ess"], "financiamento": ["🏦", "ess"], "dívidas": ["🏦", "ess"],
  "empréstimo": ["🏦", "ess"], "contas": ["💡", "ess"], "água e luz": ["💡", "ess"], "salário": ["💼", "out"],
  "compras": ["🛍️", "est"], "alimentação": ["🍽️", "est"], "lazer": ["🎉", "est"], "viagem": ["✈️", "est"],
  "assinaturas": ["📺", "est"], "eletrônicos": ["💻", "est"], "acessórios": ["⌚", "est"], "vestuário": ["👕", "est"],
  "beleza": ["💄", "est"], "entretenimento": ["🎬", "est"], "presentes": ["🎁", "est"],
  "transferências": ["🔁", "out"], "juros e encargos": ["⚠️", "out"], "outros": ["🏷️", "out"],
};
const infoCat = (n) => CATS[String(n || "outros").toLowerCase().trim()] || ["🏷️", "out"];
const emoji = (n) => `<span class="emoji" aria-hidden="true">${infoCat(n)[0]}</span>`;

const BANCOS = [
  [/nubank|nu pagamentos/i, "#820ad1", "Nu"], [/ita[uú]/i, "#ec7000", "Itaú"], [/caixa/i, "#005ca9", "CX"],
  [/santander/i, "#ec0000", "S"], [/pic ?pay/i, "#11c76f", "Pic"], [/mercado ?pago/i, "#009ee3", "MP"],
  [/bradesco/i, "#cc092f", "B"], [/banco do brasil/i, "#003da5", "BB"], [/\binter\b/i, "#ff7a00", "In"],
  [/\bpan\b/i, "#0091d0", "PAN"], [/brasilcard/i, "#283b8f", "BC"], [/\bc6\b/i, "#2b2b2b", "C6"], [/xp\b/i, "#111111", "XP"],
];
function banco(c) {
  const t = `${c?.instituicao || ""} ${c?.nome || ""}`;
  const b = BANCOS.find(([re]) => re.test(t));
  if (b) return { cor: b[1], sigla: b[2] };
  const letras = (String(c?.nome || c?.instituicao || "?").match(/[A-Za-zÀ-ú]/g) || ["?"]).slice(0, 2).join("");
  return { cor: "#64748b", sigla: letras.toUpperCase() };
}
const avatar = (c, peq = false) => { const b = banco(c); return `<span class="avatar${peq ? " peq" : ""}" style="--av:${b.cor}">${esc(b.sigla)}</span>`; };
const soma = (lista, f = (x) => x) => lista.reduce((s, x) => s + num(f(x)), 0);

/* ------------------------------------------------------------------ armazenamento */
const store = {
  get(k, d = null) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sem storage */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

/* ------------------------------------------------------------------ Supabase */
const sb = {
  cfg() {
    const c = store.get("cfg", {}) || {};
    const base = window.APP_CONFIG || {};
    return { url: (c.url || base.url || "").replace(/\/+$/, ""), key: c.key || base.anonKey || "" };
  },
  sessao: store.get("sessao"),

  async auth(corpo, tipo) {
    const { url, key } = this.cfg();
    const r = await fetch(`${url}/auth/v1/token?grant_type=${tipo}`, {
      method: "POST", headers: { apikey: key, "Content-Type": "application/json" }, body: JSON.stringify(corpo),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error_description || j.msg || j.message || `Erro ${r.status} no login`);
    this.sessao = { token: j.access_token, refresh: j.refresh_token, expira: j.expires_at || Date.now() / 1000 + j.expires_in, email: j.user?.email };
    store.set("sessao", this.sessao);
  },
  login(email, senha) { return this.auth({ email, password: senha }, "password"); },
  async cadastrar(email, senha) {
    const { url, key } = this.cfg();
    const r = await fetch(`${url}/auth/v1/signup`, {
      method: "POST", headers: { apikey: key, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: senha }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.msg || j.error_description || j.message || `Erro ${r.status} ao criar acesso`);
    if (j.access_token) { // confirmação de e-mail desligada: já entra
      this.sessao = { token: j.access_token, refresh: j.refresh_token, expira: j.expires_at, email: j.user?.email };
      store.set("sessao", this.sessao);
      return true;
    }
    return false;
  },
  async garantirToken() {
    if (!this.sessao) throw new Error("sem sessão");
    if (this.sessao.expira - Date.now() / 1000 < 60) await this.auth({ refresh_token: this.sessao.refresh }, "refresh_token");
  },
  sair() { this.sessao = null; store.del("sessao"); },

  async req(metodo, caminho, corpo, extra = {}) {
    await this.garantirToken();
    const { url, key } = this.cfg();
    const r = await fetch(`${url}/rest/v1/${caminho}`, {
      method: metodo,
      headers: { apikey: key, Authorization: `Bearer ${this.sessao.token}`, "Content-Type": "application/json", ...extra },
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
    if (r.status === 401) { this.sair(); mostrarLogin("Sessão expirada. Entre de novo."); throw new Error("401"); }
    const txt = await r.text();
    const j = txt ? JSON.parse(txt) : null;
    if (!r.ok) throw new Error(j?.message || `Erro ${r.status}`);
    return j;
  },
  get: (tabela, q) => sb.req("GET", `${tabela}?${q}`),
  inserir: (tabela, linhas) => sb.req("POST", tabela, linhas, { Prefer: "return=representation" }),
  atualizar: (tabela, filtro, dados) => sb.req("PATCH", `${tabela}?${filtro}`, dados, { Prefer: "return=representation" }),
  excluir: (tabela, filtro) => sb.req("DELETE", `${tabela}?${filtro}`),
};

/* ------------------------------------------------------------------ estado */
const E = {
  comp: hojeISO().slice(0, 7),
  aba: "painel",
  segContas: "dividas",
  segLancar: "divida",
  periodo: "mes",        // anteriores | mes | futuros (aba Dívidas)
  soPend: false,         // só pendentes
  cartaoSel: null,       // id do cartão aberto na aba Cartões
  segCartao: "faturas",  // faturas (lançamentos) | parcelados
  faturaAberta: null,    // fatura selecionada no detalhe do cartão (id) ou "todas"
  txCartao: {},          // todos os lançamentos por cartão (para "Todas")
  busca: "",
  txFatura: {},          // compras por fatura (carregadas sob demanda)
  todas: null,           // dívidas/faturas de todos os meses + compras parceladas
  d: null, // dados carregados
};

async function carregar() {
  const c = E.comp, hoje = hojeISO(), lim = iso(new Date(Date.now() + DIAS_VENC * 864e5));
  document.body.classList.add("carregando");
  try {
    const gastosDesde = addMeses((c < hojeComp() ? c : hojeComp()) + "-01", -3);
    const [receb, dividas, faturas, contas, hist, vencD, vencF, logSync, gastos] = await Promise.all([
      sb.get("recebimentos", `competencia=eq.${c}&order=data_prevista.asc.nullslast`),
      sb.get("dividas_compromissos", `competencia=eq.${c}&order=data_vencimento.asc`),
      sb.get("faturas_cartao", `competencia=eq.${c}&select=*,contas_conectadas(nome,instituicao)&order=data_vencimento.asc`),
      sb.get("contas_conectadas", `order=tipo.asc,nome.asc`),
      carregarHistorico(c),
      sb.get("dividas_compromissos", `status=eq.pendente&data_vencimento=gte.${hoje}&data_vencimento=lte.${lim}&order=data_vencimento.asc`),
      sb.get("faturas_cartao", `status=in.(aberta,fechada)&data_vencimento=gte.${hoje}&data_vencimento=lte.${lim}&select=*,contas_conectadas(nome,instituicao)`),
      sb.get("sync_log", `modo=eq.sync&order=id.desc&limit=1`).catch(() => []),
      sb.get("v_gastos", `data=gte.${gastosDesde}&order=data.asc&limit=10000`).catch((e) => { if (e.message === "401") throw e; return null; }),
    ]);
    E.d = { receb, dividas, faturas, contas, hist, vencD, vencF, sync: logSync[0] || null, gastos: gastos || [], gastosDesde: gastos ? gastosDesde : null };
    await carregarTodas();
    const syncs = contas.map((x) => x.ultima_sincronizacao).filter(Boolean).sort();
    $("#sync-info").textContent = syncs.length ? `atualizado ${dataBR(syncs.at(-1)).slice(0, 5)} às ${syncs.at(-1).slice(11, 16)}` : "";
    render();
    window.verPagamentoPendente();
  } catch (e) {
    if (e.message !== "401") toast(e.message);
  } finally {
    document.body.classList.remove("carregando");
  }
}

/** Gastos do cartão por categoria: competência atual e as 3 anteriores (para comparar com a média). */
async function carregarHistorico(c) {
  const ini = addMeses(c + "-01", -3).slice(0, 7);
  try {
    return await sb.get("v_gastos_categoria", `competencia=gte.${ini}&competencia=lte.${c}`);
  } catch (e) {
    if (e.message === "401") throw e;
    const tx = await sb.get("transacoes_cartao", "select=categoria,valor,faturas_cartao!inner(competencia)" +
      `&faturas_cartao.competencia=gte.${ini}&faturas_cartao.competencia=lte.${c}&valor=gt.0&limit=5000`).catch(() => []);
    const m = new Map();
    for (const t of tx) {
      const k = `${t.faturas_cartao?.competencia}|${t.categoria || "Outros"}`;
      const a = m.get(k) || { competencia: t.faturas_cartao?.competencia, categoria: t.categoria || "Outros", total: 0, n: 0 };
      a.total = cent(a.total + num(t.valor)); a.n++; m.set(k, a);
    }
    return [...m.values()];
  }
}

async function carregarTodas() {
  const opc = (p) => p.catch((e) => { if (e.message === "401") throw e; return []; });
  const [dividas, faturas, parc, receb, plan, sal, inv, ext, cof] = await Promise.all([
    sb.get("dividas_compromissos", "order=data_vencimento.asc"),
    sb.get("faturas_cartao", "select=*,contas_conectadas(nome,instituicao)&order=data_vencimento.asc"),
    sb.get("transacoes_cartao", "select=id,estabelecimento,valor,parcela_atual,total_parcelas,data_compra,categoria," +
      "fatura_id,faturas_cartao!inner(conta_id,competencia)&total_parcelas=gt.1&limit=5000"),
    sb.get("recebimentos", "order=competencia.asc"),
    sb.get("planejamento", "select=chave,valor").catch((e) => { if (e.message === "401") throw e; return null; }),
    opc(sb.get("salario_mes", "order=competencia.asc")),
    opc(sb.get("investimentos", "order=saldo.desc")),
    opc(sb.get("transacoes_conta", `select=conta_id,data,divida_id,fatura_id&data=gte.${addDias(hojeISO(), -45)}&order=data.desc&limit=3000`)),
    opc(sb.get("v_cofrinho_mov", "select=conta_id,data,cofrinho,delta&order=data.asc,id.desc&limit=5000")), // no mesmo dia, id maior = mais cedo (a Pluggy grava do mais novo para o mais antigo)
  ]);
  E.todas = { dividas, faturas, parc, receb, sal, inv, ext, cof };
  E.planLocal = !plan;
  E.plan = plan ? Object.fromEntries(plan.map((r) => [r.chave, r.valor])) : (store.get("plano", {}) || {});
  E.txFatura = {};
  E.cache = {};
  E.progForm = null;
}

/** Guarda uma preferência do planejamento (tabela planejamento; sem ela, no aparelho). */
async function salvarPlano(chave, valor) {
  E.plan = { ...E.plan, [chave]: valor };
  if (E.planLocal) { store.set("plano", E.plan); return; }
  await sb.req("POST", "planejamento?on_conflict=chave", [{ chave, valor, atualizado_em: new Date().toISOString() }],
    { Prefer: "resolution=merge-duplicates,return=representation" });
}

/* ------------------------------------------------------------------ cálculos */
const hojeComp = () => hojeISO().slice(0, 7);
const addDias = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return iso(d); };
const fimDoMes = (s) => iso(new Date(+s.slice(0, 4), +s.slice(5, 7), 0));
const mesNome = (c) => MESES[+c.slice(5, 7) - 1];
const kBRL = (v) => (Math.abs(v) >= 1000 ? (v / 1000).toFixed(Math.abs(v) >= 10000 ? 0 : 1).replace(".", ",") + " mil" : String(Math.round(v)));
const memo = (k, fn) => { const C = (E.cache ||= {}); return k in C ? C[k] : (C[k] = fn()); };

/** Resumo de uma competência: entradas, saídas reais (lançadas + parcelas já compradas) e resultado. Contas fixas ainda não lançadas ficam à parte (estDiv, projeção). */
function mesResumo(comp = E.comp) {
  return memo(`mes:${comp}`, () => {
    const atual = comp === E.comp && E.d;
    const T = E.todas || { dividas: [], faturas: [], receb: [] };
    const receb = atual ? E.d.receb : T.receb.filter((r) => r.competencia === comp);
    const divs = atual ? E.d.dividas : T.dividas.filter((d) => d.competencia === comp);
    const fats = (atual ? E.d.faturas : T.faturas.filter((f) => f.competencia === comp)).filter((f) => num(f.valor_total) > 0);
    const proj = projecoes().filter((p) => p.comp === comp);
    const est = recorrentesEstimadas(comp);
    const vr = (r) => (num(r.valor_recebido) !== 0 ? num(r.valor_recebido) : num(r.valor_previsto));
    const entradas = cent(soma(receb, vr)), recebidas = cent(soma(receb.filter((r) => r.status === "recebido"), vr));
    const div = cent(soma(divs, (d) => d.valor));
    const fat = cent(soma(fats, (f) => f.valor_total) + soma(proj, (p) => p.valor));
    const pagas = cent(soma(divs.filter((d) => d.status === "pago"), (d) => d.valor) + soma(fats.filter((f) => f.status === "paga"), (f) => f.valor_total)
      + (gastosCarregados(comp) ? gastosDoMes(comp).conta : 0));
    const deb = gastosCarregados(comp) ? gastosDoMes(comp).conta : 0; // débito/Pix/boletos da conta que são gasto
    const saidas = cent(div + fat + deb);
    return { comp, receb, divs, fats, proj, est, entradas, recebidas, previstas: cent(entradas - recebidas), div, fat, deb, saidas,
      divReal: cent(soma(divs, (d) => d.valor)), estDiv: cent(soma(est, (e) => e.valor)),
      pagas, pend: cent(saidas - pagas), resultado: cent(entradas - saidas), estimado: cent(soma(est, (e) => e.valor)),
      nPend: divs.filter((d) => d.status !== "pago").length + fats.filter((f) => f.status !== "paga").length + proj.length,
      nReceber: receb.filter((r) => r.status !== "recebido").length };
  });
}

/** Renda usada no planejamento: a do mês ou, se não houver, a do mês mais próximo com entradas. */
function rendaRef(comp = E.comp) {
  return memo(`renda:${comp}`, () => {
    const v = mesResumo(comp).entradas;
    if (v > 0) return { valor: v, estimada: false, base: comp };
    const comps = [...new Set((E.todas?.receb || []).map((r) => r.competencia))].sort();
    const ordem = [...comps.filter((c) => c < comp).reverse(), ...comps.filter((c) => c > comp)];
    for (const c of ordem) { const x = mesResumo(c).entradas; if (x > 0) return { valor: x, estimada: true, base: c }; }
    return { valor: 0, estimada: true, base: null };
  });
}

/** Contas fixas (recorrentes) que a rotina diária ainda vai criar nos próximos meses — estimadas pelo último valor. */
function recorrentesEstimadas(comp) {
  const hc = hojeComp();
  if (comp <= hc || difMeses(hc, comp) > 12) return [];
  const { ult, porComp } = memo("recorrentes", () => {
    const ult = new Map(), porComp = new Map();
    for (const d of E.todas?.dividas || []) {
      const k = chaveTxt(d.descricao);
      if (!porComp.has(d.competencia)) porComp.set(d.competencia, new Set());
      porComp.get(d.competencia).add(k);
      if (d.recorrente && (!ult.get(k) || d.competencia > ult.get(k).competencia)) ult.set(k, d);
    }
    const minimo = addMeses(hc + "-01", -1).slice(0, 7); // só as que continuam ativas
    return { ult: [...ult.values()].filter((d) => d.competencia >= minimo), porComp };
  });
  return ult.filter((d) => d.competencia < comp && !porComp.get(comp)?.has(chaveTxt(d.descricao))).map((d) => ({
    tipo: "estimada", id: `${d.id}@${comp}`, nome: d.descricao, extra: "conta fixa", comp, categoria: d.categoria,
    venc: diaNoMes(comp, (d.data_vencimento || "").slice(8, 10)), valor: num(d.valor), status: "previsto", base: d }));
}

/** Contas a pagar (dívidas e faturas não pagas) que vencem até a data (inclui atrasos dos últimos 45 dias). */
function aPagarAte(lim) {
  const desde = addDias(hojeISO(), -45), T = E.todas || { dividas: [], faturas: [] };
  const ok = (v) => v && v >= desde && v <= lim;
  return [
    ...T.dividas.filter((d) => d.status !== "pago" && ok(d.data_vencimento)).map((d) => ({ tipo: "divida", id: d.id,
      desc: d.descricao + (d.credor ? ` · ${d.credor}` : ""), valor: num(d.valor), venc: d.data_vencimento, cat: d.categoria })),
    ...T.faturas.filter((f) => f.status !== "paga" && num(f.valor_total) > 0 && ok(f.data_vencimento)).map((f) => ({ tipo: "fatura", id: f.id,
      desc: `Fatura ${nomeCartao(f.contas_conectadas)}`, valor: num(f.valor_total), venc: f.data_vencimento, conta: f.contas_conectadas })),
  ].sort((a, b) => a.venc.localeCompare(b.venc) || b.valor - a.valor);
}
const aPagar = (dias) => aPagarAte(addDias(hojeISO(), dias));

/** Caixa: saldo das contas correntes, o que vence até o próximo recebimento e a previsão no fim do mês. */
function caixa() {
  const saldo = saldoConta();
  if (saldo == null) return null;
  const hoje = hojeISO(), fim = fimDoMes(hoje);
  const aReceber = (E.todas?.receb || []).filter((r) => r.status !== "recebido" && r.data_prevista && r.data_prevista <= fim
    && r.data_prevista >= addDias(hoje, -15));
  const prox = aReceber.filter((r) => r.data_prevista >= hoje).sort((a, b) => a.data_prevista.localeCompare(b.data_prevista))[0] || null;
  const ateProx = prox ? cent(soma(aPagarAte(addDias(prox.data_prevista, -1)), (i) => i.valor)) : null;
  const pendFim = cent(soma(aPagarAte(fim), (i) => i.valor)), recFim = cent(soma(aReceber, (r) => r.valor_previsto));
  return { saldo, prox, ateProx, sobraAteProx: prox ? cent(saldo - ateProx) : null, pendFim, recFim, fim,
    previsaoFim: cent(saldo + recFim - pendFim), nContas: E.d.contas.filter((c) => c.tipo === "CHECKING" && c.saldo != null).length };
}

/** Divide as saídas do mês em essenciais e estilo de vida (regra 50/30/20). */
function divisaoRenda(comp = E.comp) {
  return memo(`divisao:${comp}`, () => {
    const m = mesResumo(comp), renda = rendaRef(comp).valor;
    let ess = 0, est = 0;
    for (const d of [...m.divs, ...m.est]) { if (infoCat(d.categoria)[1] === "est") est += num(d.valor); else ess += num(d.valor); }
    const cats = (E.d?.hist || []).filter((h) => h.competencia === comp), tot = soma(cats, (h) => h.total);
    if (tot > 0) {
      const k = m.fat / tot; // distribui o total das faturas na proporção das categorias
      for (const h of cats) { if (infoCat(h.categoria)[1] === "ess") ess += num(h.total) * k; else est += num(h.total) * k; }
    } else est += m.fat;
    return { renda, ess: cent(ess), est: cent(est), futuro: cent(Math.max(0, renda - ess - est)), falta: cent(Math.max(0, ess + est - renda)) };
  });
}

/** Reserva de emergência: meta = meses × custo essencial do mês atual (ou meta própria). */
function reserva() {
  const p = E.plan?.reserva || {};
  const meses = num(p.meses) || 6;
  // custo do mês atual quando os gastos dele estão carregados (mês aberto entre o atual e +3); senão, o do mês aberto
  const hc = hojeComp(), custo = divisaoRenda(E.comp >= hc && E.comp <= addMeses(hc + "-01", 3).slice(0, 7) ? hc : E.comp).ess;
  const meta = num(p.meta) > 0 ? num(p.meta) : cent(custo * meses);
  const g = guardado(), atual = g.porFin.reserva; // o valor guardado vem da aba Guardado
  return { meses, custo, meta, atual, investido: cent(g.porFin.investimento + g.porFin.objetivo), informada: g.itens.length > 0,
    metaPropria: num(p.meta) > 0, falta: cent(Math.max(0, meta - atual)), fr: meta ? Math.min(1, atual / meta) : 0,
    cobertura: custo ? atual / custo : null };
}

/** Quanto guardar no mês e para onde: margem, dívidas caras, reserva e longo prazo. */
function aporte(comp = E.comp) {
  return memo(`aporte:${comp}`, () => {
    const m = mesResumo(comp), rr = rendaRef(comp), renda = rr.valor;
    const cx = comp === hojeComp() ? caixa() : null;
    const resultado = cent(renda - m.saidas);
    // o salário paga as contas até o próximo salário: a sobra do ciclo limita o quanto dá para guardar
    const cs = ciclosSalario(8), cic = cs.ciclos.find((c) => c.sal.comp === comp);
    const ciclo = cic ? cic.sobra : comp === hojeComp() && recSalario(comp)?.status === "recebido" ? cs.agora.sobra : null;
    const base = cent(Math.min(resultado, cx ? cx.previsaoFim : Infinity, ciclo ?? Infinity));
    const out = { renda, rendaEstimada: rr.estimada, resultado, caixaFim: cx?.previsaoFim ?? null, ciclo, base, ideal: cent(renda * 0.2), passos: [], total: 0, reserva: 0, investir: 0 };
    if (base <= 0) { out.corte = cent(-base); return out; }
    const dez = (v) => Math.max(0, Math.floor(v / 10) * 10);
    let resto = base * 0.9; // 10% fica como margem para imprevistos
    // dívidas com juros: o extra do plano de quitação vem antes de guardar (quitar rende mais que investir)
    const q = quitCfg(), caras = dividasQuitacao().filter((d) => d.dentro && d.taxa > num(q.minimo)).sort((a, b) => b.taxa - a.taxa);
    if (caras.length && (!q.extraDesde || comp >= q.extraDesde)) {
      const v = dez(Math.min(num(q.extra) || resto * 0.5, resto));
      if (v) out.passos.push({ icone: "alvo", txt: "Extra do plano de quitação", det: `ordem e valores na aba Plano › Quitar dívidas (a mais cara agora: ${caras[0].nome}, ${caras[0].taxa.toFixed(1).replace(".", ",")}% a.m.)`, v });
      resto -= v;
    }
    const r = reserva();
    if (r.falta > 0) {
      // até cobrir 3 meses de custo essencial, tudo vai para a reserva; depois, 70% reserva e 30% longo prazo
      const fatia = (r.cobertura || 0) < 3 ? 1 : 0.7;
      out.reserva = dez(Math.min(r.falta, resto * fatia));
      if (out.reserva) out.passos.push({ icone: "escudo", txt: "Reserva de emergência", det: "liquidez diária e baixo risco: Tesouro Selic, CDB com liquidez diária ou conta remunerada", v: out.reserva });
      resto -= out.reserva;
    }
    out.investir = dez(resto);
    if (out.investir) out.passos.push({ icone: "invest", txt: "Investimentos de longo prazo", det: r.falta > 0 ? "objetivos acima de 2 anos (ex.: Tesouro IPCA+)" : "reserva completa: o excedente vai para o longo prazo", v: out.investir });
    out.total = cent(soma(out.passos, (p) => p.v));
    out.passos.push({ icone: "carteira", txt: "Margem para imprevistos", det: "fica na conta até o fim do mês", v: cent(base - out.total) });
    return out;
  });
}

/** Nota de saúde financeira (0 a 100) com os fatores que a compõem. */
function saude() {
  return memo("saude", () => {
    const m = mesResumo(E.comp), renda = rendaRef().valor, r = reserva();
    const compr = renda > 0 ? m.saidas / renda : null;
    const cs = cartoes().filter((c) => c.total), lim = soma(cs, (c) => c.total), usado = soma(cs, (c) => c.usado || 0);
    const usoCart = lim ? usado / lim : null;
    const atrasos = aPagar(0).filter((i) => i.venc < hojeISO());
    const juros = soma((E.d?.hist || []).filter((h) => h.competencia === E.comp && /juros|encargo|iof|multa/i.test(h.categoria)), (h) => h.total);
    const saldo = saldoConta(), cob = r.cobertura || 0;
    const f = [
      { nome: "Renda comprometida", val: pct(compr), pts: compr == null ? 0 : compr <= 0.7 ? 30 : compr <= 0.85 ? 20 : compr <= 1 ? 10 : 0, max: 30 },
      { nome: "Reserva", val: r.informada ? `${cob.toFixed(1).replace(".", ",")} meses` : "—", pts: cob >= 6 ? 25 : cob >= 3 ? 15 : cob >= 1 ? 8 : 0, max: 25 },
      { nome: "Uso dos cartões", val: pct(usoCart), pts: usoCart == null ? 15 : usoCart < 0.3 ? 15 : usoCart < 0.6 ? 10 : usoCart < 0.8 ? 5 : 0, max: 15 },
      { nome: "Contas em dia", val: atrasos.length ? `${atrasos.length} em atraso` : juros > 0 ? `${brl(juros)} juros` : "sim", pts: atrasos.length ? 0 : juros > 0 ? 8 : 15, max: 15 },
      { nome: "Saldo em conta", val: saldo == null ? "—" : brl(saldo), pts: saldo == null ? 8 : saldo >= 0 ? 15 : 0, max: 15 },
    ];
    const nota = soma(f, (x) => x.pts);
    return { nota, fatores: f, compr, usoCart, juros, atrasos, rotulo: nota >= 80 ? "Ótima" : nota >= 60 ? "Boa" : nota >= 40 ? "Regular" : "Precisa de atenção",
      cls: nota >= 60 ? "pos" : nota >= 40 ? "alerta" : "crit" };
  });
}

/** Próximos 6 meses (projeção): compromissos lançados + contas fixas pelo último valor x renda. */
function projecao6() {
  return Array.from({ length: 6 }, (_, k) => {
    const c = addMeses(E.comp + "-01", k).slice(0, 7), m = mesResumo(c), rr = rendaRef(c);
    return { comp: c, div: cent(m.div + m.estDiv), fat: m.fat, saidas: cent(m.saidas + m.estDiv), renda: rr.valor, rendaEst: rr.estimada };
  });
}

/** Parcelamentos que terminam nos próximos meses e quanto liberam por mês. */
function folgas() {
  const hc = hojeComp(), lim = addMeses(hc + "-01", 5).slice(0, 7), porMes = new Map();
  const add = (comp, nome, valor) => {
    const livre = addMeses(comp + "-01", 1).slice(0, 7);
    if (!porMes.has(livre)) porMes.set(livre, { comp: livre, valor: 0, itens: [] });
    const g = porMes.get(livre); g.valor = cent(g.valor + valor); g.itens.push(nome);
  };
  const ult = new Map();
  for (const d of E.todas?.dividas || []) {
    if (!d.total_parcelas) continue;
    const k = d.grupo_id || `${chaveTxt(d.descricao)}|${d.total_parcelas}`;
    if (!ult.get(k) || d.competencia > ult.get(k).competencia) ult.set(k, d);
  }
  for (const d of ult.values()) if (d.parcela_atual === d.total_parcelas && d.competencia >= hc && d.competencia < lim) add(d.competencia, d.descricao, num(d.valor));
  const limpo = (n) => String(n || "").replace(/\s*(PARC(ELA)?)?\s*\d{1,2}\s*\/\s*\d{1,2}\s*$/i, "").trim() || n;
  for (const p of parcelamentos()) if (p.fim >= hc && p.fim < lim && p.restantes >= 0) add(p.fim, limpo(p.estabelecimento), num(p.valor));
  return [...porMes.values()].sort((a, b) => a.comp.localeCompare(b.comp));
}

/** Sugestões automáticas a partir dos dados. */
function sugestoes() {
  return memo("sugestoes", () => {
    const out = [], m = mesResumo(E.comp), rr = rendaRef(), s = saude();
    const add = (nivel, icone, titulo, texto, acao = "") => out.push({ nivel, icone, titulo, texto, acao });
    const nm = mesNome(E.comp);
    if (s.atrasos.length) add("crit", "alerta", `${s.atrasos.length === 1 ? "1 conta" : `${s.atrasos.length} contas`} em atraso`,
      `Somam ${brl(soma(s.atrasos, (i) => i.valor))}. Atraso gera multa e juros. Se já pagou, marque como paga.`, `<button class="acao" data-ir="contas">Ver contas</button>`);
    const saldo = saldoConta();
    if (saldo != null && saldo < 0) add("crit", "banco", "Saldo em conta negativo",
      `As contas correntes somam ${brl(saldo)}. Cheque especial é um dos créditos mais caros: cubra esse valor antes de investir.`);
    if (rr.valor > 0 && m.saidas > rr.valor) add("crit", "alerta", `${nm[0].toUpperCase() + nm.slice(1)} fecha no vermelho`,
      `As saídas (${brl(m.saidas)}) passam a renda em ${brl(m.saidas - rr.valor)}. Corte gastos variáveis do cartão e não faça novos parcelamentos.`);
    else if (s.compr != null && s.compr >= LIMIAR_ATENCAO) add("alerta", "alerta", `${pct(s.compr)} da renda já comprometida`,
      "Acima de 85% sobra pouco para imprevistos. Segure novas compras parceladas até as atuais terminarem.");
    const proxC = addMeses(hojeComp() + "-01", 1).slice(0, 7);
    if (!E.plan?.salario_programa && !recSalario(proxC))
      add("info", "receber", "Programe os próximos salários",
        `Sem o salário de ${mesNome(proxC)} lançado, as projeções usam uma estimativa.`, `<button class="acao" data-ir="salario" data-segsal-alvo="meses">Programar</button>`);
    if (s.juros > 0) add("alerta", "cartao", `${brl(s.juros)} de juros e encargos no cartão`,
      "Pague sempre o valor total da fatura até o vencimento: rotativo e parcelamento de fatura têm os juros mais altos do mercado.");
    for (const o of (gastosCarregados(E.comp) ? orcamentos().itens : []).filter((i) => i.fr >= 1))
      add("alerta", "alvo", `Orçamento de ${o.cat} estourado`, `${brl(o.gasto)} de ${brl(o.limite)} (+${brl(o.gasto - o.limite)}). Até o fim do mês, só o essencial nessa categoria.`,
        `<button class="acao" data-vergastos="${esc(o.cat)}">Ver gastos</button>`);
    const qd = dividasQuitacao().filter((d) => d.dentro && d.taxa >= 2);
    if (qd.length) add("alerta", "alvo", `${qd.length === 1 ? "1 dívida cara" : `${qd.length} dívidas caras`} (juros de 2% a.m. ou mais)`,
      `Siga a ordem do plano de quitação: o extra de cada mês vai primeiro para ${qd.sort((a, b) => b.taxa - a.taxa)[0].nome}.`,
      `<button class="acao" data-segplano="quitar">Ver plano de quitação</button>`);
    const assin = (E.d?.hist || []).filter((h) => h.competencia === E.comp && /assinatura|streaming/i.test(h.categoria));
    if (soma(assin, (h) => h.total) >= 50) add("info", "dica", `Assinaturas: ${brl(soma(assin, (h) => h.total))} no mês`,
      `Revise as que você não usa: ${brl(soma(assin, (h) => h.total) * 12)} por ano.`);
    for (const c of cartoes().filter((c) => c.uso != null && c.uso >= LIMIAR_CARTAO))
      add("alerta", "cartao", `${c.nomeExib}: ${pct(c.uso)} do limite usado`, `Disponível ${brl(c.disp)}. Prefira outro cartão ou débito até a próxima fatura.`);
    const parcs = parcelamentos(), aPagarParc = soma(parcs, (p) => p.saldo);
    if (aPagarParc > 0 && s.compr != null && s.compr >= 0.7) {
      const fim = parcs.map((p) => p.fim).sort().at(-1);
      add("info", "calendario", `${brl(aPagarParc)} em parcelas a vencer nos cartões`,
        `${parcs.filter((p) => p.restantes > 0).length} compras parceladas ainda em andamento; a última termina em ${compCurta(fim)}.`);
    }
    const m1 = mesResumo(proxC), r1 = rendaRef(proxC);
    if (r1.valor > 0 && m1.saidas / r1.valor >= 0.6) add(m1.saidas > r1.valor ? "alerta" : "info", "calendario",
      `${mesNome(proxC)[0].toUpperCase() + mesNome(proxC).slice(1)}: ${pct(m1.saidas / r1.valor)} da renda já comprometida`,
      `${brl(m1.saidas)} em contas, faturas e parcelas já conhecidas, sem contar novos gastos no cartão.`);
    const pt = planejarPonte();
    if (pt.ops.length || pt.faltas.length) {
      const pior = pt.meses.reduce((m, x) => (!m || x.sem.saldo < m.sem.saldo ? x : m), null);
      add("alerta", "cartao", `Saldo abaixo de ${brl(pt.meta)} em ${dataBR(pior.sem.data).slice(0, 5)}`,
        pt.ops.length ? `Pagando ${pt.ops.length} ${pt.ops.length === 1 ? "conta" : "contas"} no cartão (${brl(pt.totalCartao)}, taxa de ${brl(pt.custo)}) o saldo não fica abaixo do mínimo.`
          : "Nem com o cartão dá para cobrir: veja as outras formas de ganhar prazo.", `<button class="acao" data-segplano="ponte">Ver plano</button>`);
    }
    const cd = cenarioDatas();
    if (cd && cd.sem.saldo < pt.meta && cd.com.saldo > cd.sem.saldo + 500)
      add("info", "calendario", `Mude vencimentos para depois do dia ${cd.dia}`,
        `As contas que vencem antes do seu salário apertam o caixa. Trocando ${cd.contas.slice(0, 3).map((c) => c.desc).join(", ")} para o dia ${cd.alvo}, o menor saldo iria de ${brl(cd.sem.saldo)} para ${brl(cd.com.saldo)}, sem taxa.`);
    if (!out.length) add("ok", "ok", "Tudo em ordem", "Contas em dia, renda folgada e cartões sob controle. Siga o aporte sugerido.");
    const ordem = { crit: 0, alerta: 1, info: 2, ok: 3 };
    return out.sort((a, b) => ordem[a.nivel] - ordem[b.nivel]);
  });
}

function cartoes() {
  return E.d.contas.filter((c) => c.tipo === "CREDIT_CARD").map((c) => {
    const total = c.limite_total == null ? null : num(c.limite_total);
    let disp = c.limite_disponivel == null ? null : num(c.limite_disponivel);
    if (c.manual && disp == null && total != null) { // manual: limite - faturas ainda não pagas
      const aberto = (E.todas?.faturas || []).filter((f) => f.conta_id === c.id && f.status !== "paga")
        .reduce((s, f) => s + num(f.valor_total), 0);
      disp = cent(total - aberto);
    }
    const usado = total != null && disp != null ? cent(total - disp) : null;
    return { ...c, total, disp, usado, uso: usado != null && total ? usado / total : null, nomeExib: c.nome || c.instituicao || "Cartão" };
  });
}
/** Saldo das contas correntes como o banco informou na última sincronização. */
const contasNoSaldo = () => E.d.contas.filter((c) => c.tipo === "CHECKING" && c.saldo != null && !c.fora_do_saldo);
const saldoBanco = () => {
  const cc = contasNoSaldo();
  return cc.length ? cent(cc.reduce((s, c) => s + num(c.saldo), 0)) : null;
};
/** Pagamento que não tira dinheiro das contas correntes: no cartão (sai na fatura) ou entre as próprias contas. */
const naoSaiDoSaldo = (forma) => /cart[aã]o|transfer/i.test(forma || "");
const nomeCofrinho = (n) => (/^cofrinho/i.test(n) ? n : `Cofrinho ${n}`);
/** Cofrinhos (Mercado Pago "Dinheiro reservado/retirado <nome>", PicPay "Aporte/Resgate na carteira <nome>").
 *  O saldo da conta que o banco manda NÃO inclui os cofrinhos: reservar tira da conta. Com o valor de partida
 *  (planejamento.cofrinhos), o app soma o que entrou e saiu depois pelo extrato. fin: saldo | reserva | garantia (do limite do cartão). */
function cofrinhos() {
  return memo("cofrinhos", () => {
    const cfg = E.plan?.cofrinhos || {}, por = new Map();
    for (const m of E.todas?.cof || []) { if (!por.has(m.cofrinho)) por.set(m.cofrinho, []); por.get(m.cofrinho).push(m); }
    for (const nome of Object.keys(cfg)) if (!por.has(nome) && cfg[nome]?.conta_id) por.set(nome, []);
    const fora = new Set((E.d?.contas || []).filter((c) => c.fora_do_saldo).map((c) => c.id));
    const itens = [...por.entries()].map(([nome, ms]) => {
      const c = cfg[nome] || {}, conhecido = c.valor != null && !!c.data;
      const saldo = conhecido ? cent(Math.max(0, num(c.valor) + soma(ms.filter((m) => m.data > c.data), (m) => m.delta))) : null;
      const conta_id = ms[0]?.conta_id ?? c.conta_id;
      return { nome, saldo, conhecido, fin: c.fin || "saldo", conta_id, ultimo: ms.at(-1)?.data || null, desde: conhecido ? c.data : null,
        foraConta: fora.has(conta_id) };
    }).sort((a, b) => (b.saldo ?? -1) - (a.saldo ?? -1));
    const daConta = (id) => itens.filter((i) => i.conta_id === id);
    const guardados = itens.filter((i) => i.fin === "reserva" && i.conhecido);
    const noSaldo = itens.filter((i) => i.fin === "saldo" && i.conhecido && !i.foraConta);
    return { itens, daConta, guardados, noSaldo, total: cent(soma(noSaldo, (i) => i.saldo)), faltam: itens.filter((i) => !i.conhecido).length };
  });
}
/** Saldo agora, automático: contas correntes no saldo + cofrinhos marcados "no saldo",
 *  como o banco informou até o último dia lido do extrato,
 *  mais o que foi confirmado como recebido e menos o que foi marcado como pago depois disso. */
function saldoAgora() {
  return memo("saldoAgora", () => {
    const conta = saldoBanco();
    if (conta == null) return null;
    // extrato lido até: o último dia que o banco trouxe, em qualquer conta (o que vier depois ainda não está no saldo do banco).
    // Contas fora do saldo também contam aqui: um pagamento que já saiu delas não pode ser descontado de novo.
    const ext = E.todas?.ext || [];
    const sync = (E.d.sync?.finalizado_em || E.d.sync?.iniciado_em || "").slice(0, 10);
    const ate = ext.reduce((m, t) => (t.data > m ? t.data : m), "") || (sync ? addDias(sync, -1) : addDias(hojeISO(), -1));
    const depois = (data) => !!data && data > ate;
    const noExtrato = { div: new Set(ext.map((t) => t.divida_id).filter(Boolean)), fat: new Set(ext.map((t) => t.fatura_id).filter(Boolean)) };
    const entradas = (E.todas?.receb || []).filter((r) => r.status === "recebido" && r.origem !== "pluggy" && !r.pluggy_tx_id && depois(r.data_efetiva))
      .map((r) => ({ data: r.data_efetiva, desc: r.descricao, valor: valorRec(r) }));
    const pagos = [
      ...(E.todas?.dividas || []).filter((d) => d.status === "pago" && depois(d.data_pagamento) && !noExtrato.div.has(d.id))
        .map((d) => ({ data: d.data_pagamento, desc: d.descricao, valor: num(d.valor), forma: d.forma_pagamento, tipo: "divida", id: d.id })),
      ...(E.todas?.faturas || []).filter((f) => f.status === "paga" && depois(f.data_pagamento) && !noExtrato.fat.has(f.id))
        .map((f) => ({ data: f.data_pagamento, desc: `Fatura ${nomeCartao(f.contas_conectadas)}`, valor: num(f.valor_manual ?? f.valor_total), forma: f.forma_pagamento, tipo: "fatura", id: f.id })),
    ].sort((a, b) => a.data.localeCompare(b.data));
    const saidas = pagos.filter((p) => !naoSaiDoSaldo(p.forma)), fora = pagos.filter((p) => naoSaiDoSaldo(p.forma));
    const totE = cent(soma(entradas, (x) => x.valor)), totS = cent(soma(saidas, (x) => x.valor));
    const cf = cofrinhos(), banco = cent(conta + cf.total);
    return { banco, conta, cofrinhos: cf, ate, entradas, saidas, fora, totE, totS, valor: cent(banco + totE - totS), ajustado: entradas.length + saidas.length > 0 };
  });
}
/** Confirmar o valor de um cofrinho (uma vez) e dizer se ele conta no saldo ou é dinheiro guardado. */
function editarCofrinho(nome) {
  const it = cofrinhos().itens.find((i) => i.nome === nome);
  if (!it) return;
  abrirFolha(`<h3>${esc(nome)}</h3>
    <p class="sub">${!it.conhecido ? `O Open Finance não informa quanto tem em cada cofrinho. Informe o valor de hoje uma vez: depois o app acompanha sozinho pelo que você reservar e retirar.`
      : `${brl(it.saldo)} · informado em ${ddmm(it.desde)}; o app soma o que você reserva e retira desde então.`}</p>
    <label>Valor de hoje no cofrinho${it.conhecido ? " (opcional)" : ""}<input id="cf-valor" inputmode="decimal" placeholder="${it.conhecido ? vIn(it.saldo) : "0,00"}"></label>
    <label>Esse dinheiro é<select id="cf-fin"><option value="saldo" ${it.fin === "saldo" ? "selected" : ""}>Para pagar as contas (entra no saldo)</option>
      <option value="reserva" ${it.fin === "reserva" ? "selected" : ""}>Guardado (reserva, fora do saldo)</option>
      <option value="garantia" ${it.fin === "garantia" ? "selected" : ""}>Garantia do limite do cartão (fora do saldo)</option></select></label>
    <p class="mini">Confirme depois da sincronização das 19h20 e antes de mexer de novo nos cofrinhos naquele dia: assim o valor bate com o extrato que o banco mandou. Os rendimentos do cofrinho não aparecem no extrato; se quiser o centavo exato, confirme de novo de vez em quando.</p>
    <button class="btn primario" id="f-ok">Salvar</button><button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = () => {
    const txt = $("#cf-valor").value.trim(), v = txt ? lerNum(txt) : null;
    if (txt && (isNaN(v) || v < 0)) return toast("Valor inválido");
    if (!txt && !it.conhecido) return toast("Informe o valor do cofrinho");
    const atual = (E.plan?.cofrinhos || {})[nome] || {};
    const novo = { ...atual, fin: $("#cf-fin").value, conta_id: it.conta_id, ...(v != null ? { valor: cent(v), data: hojeISO() } : {}) };
    executar(() => salvarPlano("cofrinhos", { ...(E.plan?.cofrinhos || {}), [nome]: novo }), "Cofrinho atualizado ✔");
  };
}
const saldoConta = () => saldoAgora()?.valor ?? saldoBanco();

/** Destaque do Início no mês atual: saldo agora, contas até o próximo salário e o que sobra. */
function heroSaldo() {
  const sa = saldoAgora();
  if (!sa) return "";
  const ag = ciclosSalario(1).agora;
  const linha = (x, sinal) => `<li><span>${dataBR(x.data).slice(0, 5)} · ${esc(x.desc)}</span><b class="num ${sinal === "+" ? "pos" : ""}">${sinal}${brl(x.valor)}</b></li>`;
  const origem = `banco, extrato até ${dataBR(sa.ate).slice(0, 5)}`;
  const nMov = sa.entradas.length + sa.saidas.length;
  return `<div class="card hero saldo-hero">
      <div class="rotulo">Saldo agora</div>
      <div class="valor num ${sa.valor < 0 ? "crit" : ""}">${brl(sa.valor)}</div>
      <div class="sub2">${origem}${nMov ? ` · ${nMov === 1 ? "1 movimento depois" : `${nMov} movimentos depois`}` : ""}</div>
      ${ag && ag.total > 0 ? `<div class="kv"><span>Contas até o próximo salário${ag.ate ? ` (${ddmm(addDias(ag.ate, 1))})` : ""}</span><b class="num">${brl(-ag.total)}</b></div>
      <div class="kv forte"><span>${ag.sobra >= 0 ? "Sobra" : "Falta"}</span><b class="num ${ag.sobra >= 0 ? "pos" : "crit"}">${brl(Math.abs(ag.sobra))}</b></div>
      ${ag.proj.total ? `<p class="mini proj">Projeção, fora da conta: +${brl(ag.proj.total)} de contas fixas ainda não lançadas (${esc(ag.proj.lista.map((e) => e.desc).join(", "))}). Se vierem, sobra ${brl(ag.sobra - ag.proj.total)}.</p>` : ""}` : ""}
      <details class="mov-saldo"><summary>Como chegamos nesse valor</summary>
        <ul><li><span>Na conta</span><b class="num">${brl(sa.conta)}</b></li>
          ${sa.cofrinhos.noSaldo.map((c) => `<li><span>${esc(nomeCofrinho(c.nome))}</span><b class="num">${brl(c.saldo)}</b></li>`).join("")}
          ${sa.entradas.map((x) => linha(x, "+")).join("")}${sa.saidas.map((x) => linha(x, "−")).join("")}</ul>
        ${sa.fora.length ? `<p class="mini">Não mudam o saldo (pagos no cartão ou entre suas contas): ${sa.fora.map((x) => `${esc(x.desc)} ${brl(x.valor)}`).join(", ")}.</p>` : ""}
        <p class="mini">Atualiza sozinho a cada sincronização. Até o extrato chegar, o app soma o que você confirmar como recebido e desconta o que marcar como pago.</p>
        ${ag?.contas?.length ? `<p class="mini">As contas até o próximo salário estão em "O que cada salário paga", abaixo.</p>` : ""}
      </details>
    </div>`;
}

const quando = (d) => (d === 0 ? "hoje" : d === 1 ? "amanhã" : d < 0 ? `há ${-d} d` : `em ${d} dias`);
const statusEfetivo = (st, data) => (st === "pendente" && data < hojeISO() ? "atrasado" : st);

const nomeCartao = (c) => String(c?.nome || c?.instituicao || "Cartão").trim();
const chaveTxt = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const compCurta = (c) => `${MESES[+c.slice(5, 7) - 1].slice(0, 3)}/${c.slice(2, 4)}`;
function diaNoMes(comp, dia) {
  const ultimo = new Date(+comp.slice(0, 4), +comp.slice(5, 7), 0).getDate();
  return `${comp}-${String(Math.min(+dia || 10, ultimo)).padStart(2, "0")}`;
}

/** Compras parceladas agrupadas (cada parcela vem como uma transação; fica a mais recente). */
function parcelamentos(contaId = null) {
  const g = new Map(), hojeComp = hojeISO().slice(0, 7);
  for (const t of E.todas?.parc || []) {
    const f = t.faturas_cartao || {};
    if (contaId != null && f.conta_id !== contaId) continue;
    if (num(t.valor) <= 0 || !t.parcela_atual) continue;
    const k = [f.conta_id, chaveTxt(t.estabelecimento), t.total_parcelas, num(t.valor).toFixed(2)].join("|");
    const a = g.get(k);
    if (!a || t.parcela_atual > a.parcela_atual) g.set(k, { ...t, conta_id: f.conta_id, comp: f.competencia });
  }
  // Referência = fatura em aberto mais antiga do cartão (ou o mês atual). Assim, compras lançadas à mão
  // (com todas as parcelas já criadas) e compras do banco (só até a fatura atual) ficam consistentes.
  const refPorConta = {};
  for (const f of E.todas?.faturas || []) {
    if (f.status === "aberta" && (!refPorConta[f.conta_id] || f.competencia < refPorConta[f.conta_id])) refPorConta[f.conta_id] = f.competencia;
  }
  return [...g.values()].map((p) => {
    const ref = refPorConta[p.conta_id] || hojeComp;
    const atual = p.parcela_atual + difMeses(p.comp, ref); // parcela que cai na fatura de referência
    const restantes = p.total_parcelas - atual;
    return { ...p, parcela_atual: atual, comp: ref, restantes, saldo: cent(Math.max(0, restantes) * num(p.valor)),
      fim: addMeses(ref + "-01", Math.max(0, restantes)).slice(0, 7) };
  }).filter((p) => p.parcela_atual >= 1 && p.restantes >= 0).sort((a, b) => b.saldo - a.saldo || b.valor - a.valor);
}

/** Parcelas que ainda vão cair em faturas que o banco ainda não informou (projeção). */
const projecoes = () => memo("proj", calcProjecoes);
function calcProjecoes() {
  const ult = {};
  for (const f of E.todas?.faturas || []) {
    const u = ult[f.conta_id];
    if (!u || f.competencia > u.comp) {
      ult[f.conta_id] = { comp: f.competencia, dia: (f.data_vencimento || "").slice(8, 10), nome: nomeCartao(f.contas_conectadas) };
    }
  }
  const out = {};
  for (const p of parcelamentos()) {
    const u = ult[p.conta_id];
    if (!u) continue;
    for (let k = 1; k <= p.restantes; k++) {
      const c = addMeses(p.comp + "-01", k).slice(0, 7);
      if (c <= u.comp) continue;
      const key = `${p.conta_id}|${c}`;
      out[key] ||= { tipo: "projecao", id: key, conta_id: p.conta_id, nome: `Parcelas futuras · ${u.nome}`, comp: c,
        venc: diaNoMes(c, u.dia), valor: 0, status: "previsto", itens: [] };
      out[key].valor = cent(out[key].valor + num(p.valor));
      out[key].itens.push(p);
    }
  }
  return Object.values(out);
}

const difMeses = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7));
const ehPago = (st) => st === "pago" || st === "paga";
function linhasDividas() {
  const T = E.todas || { faturas: [], dividas: [] };
  const rows = [
    ...T.faturas.filter((f) => num(f.valor_total) > 0).map((f) => ({
      tipo: "fatura", id: f.id, nome: `Fatura ${nomeCartao(f.contas_conectadas)}`, comp: f.competencia, conta: f.contas_conectadas,
      venc: f.data_vencimento, valor: num(f.valor_total), status: f.status })),
    ...T.dividas.map((d) => ({
      tipo: "divida", id: d.id, categoria: d.categoria, nome: d.descricao + (d.total_parcelas ? ` (${d.parcela_atual}/${d.total_parcelas})` : ""),
      extra: d.credor || (d.recorrente ? "recorrente" : ""), comp: d.competencia, venc: d.data_vencimento,
      valor: num(d.valor), status: statusEfetivo(d.status, d.data_vencimento), juros: num(d.taxa_juros_mensal) })),
    ...projecoes(),
  ];
  const c = E.comp;
  if (E.periodo !== "anteriores") {
    const comps = E.periodo === "mes" ? [c] : Array.from({ length: 6 }, (_, k) => addMeses(c + "-01", k + 1).slice(0, 7));
    rows.push(...comps.flatMap(recorrentesEstimadas));
  }
  const noPeriodo = (r) => (E.periodo === "mes" ? r.comp === c : E.periodo === "anteriores" ? r.comp < c : r.comp > c);
  return rows.filter(noPeriodo).filter((r) => !E.soPend || !ehPago(r.status))
    .sort((a, b) => (a.venc || "").localeCompare(b.venc || "") || b.valor - a.valor);
}

/* ------------------------------------------------------------------ telas */
function render() {
  E.cache = {};
  $("#mes-titulo").textContent = compTitulo(E.comp);
  const tela = $(`section[data-aba="${E.aba}"]`);
  ({ resumo: rResumo, painel: rPainel, cartoes: rCartoes, contas: rContas, lancar: rLancar, plano: rPlano, salario: rSalario })[E.aba](tela);
  $(".fab").hidden = E.aba === "lancar";
  const chipSel = tela.querySelector("#chips-faturas .ativo");
  if (chipSel) chipSel.scrollIntoView({ block: "nearest", inline: "center" });
  const n = aPagar(DIAS_VENC).length;
  $("#badge").hidden = !n; $("#badge").textContent = n;
}

function barra(fr, marca, neutra = false) {
  const p = Math.max(0, Math.min(1, fr || 0)) * 100;
  const cls = neutra === "pos" ? "pos" : neutra ? "" : fr >= 1 ? "crit" : fr >= (marca ?? 2) ? "alerta" : "";
  return `<div class="barra"><i class="${cls}" style="width:${p}%"></i>${marca ? `<span class="marca85" style="left:${marca * 100}%"></span>` : ""}</div>`;
}
/** Barra empilhada: partes [classe, valor]; base = 100%. */
function pilha(partes, base, marca = null) {
  const b = base || soma(partes, (p) => p[1]) || 1;
  return `<div class="pilha">${partes.filter((p) => p[1] > 0).map(([cls, v]) => `<i class="${cls}" style="width:${Math.max(0.8, (v / b) * 100)}%"></i>`).join("")}
    ${marca != null ? `<span class="marca" style="left:${Math.min(100, (marca / b) * 100)}%"></span>` : ""}</div>`;
}
const legenda = (itens) => `<div class="leg">${itens.map(([cls, txt]) => `<span><i class="${cls}"></i>${txt}</span>`).join("")}</div>`;
const maiusc = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function rPainel(el) {
  const ehAtual = E.comp === hojeComp(), m = mesResumo(E.comp), nm = mesNome(E.comp);
  const compr = m.entradas > 0 ? m.saidas / m.entradas : null;
  let aviso = "";
  if (m.entradas <= 0 && m.saidas > 0) aviso = `<div class="aviso alerta">${ic("dica")}<span>Nenhuma entrada lançada em ${nm}. <a href="#salario">Calcular o salário</a> ou <a href="#lancar" data-lanc-receb>lançar recebimento</a></span></div>`;
  else if (m.resultado < 0) aviso = `<div class="aviso crit">${ic("alerta")}<span><b>Faltam ${brl(-m.resultado)}</b> para fechar ${nm}. Veja no Plano onde cortar.</span></div>`;
  else if (compr >= LIMIAR_ATENCAO) aviso = `<div class="aviso alerta">${ic("alerta")}<span><b>${pct(compr)} da renda comprometida.</b> Evite novas compras parceladas.</span></div>`;
  const base = Math.max(m.entradas, m.saidas);

  // mês atual: o que importa é o saldo de agora e o que ele paga; outros meses: o resultado do mês
  let html = "";
  if (ehAtual && saldoAgora()) {
    html += heroSaldo();
    const itens = aPagar(7);
    html += `<div class="card">${cab("calendario", "A pagar · próximos 7 dias", itens.length ? `<b class="num cab-v">${brl(soma(itens, (i) => i.valor))}</b>` : "")}
      ${listaPagar(itens)}</div>`;
    html += cardCiclos(3, true);
  } else {
    html += `
    <div class="card hero">
      <div class="rotulo">Resultado de ${nm}</div>
      <div class="valor num ${m.resultado < 0 ? "crit" : "pos"}">${m.resultado > 0 ? "+" : ""}${brl(m.resultado)}</div>
      <div class="sub2">entradas ${brl(m.entradas)} · saídas ${brl(m.saidas)}</div>
      ${pilha([["div", m.div], ["fat", m.fat], ["deb", m.deb], ["sobra", Math.max(0, m.resultado)]], base, m.resultado < 0 && m.entradas > 0 ? m.entradas : null)}
      ${legenda([["div", `Contas ${brl(m.div)}`], ["fat", `Cartões ${brl(m.fat)}`], ...(m.deb ? [["deb", `Débito/Pix ${brl(m.deb)}`]] : []), [m.resultado < 0 ? "falta" : "sobra", `${m.resultado < 0 ? "Falta" : "Sobra"} ${brl(Math.abs(m.resultado))}`]])}
      ${m.estimado > 0 ? `<p class="mini nota proj">Projeção, fora da conta: +${brl(m.estimado)} de contas fixas ainda não lançadas.</p>` : ""}
      ${aviso}
      <div class="kv"><span>Falta pagar${m.nPend ? ` (${m.nPend} ${m.nPend === 1 ? "conta" : "contas"})` : ""}</span><b class="num">${brl(m.pend)}</b></div>
      <div class="kv"><span>Falta receber</span><b class="num">${brl(m.previstas)}</b></div>
    </div>`;
  }
  html += cardOrcamento();

  const cs = cartoes().filter((c) => c.total != null);
  if (cs.length) {
    const totLim = soma(cs, (c) => c.total), totDisp = soma(cs, (c) => c.disp || 0), uso = totLim ? (totLim - totDisp) / totLim : null;
    const top = [...cs].sort((x, y) => (y.uso || 0) - (x.uso || 0)).slice(0, 3);
    html += `<a href="#cartoes" class="card link">${cab("cartao", "Cartões", `<span class="mini">ver todos ›</span>`)}
      <div class="grade2"><div class="mini">Disponível<b class="num">${brl(totDisp)}</b></div><div class="mini">Limite total<b class="num">${brl(totLim)}</b></div></div>
      ${barra(uso, LIMIAR_CARTAO)}
      <div class="legenda"><span>${pct(uso)} usado</span><span>alerta em ${pct(LIMIAR_CARTAO)}</span></div>
      <ul class="lista mini-cartoes">${top.map((c) => `<li>${avatar(c, true)}<span class="nome">${esc(c.nomeExib)}</span>
        <span class="num ${c.uso >= LIMIAR_CARTAO ? "alerta" : ""}">${pct(c.uso)}</span></li>`).join("")}</ul></a>`;
  }

  el.innerHTML = html;
}

/* ------------------------------------------------------------------ aba Resumo: os quatro números do dia a dia */
/** Mercado e combustível até o próximo salário: limites do orçamento (ou a média dos últimos meses), por dia. */
const RE_DIA_A_DIA = /mercado|combust/i;
function diaADia() {
  return memo("diaadia", () => {
    const lim = E.plan?.orcamentos || {}, ms = mediasCategoria(), hc = hojeComp();
    const cats = [...new Set([...Object.keys(lim), ...ms.map((m) => m.cat)])].filter((c) => RE_DIA_A_DIA.test(c));
    const itens = cats.map((cat) => {
      const mensal = num(lim[cat]) > 0 ? num(lim[cat]) : ms.find((m) => m.cat === cat)?.media || 0;
      return { cat, mensal, fonte: num(lim[cat]) > 0 ? "limite" : "média", gastoMes: gastosCarregados(hc) ? gastosDoMes(hc).porCat[cat] || 0 : 0 };
    }).filter((i) => i.mensal > 0);
    /** quanto falta gastar entre de e ate (no mês atual, o que resta do limite) */
    const entre = (de, ate) => {
      let tot = 0;
      for (const i of itens) {
        let d = de;
        while (d <= ate) {
          const comp = d.slice(0, 7), fim = fimDoMes(d) < ate ? fimDoMes(d) : ate, diasMes = +fimDoMes(d).slice(8, 10);
          const dias = difD(d, fim) + 1;
          if (comp === hc) tot += Math.max(0, i.mensal - i.gastoMes) * dias / (difD(d, fimDoMes(d)) + 1);
          else tot += i.mensal * dias / diasMes;
          d = addDias(fim, 1);
        }
      }
      return cent(tot);
    };
    return { itens, mensal: cent(soma(itens, (i) => i.mensal)), entre };
  });
}
/** Cartão para o dia a dia: o que joga a maior parte das compras para depois do próximo salário e tem limite. */
function cartaoDiaADia(de, ate, total) {
  const dias = difD(de, ate) + 1, porDia = total / dias;
  return cartoes().filter((c) => c.disp != null && c.disp > 0 && num(c.total) > 1 && ciclosCartao(c)).map((c) => {
    let agora = 0;
    for (let k = 0; k < dias; k++) { const f = faturaDaCompra(c, addDias(de, k)); if (f && f.venc <= ate) agora += porDia; }
    return { c, agora: cent(agora), depois: cent(total - agora), md: melhorDiaCompra(c), cabe: c.disp >= total };
  }).sort((a, b) => (b.cabe - a.cabe) || a.agora - b.agora || b.c.disp - a.c.disp)[0] || null;
}
/** Recomendação do mês: quanto guardar e se o mercado/combustível vai no dinheiro ou no cartão. */
function planoMes() {
  return memo("planoMes", () => {
    const { agora: ag, ciclos } = ciclosSalario(2), dd = diaADia(), r = reserva();
    if (ag.sobra == null) return null;
    const prox = ciclos[0];
    const vidaAgora = dd.entre(ag.de, ag.ate);
    const vidaProx = prox ? dd.entre(prox.de, prox.ate) : 0;
    const colchao = cent(Math.max(500, vidaAgora * 0.15));
    // próximo salário: o que sobra dele pagando as contas já conhecidas, as fixas projetadas e o dia a dia dele
    const livreProx = prox ? cent(prox.sobra - prox.proj.total - vidaProx) : 0;
    const reforco = cent(Math.max(0, -livreProx)); // se o próximo salário não fecha, esta sobra cobre a diferença
    const livreDinheiro = cent(ag.sobra - ag.proj.total - vidaAgora);
    const cart = vidaAgora > 0 ? cartaoDiaADia(ag.de, ag.ate, vidaAgora) : null;
    const livreCartao = cart ? cent(ag.sobra - ag.proj.total - cart.agora) : livreDinheiro;
    const livreProxCartao = cart ? cent(livreProx - cart.depois) : livreProx;
    let modo, guardar = 0, motivo;
    if (livreDinheiro - reforco >= colchao) {
      modo = "dinheiro";
      guardar = Math.floor((livreDinheiro - reforco - colchao) / 50) * 50;
      motivo = "O saldo de hoje cobre as contas e o dia a dia até o próximo salário, com folga. Pagando no Pix ou débito, o próximo salário não recebe essas compras como fatura e você vai saindo do ciclo do cartão.";
    } else if (cart && cart.cabe && livreCartao >= colchao && livreProxCartao >= 0) {
      modo = "cartao";
      motivo = `O saldo de hoje não cobre tudo com folga. No ${nomeCartao(cart.c)}, ${brl(cart.depois)} das compras vão para faturas pagas pelo salário de ${ddmm(prox.sal.data)}, que tem espaço para elas. Pague a fatura inteira, nunca o mínimo.`;
    } else {
      modo = "apertado";
      motivo = "Nem no dinheiro nem no cartão o mês fecha com folga. Segure o mercado e o combustível no mínimo e não guarde agora.";
    }
    const destino = `para a reserva de emergência (hoje ${brl(r.atual)})`;
    return { ag, prox, dd, vidaAgora, vidaProx, colchao, livreProx, reforco, livreDinheiro, livreCartao, cart, modo, guardar, motivo, destino, r };
  });
}
function cardsPlanoMes() {
  const p = planoMes();
  if (!p) return "";
  const { ag, prox } = p, ate = ddmm(addDias(ag.ate, 1));
  const linha = (a, b, cls = "") => `<div class="kv"><span>${a}</span><b class="num ${cls}">${b}</b></div>`;
  const conta = `<details class="rc-det"><summary>Como calculei</summary>
      ${linha("Sobra depois das contas lançadas", brl(ag.sobra))}
      ${ag.proj.total ? linha("Contas fixas ainda não lançadas (projeção)", "−" + brl(ag.proj.total)) : ""}
      ${linha(`Mercado e combustível até ${ate}${p.modo === "cartao" ? " (parte que cai antes do salário)" : ""}`, "−" + brl(p.modo === "cartao" ? p.cart.agora : p.vidaAgora))}
      ${p.reforco ? linha(`Reforço para o salário de ${ddmm(prox.sal.data)}, que não fecha sozinho`, "−" + brl(p.reforco)) : ""}
      ${linha("Margem para imprevistos", "−" + brl(p.colchao))}
      ${linha("Dá para guardar", brl(p.guardar), "pos")}
      <p class="mini">Mercado e combustível: ${p.dd.itens.map((i) => `${esc(i.cat)} ${brl(i.mensal)}/mês (${i.fonte})`).join(", ") || "sem limite nem histórico"}. No mês atual conta só o que resta do limite. Ajuste em Início › Gastos › limites.</p>
    </details>`;
  const guardarCard = `<div class="card resumo-card larga ${p.guardar > 0 ? "pos" : ""}">
      <div class="rc-top"><span class="rc-ic">${ic("invest")}</span><span class="rc-tit">Guardar este mês</span></div>
      <div class="rc-valor num">${p.guardar > 0 ? brl(p.guardar) : "R$ 0"}</div>
      <div class="rc-linha">${p.guardar > 0 ? `Guarde logo, ${p.destino}. Separe hoje, antes de gastar.` : p.modo === "cartao" ? "Agora não: a sobra fica para pagar o mês. Guarde quando o próximo salário cair." : "Agora não: a sobra não cobre o mês com folga."}</div>
      ${conta}</div>`;
  const md = p.cart?.md;
  const pagarCard = `<div class="card resumo-card larga ${p.modo === "apertado" ? "crit" : ""}">
      <div class="rc-top"><span class="rc-ic">${ic(p.modo === "cartao" ? "cartao" : "carteira")}</span><span class="rc-tit">Mercado e combustível até ${ate}</span></div>
      <div class="rc-valor">${p.modo === "dinheiro" ? "No dinheiro (Pix ou débito)" : p.modo === "cartao" ? `No cartão ${esc(nomeCartao(p.cart.c))}` : "No mínimo possível"}</div>
      <div class="rc-linha">Previsto: ${brl(p.vidaAgora)} (${brl(cent(p.vidaAgora / (difD(ag.de, ag.ate) + 1)))} por dia).</div>
      <div class="rc-linha">${esc(p.motivo)}</div>
      ${p.modo === "cartao" && md ? `<div class="rc-linha">Melhor dia de compra: ${ddmmS(md.melhor)}. Limite disponível ${brl(p.cart.c.disp)}.</div>` : ""}
      ${p.modo === "dinheiro" && p.cart ? `<div class="rc-linha">Se fosse no cartão (o melhor seria o ${esc(nomeCartao(p.cart.c))}), ${brl(p.cart.depois)} virariam fatura para o salário de ${ddmm(prox.sal.data)} pagar.</div>` : ""}
    </div>`;
  return `<div class="resumo-grade">${guardarCard}${pagarCard}</div>`;
}

/** Onde está o dinheiro: cada conta, cada cofrinho do Mercado Pago e os cofrinhos/CDBs (PicPay etc.), com o que entra no saldo. */
function ondeEsta() {
  return memo("ondeEsta", () => {
    const sa = saldoAgora(), cf = cofrinhos(), grupos = new Map();
    const add = (inst, l) => { if (!grupos.has(inst)) grupos.set(inst, []); grupos.get(inst).push(l); };
    const NOMES = [[/mercado ?pago/i, "Mercado Pago"], [/picpay/i, "PicPay"], [/ita[uú]/i, "Itaú"], [/santander/i, "Santander"], [/caixa/i, "Caixa"], [/nubank|nu pagamentos/i, "Nubank"]];
    const nomeInst = (t) => (NOMES.find(([re]) => re.test(t || "")) || [])[1] || String(t || "Outros").trim();
    const instDe = (c) => nomeInst(`${c.nome || ""} ${c.instituicao || ""}`);
    for (const c of E.d.contas.filter((x) => x.tipo === "CHECKING" && x.subtipo !== "SAVINGS_ACCOUNT" && x.saldo != null && (num(x.saldo) !== 0 || !x.fora_do_saldo || cf.daConta(x.id).length))) {
      add(instDe(c), { nome: "Conta", valor: num(c.saldo), st: c.fora_do_saldo ? "fora" : "saldo", ord: 0 });
      for (const k of cf.daConta(c.id))
        add(instDe(c), { nome: nomeCofrinho(k.nome), valor: k.saldo, falta: !k.conhecido, cofrinho: k.nome, ord: 1,
          st: k.fin === "garantia" ? "garantia" : k.fin === "reserva" ? "guardado" : c.fora_do_saldo ? "fora" : "saldo" });
    }
    for (const g of guardado().itens.filter((i) => i.origem !== "cofrinho"))
      add(nomeInst(g.instituicao),
        { nome: /picpay/i.test(g.instituicao || "") && /CDB/i.test(g.nome || "") ? "Cofrinho (CDB)" : g.nome, valor: num(g.saldo), st: "guardado", ord: 2 });
    const lista = [...grupos.entries()].map(([inst, ls]) => ({ inst, linhas: ls.sort((a, b) => a.ord - b.ord || b.valor - a.valor),
      total: cent(soma(ls, (l) => l.valor ?? 0)) })).sort((a, b) => b.total - a.total);
    const tot = (st) => cent(soma(lista.flatMap((g) => g.linhas).filter((l) => l.st === st), (l) => l.valor ?? 0));
    return { lista, noSaldo: tot("saldo"), guardado: tot("guardado"), garantia: tot("garantia"), fora: tot("fora"), ate: sa?.ate, ajuste: sa ? cent(sa.totE - sa.totS) : 0,
      sync: E.d.sync?.finalizado_em || E.d.sync?.iniciado_em || null };
  });
}
function cardOndeEsta() {
  const o = ondeEsta();
  if (!o.lista.length) return "";
  const pill = { saldo: `<span class="pill pago">no saldo</span>`, guardado: `<span class="pill previsto">guardado</span>`, fora: `<span class="pill">fora do saldo</span>`,
    garantia: `<span class="pill previsto">garantia do limite do cartão</span>` };
  return `<div class="card onde">${cab("banco", "Onde está o seu dinheiro")}
    ${o.lista.map((g) => `<div class="grupo-inst"><div class="gi-cab">${avatar({ nome: g.inst, instituicao: g.inst }, true)}<span>${esc(g.inst)}</span><b class="num">${brl(g.total)}</b></div>
      <ul class="lista">${g.linhas.map((l) => `<li class="item" ${l.cofrinho ? `data-cofrinho="${esc(l.cofrinho)}"` : ""}><div class="meio"><div class="tit">${esc(l.nome)}</div>
        <div class="det">${l.falta ? `<b>toque para informar o valor</b>` : pill[l.st]}</div></div>
        <div class="dir"><div class="v num ${l.valor < 0 ? "crit" : ""}">${l.falta ? "?" : brl(l.valor)}</div></div></li>`).join("")}</ul></div>`).join("")}
    <div class="kv forte"><span>Entra no saldo</span><b class="num">${brl(o.noSaldo)}</b></div>
    ${o.ajuste ? `<div class="kv"><span>Pagamentos/recebimentos marcados depois do extrato</span><b class="num">${o.ajuste > 0 ? "+" : "−"}${brl(Math.abs(o.ajuste))}</b></div>` : ""}
    <div class="kv"><span>Guardado</span><b class="num pos">${brl(o.guardado)}</b></div>
    ${o.garantia ? `<div class="kv"><span>Garantia de limite de cartão</span><b class="num">${brl(o.garantia)}</b></div>` : ""}
    <p class="mini">Valores do Open Finance: extrato até ${o.ate ? ddmm(o.ate) : "—"}${o.sync ? `, sincronizado em ${dataBR(o.sync.slice(0, 10)).slice(0, 5)} às ${new Date(o.sync).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : ""}. O Mercado Pago e o PicPay mandam os dados uma vez por dia (perto das 18h50): o que você mexer depois disso aparece na sincronização das 19h20 do dia seguinte. O Open Finance não informa o saldo dos cofrinhos: o app parte do valor de cada um e soma o que você reserva e retira pelo extrato. Toque num cofrinho para ajustar.</p>
  </div>`;
}

function rResumo(el) {
  const hc = hojeComp(), prox = addMeses(hc + "-01", 1).slice(0, 7), np = mesNome(prox);
  const sa = saldoAgora(), ag = ciclosSalario(1).agora, g = guardado();
  const m = mesResumo(prox), contas = cent(m.divReal + m.fat), pagas = m.pagas, falta = cent(contas - pagas);
  const sal = salariosDatas().find((s) => s.comp === prox);
  const salProg = !!(sal && sal.estimado);
  const card = (cls, ic_, tit, valor, linhas, alvo) => `<${alvo ? `button class="card resumo-card ${cls}" ${alvo}` : `div class="card resumo-card ${cls}"`}>
      <div class="rc-top"><span class="rc-ic">${ic(ic_)}</span><span class="rc-tit">${tit}</span></div>
      <div class="rc-valor num">${valor}</div>${linhas.filter(Boolean).map((l) => `<div class="rc-linha">${l}</div>`).join("")}</${alvo ? "button" : "div"}>`;
  el.innerHTML = `<div class="resumo-grade">
    ${card(sa && sa.valor < 0 ? "crit" : "", "carteira", "Saldo atual", sa ? brl(sa.valor) : "—",
      [sa ? `${sa.cofrinhos.noSaldo.length ? `conta ${brl(sa.conta)} · cofrinhos ${brl(sa.cofrinhos.total)}` : "banco"} · extrato até ${ddmm(sa.ate)}` : "sem saldo do banco",
       ag && ag.total > 0 && ag.sobra != null ? `${ag.sobra >= 0 ? "sobra" : "falta"} <b class="${ag.sobra >= 0 ? "pos" : "crit"}">${brl(Math.abs(ag.sobra))}</b> depois das contas até ${ddmm(addDias(ag.ate, 1))}` : ""],
      `data-rolar=".onde"`)}
    ${card("", "pagar", `Contas de ${np}`, brl(contas),
      [`dívidas ${brl(m.divReal)} · cartões ${brl(m.fat)}`, pagas > 0 ? `${brl(pagas)} já pagas · falta <b>${brl(falta)}</b>` : "",
       m.estDiv > 0 ? `<span class="proj">projeção: +${brl(m.estDiv)} de contas fixas ainda não lançadas</span>` : ""],
      `data-ir="contas" data-segalvo="dividas"`)}
    ${card("", "receber", `Salário de ${np}`, sal ? brl(sal.valor) : "—",
      [sal ? `${salProg ? "estimado" : sal.recebido ? "recebido" : "programado"} · cai em ${ddmm(sal.data)}` : "ainda não programado",
       sal ? `paga as contas até a véspera do salário seguinte` : `programe em Salário › Próximos meses`],
      `data-ir="salario" data-segsal-alvo="meses"`)}
    ${card("pos", "invest", "Dinheiro guardado", brl(g.total),
      [`reserva ${brl(g.porFin.reserva)}`, g.porFin.investimento + g.porFin.objetivo > 0 ? `investimentos e objetivos ${brl(g.porFin.investimento + g.porFin.objetivo)}` : "",
       g.itens.length ? `${g.itens.length} ${g.itens.length === 1 ? "aplicação" : "aplicações"}` : "nada guardado ainda"],
      `data-segplano="guardar"`)}
  </div>
  ${cardOndeEsta()}
  <h3 class="resumo-sec">Recomendação para este mês</h3>
  ${cardsPlanoMes()}
  <p class="mini">Toque em um card de cima para ver os detalhes. O salário que cai no fim do mês paga as contas do mês seguinte. Recomendação de organização do orçamento, não de investimento.</p>`;
}

/** Lista de contas a pagar com botão Pagar. */
function listaPagar(itens) {
  if (!itens.length) return `<div class="vazio">${ic("ok")} Nada vencendo.</div>`;
  return `<ul class="lista">${itens.map((i) => {
    const d = diasAte(i.venc);
    const pill = d < 0 ? `<span class="pill atrasada">${-d === 1 ? "venceu ontem" : `atrasada ${-d} dias`}</span>` : `<span class="pill ${d <= 1 ? "hoje" : ""}">${quando(d)}</span>`;
    return `<li class="item">${i.tipo === "fatura" ? avatar(i.conta, true) : `<span class="ic-cat">${infoCat(i.cat)[0]}</span>`}
      <div class="meio"><div class="tit">${esc(i.desc)}</div><div class="det">${dataBR(i.venc).slice(0, 5)} · ${pill}</div></div>
      <div class="dir"><div class="v num">${brl(i.valor)}</div><button class="acao" data-linha="${i.tipo}:${i.id}">Pagar</button></div></li>`;
  }).join("")}</ul>`;
}

/* ------------------------------------------------------------------ aba Plano */
function anel(nota, cls) {
  const R = 42, C = 2 * Math.PI * R, p = Math.max(0, Math.min(100, nota)) / 100;
  return `<svg class="anel ${cls}" viewBox="0 0 100 100" role="img" aria-label="Nota ${nota} de 100">
    <circle cx="50" cy="50" r="${R}" class="trilho"/>
    <circle cx="50" cy="50" r="${R}" class="prog" stroke-dasharray="${(C * p).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 50 50)"/>
    <text x="50" y="54" class="n">${nota}</text><text x="50" y="70" class="de">de 100</text></svg>`;
}

function graficoProjecao(pj, compacto = pj.length > 6) {
  const W = 340, H = 170, topo = 18, base = H - 22, n = pj.length, slot = W / n, bw = Math.min(34, slot * 0.56);
  const max = Math.max(1, ...pj.map((p) => Math.max(p.saidas, p.renda))) * 1.08;
  const y = (v) => base - (v / max) * (base - topo);
  let g = `<line x1="0" x2="${W}" y1="${base}" y2="${base}" class="eixo"/>`;
  pj.forEach((p, i) => {
    const x = i * slot + (slot - bw) / 2, yDiv = y(p.div), yTot = y(p.saidas), acima = p.renda > 0 && p.saidas > p.renda;
    g += `<rect x="${x}" y="${yDiv}" width="${bw}" height="${base - yDiv}" rx="3" class="b-div"/>`;
    g += `<rect x="${x}" y="${yTot}" width="${bw}" height="${Math.max(0, yDiv - yTot)}" rx="3" class="b-fat"/>`;
    if (p.renda > 0) g += `<line x1="${x - 6}" x2="${x + bw + 6}" y1="${y(p.renda)}" y2="${y(p.renda)}" class="l-renda ${p.rendaEst ? "est" : ""}"/>`;
    const yR = p.renda ? y(p.renda) : null, perto = yR != null && yR > yTot - 16 && yR < yTot + 4;
    if (!compacto || acima) g += `<text x="${x + bw / 2}" y="${(perto ? Math.min(yR, yTot) : yTot) - 5}" class="t-v ${acima ? "crit" : ""}">${compacto ? "!" : kBRL(p.saidas)}</text>`;
    g += `<text x="${x + bw / 2}" y="${H - 6}" class="t-m">${compacto ? maiusc(MESES[+p.comp.slice(5, 7) - 1].slice(0, 3)) : compCurta(p.comp)}</text>`;
  });
  return `<svg class="graf" viewBox="0 0 ${W} ${H}" role="img" aria-label="Projeção dos próximos 6 meses">${g}</svg>`;
}

function rPlano(el) {
  const seg = E.segPlano || "resumo";
  const segHtml = `<div class="seg seg-mini"><button data-segplano="resumo" class="${seg === "resumo" ? "ativo" : ""}">Resumo</button>
    <button data-segplano="guardar" class="${seg === "guardar" ? "ativo" : ""}">Guardar</button>
    <button data-segplano="quitar" class="${seg === "quitar" ? "ativo" : ""}">Quitar dívidas</button>
    <button data-segplano="ponte" class="${seg === "ponte" ? "ativo" : ""}">Usar cartão</button></div>`;
  if (seg === "guardar") { rGuardado(el); el.insertAdjacentHTML("afterbegin", segHtml); return; }
  if (seg === "ponte") { el.innerHTML = segHtml + rPonte(); return; }
  if (seg === "quitar") { el.innerHTML = segHtml + rQuitar(); return; }
  const s = saude(), a = aporte(), nm = mesNome(E.comp);
  const pj = projecao6(), fg = folgas(), sug = sugestoes();

  const fatores = s.fatores.map((f) => {
    const st = f.pts >= f.max * 0.99 ? "pos" : f.pts > 0 ? "alerta" : "crit";
    return `<li><i class="ponto ${st}"></i><span>${f.nome}</span><b class="num">${esc(f.val)}</b></li>`;
  }).join("");
  const pior = pj.filter((p) => p.renda > 0).sort((x, y) => y.saidas / y.renda - x.saidas / x.renda)[0];

  el.innerHTML = segHtml + `
    <div class="card saude">
      ${anel(s.nota, s.cls)}
      <div class="meio"><div class="rotulo">Saúde financeira</div><div class="tit ${s.cls}">${s.rotulo}</div>
        <ul class="fatores">${fatores}</ul></div>
    </div>

    <button class="card plano-teaser" data-segplano="guardar">
      <span class="p-ic">${ic("invest")}</span>
      <div class="meio"><div class="tit">${a.base > 0 ? `Guardar em ${nm}: <span class="pos">${brl(a.total)}</span>` : `Sem sobra para guardar em ${nm}`}</div>
        <div class="det">reserva de emergência e onde está o dinheiro · Plano › Guardar</div></div>
      ${ic("dir")}</button>

    <div class="card">${cab("grafico", "Próximos 6 meses")}
      ${graficoProjecao(pj)}
      ${legenda([["div", "Contas e dívidas"], ["fat", "Cartões e parcelas"], ["renda", "Renda"]])}
      ${pior && pior.saidas / pior.renda >= 0.85 ? `<div class="aviso alerta">${ic("alerta")}<span><b>${maiusc(mesNome(pior.comp))}</b> é o mês mais apertado: ${pct(pior.saidas / pior.renda)} da renda já comprometida.</span></div>` : ""}
      ${fg.length ? `<ul class="lista folgas">${fg.map((f) => `<li class="item"><span class="ic-cat">🎉</span><div class="meio"><div class="tit">A partir de ${compCurta(f.comp)}</div>
        <div class="det">${esc(f.itens.slice(0, 3).join(", "))}${f.itens.length > 3 ? ` e mais ${f.itens.length - 3}` : ""}</div></div>
        <div class="dir"><div class="v num pos">+${brl(f.valor)}/mês</div></div></li>`).join("")}</ul>` : ""}
      <p class="mini">Projeção: dívidas lançadas, faturas e parcelas já compradas, mais contas fixas pelo último valor. Compras novas no cartão não entram.</p>
    </div>

    <div class="card">${cab("dica", "Sugestões")}
      <ul class="sugs">${sug.map((x) => `<li class="sug ${x.nivel}"><span class="sug-ic">${ic(x.icone)}</span>
        <div class="meio"><b>${esc(x.titulo)}</b><p>${esc(x.texto)}</p>${x.acao}</div></li>`).join("")}</ul>
    </div>
    <p class="rodape">Sugestões automáticas e educativas, calculadas com os seus dados. Não são recomendação de investimento.</p>`;
}


/* ------------------------------------------------------------------ Ponte no cartão
 * Quando o caixa fica abaixo do mínimo desejado, sugere quais contas pagar com cartão de crédito
 * (pagamento de boleto/Pix no crédito com taxa), escolhendo o cartão e o dia que dão mais prazo. */
const PONTE_PADRAO = { taxa: 4.99, parcelas: 1, meta: null, cartoes: null, excluir: [] };
const ponteCfg = () => ({ ...PONTE_PADRAO, ...(E.plan?.ponte || {}) });
const metaPadrao = () => Math.max(500, Math.round((rendaRef(hojeComp()).valor * 0.1) / 100) * 100);
const comDia = (ano, mes0, dia) => iso(new Date(ano, mes0, Math.min(dia, new Date(ano, mes0 + 1, 0).getDate())));
const difD = (a, b) => Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 864e5);

/** Dia de vencimento e de fechamento do cartão (fechamento estimado 7 dias antes, se o banco não informa). */
/* ---- ciclo do cartão: fechamento = último dia de compra que entra na fatura; melhor dia de compra = o dia seguinte ---- */
/** Vencimento e fechamento: informado pelo usuário (dia_fechamento), estimado pelas compras (fech_gap = dias antes do vencimento) ou padrão (7 dias). */
function ciclosCartao(c) {
  if (!c) return null;
  const fats = (E.todas?.faturas || []).filter((f) => f.conta_id === c.id && f.data_vencimento).sort((a, b) => b.data_vencimento.localeCompare(a.data_vencimento));
  const V = num(c.dia_vencimento) || (fats[0] ? +fats[0].data_vencimento.slice(8, 10) : 0);
  if (!V) return null;
  if (num(c.dia_fechamento)) return { V, F: num(c.dia_fechamento), fonte: "informado", seguro: true };
  if (c.fech_gap != null) return { V, gap: num(c.fech_gap), fonte: c.fech_conf ? "compras" : "estimado", seguro: !!c.fech_conf,
    min: num(c.fech_gap_min), max: num(c.fech_gap_max) };
  return { V, gap: 7, fonte: "padrão", seguro: false };
}
const CICLO_PADRAO = { V: 10, gap: 7, fonte: "padrão", seguro: false };
/** Fechamento e vencimento da fatura que vence no mês (ano, mês 0-11; aceita mês fora da faixa). */
function faturaDoMes(d, ano, mes0) {
  const venc = comDia(ano, mes0, d.V);
  return { venc, fech: d.F ? comDia(ano, d.F < d.V ? mes0 : mes0 - 1, d.F) : addDias(venc, -d.gap) };
}
/** Fatura em que cai uma compra feita na data: até o dia do fechamento entra nela; depois, na seguinte. */
function faturaDaCompra(c, data, d = ciclosCartao(c)) {
  if (!d) return null;
  const [a, m] = data.split("-").map(Number);
  for (let k = -1; k <= 2; k++) { const r = faturaDoMes(d, a, m - 1 + k); if (data <= r.fech) return r; }
  return null;
}
const vencDaCompra = (c, data) => faturaDaCompra(c, data)?.venc ?? null;
/** Melhor dia de compra (dia seguinte ao fechamento) e quanto prazo dá comprar hoje ou nesse dia. */
function melhorDiaCompra(c) {
  const d = ciclosCartao(c);
  if (!d) return null;
  const hoje = hojeISO(), atual = faturaDaCompra(c, hoje, d), melhor = addDias(atual.fech, 1), fp = faturaDaCompra(c, melhor, d);
  // fechamento incerto: o pior caso (fechamento mais tarde possível) diz se a compra de hoje pode cair na fatura atual
  const pior = !d.seguro && d.min ? faturaDaCompra(c, hoje, { ...d, gap: d.min }) : atual;
  const faixa = d.fonte === "estimado" ? d.max - d.min : 0;
  return { ...d, melhor, dia: +melhor.slice(8, 10), diasAte: difD(hoje, melhor), fech: atual.fech,
    hoje: { venc: atual.venc, prazo: difD(hoje, atual.venc), duvida: pior.venc !== atual.venc ? pior.venc : null },
    noMelhor: { venc: fp.venc, prazo: difD(melhor, fp.venc) }, desconhecido: d.fonte === "padrão" || faixa > 3, faixa };
}
/** Melhor dia para pagar a conta no cartão, entre hoje e o vencimento da conta: o que joga mais longe. */
function melhorOpcao(c, venc) {
  return memo(`opc:${c.id}:${venc}`, () => {
    const hoje = hojeISO(), ate = venc < hoje ? hoje : venc, d = ciclosCartao(c);
    if (!d) return null;
    const datas = [ate];   // o próprio vencimento e cada melhor dia de compra até lá
    let x = hoje;
    for (let k = 0; k < 8; k++) {
      const r = faturaDaCompra(c, x, d);
      if (!r) break;
      const m = addDias(r.fech, d.seguro ? 1 : 3); // fechamento estimado: 2 dias de folga para garantir a fatura seguinte
      if (m > ate) break;
      if (m >= hoje) datas.push(m);
      x = addDias(r.fech, 1);
    }
    let best = null;
    for (const p of datas) { const v = vencDaCompra(c, p); if (v && (!best || v > best.fatura || (v === best.fatura && p > best.pagarEm))) best = { pagarEm: p, fatura: v }; }
    return best;
  });
}
/** Parcelas no cartão (tabela Price; em 1x o custo é a taxa uma vez). */
function parcelasCartao(valor, taxa, n, primeira) {
  const i = taxa / 100, pmt = n === 1 || !i ? valor * (1 + i) : (valor * i) / (1 - Math.pow(1 + i, -n));
  return Array.from({ length: n }, (_, k) => { const [a, m] = primeira.split("-").map(Number); return { data: comDia(a, m - 1 + k, +primeira.slice(8, 10)), valor: cent(pmt) }; });
}

/** Fatura de um cartão num mês: a real ou, nos meses seguintes, a média dos últimos 3 meses (se for maior). */
function faturaPrevista(c, comp) {
  const hc = hojeComp(), fats = (E.todas?.faturas || []).filter((f) => f.conta_id === c.id && num(f.valor_total) > 0);
  const reais = fats.filter((f) => f.competencia === comp), abertas = reais.filter((f) => f.status !== "paga");
  const d = ciclosCartao(c), vencPadrao = d ? comDia(+comp.slice(0, 4), +comp.slice(5, 7) - 1, d.V) : null;
  const venc = (abertas[0] || reais[0])?.data_vencimento || vencPadrao;
  if (comp <= hc) return { valor: cent(soma(abertas, (f) => f.valor_total)), venc, estimada: false };
  if (reais.some((f) => f.status === "paga")) return { valor: 0, venc, estimada: false };
  const proj = soma(projecoes().filter((p) => p.conta_id === c.id && p.comp === comp), (p) => p.valor);
  const conhecido = soma(abertas, (f) => f.valor_total) + proj;
  // fatura aberta sem registro no banco: o que está usado no limite do cartão, menos faturas anteriores não pagas
  // e parcelas que caem depois (dado do banco, não estimativa)
  const aberta = comp === faturaDaCompra(c, hojeISO())?.venc?.slice(0, 7);
  const temLim = c.limite_total != null && c.limite_disponivel != null && num(c.limite_total) > 0;
  if (aberta && !abertas.length && temLim) {
    const usado = Math.max(0, num(c.limite_total) - num(c.limite_disponivel));
    const anteriores = soma(fats.filter((f) => f.competencia < comp && f.status !== "paga"), (f) => f.valor_total);
    const depois = soma(projecoes().filter((p) => p.conta_id === c.id && p.comp > comp), (p) => p.valor);
    const v = Math.max(conhecido, usado - anteriores - depois);
    return { valor: cent(v), venc, estimada: false, peloLimite: v > conhecido };
  }
  // demais meses: só o que já está comprado (parcelas); compras novas não entram
  return { valor: cent(conhecido), venc, estimada: false, soParcelas: !abertas.length };
}

/** Entradas e saídas previstas, dia a dia, de hoje até o fim do 6º mês. */
function eventosCaixa() {
  return memo("eventos", () => {
    const hoje = hojeISO(), hc = hojeComp(), comps = Array.from({ length: 6 }, (_, k) => addMeses(hc + "-01", k).slice(0, 7));
    const fim = fimDoMes(comps.at(-1) + "-01"), desde = addDias(hoje, -45), ev = [];
    const dataEv = (d) => (d < hoje ? hoje : d);
    const T = E.todas || { receb: [], dividas: [], faturas: [] };
    // entradas
    for (const r of T.receb) if (r.status !== "recebido" && r.data_prevista && r.data_prevista >= addDias(hoje, -15) && r.data_prevista <= fim)
      ev.push({ data: dataEv(r.data_prevista), valor: num(r.valor_previsto), tipo: "entrada", desc: r.descricao });
    for (const c of comps.slice(1)) {
      if (T.receb.some((r) => r.competencia === c)) continue;
      const rr = rendaRef(c);
      for (const r of T.receb.filter((x) => x.competencia === rr.base))
        ev.push({ data: diaNoMes(c, (r.data_prevista || "").slice(8, 10) || "05"), valor: num(r.valor_previsto), tipo: "entrada", desc: `${r.descricao} (estimado)`, est: true });
    }
    // dívidas reais pendentes e contas fixas estimadas
    for (const d of T.dividas) if (d.status !== "pago" && d.data_vencimento >= desde && d.data_vencimento <= fim)
      ev.push({ data: dataEv(d.data_vencimento), valor: -num(d.valor), tipo: "divida", ref: `d${d.id}`, id: d.id, venc: d.data_vencimento,
        desc: d.descricao, cat: d.categoria, chave: chaveTxt(d.descricao) });
    for (const c of comps.slice(1)) for (const e of recorrentesEstimadas(c))
      ev.push({ data: e.venc, valor: -e.valor, tipo: "divida", ref: `e${e.id}`, venc: e.venc, desc: e.nome, cat: e.categoria, est: true, proj: true, chave: chaveTxt(e.nome) });
    // faturas dos cartões
    for (const c of E.d.contas.filter((x) => x.tipo === "CREDIT_CARD")) for (const comp of comps) {
      const f = faturaPrevista(c, comp);
      if (f.valor > 0 && f.venc && f.venc >= desde && f.venc <= fim)
        ev.push({ data: dataEv(f.venc), valor: -f.valor, tipo: "fatura", desc: `Fatura ${nomeCartao(c)}${f.peloLimite ? " (pelo limite usado)" : f.soParcelas ? " (parcelas já compradas)" : ""}`, conta: c });
    }
    return ev;
  });
}

/** Saldo dia a dia a partir do saldo de hoje (no mesmo dia, entradas primeiro). */
function saldosDe(ev) {
  let s = saldoConta() ?? 0;
  return [...ev].sort((a, b) => a.data.localeCompare(b.data) || b.valor - a.valor).map((e) => ({ ...e, saldo: (s = cent(s + e.valor)) }));
}
/** Saldo dia a dia com um conjunto de operações (contas movidas para o cartão). */
function saldosCom(ops) {
  const movidas = new Set(ops.map((o) => o.ref)), ev = eventosCaixa().filter((e) => !movidas.has(e.ref));
  for (const o of ops) for (const p of o.parcelas) ev.push({ data: p.data, valor: -p.valor, tipo: "cartao", desc: `${nomeCartao(o.cartao)}: ${o.desc}` });
  return saldosDe(ev);
}
/** E se as contas que vencem antes do dia da entrada principal (salário) vencessem logo depois dela? */
function cenarioDatas() {
  return memo("cenarioDatas", () => {
    const ev = eventosCaixa(), ent = ev.filter((e) => e.tipo === "entrada");
    if (!ent.length) return null;
    const dia = +[...ent].sort((a, b) => b.valor - a.valor)[0].data.slice(8, 10), alvo = Math.min(28, dia + 2), hoje = hojeISO();
    const antes = (e) => e.tipo === "divida" && e.data > hoje && +e.data.slice(8, 10) < dia;
    const movido = ev.map((e) => (antes(e) ? { ...e, data: diaNoMes(e.data.slice(0, 7), String(alvo).padStart(2, "0")) } : e));
    const piso = (pts) => pts.reduce((m, p) => (p.saldo < m.saldo ? p : m), pts[0] || { saldo: saldoConta() ?? 0 });
    const contas = new Map();
    for (const e of ev.filter(antes)) if (!contas.has(e.chave)) contas.set(e.chave, { desc: e.desc, valor: -e.valor, dia: +e.data.slice(8, 10) });
    return { dia, alvo, sem: piso(saldosDe(ev)), com: piso(saldosDe(movido)), contas: [...contas.values()].sort((a, b) => b.valor - a.valor) };
  });
}
/** Menor saldo de cada mês. */
function minimosPorMes(pts) {
  const out = {};
  for (const p of pts) { const c = p.data.slice(0, 7); if (!out[c] || p.saldo < out[c].saldo) out[c] = p; }
  return out;
}

/** Monta o plano: enquanto o saldo ficar abaixo do mínimo, escolhe a combinação de contas que cobre a falta
 *  com o menor valor no cartão (menor custo), usando o cartão/dia que dá mais prazo e respeitando os limites. */
function planejarPonte() {
  return memo("ponte", () => {
    const cfg = ponteCfg(), taxa = num(cfg.taxa), n = Math.max(1, Math.min(12, num(cfg.parcelas) || 1));
    const meta = cfg.meta != null ? num(cfg.meta) : metaPadrao(), hoje = hojeISO();
    const cards = cartoes().filter((c) => c.disp != null && c.disp > 0 && ciclosCartao(c) && (!cfg.cartoes || cfg.cartoes.includes(c.id)));
    const excl = new Set(cfg.excluir || []);
    const ops = [], faltas = [];
    const usoLimite = (c, data, extra = []) => soma([...ops, ...extra].filter((o) => o.cartao.id === c.id && o.pagarEm <= data && o.quitaEm > data), (o) => o.totalCartao);
    // entradas previstas: a fatura do cartão deve cair logo depois de uma entrada (salário), para não criar novo aperto
    const entradas = eventosCaixa().filter((e) => e.tipo === "entrada").map((e) => e.data).sort();
    const folgaAntes = (data) => { const ant = entradas.filter((d) => d <= data).at(-1); return ant ? difD(ant, data) : 99; };
    const opcoes = (e, extra) => cards.map((c) => {
      const b = melhorOpcao(c, e.venc);
      if (!b) return null;
      const parcelas = parcelasCartao(-e.valor, taxa, n, b.fatura), total = cent(soma(parcelas, (p) => p.valor));
      if (c.disp - usoLimite(c, b.pagarEm, extra) < total) return null;
      return { cartao: c, ...b, parcelas, totalCartao: total, quitaEm: parcelas.at(-1).data, folga: folgaAntes(b.fatura) };
    }).filter(Boolean).sort((a, b) => a.folga - b.folga || b.fatura.localeCompare(a.fatura));
    let ignorarAte = "";
    for (let volta = 0; volta < 30; volta++) {
      const pts = saldosCom(ops), i0 = pts.findIndex((p) => p.data > ignorarAte && p.saldo < meta - 0.5);
      if (i0 < 0) break;
      // trecho apertado: do primeiro ponto abaixo do mínimo até a próxima entrada que recompõe o saldo
      let j = i0; while (j + 1 < pts.length && !(pts[j + 1].tipo === "entrada" && pts[j + 1].saldo >= meta)) j++;
      const trecho = pts.slice(i0, j + 1), piso = trecho.reduce((m, p) => (p.saldo < m.saldo ? p : m), trecho[0]);
      const falta = cent(meta - piso.saldo);
      const usadas = new Set(ops.map((o) => o.ref));
      const cands = eventosCaixa().filter((e) => e.tipo === "divida" && !usadas.has(e.ref) && !excl.has(e.chave) && e.data <= piso.data && e.data >= hoje)
        .map((e) => ({ e, op: opcoes(e, [])[0] })).filter((x) => x.op && x.op.fatura > piso.data)
        .sort((a, b) => a.e.valor - b.e.valor).slice(0, 12); // as 12 maiores
      let melhor = null;
      for (let mask = 1; mask < 1 << cands.length; mask++) {
        let tot = 0; const sel = [];
        for (let k = 0; k < cands.length; k++) if (mask & (1 << k)) { tot -= cands[k].e.valor; sel.push(cands[k]); }
        const cobre = tot >= falta - 0.5;
        if (melhor && ((melhor.cobre && (!cobre || tot >= melhor.tot)) || (!melhor.cobre && !cobre && tot <= melhor.tot))) continue;
        const extra = [], atrib = [];   // atribui cartões respeitando os limites (maiores primeiro)
        let ok = true;
        for (const x of [...sel].sort((a, b) => a.e.valor - b.e.valor)) {
          const o = opcoes(x.e, extra)[0];
          if (!o || o.fatura <= piso.data) { ok = false; break; }
          const op = { ref: x.e.ref, id: x.e.id, desc: x.e.desc, cat: x.e.cat, venc: x.e.venc, valor: -x.e.valor, est: x.e.est, chave: x.e.chave, ...o };
          extra.push(op); atrib.push(op);
        }
        if (ok) melhor = { tot, cobre, atrib };
      }
      if (!melhor) { faltas.push({ data: piso.data, falta }); ignorarAte = trecho.at(-1).data; continue; }
      ops.push(...melhor.atrib);
      if (!melhor.cobre) { const r = minimosPorMes(saldosCom(ops)); faltas.push({ data: piso.data, falta: cent(meta - (r[piso.data.slice(0, 7)]?.saldo ?? piso.saldo)) }); ignorarAte = trecho.at(-1).data; }
    }
    for (const o of ops) { o.custo = cent(o.totalCartao - o.valor); o.dias = difD(o.pagarEm, o.fatura); }
    const sem = minimosPorMes(saldosCom([])), com = minimosPorMes(saldosCom(ops));
    const meses = Object.keys(sem).sort().map((c) => ({ comp: c, sem: sem[c], com: com[c], ops: ops.filter((o) => o.pagarEm.slice(0, 7) === c) }));
    const totalCartao = cent(soma(ops, (o) => o.valor)), custo = cent(soma(ops, (o) => o.custo));
    const diasMedio = totalCartao ? soma(ops, (o) => o.dias * o.valor) / totalCartao : 0;
    return { cfg, meta, taxa, n, cards, ops: ops.sort((a, b) => a.pagarEm.localeCompare(b.pagarEm)), faltas, meses, totalCartao, custo,
      diasMedio, efetivo: totalCartao && diasMedio ? (custo / totalCartao) / (diasMedio / 30) : null, semSaldo: saldoConta() == null };
  });
}

function rPonte() {
  const p = planejarPonte(), cfg = p.cfg, hc = hojeComp();
  const piorSem = p.meses.reduce((m, x) => (!m || x.sem.saldo < m.sem.saldo ? x : m), null);
  const piorCom = p.meses.reduce((m, x) => (!m || x.com.saldo < m.com.saldo ? x : m), null);
  const todos = cartoes().filter((c) => c.disp != null && ciclosCartao(c));
  const nomeMes = (c) => maiusc(mesNome(c));
  const valorIn = (v) => (v == null ? "" : String(num(v).toFixed(2)).replace(".", ","));
  const precisa = p.ops.length || p.faltas.length;
  const cen = cenarioDatas();
  let rolagem = 0, seq = 0;   // meses seguidos com contas indo para o cartão
  for (const m of p.meses) { seq = m.ops.length ? seq + 1 : 0; rolagem = Math.max(rolagem, seq); }

  const cfgHtml = `<div class="card">${cab("ajustes", "Regras do plano")}
      <div class="linha2"><label>Manter na conta no mínimo (R$)<input id="pt-meta" inputmode="decimal" value="${valorIn(cfg.meta ?? p.meta)}"></label>
        <label>Taxa no cartão (% ao mês)<input id="pt-taxa" inputmode="decimal" value="${valorIn(cfg.taxa)}"></label></div>
      <div class="rotulo-mini">Pagar no cartão em</div>
      <div class="chips-meta">${[1, 2, 3, 6].map((k) => `<button data-ptparc="${k}" class="${p.n === k ? "ativo" : ""}">${k}x</button>`).join("")}</div>
      <div class="rotulo-mini">Cartões que podem ser usados</div>
      <div class="chips-cartoes">${todos.map((c) => { const on = !cfg.cartoes || cfg.cartoes.includes(c.id);
        return `<button data-ptcartao="${c.id}" class="${on ? "ativo" : ""}">${avatar(c, true)}<span>${esc(c.nomeExib)}<small>${brl(c.disp)} livre</small></span></button>`; }).join("")}</div>
      <button class="btn primario" id="pt-salvar">Recalcular</button>
      ${(cfg.excluir || []).length ? `<p class="mini">Fora do cartão: ${cfg.excluir.map((x) => `<button class="link-mini" data-ptincluir="${esc(x)}">${esc(x)} ✕</button>`).join(" ")}</p>` : ""}
    </div>`;

  const resumo = `<div class="card">${cab("carteira", "Caixa nos próximos 6 meses")}
      ${p.semSaldo ? `<div class="aviso alerta">${ic("alerta")}<span>Sem saldo das contas correntes: o cálculo parte de R$ 0.</span></div>`
        : saldoConta() < p.meta ? `<div class="aviso alerta">${ic("carteira")}<span>Hoje o saldo já está em ${brl(saldoConta())}, abaixo do mínimo de ${brl(p.meta)}. O plano cuida das contas que ainda vão vencer.</span></div>` : ""}
      <div class="grade2"><div class="mini">Menor saldo sem o plano<b class="num ${piorSem?.sem.saldo < p.meta ? "crit" : ""}">${piorSem ? brl(piorSem.sem.saldo) : "—"}</b>
          <small>${piorSem ? `em ${dataBR(piorSem.sem.data).slice(0, 5)}` : ""}</small></div>
        <div class="mini">Com o plano<b class="num ${piorCom?.com.saldo < p.meta - 0.5 ? "alerta" : "pos"}">${piorCom ? brl(piorCom.com.saldo) : "—"}</b>
          <small>${piorCom ? `em ${dataBR(piorCom.com.data).slice(0, 5)}` : ""}</small></div></div>
      ${!precisa ? `<div class="aviso ok">${ic("ok")}<span>O saldo não fica abaixo de ${brl(p.meta)} em nenhum momento. Não precisa pagar contas no cartão.</span></div>`
        : `<div class="kv"><span>Pagar no cartão</span><b class="num">${brl(p.totalCartao)} <small>${p.ops.length} ${p.ops.length === 1 ? "conta" : "contas"}</small></b></div>
           <div class="kv"><span>Custo das taxas</span><b class="num crit">${brl(p.custo)} <small>${p.efetivo != null ? `≈ ${pct(p.efetivo)} ao mês pelo prazo de ${Math.round(p.diasMedio)} dias` : ""}</small></b></div>`}
      ${cen && precisa && cen.com.saldo > cen.sem.saldo + 100 ? `<div class="aviso ok">${ic("dica")}<span><b>Sem pagar taxa:</b> se as contas que vencem antes do dia ${cen.dia}
        (dia da sua maior entrada) passassem a vencer dia ${cen.alvo}, o menor saldo iria de ${brl(cen.sem.saldo)} para <b>${brl(cen.com.saldo)}</b>.
        Peça a troca de vencimento: ${cen.contas.slice(0, 4).map((c) => `${esc(c.desc)} (dia ${c.dia}, ${brl(c.valor)})`).join(", ")}${cen.contas.length > 4 ? ` e mais ${cen.contas.length - 4}` : ""}.</span></div>` : ""}
      ${rolagem >= 3 ? `<div class="aviso crit">${ic("alerta")}<span><b>O plano rola contas no cartão por ${rolagem} meses seguidos</b> (taxas de ${brl(p.custo)} no total).
        ${cen && cen.com.saldo >= 0 ? "O aperto é de datas, não de renda: as contas vencem antes do salário. Trocar os vencimentos resolve sem custo; use o cartão só até lá."
          : "Isso mostra que a renda não cobre as despesas: a ponte só adia o problema. Priorize cortar gastos ou renegociar."}</span></div>` : ""}
      ${p.faltas.length ? `<div class="aviso crit">${ic("alerta")}<span>Mesmo com o cartão, faltam ${brl(Math.max(...p.faltas.map((f) => f.falta)))} em ${dataBR(p.faltas[0].data).slice(0, 5)}
        (limites ou contas insuficientes). Veja as outras formas de ganhar prazo abaixo.</span></div>` : ""}
    </div>`;

  const itemOp = (o) => `<li class="item">${avatar(o.cartao, true)}
        <div class="meio"><div class="tit">${emoji(o.cat)} ${esc(o.desc)} · ${brl(o.valor)}</div>
          <div class="det">vence ${dataBR(o.venc).slice(0, 5)} → pagar em <b>${dataBR(o.pagarEm).slice(0, 5)}</b> no ${esc(nomeCartao(o.cartao))}</div>
          <div class="det">cai na fatura de ${dataBR(o.fatura).slice(0, 5)} (+${o.dias} dias)${p.n > 1 ? ` · ${p.n}x de ${brl(o.parcelas[0].valor)}` : ""} · taxa ${brl(o.custo)}</div>
          <div class="acoes-mini">${o.id && !o.est ? `<button class="acao" data-ptfeito="${o.id}" data-ptcard="${o.cartao.id}">Paguei no cartão</button>` : `<span class="pill">estimada</span>`}
            <button class="acao" data-ptexcluir="${esc(o.chave)}">Não pagar no cartão</button></div></div></li>`;
  const grupos = [...new Set(p.ops.map((o) => o.pagarEm.slice(0, 7)))];
  const opsHtml = p.ops.length ? `<div class="card">${cab("cartao", "Contas para pagar no cartão")}
      ${grupos.map((g, k) => { const os = p.ops.filter((o) => o.pagarEm.slice(0, 7) === g);
        return `<details class="grupo-ops" ${k < 2 ? "open" : ""}><summary><b>${nomeMes(g)}</b><span>${os.length} ${os.length === 1 ? "conta" : "contas"} · ${brl(soma(os, (o) => o.valor))}
          <small>taxa ${brl(soma(os, (o) => o.custo))}</small></span></summary><ul class="lista ops-ponte">${os.map(itemOp).join("")}</ul></details>`; }).join("")}
      <p class="mini">O cartão escolhido é o que tem a fatura vencendo logo depois de uma entrada (salário), para não criar outro aperto. O dia sugerido é o melhor dia de compra até o vencimento da conta: cai na fatura seguinte e ganha mais prazo pela mesma taxa.</p>
    </div>` : "";

  const mesesHtml = `<div class="card">${cab("calendario", "Mês a mês")}
      <div class="tab-mes"><div class="th"><span>Mês</span><span>Menor saldo</span><span>Com plano</span><span>No cartão</span></div>
      ${p.meses.map((m) => `<div class="tr"><span>${compCurta(m.comp)}</span><span class="num ${m.sem.saldo < p.meta ? "crit" : ""}">${kBRL(m.sem.saldo)}</span>
        <span class="num ${m.com.saldo < p.meta - 0.5 ? "alerta" : "pos"}">${kBRL(m.com.saldo)}</span><span class="num">${m.ops.length ? kBRL(soma(m.ops, (o) => o.valor)) : "—"}</span></div>`).join("")}</div>
      <p class="mini">Projeção: faturas pelo valor atual e parcelas já compradas, contas fixas pelo último valor e as entradas previstas. O que vai para o cartão volta como fatura no mês seguinte: confira se o plano não empurra o aperto para frente.</p>
    </div>`;

  const r1000 = (x) => brl(1000 * x);
  const selicMes = Math.pow(1 + 0.1375, 1 / 12) - 1;
  const comparar = `<div class="card">${cab("grafico", "Quanto custa ganhar 30 dias", `<span class="mini">sobre R$ 1.000</span>`)}
      <div class="kv"><span>Pagar no cartão (${String(p.taxa).replace(".", ",")}%)</span><b class="num">${r1000(p.taxa / 100)}</b></div>
      <div class="kv"><span>Cheque especial (teto de 8% ao mês)</span><b class="num crit">até ${r1000(0.08)}</b></div>
      <div class="kv"><span>Atrasar boleto de consumo (multa 2% + juros 1% ao mês)</span><b class="num">${r1000(0.03)}</b></div>
      <div class="kv"><span>Atrasar DAS (0,33% ao dia + juros)</span><b class="num">${r1000(Math.min(0.2, 0.0033 * 30) + 0.01)}</b></div>
      <div class="kv forte"><span>Deixar guardado rendendo 100% do CDI</span><b class="num pos">+${r1000(selicMes)}</b></div>
      <p class="mini">Pagar no cartão não é guardar dinheiro: com o dinheiro rendendo ~1% ao mês e o cartão custando ${String(p.taxa).replace(".", ",")}%, a diferença
        sai do seu bolso. Vale como ponte para não entrar no cheque especial nem ficar sem caixa, desde que a fatura seja paga inteira no vencimento.</p>
    </div>`;

  const outras = `<div class="card">${cab("dica", "Outras formas de ganhar prazo")}
      <ul class="sugs">
        <li class="sug ok"><span class="sug-ic">${ic("calendario")}</span><div class="meio"><b>Mudar a data de vencimento</b><p>Peça aos credores (financiamentos, aluguel, escola, contador) para a conta vencer depois do salário. Custo zero e resolve todo mês.</p></div></li>
        <li class="sug ok"><span class="sug-ic">${ic("relogio")}</span><div class="meio"><b>Negociar antes de vencer</b><p>Adiar ou parcelar direto com o credor costuma sair mais barato que a taxa do cartão, sem multa nem negativação.</p></div></li>
        <li class="sug info"><span class="sug-ic">${ic("cartao")}</span><div class="meio"><b>Usar o melhor dia de compra</b><p>No dia do fechamento a compra vai para a próxima fatura: até ~40 dias pelo mesmo custo. O plano acima já escolhe esse dia.</p></div></li>
        <li class="sug info"><span class="sug-ic">${ic("banco")}</span><div class="meio"><b>Crédito mais barato que ${String(p.taxa).replace(".", ",")}% ao mês</b><p>Empréstimo pessoal ou com garantia pode ter custo efetivo (CET) menor. Compare sempre pelo CET antes de contratar.</p></div></li>
        <li class="sug alerta"><span class="sug-ic">${ic("alerta")}</span><div class="meio"><b>Atraso curto: só como último recurso</b><p>Em conta de consumo a multa é limitada a 2% + 1% ao mês, mais barato que o cartão, mas pode gerar cobrança e negativação. DAS atrasado deixa o CNPJ irregular.</p></div></li>
        <li class="sug crit"><span class="sug-ic">${ic("alerta")}</span><div class="meio"><b>Nunca role a fatura</b><p>Pagamento mínimo, rotativo e parcelamento de fatura têm os juros mais altos do mercado e transformam a ponte em bola de neve.</p></div></li>
      </ul></div>`;

  return resumo + opsHtml + mesesHtml + cfgHtml + comparar + outras +
    `<p class="rodape">Simulação com os seus dados e regras gerais. Confira as condições de cada credor e do app de pagamento. Não é recomendação financeira.</p>`;
}

async function salvarPonte(mudar, msg = "Plano recalculado") {
  const novo = { ...ponteCfg(), ...mudar };
  await executar(() => salvarPlano("ponte", novo), msg);
}

/** Meta da reserva de emergência (o valor guardado vem da aba Guardado). */
function editarReserva() {
  const r = reserva();
  abrirFolha(`<h3>Meta da reserva</h3><p class="sub">Guardado hoje: <b>${brl(r.atual)}</b> (itens marcados como reserva em Plano › Guardar).</p>
    <label>Meses de custo essencial<select id="r-meses">${[3, 6, 9, 12].map((n) => `<option ${n === r.meses ? "selected" : ""}>${n}</option>`).join("")}</select></label>
    <label>Ou uma meta própria em R$ (opcional)<input id="r-meta" inputmode="decimal" value="${r.metaPropria ? vIn(r.meta) : ""}" placeholder="deixe vazio para usar os meses"></label>
    <button class="btn primario" id="f-ok">Salvar</button><button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = () => {
    const m = lerNum($("#r-meta").value);
    if (isNaN(m)) return toast("Valor inválido");
    executar(() => salvarPlano("reserva", { meses: +$("#r-meses").value, meta: m > 0 ? cent(m) : null }), "Meta salva ✔");
  };
}

/** Bloco "Assistente" dos Ajustes: Claude (pago por uso) ou Gemini (grátis), chave e gasto do mês. */
const MODELOS_CLAUDE = [["claude-sonnet-5-5", "Sonnet 5.5 · o melhor"], ["claude-haiku-5-5", "Haiku 5.5 · econômico"]];
function blocoAssistente() {
  const ia = E.ia, prov = E.iaAba || ia?.provedor || "claude", g = ia?.gasto;
  const usd = (v) => `US$ ${num(v).toFixed(2).replace(".", ",")}`;
  const st = !ia ? "Carregando…" : ia.configurado ? `✔ Usando ${ia.provedor === "claude" ? "Claude" : "Gemini"}${ia.modelo ? ` · ${esc(ia.modelo)}` : ""}` : "Sem chave configurada";
  const claude = `<label>Modelo<select id="ia-modelo">${MODELOS_CLAUDE.map(([v, t]) => `<option value="${v}" ${(ia?.claudeModelo || "claude-sonnet-5-5") === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <label>Chave da API da Anthropic<input id="ia-chave" type="password" autocomplete="off" autocapitalize="off" placeholder="${ia?.temClaude ? "trocar a chave (opcional)" : "sk-ant-…"}"></label>
      <button class="btn primario" id="ia-salvar" data-prov="claude">${ia?.temClaude ? "Salvar" : "Salvar chave"}</button>
      ${ia?.temClaude ? `<div class="det">Gasto em ${mesNome(g?.mes || hojeComp())}: <b>${usd(g?.usd)}</b> · ${num(g?.perguntas)} ${num(g?.perguntas) === 1 ? "pergunta" : "perguntas"}</div>` : ""}
      <p class="mini">Custo aproximado por pergunta: Sonnet uns R$ 0,30 (R$ 0,06 se perguntar de novo em até 5 min); Haiku uns R$ 0,02. Crie a chave em platform.claude.com › API keys e compre créditos em Billing (pago por uso, sem mensalidade). Defina lá um limite de gasto mensal. Se o Claude estiver fora do ar, o Gemini responde no lugar.</p>`;
  const gemini = `<label>Chave da API do Gemini<input id="ia-chave" type="password" autocomplete="off" autocapitalize="off" placeholder="${ia?.temGemini ? "trocar a chave (opcional)" : "AQ.… ou AIza…"}"></label>
      <button class="btn primario" id="ia-salvar" data-prov="gemini">${ia?.temGemini ? "Usar o Gemini" : "Salvar chave"}</button>
      <p class="mini">Grátis: crie em aistudio.google.com › Get API key. No plano grátis o Google pode usar e revisar o que é enviado (seus dados financeiros), e os modelos ficam sobrecarregados com frequência.</p>`;
  return `<div class="bloco" id="bloco-ia">${cab("chat", "Assistente")}
      <div class="det">${st}</div>
      <div class="seg seg-mini"><button data-iaaba="claude" class="${prov === "claude" ? "ativo" : ""}">Claude</button><button data-iaaba="gemini" class="${prov === "gemini" ? "ativo" : ""}">Gemini (grátis)</button></div>
      ${prov === "claude" ? claude : gemini}</div>`;
}
const iaStatus = () => chamarFuncao("assistente", { acao: "status" }).then((j) => { E.ia = j; E.iaOk = !!j.configurado; return j; });
const redesenharIA = () => { const b = $("#bloco-ia"); if (b) b.outerHTML = blocoAssistente(); };

/** Ajustes: bancos, notificações, assistente e saída. */
function abrirAjustes() {
  if (!E.ia) iaStatus().then(redesenharIA).catch(() => {});
  const s = E.d?.sync;
  const quandoSync = s ? `${dataBR(s.finalizado_em || s.iniciado_em).slice(0, 5)} às ${new Date(s.finalizado_em || s.iniciado_em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : "";
  const stTxt = !s ? "Nenhuma sincronização ainda." : s.status === "rodando" ? "Sincronizando agora…"
    : `${s.status === "ok" ? "✔ Concluída" : s.status === "parcial" ? "⚠ Concluída com avisos" : "✖ Falhou"} em ${quandoSync}`;
  const avisos = s?.resumo?.erro ? [s.resumo.erro] : (s?.resumo?.avisos || []);
  abrirFolha(`<h3>Ajustes</h3>
    <div class="bloco">${cab("banco", "Bancos (Open Finance)")}
      <div class="det">${esc(stTxt)}${s?.resumo?.contas ? ` · ${s.resumo.contas} contas, ${s.resumo.transacoes_cartao} transações` : ""}</div>
      ${avisos.length ? `<details class="avisos-sync"><summary>${avisos.length} ${avisos.length === 1 ? "aviso" : "avisos"} do banco</summary>${avisos.slice(0, 6).map(esc).join("<br>")}</details>` : ""}
      <button class="btn primario" id="sincronizar">${ic("sync")} Sincronizar agora</button>
      <p class="mini">Automático todo dia às 07h55 e às 19h20 (o Meu Pluggy atualiza os bancos uma vez por dia, perto das 18h50).</p></div>
    <div class="bloco">${cab("sino", "Notificações no Pushover")}
      <p class="mini">Resumo do dia às 10h e 16h e resumo da semana na segunda às 9h. No vencimento, um aviso por conta a cada 2h (08h às 22h) com o botão <b>Pagar no Mercado Pago</b>, até marcar como paga.</p></div>
    <div class="bloco">${cab("carteira", "Saldo agora")}
      <div class="det">Contas correntes que entram no saldo do Início:</div>
      <ul class="lista contas-saldo">${E.d.contas.filter((c) => c.tipo === "CHECKING" && c.saldo != null).map((c) => `<li class="item"><div class="meio">
        <div class="tit">${esc(String(c.nome || c.instituicao).trim())}</div><div class="det">${c.fora_do_saldo ? "fora do saldo" : "no saldo"} · ${brl(c.saldo)} no banco</div></div>
        <button class="acao" data-forasaldo="${c.id}">${c.fora_do_saldo ? "contar" : "tirar"}</button></li>`).join("")}</ul>
      ${cofrinhos().itens.length ? `<div class="det">Cofrinhos (pelo extrato):</div>
      <ul class="lista contas-saldo">${cofrinhos().itens.map((c) => `<li class="item"><div class="meio"><div class="tit">${esc(c.nome)}</div>
        <div class="det">${{ saldo: "no saldo", reserva: "guardado", garantia: "garantia do cartão" }[c.fin] || c.fin} · ${c.conhecido ? brl(c.saldo) : `<b>valor não informado</b>`}</div></div>
        <button class="acao" data-cofrinho="${esc(c.nome)}">${c.conhecido ? "ajustar" : "informar"}</button></li>`).join("")}</ul>` : ""}
      <p class="mini">O saldo é automático: conta + cofrinhos marcados "no saldo", pelo que o banco informa a cada sincronização (07h55 e 19h20). Os cofrinhos são acompanhados pelo extrato a partir do valor de partida.</p></div>
    ${blocoAssistente()}
    <button class="btn perigo" id="sair">${ic("sair")} Sair (${esc(sb.sessao?.email || "")})</button>
    <button class="btn" data-fechar>Fechar</button>`);
}

/** Linha "melhor dia de compra" de um cartão. */
const ddmmS = (iso) => `${dataBR(iso).slice(0, 5)} (${["dom", "seg", "ter", "qua", "qui", "sex", "sáb"][new Date(iso + "T12:00:00").getDay()]})`;
/** Aviso de limite (Pushover): quando o disponível ficar abaixo deste valor. Padrão: 20% do limite. */
const avisoLimite = (c) => { const v = (E.plan?.alertas_limite || {})[c.id]; return v != null ? num(v) : c.total ? Math.round(num(c.total) * 0.2) : null; };
function htmlAvisoLimite(c) {
  const v = avisoLimite(c);
  if (c.total == null || v == null) return "";
  const n = c.disp != null && c.disp <= v * 0.4 ? 2 : c.disp != null && c.disp <= v ? 1 : 0;
  return `<div class="aviso-limite ${n ? "alerta" : ""}" data-avisolimite="${c.id}">${ic("sino")}
    <span>${n === 2 ? "Limite quase no fim" : n === 1 ? "Abaixo do aviso" : "Aviso"} quando sobrar menos de <b>${brl(v)}</b> · alterar</span></div>`;
}
function editarAvisoLimite(id) {
  const c = cartoes().find((x) => x.id === +id);
  if (!c) return;
  const v = avisoLimite(c);
  abrirFolha(`<h3>Aviso de limite · ${esc(c.nomeExib)}</h3>
    <p class="sub">Limite ${brl(c.total)} · disponível agora ${brl(c.disp)}. Você recebe um aviso no celular quando o disponível ficar abaixo do valor, e outro, urgente, abaixo de ${brl(Math.round(v * 0.4))}.</p>
    <label>Avisar quando sobrar menos de<input id="al-valor" inputmode="decimal" value="${vIn(v)}"></label>
    <p class="mini">O banco manda o limite uma vez por dia (o app confere às 08h05 e às 19h35). Compras feitas depois disso entram no próximo aviso.</p>
    <button class="btn primario" id="f-ok">Salvar</button><button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = () => {
    const x = lerNum($("#al-valor").value);
    if (isNaN(x) || x < 0) return toast("Valor inválido");
    executar(() => salvarPlano("alertas_limite", { ...(E.plan?.alertas_limite || {}), [c.id]: cent(x) }), "Aviso de limite salvo ✔");
  };
}
function htmlMelhorDia(c) {
  const md = melhorDiaCompra(c);
  if (!md) return `<div class="melhor-dia"><span class="md-ic">${ic("calendario")}</span><div class="meio"><div class="tit">Melhor dia de compra: —</div>
    <div class="det">Sem fatura ainda. Informe fechamento e vencimento em Ajustar.</div></div></div>`;
  const fonte = md.fonte === "informado" ? "informado" : md.fonte === "compras" ? "pelas suas compras" : "estimado";
  const regra = md.F ? `Fecha dia ${md.F}, vence dia ${md.V}` : `Fecha ${md.gap} dias antes do vencimento (dia ${md.V})`;
  const hojeTxt = md.diasAte === 0 ? `<b class="pos">Hoje é o melhor dia</b>: paga só em ${dataBR(md.noMelhor.venc).slice(0, 5)} (${md.noMelhor.prazo} dias)`
    : `Comprando hoje: paga em ${dataBR(md.hoje.venc).slice(0, 5)} (${md.hoje.prazo} dias)${md.hoje.duvida ? ` ou já em ${dataBR(md.hoje.duvida).slice(0, 5)}` : ""}`;
  return `<div class="melhor-dia ${md.desconhecido ? "incerto" : ""}"><span class="md-ic">${ic("calendario")}</span><div class="meio">
    <div class="tit">Melhor dia de compra: <b>${md.desconhecido ? "~" : ""}${ddmmS(md.melhor)}</b> <span class="pill ${md.fonte === "estimado" || md.fonte === "padrão" ? "previsto" : "pago"}">${fonte}</span></div>
    <div class="det">${hojeTxt}. No melhor dia, paga em ${dataBR(md.noMelhor.venc).slice(0, 5)} (${md.noMelhor.prazo} dias).</div>
    <div class="det">${regra}${md.desconhecido ? ". Poucas compras para confirmar: veja o fechamento no app do banco e informe em Ajustar" : ""}.</div></div></div>`;
}
/** Qual cartão dá mais prazo para uma compra feita hoje (só cartões com limite disponível). */
function cardUsarHoje(cs) {
  const l = cs.filter((c) => c.disp == null || c.disp > 0).map((c) => ({ c, md: melhorDiaCompra(c) })).filter((x) => x.md)
    .map((x) => ({ ...x, prazo: x.md.hoje.duvida ? difD(hojeISO(), x.md.hoje.duvida) : x.md.hoje.prazo }))
    .sort((a, b) => b.prazo - a.prazo || (b.c.disp ?? 0) - (a.c.disp ?? 0));
  if (!l.length) return "";
  const prox = [...l].filter((x) => x.md.diasAte > 0 && !x.md.desconhecido).sort((a, b) => a.md.diasAte - b.md.diasAte)[0];
  return `<div class="card">${cab("calendario", "Qual cartão usar hoje", `<span class="mini">mais prazo para pagar</span>`)}
    <ul class="lista usar-hoje">${l.slice(0, 4).map((x, i) => `<li class="item" data-cartao="${x.c.id}">${avatar(x.c, true)}
      <div class="meio"><div class="tit">${esc(x.c.nomeExib)}${i === 0 ? ` <span class="pill pago">melhor hoje</span>` : ""}</div>
        <div class="det">${x.md.hoje.duvida ? `paga em ${dataBR(x.md.hoje.duvida).slice(0, 5)} ou ${dataBR(x.md.hoje.venc).slice(0, 5)} (fechamento a confirmar)` : `paga em ${dataBR(x.md.hoje.venc).slice(0, 5)}`}${x.c.disp != null ? ` · disponível ${brl(x.c.disp)}` : ""}</div></div>
      <div class="dir"><div class="v num ${i === 0 ? "pos" : ""}">${x.prazo} dias</div></div></li>`).join("")}</ul>
    ${prox ? `<p class="mini">Próxima virada: ${esc(prox.c.nomeExib)} em ${ddmmS(prox.md.melhor)}: a partir desse dia, as compras nele vão para ${dataBR(prox.md.noMelhor.venc).slice(0, 5)}.</p>` : ""}
  </div>`;
}

function rCartoes(el) {
  if (E.cartaoSel != null) return rCartaoDetalhe(el);
  const cs = cartoes();
  const novo = `<button class="btn" data-novocartao>+ Adicionar cartão manual</button>
    <p class="mini" style="text-align:center">Para cartões que não estão conectados pela Pluggy.</p>`;
  if (!cs.length) { el.innerHTML = `<div class="card vazio">Nenhum cartão ainda.</div>` + novo; return; }
  el.innerHTML = cardUsarHoje(cs) + cs.map((c) => {
    const fat = E.d.faturas.filter((f) => f.conta_id === c.id);
    const alto = c.uso != null && c.uso >= LIMIAR_CARTAO;
    const minhas = (E.todas?.faturas || []).filter((f) => f.conta_id === c.id && num(f.valor_total) > 0);
    const prox = minhas.filter((f) => f.status !== "paga" && (f.data_vencimento || "") >= addDias(hojeISO(), -45))
      .sort((a, b) => (a.data_vencimento || "").localeCompare(b.data_vencimento || ""))[0] || faturaAtual(minhas);
    return `<div class="card cartao-click" data-cartao="${c.id}">
      <div class="cartao-cab">${avatar(c)}<div class="meio"><div class="tit">${esc(c.nomeExib)}${c.manual ? ` <span class="pill">manual</span>` : ""}</div>
        <div class="det">${prox ? `fatura ${compCurta(prox.competencia)} ${brl(prox.valor_total)} · vence ${dataBR(prox.data_vencimento).slice(0, 5)}` : "sem fatura em aberto"}</div></div>
        <span class="abrir">${ic("dir")}</span></div>
      ${c.total == null ? `<div class="vazio">Limite não informado${c.manual ? "" : " pelo banco"}.</div>` : `
      <div class="destaque"><div class="rotulo">Disponível</div><div class="valor num ${alto ? "alerta" : ""}">${brl(c.disp)}</div></div>
      ${barra(c.uso, LIMIAR_CARTAO)}
      <div class="legenda"><span>${pct(c.uso)} usado</span><span>limite ${brl(c.total)}</span></div>
      <div class="grade2" style="margin-top:12px">
        <div class="mini">Usado<b class="num">${brl(c.usado)}</b></div>
        <div class="mini">Pagamento mínimo<b class="num">${c.pagamento_minimo != null ? brl(c.pagamento_minimo) : "—"}</b></div>
      </div>
      ${alto ? `<div class="aviso alerta">Acima de ${pct(LIMIAR_CARTAO)} do limite: segure novas compras neste cartão.</div>` : ""}`}
      ${htmlAvisoLimite(c)}
      ${htmlMelhorDia(c)}
      <ul class="lista" style="margin-top:12px">${fat.map((f) => `
        <li class="item"><div class="meio"><div class="tit">Fatura de ${compTitulo(E.comp)}</div>
        <div class="det">vence ${dataBR(f.data_vencimento)} · <span class="pill ${f.status}">${f.status}</span></div></div>
        <div class="dir"><div class="v num">${brl(f.valor_total)}</div>
        ${f.status !== "paga" ? `<button class="acao" data-linha="fatura:${f.id}">Pagar</button>` : ""}</div></li>`).join("")}</ul>
      <div class="acoes"><button class="acao" data-cartao="${c.id}">Lançamentos ›</button>
      <button class="acao" data-compra="${c.id}">+ Compra</button>
      <button class="acao" data-limite="${c.id}">Ajustar</button></div>
    </div>`;
  }).join("") + novo;
}

function rCartaoDetalhe(el) {
  const c = cartoes().find((x) => x.id === E.cartaoSel);
  if (!c) { E.cartaoSel = null; return rCartoes(el); }
  const fats = (E.todas?.faturas || []).filter((f) => f.conta_id === c.id).sort((a, b) => b.competencia.localeCompare(a.competencia));
  const parcs = parcelamentos(c.id);
  const comprometido = parcs.reduce((s, p) => s + p.saldo, 0);
  const seg = E.segCartao;
  let corpo = "";
  if (seg === "faturas") { corpo = htmlLancamentos(c, fats);
  } else {
    corpo = `<div class="grade2" style="margin-bottom:6px"><div class="mini">Parcelamentos ativos<b class="num">${parcs.filter((p) => p.restantes > 0).length}</b></div>
      <div class="mini">Ainda a pagar<b class="num crit">${brl(comprometido)}</b></div></div>
      ${parcs.length ? `<ul class="lista">${parcs.map((p) => `
        <li class="item"><div class="meio"><div class="tit">${esc(p.estabelecimento)}</div>
          <div class="det"><span class="pill parc">${p.parcela_atual}/${p.total_parcelas}</span> · ${brl(p.valor)}/mês · compra ${dataBR(p.data_compra)}</div>
          ${barra(p.parcela_atual / p.total_parcelas)}
          <div class="det">${p.restantes ? `faltam ${p.restantes} · termina em ${compCurta(p.fim)}` : "última parcela nesta fatura"}</div></div>
          <div class="dir"><div class="v num">${brl(p.saldo)}</div><div class="det">restante</div></div></li>`).join("")}</ul>`
        : `<div class="vazio">Nenhuma compra parcelada encontrada${fats.length ? "" : " (sincronize o cartão)"}.</div>`}
      <p class="mini">O banco informa as parcelas de cada fatura; compras muito antigas podem não aparecer.</p>`;
  }
  el.innerHTML = `<div class="linha-topo"><button class="voltar" data-voltar>‹ Cartões</button>
      <button class="acao" data-compra="${c.id}">+ Lançar compra</button></div>
    <div class="card"><div class="cartao-cab">${avatar(c)}<div class="meio"><div class="tit">${esc(c.nomeExib)}</div>
      <div class="det">${c.manual ? "cartão manual" : "Open Finance"}${c.dia_vencimento ? ` · vence dia ${c.dia_vencimento}` : ""}</div></div></div>
      ${c.total != null ? `<div class="grade3"><div class="mini">Disponível<b class="num">${brl(c.disp)}</b></div>
        <div class="mini">Usado<b class="num">${brl(c.usado)}</b></div><div class="mini">Limite<b class="num">${brl(c.total)}</b></div></div>
        ${barra(c.uso, LIMIAR_CARTAO)}` : ""}
      ${htmlAvisoLimite(c)}
      ${htmlMelhorDia(c)}</div>
    <div class="seg"><button data-segcartao="faturas" class="${seg === "faturas" ? "ativo" : ""}">Lançamentos</button>
      <button data-segcartao="parcelados" class="${seg === "parcelados" ? "ativo" : ""}">Parcelados (${parcs.filter((p) => p.restantes > 0).length})</button></div>
    <div class="card">${corpo}</div>`;
}

/** Fatura "atual" do cartão: a aberta mais antiga; senão a próxima a vencer; senão a mais recente. */
function faturaAtual(fats) {
  const hoje = hojeISO();
  const asc = [...fats].sort((a, b) => a.competencia.localeCompare(b.competencia));
  return asc.find((f) => f.status === "aberta") || asc.find((f) => f.status !== "paga" && (f.data_vencimento || "") >= hoje)
    || asc.at(-1) || null;
}

function htmlLancamentos(c, fats) {
  if (!fats.length) return `<div class="vazio">Nenhuma fatura ainda. ${c.manual ? "Lance uma compra." : "Sincronize os bancos."}</div>`;
  const atual = faturaAtual(fats);
  if (E.faturaAberta == null || (E.faturaAberta !== "todas" && !fats.some((f) => f.id === E.faturaAberta))) {
    E.faturaAberta = atual?.id ?? "todas";
  }
  const sel = E.faturaAberta, asc = [...fats].sort((a, b) => a.competencia.localeCompare(b.competencia));
  const chips = `<div class="chips-faturas" id="chips-faturas">${asc.map((f) => `
      <button data-fatura="${f.id}" class="${sel === f.id ? "ativo" : ""} ${f.status}">
        <span>${compCurta(f.competencia)}${atual && f.id === atual.id ? " • atual" : ""}</span><b class="num">${brl(f.valor_total)}</b></button>`).join("")}
      <button data-fatura="todas" class="${sel === "todas" ? "ativo" : ""}"><span>Todas</span><b>lançamentos</b></button></div>`;

  let txs, cab;
  if (sel === "todas") {
    txs = E.txCartao[c.id];
    cab = `<div class="linha-topo"><div><div class="tit">Todos os lançamentos</div><div class="det">${fats.length} faturas</div></div></div>`;
  } else {
    const f = fats.find((x) => x.id === sel);
    txs = E.txFatura[sel];
    cab = `<div class="linha-topo"><div><div class="tit">Fatura de ${compTitulo(f.competencia)}</div>
        <div class="det">vence ${dataBR(f.data_vencimento)} · <span class="pill ${f.status}">${f.status}</span></div></div>
        <div class="dir"><div class="v num" style="font-size:18px">${brl(f.valor_total)}</div></div></div>
      <div class="acoes">${f.status !== "paga" ? `<button class="acao" data-pagar="fatura:${f.id}">Marcar como paga</button>` : ""}
        <button class="acao" data-editfatura="${f.id}">Editar valor${f.valor_manual != null ? " (ajustado)" : ""}</button></div>`;
  }
  if (!txs) { carregarLancamentos(c.id, sel); return chips + cab + `<div class="vazio">Carregando lançamentos…</div>`; }

  const q = chaveTxt(E.busca);
  const filtrados = q ? txs.filter((t) => chaveTxt(`${t.estabelecimento} ${t.categoria}`).includes(q)) : txs;
  const soma = filtrados.reduce((s, t) => s + num(t.valor), 0);
  const cats = {};
  filtrados.filter((t) => num(t.valor) > 0).forEach((t) => { cats[t.categoria || "Outros"] = (cats[t.categoria || "Outros"] || 0) + num(t.valor); });
  const topCats = Object.entries(cats).sort((a, b) => b[1] - a[1]), totCats = topCats.reduce((a, [, v]) => a + v, 0) || 1;
  const linha = (t) => `<div class="compra" data-editcompra="${t.id}"><div class="meio"><div class="tit">${esc(t.estabelecimento)}${t.valor_manual != null || t.categoria_manual != null || t.estabelecimento_manual != null ? ` <span class="pill">editado</span>` : ""}</div>
      <div class="det">${dataBR(t.data_compra)} · ${esc(t.categoria || "")}${t.total_parcelas > 1 ? ` · <span class="pill parc">${t.parcela_atual}/${t.total_parcelas}</span>` : ""}${String(t.pluggy_tx_id).startsWith("manual-") ? " · manual" : ""}</div></div>
      <div class="v num ${num(t.valor) < 0 ? "pos" : ""}">${brl(t.valor)}${String(t.pluggy_tx_id).startsWith("manual-")
        ? `<button class="lixo" data-excluircompra="${esc(t.pluggy_tx_id)}" aria-label="Excluir">✕</button>` : ""}</div></div>`;

  let lista;
  if (sel === "todas") {
    const grupos = new Map();
    for (const t of filtrados) {
      const k = t.faturas_cartao?.competencia || "";
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k).push(t);
    }
    lista = [...grupos.keys()].sort().reverse().map((k) => {
      const g = grupos.get(k), s = g.reduce((a, t) => a + num(t.valor), 0);
      return `<div class="tab-grupo"><span>Fatura ${compTitulo(k)}</span><span class="num">${brl(s)}</span></div>${g.map(linha).join("")}`;
    }).join("");
  } else {
    lista = filtrados.map(linha).join("");
  }
  return chips + cab + `
    <input class="busca" type="search" id="busca-lanc" placeholder="Buscar estabelecimento ou categoria" value="${esc(E.busca)}">
    <div class="resumo-lanc"><span>${filtrados.length} lançamento${filtrados.length === 1 ? "" : "s"}</span><b class="num">${brl(soma)}</b></div>
    ${topCats.length && !q ? `<details class="cats-fatura" ${E.catsAbertas ? "open" : ""}><summary><b>Por categoria</b><span>${topCats.length} ${topCats.length === 1 ? "categoria" : "categorias"} · toque para filtrar</span></summary>
      ${topCats.map(([n, v]) => `<button class="cat cat-btn" data-filtrocat="${esc(n)}">${emoji(n)}<span class="nome">${esc(n)}</span><b class="num">${brl(v)}</b>
        <span class="delta">${pct(v / totCats).replace(",0%", "%")}</span>${barra(v / topCats[0][1], null, true)}</button>`).join("")}</details>` : ""}
    <div class="compras-lista">${lista || `<div class="vazio">${q ? "Nada encontrado." : "Sem lançamentos nesta fatura."}</div>`}</div>`;
}

const carregando = new Set();
async function carregarLancamentos(contaId, sel) {
  const chave = `${contaId}:${sel}`;
  if (carregando.has(chave)) return;
  carregando.add(chave);
  try {
    if (sel === "todas") {
      E.txCartao[contaId] = await sb.get("transacoes_cartao",
        `select=*,faturas_cartao!inner(conta_id,competencia)&faturas_cartao.conta_id=eq.${contaId}&order=data_compra.desc&limit=3000`);
    } else {
      E.txFatura[sel] = await sb.get("transacoes_cartao", `fatura_id=eq.${sel}&order=data_compra.desc&limit=1000`);
    }
  } catch (e) {
    if (sel === "todas") E.txCartao[contaId] = []; else E.txFatura[sel] = [];
    if (e.message !== "401") toast(e.message);
  } finally { carregando.delete(chave); }
  if (E.aba === "cartoes" && E.cartaoSel === contaId) render();
}

function abrirFatura(id) { E.faturaAberta = id; render(); }

function detalheLinha(tipo, id) {
  if (tipo === "projecao") {
    const r = linhasDividas().find((x) => x.tipo === "projecao" && x.id === id) || projecoes().find((x) => x.id === id);
    if (!r) return;
    abrirFolha(`<h3>${esc(r.nome)}</h3><p class="sub">${compTitulo(r.comp)} · parcelas já compradas: ${brl(r.valor)}</p>
      <ul class="lista">${r.itens.map((p) => `<li class="item"><div class="meio"><div class="tit">${esc(p.estabelecimento)}</div>
      <div class="det">parcela ${p.parcela_atual + difMeses(p.comp, r.comp)} de ${p.total_parcelas}</div></div>
      <div class="dir"><div class="v num">${brl(p.valor)}</div></div></li>`).join("")}</ul>
      <button class="btn" data-fechar>Fechar</button>`);
    return;
  }
  if (tipo === "estimada") {
    const r = linhasDividas().find((x) => x.tipo === "estimada" && x.id === id);
    if (!r) return;
    abrirFolha(`<h3>${esc(r.nome)}</h3><p class="sub">${maiusc(compTitulo(r.comp))} · projeção pelo último valor: ${brl(r.valor)}</p>
      <div class="aviso">Conta fixa. O app lança automaticamente no dia 1º de ${mesNome(r.comp)}, com o último valor (${compCurta(r.base.competencia)}).
      Depois disso dá para editar o valor e marcar como paga.</div>
      <button class="btn" data-fechar>Fechar</button>`);
    return;
  }
  if (tipo === "fatura") return acoesFatura(id);
  acoesDivida(id);
}

function rContas(el) {
  const seg = E.segContas;
  const cab = `<div class="seg"><button data-seg="dividas" class="${seg === "dividas" ? "ativo" : ""}">Dívidas</button>
    <button data-seg="recebimentos" class="${seg === "recebimentos" ? "ativo" : ""}">Recebimentos</button></div>`;
  if (seg === "dividas") { el.innerHTML = cab + htmlDividas(); return; }
  const rs = E.d.receb;
  const falta = rs.filter((r) => r.status !== "recebido").reduce((s, r) => s + num(r.valor_previsto), 0);
  el.innerHTML = cab + `<div class="card"><h2>A receber em ${compTitulo(E.comp)}: ${brl(falta)}</h2>${rs.length ? `<ul class="lista">${rs.map((r) => `
    <li class="item" data-editar="recebimento:${r.id}"><div class="meio"><div class="tit">${esc(r.descricao)} <span class="editar-ico">✎</span></div>
    <div class="det">${dataBR(r.data_efetiva || r.data_prevista)} · ${esc(r.categoria || "")} · <span class="pill ${r.status}">${r.status}</span>${r.origem === "pluggy" ? " · banco" : ""}</div></div>
    <div class="dir"><div class="v num">${brl(r.status === "recebido" && num(r.valor_recebido) ? r.valor_recebido : r.valor_previsto)}</div>
    ${r.status !== "recebido" ? `<button class="acao" data-receber="${r.id}">Recebi</button>` : ""}</div></li>`).join("")}</ul>`
    : `<div class="vazio">Nenhum recebimento neste mês.</div>`}</div>`;
}

function htmlDividas() {
  const linhas = linhasDividas();
  const reais = linhas.filter((r) => r.tipo !== "estimada");
  const total = reais.reduce((s, r) => s + r.valor, 0);
  const pago = reais.filter((r) => ehPago(r.status)).reduce((s, r) => s + r.valor, 0);
  const proj = linhas.filter((r) => r.tipo === "estimada").reduce((s, r) => s + r.valor, 0);
  const mesTit = compTitulo(E.comp).replace(/^./, (x) => x.toUpperCase());
  const rotulo = { anteriores: `Antes de ${compCurta(E.comp)}`, mes: mesTit, futuros: `Depois de ${compCurta(E.comp)}` }[E.periodo];
  let html = `<div class="seg seg-mini">
      <button data-periodo="anteriores" class="${E.periodo === "anteriores" ? "ativo" : ""}">‹ Anteriores</button>
      <button data-periodo="mes" class="${E.periodo === "mes" ? "ativo" : ""}">${compCurta(E.comp)}</button>
      <button data-periodo="futuros" class="${E.periodo === "futuros" ? "ativo" : ""}">Futuros ›</button></div>
    <div class="card">
      <div class="linha-topo"><h2>${esc(rotulo)}</h2>
        <label class="chip"><input type="checkbox" data-sopend ${E.soPend ? "checked" : ""}> só pendentes</label></div>
      <div class="grade3">
        <div class="mini">Total<b class="num">${brl(total)}</b></div>
        <div class="mini">Pago<b class="num pos">${brl(pago)}</b></div>
        <div class="mini">Pendente<b class="num ${total - pago > 0 ? "crit" : ""}">${brl(total - pago)}</b></div>
      </div>
      <p class="mini" style="margin:10px 0 0">Só o que está lançado e as parcelas já compradas nos cartões.${proj > 0 ? ` <span class="proj">Projeção à parte: +${brl(proj)} de contas fixas que ainda serão lançadas (linhas em itálico, fora do total).</span>` : ""}</p>
    </div>`;
  if (!linhas.length) return html + `<div class="card vazio">Nada neste período.</div>`;
  const grupos = new Map();
  for (const r of linhas) { if (!grupos.has(r.comp)) grupos.set(r.comp, []); grupos.get(r.comp).push(r); }
  const ordem = [...grupos.keys()].sort((a, b) => (E.periodo === "anteriores" ? b.localeCompare(a) : a.localeCompare(b)));
  html += `<div class="card tabela">
    <div class="tab-cab"><span>Dívida</span><span>Venc.</span><span>Valor</span></div>`;
  for (const comp of ordem) {
    const rs = grupos.get(comp);
    const rr = rs.filter((r) => r.tipo !== "estimada");
    const sub = rr.reduce((s, r) => s + r.valor, 0), subPend = rr.filter((r) => !ehPago(r.status)).reduce((s, r) => s + r.valor, 0);
    if (E.periodo !== "mes") {
      html += `<div class="tab-grupo"><span>${compTitulo(comp)}</span><span class="num">${brl(sub)}${subPend !== sub ? ` · pend. ${brl(subPend)}` : ""}</span></div>`;
    }
    html += rs.map((r) => `
      <div class="tab-linha ${ehPago(r.status) ? "paga" : ""} ${r.tipo === "estimada" ? "proj" : ""}" data-linha="${r.tipo}:${r.id}">
        <div class="nome"><div class="tit">${r.tipo === "divida" || r.tipo === "estimada" ? emoji(r.categoria) : avatar(r.conta || { nome: r.nome.replace(/^(Fatura|Parcelas futuras ·) /, "") }, true)} ${esc(r.nome)}</div>
          <div class="det">${r.tipo === "estimada" ? `<span class="pill">projeção</span>` : r.tipo === "projecao" ? `<span class="pill">parcela já comprada</span>` : `<span class="pill ${r.status}">${r.status}</span>`}${r.extra ? ` ${esc(r.extra)}` : ""}${r.juros ? ` · <b class="${r.juros >= 5 ? "crit" : ""}">${r.juros.toFixed(2).replace(".", ",")}% a.m.</b>` : ""}</div></div>
        <div class="venc num">${dataBR(r.venc).slice(0, 5)}</div>
        <div class="valor num">${brl(r.valor)}</div>
      </div>`).join("");
  }
  return html + `<div class="tab-total"><span>Total</span><span class="num">${brl(total)}</span></div></div>`;
}

function rLancar(el) {
  const seg = E.segLancar, hoje = hojeISO();
  el.innerHTML = `<div class="seg"><button data-seglanc="divida" class="${seg === "divida" ? "ativo" : ""}">Dívida / conta</button>
    <button data-seglanc="recebimento" class="${seg === "recebimento" ? "ativo" : ""}">Recebimento</button></div>
    <form class="card" id="form-lanc">
      <label>Descrição<input name="descricao" required placeholder="${seg === "divida" ? "Ex.: Aluguel" : "Ex.: Reembolso, venda"}"></label>
      <div class="linha2"><label>Valor (R$)<input name="valor" inputmode="decimal" required placeholder="0,00"></label>
      <label>${seg === "divida" ? "Vencimento" : "Data prevista"}<input name="data" type="date" value="${hoje}" required></label></div>
      ${seg === "divida" ? `
        <div class="linha2"><label>Credor<input name="credor"></label><label>Categoria<input name="categoria" list="lista-cats" placeholder="Moradia, Financiamento..."></label></div>
        <div class="linha2"><label>Juros % ao mês<input name="juros" inputmode="decimal" placeholder="0"></label>
        <label>Forma de pagamento<select name="forma"><option value="">—</option><option>boleto</option><option>débito automático</option><option>pix</option><option>cartão</option></select></label></div>
        <div class="linha2"><label>Parcela atual<input name="parcela" type="number" min="1" placeholder="—"></label>
        <label>Total de parcelas<input name="parcelas" type="number" min="1" placeholder="—"></label></div>
        <label>Chave Pix (opcional)<input name="chave" placeholder="e-mail, CPF, CNPJ, celular ou aleatória" autocapitalize="off"></label>
        <label class="check"><input type="checkbox" name="recorrente"> Conta fixa todo mês</label>`
      : `<p class="mini">Salário? Use a aba <a href="#salario">Salário</a>: ela calcula o líquido e lança a entrada.</p>
        <label>Categoria<input name="categoria" value="Outros"></label>
        <label class="check"><input type="checkbox" name="recorrente"> Repete todo mês</label>
        <label class="check"><input type="checkbox" name="recebido"> Já recebi</label>`}
      <button class="btn primario" type="submit">Salvar</button>
    </form>
    <datalist id="lista-cats">${Object.keys(CATS).filter((k) => k !== "salário" && k !== "outros").map((k) => `<option value="${maiusc(k)}">`).join("")}</datalist>`;
}

/* ------------------------------------------------------------------ Pix */
/** Normaliza a chave Pix (e-mail, CPF, CNPJ, celular ou chave aleatória). Lança erro se não reconhecer. */
function cpfValido(c) {
  if (!/^\d{11}$/.test(c) || /^(\d)\1+$/.test(c)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += +c[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === +c[9] && dv(10) === +c[10];
}
function normalizarChavePix(t) {
  t = String(t || "").trim();
  if (!t) return "";
  if (t.includes("@")) return t.toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) return t.toLowerCase();
  const d = t.replace(/\D/g, "");
  if (t.startsWith("+")) return "+" + d;
  if (d.length === 14) return d;                                  // CNPJ
  if (d.length === 11) return cpfValido(d) && !/[()\s]/.test(t) ? d : "+55" + d;  // CPF ou celular com DDD
  if (d.length === 10) return "+55" + d;                          // fixo com DDD
  if (d.length === 13 && d.startsWith("55")) return "+" + d;
  throw new Error("Chave Pix não reconhecida (use e-mail, CPF, CNPJ, celular com DDD ou chave aleatória)");
}
const pixTexto = (s, max) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[^A-Za-z0-9 ]/g, " ").replace(/\s+/g, " ").trim().toUpperCase().slice(0, max);
function crc16(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
/** Pix copia e cola (BR Code estático do Banco Central) com chave e valor. */
function gerarPixCopiaCola(chave, valor, nome, cidade = "BRASIL") {
  const f = (id, v) => id + String(v.length).padStart(2, "0") + v;
  const corpo = f("00", "01") + f("01", "11") + f("26", f("00", "br.gov.bcb.pix") + f("01", chave)) +
    f("52", "0000") + f("53", "986") + (num(valor) > 0 ? f("54", num(valor).toFixed(2)) : "") + f("58", "BR") +
    f("59", pixTexto(nome, 25) || "RECEBEDOR") + f("60", pixTexto(cidade, 15) || "BRASIL") + f("62", f("05", "***")) + "6304";
  return corpo + crc16(corpo);
}
/** Código Pix de uma dívida/fatura: o colado no app ou, se houver chave fixa, gerado com o valor. */
function codigoPix(tipo, it) {
  if (!it) return null;
  if (it.pix_codigo) return it.pix_codigo.trim();
  if (tipo === "divida" && it.pix_chave) return gerarPixCopiaCola(it.pix_chave, it.valor, it.credor || it.descricao);
  return null;
}

/** Botão "Pagar no Mercado Pago": copia o Pix (se houver) e abre o Mercado Pago. */
async function pagarNoMercadoPago(tipo, id) {
  const it = acharPorId(tipo === "fatura" ? todasFaturas() : todasDividas(), id);
  if (!it) return toast("Conta não encontrada");
  let codigo = null;
  try { codigo = codigoPix(tipo, it); } catch (e) { toast(e.message); }
  let copiado = false;
  if (codigo) {
    if (window.Nativo?.copiar) copiado = window.Nativo.copiar(codigo);
    else { try { await navigator.clipboard.writeText(codigo); copiado = true; } catch { /* sem área de transferência */ } }
  }
  const nome = tipo === "fatura" ? `Fatura ${nomeCartao(it.contas_conectadas || E.d.contas.find((c) => c.id === it.conta_id))}` : it.descricao;
  const valor = tipo === "fatura" ? it.valor_total : it.valor;
  abrirFolha(`<h3>${esc(nome)}</h3><p class="sub">${brl(valor)} · vence ${dataBR(it.data_vencimento)}</p>
    ${copiado ? `<div class="aviso ok">✔ Código Pix copiado. No Mercado Pago: <strong>Pix › Pix copia e cola</strong> e cole.</div>`
      : tipo === "fatura" ? `<div class="aviso">No Mercado Pago: <strong>Contas e serviços › A pagar</strong>. A fatura aparece lá com "Boletos em seu nome" ativado.</div>`
      : `<div class="aviso">Esta conta não tem chave Pix cadastrada. Pague pelo boleto em <strong>Contas e serviços › A pagar</strong> ou cadastre a chave em Editar.</div>`}
    ${codigo ? `<details class="pix"><summary>Ver código</summary><code>${esc(codigo)}</code></details>` : ""}
    <p class="mini">Depois de pagar, marque aqui para parar os lembretes.</p>
    <button class="btn primario" id="mp-pago">Já paguei · marcar como paga</button>
    <button class="btn" id="mp-abrir">Abrir o Mercado Pago de novo</button>
    ${!codigo ? `<button class="btn" id="mp-editar">${tipo === "fatura" ? "Colar código Pix da fatura" : "Cadastrar chave Pix"}</button>` : ""}
    <button class="btn" data-fechar>Fechar</button>`);
  const abrir = () => {
    if (window.Nativo?.abrirMercadoPago) { if (!window.Nativo.abrirMercadoPago()) toast("Mercado Pago não instalado — abrindo a Play Store"); }
    else toast("Abra o app do Mercado Pago");
  };
  $("#mp-pago").onclick = () => pedirPagamento(tipo, id);
  $("#mp-abrir").onclick = () => { if (codigo && window.Nativo?.copiar) window.Nativo.copiar(codigo); abrir(); };
  const ed = $("#mp-editar"); if (ed) ed.onclick = () => (tipo === "fatura" ? editarFatura(id) : editarDivida(id));
  abrir();
}

/** Link do alerta do Pushover (financas://pagar/<tipo>/<id>): abre o pagamento direto. */
let pagamentoLink = null;
window.verPagamentoPendente = function () {
  const p = window.Nativo?.pagamentoPendente?.();
  if (p) pagamentoLink = p;
  if (!pagamentoLink || !E.todas || $("#app").hidden) return;
  const [tipo, id] = pagamentoLink.split(":");
  pagamentoLink = null;
  E.segContas = "dividas";
  if (location.hash !== "#contas") location.hash = "#contas";
  const it = acharPorId(tipo === "fatura" ? todasFaturas() : todasDividas(), id);
  if (!it) return toast("Essa conta não foi encontrada");
  if ((tipo === "fatura" && it.status === "paga") || (tipo === "divida" && it.status === "pago")) {
    detalheLinha(tipo, id); return toast("Essa conta já está marcada como paga");
  }
  pagarNoMercadoPago(tipo, id);
};

/* ------------------------------------------------------------------ ações */
function abrirFolha(html) { $("#folha-conteudo").innerHTML = html; $("#folha").hidden = false; }
function fecharFolha() { $("#folha").hidden = true; }
let toastT;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2600); }

async function executar(fn, ok) {
  try { await fn(); fecharFolha(); if (ok) toast(ok); await carregar(); E.txCartao = {}; if (E.aba === "cartoes") render(); }
  catch (e) { if (e.message !== "401") toast(e.message); }
}

function pedirPagamento(tipo, id) {
  const T = E.todas || { faturas: [], dividas: [] };
  const lista = tipo === "fatura" ? [...E.d.faturas, ...E.d.vencF, ...T.faturas] : [...E.d.dividas, ...E.d.vencD, ...T.dividas];
  const it = lista.find((x) => String(x.id) === String(id)) || {};
  const nome = tipo === "fatura" ? "a fatura" : `"${esc(it.descricao || "")}"`;
  abrirFolha(`<h3>Marcar ${nome} como paga?</h3><p class="sub">${brl(tipo === "fatura" ? (it.valor_manual ?? it.valor_total) : it.valor)}</p>
    <label>Data do pagamento<input type="date" id="f-data" value="${hojeISO()}"></label>
    <label>De onde saiu o dinheiro<select id="f-forma">
      <option value="pix">Conta corrente (Pix, boleto ou débito)</option>
      <option value="transferência entre contas">Transferência entre minhas contas (não muda o saldo)</option>
      ${tipo === "divida" ? `<option value="cartão de crédito">Cartão de crédito (sai na fatura)</option>` : ""}</select></label>
    <p class="mini">O saldo agora desconta o pagamento a partir desta data, até o banco trazer o movimento no extrato.</p>
    <button class="btn primario" id="f-ok">Confirmar pagamento</button><button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = () => {
    const dados = { data_pagamento: $("#f-data").value || hojeISO(), forma_pagamento: $("#f-forma").value };
    return executar(() => tipo === "fatura"
      ? sb.atualizar("faturas_cartao", `id=eq.${id}`, { status: "paga", ...dados })
      : sb.atualizar("dividas_compromissos", `id=eq.${id}`, { status: "pago", ...dados }), "Pago ✔");
  };
}

function pedirRecebimento(id) {
  const r = E.d.receb.find((x) => String(x.id) === String(id));
  abrirFolha(`<h3>Recebi "${esc(r.descricao)}"</h3><p class="sub">Previsto: ${brl(r.valor_previsto)}</p>
    <div class="linha2"><label>Valor recebido<input id="f-valor" inputmode="decimal" value="${String(num(r.valor_previsto).toFixed(2)).replace(".", ",")}"></label>
    <label>Data<input type="date" id="f-data" value="${hojeISO()}"></label></div>
    <button class="btn primario" id="f-ok">Confirmar</button><button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = () => executar(() => sb.atualizar("recebimentos", `id=eq.${id}`,
    { status: "recebido", valor_recebido: parseValor($("#f-valor").value), data_efetiva: $("#f-data").value }), "Recebido ✔");
}

const v2 = (n) => (n == null ? "" : String(num(n).toFixed(2)).replace(".", ","));

/** Dia de fechamento/vencimento do cartão: informado > fatura mais recente > padrão. */
function naData(iso, d) {
  const ult = new Date(+iso.slice(0, 4), +iso.slice(5, 7), 0).getDate();
  return `${iso.slice(0, 7)}-${String(Math.min(d, ult)).padStart(2, "0")}`;
}
function formCartao(c) {
  const ci = c ? ciclosCartao(c) : null, fa = ci ? faturaDaCompra(c, hojeISO(), ci) : null;
  const d = { venc: ci?.V ?? "", fech: ci?.F ?? (fa ? +fa.fech.slice(8, 10) : "") };
  return `
    <label>Nome do cartão<input id="c-nome" value="${esc(c?.nomeExib || "")}" ${c && !c.manual ? "disabled" : ""} placeholder="Ex.: Nubank, Inter, Bradesco Elo"></label>
    <div class="linha2"><label>Limite total<input id="c-total" inputmode="decimal" value="${v2(c?.total)}" placeholder="0,00"></label>
    <label>Disponível${c?.manual || !c ? " (opcional)" : ""}<input id="c-disp" inputmode="decimal" value="${c?.manual ? v2(c.limite_disponivel) : v2(c?.disp)}" placeholder="${c?.manual || !c ? "calcula sozinho" : "0,00"}"></label></div>
    <div class="linha2"><label>Dia do fechamento<input id="c-fech" type="number" min="1" max="31" value="${c?.dia_fechamento ?? ""}" placeholder="${d.fech}"></label>
    <label>Dia do vencimento<input id="c-venc" type="number" min="1" max="31" value="${c?.dia_vencimento ?? ""}" placeholder="${d.venc}"></label></div>
    <p class="mini">Fechamento = último dia de compra que entra na fatura (o banco mostra como "melhor dia de compra" o dia seguinte).${c && !c.manual && !c.dia_fechamento ? " Vazio = o app estima pelas suas compras." : ""}</p>`;
}
const lerDia = (sel) => { const n = parseInt($(sel).value); return n >= 1 && n <= 31 ? n : null; };

function pedirLimite(id) {
  const c = cartoes().find((x) => String(x.id) === String(id));
  abrirFolha(`<h3>Ajustar — ${esc(c.nomeExib)}</h3>
    <p class="sub">${c.manual ? "Cartão manual." : "Se o banco informar limite, o próximo sync atualiza. Os dias que você definir aqui têm prioridade."}</p>
    ${formCartao(c)}
    <button class="btn primario" id="f-ok">Salvar</button>
    ${c.manual ? `<button class="btn perigo" id="c-excluir">Excluir cartão manual</button>` : ""}
    <button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = () => executar(async () => {
    const dados = { limite_total: $("#c-total").value ? parseValor($("#c-total").value) : null,
      limite_disponivel: $("#c-disp").value ? parseValor($("#c-disp").value) : null,
      dia_fechamento: lerDia("#c-fech"), dia_vencimento: lerDia("#c-venc") };
    if (c.manual) dados.nome = $("#c-nome").value.trim() || c.nomeExib;
    await sb.atualizar("contas_conectadas", `id=eq.${id}`, dados);
    if (dados.dia_vencimento && dados.dia_vencimento !== c.dia_vencimento) { // ajusta vencimento das faturas sem dado do banco
      const alvo = (E.todas?.faturas || []).filter((f) => f.conta_id === c.id && !f.pluggy_bill_id && f.status !== "paga");
      for (const f of alvo) {
        await sb.atualizar("faturas_cartao", `id=eq.${f.id}`, { data_vencimento: naData(f.competencia + "-01", dados.dia_vencimento) });
      }
    }
  }, "Cartão atualizado");
  const ex = $("#c-excluir");
  if (ex) ex.onclick = () => {
    abrirFolha(`<h3>Excluir "${esc(c.nomeExib)}"?</h3><p class="sub">Apaga o cartão, as faturas e as compras lançadas nele. Não dá para desfazer.</p>
      <button class="btn perigo" id="f-ok">Excluir</button><button class="btn" data-fechar>Cancelar</button>`);
    $("#f-ok").onclick = () => executar(async () => {
      const fats = await sb.get("faturas_cartao", `conta_id=eq.${c.id}&select=id`);
      if (fats.length) {
        const ids = fats.map((f) => f.id).join(",");
        await sb.excluir("transacoes_cartao", `fatura_id=in.(${ids})`);
        await sb.excluir("faturas_cartao", `id=in.(${ids})`);
      }
      await sb.excluir("contas_conectadas", `id=eq.${c.id}`);
      E.cartaoSel = null;
    }, "Cartão excluído");
  };
}

function pedirNovoCartao() {
  abrirFolha(`<h3>Novo cartão manual</h3>
    <p class="sub">Para cartões fora da Pluggy. Depois é só lançar as compras (inclusive parceladas).</p>
    ${formCartao(null)}
    <button class="btn primario" id="f-ok">Criar cartão</button><button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = () => {
    const nome = $("#c-nome").value.trim(), fech = lerDia("#c-fech"), venc = lerDia("#c-venc");
    if (!nome || !fech || !venc) return toast("Informe nome, dia do fechamento e dia do vencimento");
    executar(() => sb.inserir("contas_conectadas", [{
      pluggy_item_id: "manual", pluggy_account_id: "manual-" + uuid(), instituicao: nome, nome, tipo: "CREDIT_CARD",
      manual: true, dia_fechamento: fech, dia_vencimento: venc,
      limite_total: $("#c-total").value ? parseValor($("#c-total").value) : null,
      limite_disponivel: $("#c-disp").value ? parseValor($("#c-disp").value) : null,
    }]), "Cartão criado");
  };
}

const CATEGORIAS = ["Supermercado", "Alimentação", "Compras", "Combustível", "Transporte", "Farmácia", "Saúde",
  "Assinaturas", "Moradia", "Telecom", "Educação", "Lazer", "Viagem", "Serviços", "Pets", "Outros"];

function pedirCompra(id) {
  const c = cartoes().find((x) => String(x.id) === String(id));
  const d = ciclosCartao(c) || CICLO_PADRAO, md = melhorDiaCompra(c);
  abrirFolha(`<h3>Lançar compra — ${esc(c.nomeExib)}</h3>
    <p class="sub">${md ? `Melhor dia de compra: ${dataBR(md.melhor).slice(0, 5)} · vence dia ${d.V}${d.seguro ? "" : " (fechamento estimado — ajuste em \"Ajustar\")"}` : "Sem fatura ainda: informe fechamento e vencimento em \"Ajustar\"."}.</p>
    <label>Descrição<input id="p-desc" placeholder="Ex.: Geladeira Magalu"></label>
    <div class="linha2"><label>Valor (R$)<input id="p-valor" inputmode="decimal" placeholder="0,00"></label>
    <label>Data da compra<input id="p-data" type="date" value="${hojeISO()}"></label></div>
    <div class="linha2"><label>Parcelas<input id="p-parc" type="number" min="1" max="48" value="1"></label>
    <label>O valor é<select id="p-modo"><option value="total">da compra inteira</option><option value="parcela">de cada parcela</option></select></label></div>
    <label>Categoria<select id="p-cat">${CATEGORIAS.map((x) => `<option>${x}</option>`).join("")}</select></label>
    <p class="mini" id="p-prev"></p>
    <button class="btn primario" id="f-ok">Lançar</button><button class="btn" data-fechar>Cancelar</button>`);
  const previa = () => {
    try {
      const n = Math.max(1, parseInt($("#p-parc").value) || 1), v = parseValor($("#p-valor").value || "0");
      const parc = $("#p-modo").value === "total" ? cent(v / n) : v;
      const f = faturaDaCompra(c, $("#p-data").value || hojeISO(), d);
      $("#p-prev").textContent = v > 0 ? `${n > 1 ? `${n}x de ${brl(parc)}` : brl(parc)} · 1ª parcela na fatura que vence em ${dataBR(f.venc)}` : "";
    } catch { $("#p-prev").textContent = ""; }
  };
  ["#p-valor", "#p-parc", "#p-modo", "#p-data"].forEach((s) => $(s).addEventListener("input", previa));
  $("#f-ok").onclick = () => {
    const desc = $("#p-desc").value.trim(), data = $("#p-data").value;
    let v; try { v = parseValor($("#p-valor").value); } catch { return toast("Valor inválido"); }
    const n = Math.max(1, Math.min(48, parseInt($("#p-parc").value) || 1));
    if (!desc || !data || !(v > 0)) return toast("Preencha descrição, valor e data");
    executar(() => lancarCompra(c, { desc, data, n, parcela: $("#p-modo").value === "total" ? cent(v / n) : v, cat: $("#p-cat").value }),
      n > 1 ? `${n} parcelas lançadas` : "Compra lançada");
  };
}

async function lancarCompra(c, { desc, data, n, parcela, cat }) {
  const d = ciclosCartao(c) || CICLO_PADRAO, base = faturaDaCompra(c, data, d), hoje = hojeISO(), grupo = uuid();
  const [ba, bm] = base.venc.split("-").map(Number);
  const existentes = new Map((E.todas?.faturas || []).filter((f) => f.conta_id === c.id).map((f) => [f.competencia, f.id]));
  const linhas = [];
  for (let i = 0; i < n; i++) {
    const { venc, fech } = faturaDoMes(d, ba, bm - 1 + i);
    const comp = venc.slice(0, 7);
    let fid = existentes.get(comp);
    if (!fid) {
      const status = venc < hoje ? "paga" : fech >= hoje ? "aberta" : "fechada"; // fatura passada: assume paga
      const [nova] = await sb.inserir("faturas_cartao", [{ conta_id: c.id, competencia: comp, data_fechamento: fech,
        data_vencimento: venc, valor_total: 0, status }]);
      fid = nova.id; existentes.set(comp, fid);
    }
    linhas.push({ fatura_id: fid, pluggy_tx_id: `manual-${grupo}-${i + 1}`, data_compra: data, estabelecimento: desc,
      categoria: cat, valor: parcela, parcela_atual: n > 1 ? i + 1 : null, total_parcelas: n > 1 ? n : null });
  }
  await sb.inserir("transacoes_cartao", linhas);
}

function pedirExclusaoCompra(txId) {
  const grupo = txId.replace(/-\d+$/, "");
  abrirFolha(`<h3>Excluir esta compra?</h3><p class="sub">Remove todas as parcelas lançadas dela.</p>
    <button class="btn perigo" id="f-ok">Excluir compra</button><button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = () => executar(() => sb.excluir("transacoes_cartao", `pluggy_tx_id=like.${encodeURIComponent(grupo)}-*`), "Compra excluída");
}

const vEd = (n) => String(num(n).toFixed(2)).replace(".", ",");
const todasDividas = () => [...(E.d?.dividas || []), ...(E.todas?.dividas || [])];
const todasFaturas = () => [...(E.d?.faturas || []), ...(E.d?.vencF || []), ...(E.todas?.faturas || [])];
const acharPorId = (lista, id) => lista.find((x) => String(x.id) === String(id));

function confirmarExclusao(titulo, fn) {
  abrirFolha(`<h3>Excluir "${esc(titulo)}"?</h3><p class="sub">Esta ação não pode ser desfeita.</p>
    <button class="btn perigo" id="f-ok">Excluir</button><button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = () => executar(fn, "Excluído");
}

/* ---- Dívidas ---- */
function acoesDivida(id) {
  const d = acharPorId(todasDividas(), id);
  if (!d) return;
  const st = statusEfetivo(d.status, d.data_vencimento);
  abrirFolha(`<h3>${esc(d.descricao)}${d.total_parcelas ? ` (${d.parcela_atual}/${d.total_parcelas})` : ""}</h3>
    <p class="sub">${brl(d.valor)} · vence ${dataBR(d.data_vencimento)} · <span class="pill ${st}">${st}</span>${d.credor ? ` · ${esc(d.credor)}` : ""}</p>
    ${d.status !== "pago" ? `<button class="btn primario" id="a-mp">Pagar no Mercado Pago</button>
      <button class="btn" id="a-pagar">Marcar como paga</button>` : `<button class="btn" id="a-reabrir">Desfazer pagamento</button>`}
    ${d.pix_chave ? `<p class="mini">Chave Pix: ${esc(d.pix_chave)}</p>` : ""}
    <button class="btn" id="a-editar">Editar</button>
    <button class="btn perigo" id="a-excluir">Excluir</button>`);
  const pg = $("#a-pagar"); if (pg) pg.onclick = () => pedirPagamento("divida", id);
  const mp = $("#a-mp"); if (mp) mp.onclick = () => pagarNoMercadoPago("divida", id);
  const ra = $("#a-reabrir"); if (ra) ra.onclick = () => executar(() => sb.atualizar("dividas_compromissos", `id=eq.${id}`,
    { status: "pendente", data_pagamento: null, forma_pagamento: null }), "Pagamento desfeito");
  $("#a-editar").onclick = () => editarDivida(id);
  $("#a-excluir").onclick = () => confirmarExclusao(d.descricao, () => sb.excluir("dividas_compromissos", `id=eq.${id}`));
}

function editarDivida(id) {
  const d = acharPorId(todasDividas(), id);
  abrirFolha(`<h3>Editar dívida</h3>
    <label>Descrição<input id="e-desc" value="${esc(d.descricao)}"></label>
    <div class="linha2"><label>Valor<input id="e-valor" inputmode="decimal" value="${vEd(d.valor)}"></label>
    <label>Vencimento<input type="date" id="e-data" value="${(d.data_vencimento || "").slice(0, 10)}"></label></div>
    <div class="linha2"><label>Juros % ao mês<input id="e-juros" inputmode="decimal" value="${num(d.taxa_juros_mensal) ? vEd(d.taxa_juros_mensal) : ""}" placeholder="0"></label>
    <label>Credor<input id="e-credor" value="${esc(d.credor || "")}"></label></div>
    <label>Categoria<input id="e-cat" value="${esc(d.categoria || "")}"></label>
    <label>Chave Pix fixa (opcional)<input id="e-chave" value="${esc(d.pix_chave || "")}" placeholder="e-mail, CPF, CNPJ, celular ou aleatória" autocapitalize="off"></label>
    <label>Pix copia e cola deste mês (opcional)<textarea id="e-pixcod" rows="2" placeholder="Cole aqui se a conta tiver um código próprio">${esc(d.pix_codigo || "")}</textarea></label>
    <p class="mini">Com a chave fixa, o app gera o Pix com o valor da conta todo mês.</p>
    ${d.grupo_id ? `<label class="check"><input type="checkbox" id="e-todas" checked> Aplicar valor e juros às próximas parcelas</label>` : ""}
    ${d.recorrente ? `<p class="mini">Conta fixa: o novo valor passa a valer para os próximos meses.</p>` : ""}
    <button class="btn primario" id="f-ok">Salvar</button><button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = () => {
    let valor, juros;
    try { valor = parseValor($("#e-valor").value); juros = $("#e-juros").value ? parseValor($("#e-juros").value) : 0; }
    catch { return toast("Valor inválido"); }
    const data = $("#e-data").value;
    let pix = {};
    try {
      const chave = normalizarChavePix($("#e-chave").value), cod = $("#e-pixcod").value.replace(/\s+/g, "");
      if (cod && !/^000201/.test(cod)) throw new Error("O código colado não parece um Pix copia e cola");
      if (chave !== (d.pix_chave || "") || cod !== (d.pix_codigo || "")) pix = { pix_chave: chave || null, pix_codigo: cod || null };
    } catch (e) { return toast(e.message); }
    executar(async () => {
      await sb.atualizar("dividas_compromissos", `id=eq.${id}`, { descricao: $("#e-desc").value.trim() || d.descricao, valor,
        data_vencimento: data, competencia: compDe(data), taxa_juros_mensal: juros, credor: $("#e-credor").value.trim() || null,
        categoria: $("#e-cat").value.trim() || d.categoria, ...pix });
      if (d.recorrente && "pix_chave" in pix) { // a chave fixa vale também para os próximos meses já lançados
        await sb.atualizar("dividas_compromissos", `descricao=eq.${encodeURIComponent(d.descricao)}&recorrente=is.true&data_vencimento=gt.${data}&status=neq.pago`,
          { pix_chave: pix.pix_chave });
      }
      if (d.grupo_id && $("#e-todas")?.checked) {
        await sb.atualizar("dividas_compromissos", `grupo_id=eq.${d.grupo_id}&data_vencimento=gt.${data}&status=neq.pago`,
          { valor, taxa_juros_mensal: juros });
      }
    }, "Dívida atualizada");
  };
}

/* ---- Faturas ---- */
function acoesFatura(id) {
  const f = acharPorId(todasFaturas(), id);
  if (!f) return;
  const nome = nomeCartao(f.contas_conectadas || E.d.contas.find((c) => c.id === f.conta_id));
  abrirFolha(`<h3>Fatura ${esc(nome)}</h3>
    <p class="sub">${compTitulo(f.competencia)} · vence ${dataBR(f.data_vencimento)} · ${brl(f.valor_total)}${f.valor_manual != null ? " (ajustado)" : ""}</p>
    ${f.status !== "paga" ? `<button class="btn primario" id="a-mp">Pagar no Mercado Pago</button>
      <button class="btn" id="a-pagar">Marcar como paga</button>` : `<button class="btn" id="a-reabrir">Desfazer pagamento</button>`}
    <button class="btn" id="a-editar">Editar fatura</button>
    <button class="btn" id="a-ver">Ver lançamentos</button>`);
  const pg = $("#a-pagar"); if (pg) pg.onclick = () => pedirPagamento("fatura", id);
  const mp = $("#a-mp"); if (mp) mp.onclick = () => pagarNoMercadoPago("fatura", id);
  const ra = $("#a-reabrir"); if (ra) ra.onclick = () => executar(() => sb.atualizar("faturas_cartao", `id=eq.${id}`,
    { status: f.data_vencimento < hojeISO() ? "atrasada" : "fechada" }), "Pagamento desfeito");
  $("#a-editar").onclick = () => editarFatura(id);
  $("#a-ver").onclick = () => { fecharFolha(); E.cartaoSel = f.conta_id; E.segCartao = "faturas"; E.faturaAberta = f.id; E.abrirCartaoDireto = true; location.hash = "#cartoes"; };
}

function editarFatura(id) {
  const f = acharPorId(todasFaturas(), id);
  abrirFolha(`<h3>Editar fatura</h3>
    <p class="sub">${compTitulo(f.competencia)}. O valor que você informar fica fixo, mesmo depois das sincronizações.</p>
    <label>Valor total<input id="e-valor" inputmode="decimal" value="${vEd(f.valor_total)}"></label>
    <label>Vencimento<input type="date" id="e-data" value="${(f.data_vencimento || "").slice(0, 10)}"></label>
    <label>Pix copia e cola da fatura (opcional)<textarea id="e-pixcod" rows="2" placeholder="Sem código, o botão Pagar abre o Mercado Pago em A pagar">${esc(f.pix_codigo || "")}</textarea></label>
    <button class="btn primario" id="f-ok">Salvar</button>
    ${f.valor_manual != null ? `<button class="btn" id="e-auto">Voltar ao valor ${f.pluggy_bill_id ? "do banco" : "calculado pelas compras"}</button>` : ""}
    <button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = () => {
    let v; try { v = parseValor($("#e-valor").value); } catch { return toast("Valor inválido"); }
    const cod = $("#e-pixcod").value.replace(/\s+/g, "");
    if (cod && !/^000201/.test(cod)) return toast("O código colado não parece um Pix copia e cola");
    const dados = { data_vencimento: $("#e-data").value };
    if (cent(v) !== cent(f.valor_total) || f.valor_manual != null) dados.valor_manual = v;
    if (cod !== (f.pix_codigo || "")) dados.pix_codigo = cod || null;
    executar(() => sb.atualizar("faturas_cartao", `id=eq.${id}`, dados), "Fatura atualizada");
  };
  const au = $("#e-auto");
  if (au) au.onclick = () => executar(() => sb.atualizar("faturas_cartao", `id=eq.${id}`, { valor_manual: null }),
    f.pluggy_bill_id ? "Ajuste removido — o valor do banco volta na próxima sincronização" : "Valor recalculado");
}

/* ---- Compras do cartão ---- */
function acharCompra(id) {
  for (const lista of [...Object.values(E.txFatura || {}), ...Object.values(E.txCartao || {})]) {
    const x = (lista || []).find((t) => String(t.id) === String(id));
    if (x) return x;
  }
  return null;
}
function editarCompra(id) {
  const t = acharCompra(id);
  if (!t) return;
  const manual = String(t.pluggy_tx_id).startsWith("manual-");
  const ajustada = t.valor_manual != null || t.categoria_manual != null || t.estabelecimento_manual != null;
  const cats = CATEGORIAS.includes(t.categoria) || !t.categoria ? CATEGORIAS : [t.categoria, ...CATEGORIAS];
  abrirFolha(`<h3>Editar lançamento</h3>
    <p class="sub">${dataBR(t.data_compra)}${t.total_parcelas > 1 ? ` · parcela ${t.parcela_atual}/${t.total_parcelas}` : ""}${manual ? " · lançado à mão" : " · veio do banco"}</p>
    <label>Descrição<input id="e-desc" value="${esc(t.estabelecimento || "")}"></label>
    <div class="linha2"><label>Valor<input id="e-valor" inputmode="decimal" value="${vEd(t.valor)}"></label>
    <label>Categoria<select id="e-cat">${cats.map((c) => `<option ${c === t.categoria ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label></div>
    ${!manual ? `<p class="mini">Seu ajuste fica guardado e não é desfeito pelas próximas sincronizações.</p>` : ""}
    <button class="btn primario" id="f-ok">Salvar</button>
    ${!manual && ajustada ? `<button class="btn" id="e-restaurar">Restaurar dados do banco</button>` : ""}
    ${manual ? `<button class="btn perigo" id="e-excluir">Excluir lançamento</button>` : ""}
    <button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = () => {
    let v; try { v = parseValor($("#e-valor").value); } catch { return toast("Valor inválido"); }
    const desc = $("#e-desc").value.trim() || t.estabelecimento, cat = $("#e-cat").value;
    const dados = manual ? { valor: v, estabelecimento: desc, categoria: cat }
      : { valor_manual: v, estabelecimento_manual: desc, categoria_manual: cat };
    executar(() => sb.atualizar("transacoes_cartao", `id=eq.${t.id}`, dados), "Lançamento atualizado");
  };
  const rs = $("#e-restaurar");
  if (rs) rs.onclick = () => executar(() => sb.atualizar("transacoes_cartao", `id=eq.${t.id}`,
    { valor_manual: null, categoria_manual: null, estabelecimento_manual: null }), "Os dados do banco voltam na próxima sincronização");
  const ex = $("#e-excluir");
  if (ex) ex.onclick = () => confirmarExclusao(t.estabelecimento, () => sb.excluir("transacoes_cartao", `id=eq.${t.id}`));
}

/* ---- Entradas (recebimentos) ---- */
function editarRecebimento(id) {
  const r = acharPorId(E.d.receb, id);
  if (!r) return;
  const recebido = r.status === "recebido";
  abrirFolha(`<h3>Editar entrada</h3>
    <label>Descrição<input id="e-desc" value="${esc(r.descricao)}"></label>
    <div class="linha2"><label>Valor previsto<input id="e-prev" inputmode="decimal" value="${vEd(r.valor_previsto)}"></label>
    <label>Data prevista<input type="date" id="e-dprev" value="${(r.data_prevista || "").slice(0, 10)}"></label></div>
    ${recebido ? `<div class="linha2"><label>Valor recebido<input id="e-rec" inputmode="decimal" value="${vEd(num(r.valor_recebido) || r.valor_previsto)}"></label>
    <label>Data recebida<input type="date" id="e-drec" value="${(r.data_efetiva || r.data_prevista || "").slice(0, 10)}"></label></div>` : ""}
    <label>Categoria<input id="e-cat" value="${esc(r.categoria || "")}"></label>
    <label class="check"><input type="checkbox" id="e-recor" ${r.recorrente ? "checked" : ""}> Repete todo mês</label>
    <button class="btn primario" id="f-ok">Salvar</button>
    ${recebido ? `<button class="btn" id="e-reabrir">Desfazer recebimento</button>` : `<button class="btn" id="e-receber">Marcar como recebido</button>`}
    <button class="btn perigo" id="e-excluir">Excluir entrada</button>`);
  $("#f-ok").onclick = () => {
    let prev, rec;
    try { prev = parseValor($("#e-prev").value); rec = recebido ? parseValor($("#e-rec").value) : null; }
    catch { return toast("Valor inválido"); }
    const dprev = $("#e-dprev").value;
    const dados = { descricao: $("#e-desc").value.trim() || r.descricao, valor_previsto: prev, data_prevista: dprev,
      competencia: compDe(dprev), categoria: $("#e-cat").value.trim() || r.categoria, recorrente: $("#e-recor").checked };
    if (recebido) { dados.valor_recebido = rec; dados.data_efetiva = $("#e-drec").value || dprev; }
    executar(() => sb.atualizar("recebimentos", `id=eq.${id}`, dados), "Entrada atualizada");
  };
  const ra = $("#e-reabrir");
  if (ra) ra.onclick = () => executar(() => sb.atualizar("recebimentos", `id=eq.${id}`,
    { status: "previsto", valor_recebido: 0, data_efetiva: null }), "Recebimento desfeito");
  const rc = $("#e-receber"); if (rc) rc.onclick = () => pedirRecebimento(id);
  $("#e-excluir").onclick = () => confirmarExclusao(r.descricao, () => sb.excluir("recebimentos", `id=eq.${id}`));
}

/** Compatibilidade: chamadas antigas */
function pedirEdicao(tipo, id) { return tipo === "divida" ? editarDivida(id) : editarRecebimento(id); }

async function salvarLancamento(form) {
  const f = new FormData(form), data = f.get("data"), valor = parseValor(f.get("valor"));
  if (valor <= 0) throw new Error("Informe um valor maior que zero");
  if (E.segLancar === "recebimento") {
    const recebido = f.get("recebido") === "on";
    await sb.inserir("recebimentos", [{
      competencia: compDe(data), descricao: f.get("descricao").trim(), categoria: f.get("categoria") || "Salário", origem: "manual",
      valor_previsto: valor, valor_recebido: recebido ? valor : 0, data_prevista: data, data_efetiva: recebido ? data : null,
      recorrente: f.get("recorrente") === "on", status: recebido ? "recebido" : "previsto",
    }]);
    return 1;
  }
  const total = parseInt(f.get("parcelas")) || null, inicio = parseInt(f.get("parcela")) || 1;
  if (total && inicio > total) throw new Error("Parcela atual maior que o total");
  const juros = f.get("juros") ? parseValor(f.get("juros")) : 0, grupo = total ? uuid() : null;
  const chave = normalizarChavePix(f.get("chave"));
  const linhas = [];
  for (let p = total ? inicio : 1, i = 0; p <= (total || 1); p++, i++) {
    const venc = addMeses(data, i);
    linhas.push({
      competencia: compDe(venc), descricao: f.get("descricao").trim(), categoria: f.get("categoria") || "Dívidas",
      credor: f.get("credor") || null, valor, data_vencimento: venc, parcela_atual: total ? p : null, total_parcelas: total,
      taxa_juros_mensal: juros, forma_pagamento: f.get("forma") || null, status: "pendente",
      recorrente: !total && f.get("recorrente") === "on", grupo_id: grupo, ...(chave ? { pix_chave: chave } : {}),
    });
  }
  await sb.inserir("dividas_compromissos", linhas);
  return linhas.length;
}


/* ------------------------------------------------------------------ assistente (chat com o Claude ou o Gemini) */
E.chat = store.get("chat", []);
const SUGESTOES_CHAT = ["Quanto gastei no mercado este mês?", "Quais contas vencem esta semana?", "Quanto consigo guardar em janeiro?",
  "Onde estou gastando mais que o normal?", "Lance uma conta de R$ 150 do dentista para dia 20"];

async function chamarFuncao(nome, corpo) {
  await sb.garantirToken();
  const { url, key } = sb.cfg();
  const r = await fetch(`${url}/functions/v1/${nome}`, {
    method: "POST", headers: { apikey: key, Authorization: `Bearer ${sb.sessao.token}`, "Content-Type": "application/json" }, body: JSON.stringify(corpo),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erro || `Erro ${r.status}`);
  return j;
}

/** Números que o app já calcula (saúde, quanto guardar, caixa, plano do cartão), enviados junto com a pergunta. */
function derivadosChat() {
  try {
    E.cache = {};
    const hc = hojeComp(), m = mesResumo(hc), s = saude(), a = aporte(hc), cx = caixa(), r = reserva(), p = planejarPonte(), cd = cenarioDatas();
    return {
      mes_atual: { mes: hc, entradas: m.entradas, saidas_total: m.saidas, resultado: m.resultado, falta_pagar: m.pend, falta_receber: m.previstas },
      saude_financeira: { nota: s.nota, rotulo: s.rotulo, fatores: s.fatores.map((f) => `${f.nome}: ${f.val}`) },
      quanto_guardar_no_mes: { sobra_base: a.base, sugerido: a.total, passos: a.passos.map((x) => `${x.txt}: ${x.v}`) },
      recomendacao_ate_proximo_salario: (() => { const q = planoMes(); return q && { guardar: q.guardar, destino: q.destino, mercado_combustivel_previsto: q.vidaAgora,
        pagar_dia_a_dia: q.modo === "dinheiro" ? "dinheiro (pix/débito)" : q.modo === "cartao" ? `cartão ${nomeCartao(q.cart.c)}` : "mínimo possível", motivo: q.motivo,
        sobra_depois_contas: q.ag.sobra, projecao_fixas: q.ag.proj.total, margem: q.colchao, reforco_proximo_salario: q.reforco }; })(),
      caixa: cx && { saldo_hoje: cx.saldo, proximo_recebimento: cx.prox?.descricao ?? null, data_recebimento: cx.prox?.data_prevista ?? null,
        contas_ate_o_recebimento: cx.ateProx, previsao_fim_do_mes: cx.previsaoFim },
      reserva_emergencia: { guardado: r.informada ? r.atual : null, meta: r.meta, meses_meta: r.meses, custo_essencial_mes: r.custo },
      projecao_6_meses: projecao6().map((x) => ({ mes: x.comp, compromissos_conhecidos: x.saidas, renda: x.renda, renda_estimada: x.rendaEst })),
      plano_pagar_com_cartao: { saldo_minimo: p.meta, total_no_cartao: p.totalCartao, taxas: p.custo,
        operacoes: p.ops.slice(0, 8).map((o) => `${o.desc} ${o.valor} no ${nomeCartao(o.cartao)} em ${o.pagarEm} (fatura ${o.fatura})`) },
      trocar_vencimentos: cd && { dia_do_salario: cd.dia, menor_saldo_atual: cd.sem.saldo, menor_saldo_trocando: cd.com.saldo, contas: cd.contas.slice(0, 6) },
      sugestoes_do_app: sugestoes().map((x) => x.titulo),
      salario_do_mes: (() => { const sd = salarioDo(hc), c = calcSalario(sd.dados), sm = saudeMes(hc, c.liquido);
        return { salvo: sd.salvo, salario_fixo: c.base, certificacao: c.cert, horas_plantao: num(sd.dados.plantao_horas), plantao: c.plantao, hora_extra: c.he,
          outros_recebimentos: c.extras, descontos: c.desc, bruto: c.bruto, liquido: c.liquido, valor_hora_plantao: cent(c.valorPlantao),
          entradas_mes: sm.entradas, saidas_mes: sm.saidas, resultado_mes: sm.resultado, situacao: sm.rotulo }; })(),
      quitacao_dividas: (() => { const q = estrategiasQuitacao(), e = q.r[quitCfg().estrategia || q.rec];
        return { estrategia: e.nome, recomendada: q.r[q.rec].nome, total_dividas: q.total, juros_mes: q.jurosMes,
          dividas: q.ds.map((d) => `${d.nome}: saldo ${d.saldo}, ${d.n} parcelas de ${d.parcela}, ${d.taxa}% a.m.${d.estimada ? " (estimada)" : ""}`),
          comparacao: Object.values(q.r).map((x) => `${x.nome}: juros ${x.sim.juros}, quita tudo ${x.sim.fim}, sem juros caros ${x.sim.fimJuros}, ordem ${x.ordem.map((d) => d.nome).join(" > ")}`),
          plano: e.sim.linhas.slice(0, 12).map((l) => `${l.comp}: parcelas ${l.parcelas}, extra ${l.destino.map((x) => `${x.valor} ${x.nome}`).join(", ") || 0}, reserva ${l.guardar}, quitadas ${l.quitadas.join(", ")}`) }; })(),
      contas_por_salario: (() => { const { agora, ciclos } = ciclosSalario(3);
        return { antes_do_proximo_salario: { ate: agora.ate, contas: agora.total, saldo_em_conta: agora.saldo, sobra: agora.sobra },
          ciclos: ciclos.map((c) => ({ salario_data: c.sal.data, salario: c.sal.valor, estimado: c.sal.estimado, paga_contas_de: c.de, ate: c.ate,
            total_contas: c.total, por_mes: Object.fromEntries(c.porMes), sobra: c.sobra, acumulado: c.acumulado,
            contas: c.contas.map((e) => `${e.venc} ${e.desc}: ${e.valor}`).slice(0, 30) })) }; })(),
      gastos_do_mes: (() => { const r = ritmo(hc), g = gastosDoMes(hc), o = orcamentos(hc);
        return { ate_hoje: r.ate, mesmo_periodo_mes_anterior: r.antAte, mes_anterior_total: r.antTotal, previsao_fechamento: r.proj,
          no_cartao: g.cartao, debito_pix_boletos: g.conta, por_categoria: g.porCat,
          orcamento: o.itens.map((i) => `${i.cat}: gasto ${i.gasto} de ${i.limite}`) }; })(),
      guardado_investido: (() => { const g = guardado();
        return { total: g.total, reserva: g.porFin.reserva, investimentos: g.porFin.investimento, objetivos: g.porFin.objetivo,
          itens: g.itens.slice(0, 12).map((i) => `${i.nome} (${i.instituicao || ""}, ${rotuloTipo(i)}${i.taxa ? ", " + i.taxa : ""}): ${i.saldo} · ${i.finalidade}`) }; })(),
    };
  } catch (e) { return { erro: String(e.message || e) }; }
}

const mdLite = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/^\s*[-•*]\s+/gm, "• ").replace(/\n/g, "<br>");
function descreverAcao(a) {
  const x = a.args || {};
  if (a.tipo === "lancar_divida") return `Lançar conta: <b>${esc(x.descricao)}</b> · ${brl(x.valor)}${x.parcelas > 1 ? ` × ${x.parcelas}` : ""} · vence ${dataBR(x.data_vencimento)}${x.recorrente ? " · todo mês" : ""}`;
  if (a.tipo === "lancar_recebimento") return `Lançar entrada: <b>${esc(x.descricao)}</b> · ${brl(x.valor)} · ${dataBR(x.data_prevista)}${x.ja_recebido ? " · já recebido" : ""}${x.recorrente ? " · todo mês" : ""}`;
  if (a.tipo === "marcar_divida_paga") return `Marcar como paga: <b>${esc(x.descricao)}</b>${x.valor ? ` · ${brl(x.valor)}` : ""}`;
  if (a.tipo === "marcar_fatura_paga") return `Marcar fatura como paga: <b>${esc(x.cartao)}</b>${x.valor ? ` · ${brl(x.valor)}` : ""}`;
  return esc(a.tipo);
}
const salvarChat = () => store.set("chat", E.chat.slice(-30));

function renderChat() {
  const el = $("#chat-msgs");
  if (!el) return;
  const sub = $("#chat-sub");
  if (sub) sub.textContent = `respostas com os dados do app${E.ia?.configurado && E.ia.modelo ? ` · ${E.ia.modelo}` : ""}`;
  const intro = `<div class="chat-intro">${ic("chat")}<b>Pergunte sobre suas finanças</b>
      <p>Respondo com os dados do app: contas, faturas, gastos por categoria, plano e projeção. Também lanço contas e marco como pagas, sempre com a sua confirmação.</p>
      ${E.iaOk === false ? `<div class="aviso alerta">${ic("alerta")}<span>Falta configurar o assistente (Claude ou Gemini). <a href="#" data-iaajustes>Configurar em Ajustes</a></span></div>` : ""}
      <div class="chips-chat">${SUGESTOES_CHAT.map((s) => `<button data-chatsug="${esc(s)}">${esc(s)}</button>`).join("")}</div></div>`;
  el.innerHTML = (E.chat.length ? E.chat.map((m, i) => `<div class="msg ${m.papel}${m.erro ? " erro" : ""}">${mdLite(m.texto)}${m.modelo ? `<small class="msg-modelo">${esc(m.modelo)}${m.aviso ? " · Claude indisponível" : ""}</small>` : ""}
      ${(m.acoes || []).map((a, k) => `<div class="acao-chat ${a.estado || ""}">${descreverAcao(a)}${a.estado === "feito" ? `<div class="pos">✔ Feito</div>`
        : a.estado === "cancelado" ? `<div class="sub">Cancelado</div>` : `<div class="acoes-mini"><button class="acao" data-chatok="${i}:${k}">Confirmar</button>
        <button class="acao" data-chatnao="${i}:${k}">Cancelar</button></div>`}</div>`).join("")}</div>`).join("") : intro)
    + (E.chatPensando ? `<div class="msg model pensando"><i></i><i></i><i></i></div>` : "");
  el.scrollTop = el.scrollHeight;
}

async function abrirChat() {
  $("#chat").hidden = false; document.body.classList.add("com-chat");
  renderChat();
  if (!E.ia) iaStatus().then(renderChat).catch(() => {});
}
function fecharChat() { $("#chat").hidden = true; document.body.classList.remove("com-chat"); }

async function enviarChat(texto) {
  texto = String(texto || "").trim();
  if (!texto || E.chatPensando) return;
  E.chat.push({ papel: "user", texto }); E.chatPensando = true; renderChat(); salvarChat();
  try {
    const historico = E.chat.filter((m) => !m.erro).map((m) => ({ papel: m.papel, texto: m.texto + (m.acoes?.length
      ? `\n[ações propostas: ${m.acoes.map((a) => `${a.tipo} ${JSON.stringify(a.args)} → ${a.estado || "aguardando confirmação"}`).join("; ")}]` : "") }));
    const j = await chamarFuncao("assistente", { acao: "perguntar", mensagens: historico, derivados: derivadosChat() });
    E.iaOk = true;
    if (j.gasto && E.ia) E.ia.gasto = j.gasto;
    E.chat.push({ papel: "model", texto: j.texto || "", acoes: j.acoes || [], modelo: j.modelo, aviso: j.aviso });
  } catch (e) {
    if (/Configure o assistente|chave do Gemini/i.test(e.message)) E.iaOk = false;
    E.chat.push({ papel: "model", texto: `⚠ ${e.message}`, erro: true });
  }
  E.chatPensando = false; salvarChat(); renderChat();
}

/** Executa uma ação proposta pelo assistente, depois que o usuário confirma. */
async function executarAcaoChat(i, k) {
  const a = E.chat[i]?.acoes?.[k];
  if (!a || a.estado) return;
  const x = a.args || {}, dataOk = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || "").slice(0, 10));
  try {
    if (a.tipo === "lancar_divida") {
      const valor = cent(num(x.valor)), data = String(x.data_vencimento || "").slice(0, 10);
      if (!(valor > 0) || !dataOk(data) || !String(x.descricao || "").trim()) throw new Error("Descrição, valor ou data inválidos");
      const total = num(x.parcelas) > 1 ? Math.min(120, Math.round(num(x.parcelas))) : null, grupo = total ? uuid() : null, linhas = [];
      for (let p = 1; p <= (total || 1); p++) {
        const venc = addMeses(data, p - 1);
        linhas.push({ competencia: compDe(venc), descricao: String(x.descricao).trim().slice(0, 120), categoria: x.categoria || "Dívidas",
          credor: x.credor || null, valor, data_vencimento: venc, parcela_atual: total ? p : null, total_parcelas: total,
          taxa_juros_mensal: 0, status: "pendente", recorrente: !total && !!x.recorrente, grupo_id: grupo });
      }
      await sb.inserir("dividas_compromissos", linhas);
    } else if (a.tipo === "lancar_recebimento") {
      const valor = cent(num(x.valor)), data = String(x.data_prevista || "").slice(0, 10), rec = !!x.ja_recebido;
      if (!(valor > 0) || !dataOk(data) || !String(x.descricao || "").trim()) throw new Error("Descrição, valor ou data inválidos");
      await sb.inserir("recebimentos", [{ competencia: compDe(data), descricao: String(x.descricao).trim().slice(0, 120), categoria: x.categoria || "Outros",
        origem: "manual", valor_previsto: valor, valor_recebido: rec ? valor : 0, data_prevista: data, data_efetiva: rec ? data : null,
        recorrente: !!x.recorrente, status: rec ? "recebido" : "previsto" }]);
    } else if (a.tipo === "marcar_divida_paga") {
      const d = acharPorId(todasDividas(), x.id);
      if (!d) throw new Error("Conta não encontrada");
      await sb.atualizar("dividas_compromissos", `id=eq.${d.id}`, { status: "pago", data_pagamento: hojeISO(), forma_pagamento: "pix" });
    } else if (a.tipo === "marcar_fatura_paga") {
      const f = acharPorId(todasFaturas(), x.id);
      if (!f) throw new Error("Fatura não encontrada");
      await sb.atualizar("faturas_cartao", `id=eq.${f.id}`, { status: "paga", data_pagamento: hojeISO(), forma_pagamento: "pix" });
    } else throw new Error("Ação desconhecida");
    a.estado = "feito"; toast("Feito ✔");
    await carregar();
  } catch (e) { if (e.message !== "401") toast(e.message); }
  salvarChat(); renderChat();
}

/* ------------------------------------------------------------------ gastos do dia a dia: ritmo e orçamento */
const ROTULO_NAT = { fatura: "pagamento de fatura", transferencia: "transferência entre suas contas", investimento: "dinheiro guardado/aplicado",
  divida: "conta lançada (já está em Dívidas)", gasto: "gasto", entrada: "entrada" };
/** Gastos de uma competência pela data (cartão: à vista + parceladas pelo total na 1ª parcela; conta: débitos que são gasto). */
function gastosDoMes(comp) {
  return memo(`gastos:${comp}`, () => {
    const lista = (E.d?.gastos || []).filter((g) => g.data && g.data.slice(0, 7) === comp);
    const porCat = {};
    for (const g of lista) porCat[g.categoria] = cent((porCat[g.categoria] || 0) + num(g.valor));
    return { lista, porCat, total: cent(soma(lista, (g) => g.valor)), cartao: cent(soma(lista.filter((g) => g.origem === "cartao"), (g) => g.valor)),
      conta: cent(soma(lista.filter((g) => g.origem === "conta"), (g) => g.valor)) };
  });
}
const gastosCarregados = (comp) => !!E.d?.gastosDesde && comp >= E.d.gastosDesde.slice(0, 7) && comp <= hojeComp();
/** Gasto acumulado até cada dia do mês (índice 0 = dia 1). */
function acumuladoPorDia(comp) {
  const dias = +fimDoMes(comp + "-01").slice(8, 10), v = Array(dias).fill(0);
  for (const g of gastosDoMes(comp).lista) v[+g.data.slice(8, 10) - 1] += num(g.valor);
  for (let i = 1; i < dias; i++) v[i] += v[i - 1];
  return v.map(cent);
}
/** Ritmo: gasto até hoje x mesmo dia do mês anterior e previsão de fechamento. */
function ritmo(comp = E.comp) {
  return memo(`ritmo:${comp}`, () => {
    const ant = addMeses(comp + "-01", -1).slice(0, 7), atualMes = comp === hojeComp();
    const a = acumuladoPorDia(comp), b = acumuladoPorDia(ant);
    const dia = atualMes ? +hojeISO().slice(8, 10) : a.length;
    const ate = a[dia - 1] || 0, antAte = b[Math.min(dia, b.length) - 1] || 0, antTotal = b.at(-1) || 0;
    const proj = atualMes && dia >= 5 ? cent(ate / dia * a.length) : null;
    return { comp, ant, dia, dias: a.length, a, b, ate, antAte, antTotal, proj, delta: antAte > 0 ? ate / antAte - 1 : null, atualMes,
      temAnt: gastosCarregados(ant) };
  });
}

/** Orçamento por categoria (limites em planejamento.orcamentos). */
function orcamentos(comp = E.comp) {
  return memo(`orc:${comp}`, () => {
    const lim = E.plan?.orcamentos || {}, g = gastosDoMes(comp), r = ritmo(comp);
    const itens = Object.entries(lim).filter(([, v]) => num(v) > 0).map(([cat, v]) => {
      const gasto = g.porCat[cat] || 0, limite = num(v), fr = gasto / limite;
      return { cat, limite, gasto, fr, resta: cent(limite - gasto), porDia: r.atualMes ? cent(Math.max(0, limite - gasto) / Math.max(1, r.dias - r.dia + 1)) : null };
    }).sort((a, b) => b.fr - a.fr);
    const limite = cent(soma(itens, (i) => i.limite)), gasto = cent(soma(itens, (i) => i.gasto));
    return { itens, limite, gasto, fr: limite ? gasto / limite : 0, fora: cent(g.total - gasto) };
  });
}
function cardOrcamento() {
  if (!gastosCarregados(E.comp)) return "";
  const o = orcamentos(), nm = mesNome(E.comp);
  if (!o.itens.length) return `<div class="card">${cab("alvo", "Orçamento por categoria")}
    <p class="mini">Defina quanto quer gastar por categoria no mês (ex.: Alimentação R$ 800). O app acompanha e avisa no push ao chegar em 80% e ao estourar.</p>
    <button class="btn primario" data-orcedit>Definir orçamentos</button></div>`;
  const r = ritmo(), g = gastosDoMes(E.comp);
  return `<div class="card">${cab("alvo", `Gastos de ${nm}`, `<button class="acao" data-orcedit>limites</button>`)}
    <div class="kv"><span>Gasto ${r.atualMes ? `até dia ${r.dia}` : "no mês"} (cartão ${brl(g.cartao)} · conta ${brl(g.conta)})</span><b class="num">${brl(r.ate)}</b></div>
    ${r.proj != null ? `<div class="kv"><span>No ritmo atual, fecha em</span><b class="num ${r.temAnt && r.proj > r.antTotal * 1.1 ? "alerta" : ""}">${brl(r.proj)}</b></div>` : ""}
    <div class="kv"><span>Nas categorias com limite</span><b class="num">${brl(o.gasto)} <small>de ${brl(o.limite)}</small></b></div>
    ${barra(o.fr, LIMIAR_CARTAO)}
    ${o.itens.map((i) => `<button class="orc" data-vergastos="${esc(i.cat)}">
      <div class="orc-top">${emoji(i.cat)}<span class="nome">${esc(i.cat)}</span><b class="num ${i.fr >= 1 ? "crit" : i.fr >= 0.8 ? "alerta" : ""}">${brl(i.gasto)}</b><small>/ ${kBRL(i.limite)}</small></div>
      <div class="barra"><i class="${i.fr >= 1 ? "crit" : i.fr >= 0.8 ? "alerta" : ""}" style="width:${Math.min(100, i.fr * 100)}%"></i></div>
      <div class="orc-det">${i.resta < 0 ? `<span class="crit">estourou ${brl(-i.resta)}</span>` : i.resta === 0 ? `<span class="alerta">no limite</span>`
        : `restam ${brl(i.resta)}${i.porDia != null ? ` · ${brl(i.porDia)}/dia` : ""}`}</div></button>`).join("")}
    ${o.fora > 0 ? `<p class="mini">Fora do orçamento: ${brl(o.fora)} em outras categorias.</p>` : ""}
    <button class="btn" data-vergastos>Ver todos os gastos</button>
  </div>`;
}
/** Média mensal por categoria nos 3 meses anteriores completos (base para sugerir limites). */
function mediasCategoria() {
  // só meses completos com dados (o primeiro mês importado costuma vir pela metade)
  const primeiro = (E.d?.gastos || []).filter((g) => g.origem === "conta").map((g) => g.data).sort()[0] || (E.d?.gastos || [])[0]?.data || hojeISO();
  const hc = hojeComp(), comps = [1, 2, 3].map((k) => addMeses(hc + "-01", -k).slice(0, 7)).filter((c) => gastosCarregados(c) && c > primeiro.slice(0, 7));
  const tot = {};
  for (const c of comps) for (const [cat, v] of Object.entries(gastosDoMes(c).porCat)) tot[cat] = (tot[cat] || 0) + v;
  const atual = gastosDoMes(hc).porCat;
  const cats = [...new Set([...Object.keys(tot), ...Object.keys(atual), ...Object.keys(E.plan?.orcamentos || {})])];
  return cats.map((cat) => ({ cat, media: comps.length ? cent((tot[cat] || 0) / comps.length) : 0, atual: atual[cat] || 0 }))
    .sort((a, b) => b.media - a.media || b.atual - a.atual);
}
function editarOrcamentos() {
  const lim = E.plan?.orcamentos || {}, ms = mediasCategoria();
  const arred = (v) => Math.ceil(v / 50) * 50;
  abrirFolha(`<h3>Orçamento por categoria</h3><p class="sub">Limite de gasto por mês. Deixe vazio para não acompanhar a categoria.</p>
    <div class="orc-edit">${ms.map((m) => `<label class="orc-lin"><span>${emoji(m.cat)} ${esc(m.cat)}<small>${m.media ? `média ${brl(m.media)}` : `este mês ${brl(m.atual)}`}</small></span>
      <input data-orccat="${esc(m.cat)}" data-sug="${arred(m.media || m.atual)}" inputmode="decimal" value="${lim[m.cat] ? vIn(lim[m.cat]) : ""}" placeholder="—"></label>`).join("")
      || `<p class="mini">Ainda não há gastos categorizados. Sincronize os bancos primeiro.</p>`}</div>
    <button class="btn" id="orc-sug">Preencher com as médias</button>
    <button class="btn primario" id="f-ok">Salvar</button><button class="btn" data-fechar>Cancelar</button>`);
  $("#orc-sug").onclick = () => document.querySelectorAll("[data-orccat]").forEach((i) => { if (!i.value && +i.dataset.sug > 0) i.value = i.dataset.sug; });
  $("#f-ok").onclick = () => {
    const novo = {};
    for (const i of document.querySelectorAll("[data-orccat]")) {
      const v = lerNum(i.value); if (isNaN(v)) return toast(`Valor inválido em ${i.dataset.orccat}`);
      if (v > 0) novo[i.dataset.orccat] = cent(v);
    }
    executar(() => salvarPlano("orcamentos", novo), "Orçamento salvo ✔");
  };
}

/** Lista dos gastos do mês (com filtro de categoria) e os débitos que não contam como gasto. */
async function verGastos(cat = "") {
  const g = gastosDoMes(E.comp), nm = mesNome(E.comp), contas = new Map((E.d?.contas || []).map((c) => [c.id, c]));
  const cats = Object.entries(g.porCat).sort((a, b) => b[1] - a[1]);
  const lista = g.lista.filter((x) => !cat || x.categoria === cat).sort((a, b) => b.data.localeCompare(a.data) || b.valor - a.valor);
  const opts = (sel) => [...new Set([...Object.keys(CATS).map(maiusc), sel])].filter(Boolean).map((c) => `<option ${c === sel ? "selected" : ""}>${esc(c)}</option>`).join("");
  abrirFolha(`<h3>Gastos de ${nm}${cat ? ` · ${esc(cat)}` : ""}</h3>
    <p class="sub">${brl(soma(lista, (x) => x.valor))} em ${lista.length} ${lista.length === 1 ? "lançamento" : "lançamentos"}</p>
    <div class="chips-cat"><button data-gcat="" class="${!cat ? "ativo" : ""}">Todas</button>${cats.map(([c, v]) => `<button data-gcat="${esc(c)}" class="${c === cat ? "ativo" : ""}">${esc(c)} · ${kBRL(v)}</button>`).join("")}</div>
    <ul class="lista gastos-lista">${lista.slice(0, 150).map((x) => `<li class="item">
      <span class="ic-cat">${infoCat(x.categoria)[0]}</span>
      <div class="meio"><div class="tit">${esc(x.descricao || "—")}</div>
        <div class="det">${dataBR(x.data).slice(0, 5)} · ${x.origem === "cartao" ? `cartão ${esc(nomeCartao(contas.get(x.conta_id)))}${x.parcelas > 1 ? ` · ${x.parcelas}x` : ""}` : `conta ${esc(nomeCartao(contas.get(x.conta_id)))}`}</div>
        ${x.origem === "conta" ? `<div class="acoes-mini"><select data-gcatsel="${x.id}">${opts(x.categoria)}</select><button class="acao" data-gnao="${x.id}">não é gasto</button></div>` : ""}</div>
      <div class="dir"><div class="v num">${brl(x.valor)}</div></div></li>`).join("") || `<div class="vazio">Nenhum gasto.</div>`}</ul>
    <details class="nao-gasto" id="nao-gasto"><summary>Débitos da conta que não contam como gasto</summary><div id="nao-gasto-lista" class="mini">carregando…</div></details>
    <button class="btn" data-fechar>Fechar</button>`);
  E.gastosCat = cat;
  try {
    const ini = E.comp + "-01", fim = fimDoMes(ini);
    const rows = await sb.get("transacoes_conta", `tipo=eq.DEBIT&data=gte.${ini}&data=lte.${fim}&or=(natureza.neq.gasto,ignorar.eq.true)&order=data.desc`);
    const el = $("#nao-gasto-lista"); if (!el) return;
    el.innerHTML = rows.length ? `<ul class="lista">${rows.map((x) => `<li class="item"><div class="meio"><div class="tit">${esc(x.descricao)}</div>
      <div class="det">${dataBR(x.data).slice(0, 5)} · ${x.ignorar ? "você marcou: não é gasto" : ROTULO_NAT[x.natureza] || x.natureza}</div></div>
      <div class="dir"><div class="v num">${brl(x.valor)}</div><button class="acao" data-gsim="${x.id}">é gasto</button></div></li>`).join("")}</ul>` : "Nenhum.";
  } catch (e) { const el = $("#nao-gasto-lista"); if (el) el.textContent = e.message; }
}

document.addEventListener("click", (ev) => {
  const t = ev.target.closest("[data-vergastos],[data-orcedit],[data-gcat],[data-gnao],[data-gsim]");
  if (!t) return;
  if (t.dataset.vergastos !== undefined) return verGastos(t.dataset.vergastos || "");
  if (t.dataset.orcedit !== undefined) return editarOrcamentos();
  if (t.dataset.gcat !== undefined) return verGastos(t.dataset.gcat);
  const reabrir = () => carregar().then(() => verGastos(E.gastosCat || ""));
  if (t.dataset.gnao) { t.disabled = true; return sb.atualizar("transacoes_conta", `id=eq.${t.dataset.gnao}`, { ignorar: true }).then(() => { toast("Não conta mais como gasto"); reabrir(); }).catch((e) => toast(e.message)); }
  if (t.dataset.gsim) { t.disabled = true; return sb.atualizar("transacoes_conta", `id=eq.${t.dataset.gsim}`, { ignorar: false, natureza: "gasto", divida_id: null, fatura_id: null }).then(() => { toast("Agora conta como gasto"); reabrir(); }).catch((e) => toast(e.message)); }
});
document.addEventListener("change", (ev) => {
  const s = ev.target.closest("[data-gcatsel]"); if (!s) return;
  sb.atualizar("transacoes_conta", `id=eq.${s.dataset.gcatsel}`, { categoria_manual: s.value }).then(() => { toast(`Categoria: ${s.value}`); carregar().then(() => verGastos(E.gastosCat || "")); }).catch((e) => toast(e.message));
});

/* ------------------------------------------------------------------ ciclo do salário: cada salário paga as contas até o próximo */
/** Datas e valores dos salários: entradas "Salário" lançadas e, nos meses sem lançamento, o salário calculado/programado. */
function salariosDatas() {
  return memo("salDatas", () => {
    const hc = hojeComp(), out = [];
    for (let k = -2; k <= 7; k++) {
      const comp = addMeses(hc + "-01", k).slice(0, 7), rec = recSalario(comp);
      if (rec) { out.push({ comp, data: rec.data_efetiva || rec.data_prevista, valor: valorRec(rec), recebido: rec.status === "recebido", estimado: false }); continue; }
      if (k < 1) continue; // mês passado/atual sem salário lançado: não inventa
      const sd = salarioDo(comp);
      out.push({ comp, data: sd.dados.data_pagamento, valor: calcSalario(sd.dados).liquido, recebido: false, estimado: true });
    }
    return out.filter((s) => s.data).sort((a, b) => a.data.localeCompare(b.data));
  });
}
/** Agrupa as contas (dívidas pendentes, contas fixas estimadas, faturas) por janela entre salários. */
function ciclosSalario(n = 3) {
  return memo(`ciclos:${n}`, () => {
    const hoje = hojeISO(), sal = salariosDatas().filter((s) => s.data >= hoje && !s.recebido);
    const todas = eventosCaixa().filter((e) => e.valor < 0).map((e) => ({ ...e, venc: e.venc || e.data, valor: -e.valor }));
    const contas = todas.filter((e) => !e.proj), projs = todas.filter((e) => e.proj);
    const janela = (de, ate, l = contas) => l.filter((e) => e.data >= de && e.data <= ate).sort((a, b) => a.data.localeCompare(b.data) || b.valor - a.valor);
    const projDe = (de, ate) => { const l = janela(de, ate, projs); return { lista: l, total: cent(soma(l, (e) => e.valor)) }; };
    const porMes = (l) => { const m = new Map(); for (const e of l) { const c = e.data.slice(0, 7); m.set(c, cent((m.get(c) || 0) + e.valor)); } return [...m.entries()]; };
    const saldo = saldoConta();
    // antes do próximo salário: o que vence até a véspera sai do saldo em conta
    const prox = sal[0];
    const agoraAte = prox ? addDias(prox.data, -1) : fimDoMes(hoje);
    const lAgora = janela(hoje, agoraAte), tAgora = cent(soma(lAgora, (e) => e.valor));
    const agora = { de: hoje, ate: agoraAte, contas: lAgora, total: tAgora, porMes: porMes(lAgora), saldo, sobra: saldo == null ? null : cent(saldo - tAgora),
      proj: projDe(hoje, agoraAte) };
    let acum = agora.sobra ?? 0;
    const ciclos = sal.slice(0, n).map((s, i) => {
      const prox2 = sal[i + 1], ate = prox2 ? addDias(prox2.data, -1) : addDias(s.data, 30);
      const l = janela(s.data, ate), total = cent(soma(l, (e) => e.valor)), sobra = cent(s.valor - total);
      acum = cent(acum + sobra);
      return { sal: s, de: s.data, ate, fimEstimado: !prox2, contas: l, total, porMes: porMes(l), sobra, acumulado: acum, proj: projDe(s.data, ate) };
    });
    return { agora, ciclos };
  });
}
const ddmm = (iso) => dataBR(iso).slice(0, 5);
function listaContasCiclo(l) {
  return `<ul class="lista ciclo-lista">${l.map((e) => `<li class="item"><div class="meio"><div class="tit">${esc(e.desc)}</div>
    <div class="det">${e.venc < hojeISO() ? `<span class="crit">venceu ${ddmm(e.venc)}</span>` : `vence ${ddmm(e.venc)}`}</div></div>
    <div class="dir"><div class="v num">${brl(e.valor)}</div></div></li>`).join("")}</ul>`;
}
function blocoCiclo(c, aberto = false) {
  const s = c.sal, meses = c.porMes.map(([m, v]) => `<div class="kv"><span>${maiusc(mesNome(m))}${m === hojeComp() ? " (o que falta)" : ""}</span><b class="num">${brl(v)}</b></div>`).join("");
  return `<details class="ciclo" ${aberto ? "open" : ""}><summary>
      <div class="ciclo-top"><span class="ciclo-tit">Salário de ${ddmm(s.data)}${s.estimado ? ` <span class="pill previsto">estimado</span>` : ""}</span>
        <b class="num pos">${brl(s.valor)}</b></div>
      <div class="ciclo-sub">paga as contas de ${ddmm(c.de)} a ${ddmm(c.ate)}${c.fimEstimado ? "*" : ""} · ${c.contas.length} ${c.contas.length === 1 ? "conta" : "contas"}</div>
      ${barra(s.valor > 0 ? c.total / s.valor : 1, LIMIAR_ATENCAO)}
      <div class="ciclo-res"><span>Contas ${brl(c.total)}</span><b class="num ${c.sobra < 0 ? "crit" : "pos"}">${c.sobra < 0 ? "Falta" : "Sobra"} ${brl(Math.abs(c.sobra))}</b></div>
    </summary>
    ${meses}
    ${c.proj.total ? `<p class="mini proj">Projeção, fora do total: +${brl(c.proj.total)} de contas fixas ainda não lançadas (${esc(c.proj.lista.map((e) => e.desc).join(", "))}).</p>` : ""}
    <p class="mini">Faturas futuras contam só as parcelas já compradas; compras novas entram quando acontecerem.</p>
    ${listaContasCiclo(c.contas)}
    <div class="kv"><span>Acumulado depois deste salário</span><b class="num ${c.acumulado < 0 ? "crit" : ""}">${brl(c.acumulado)}</b></div>
  </details>`;
}
function cardCiclos(n = 3, semAgora = false) {
  const { agora: a, ciclos } = ciclosSalario(n);
  if (!ciclos.length && !a.contas.length) return "";
  return `<div class="card">${cab("calendario", "O que cada salário paga", `<span class="mini">cada salário paga até o próximo</span>`)}
    ${semAgora ? (a.contas.length ? `<details class="ciclo agora"><summary>
      <div class="ciclo-top"><span class="ciclo-tit">Agora, até ${ddmm(a.ate)}: com o saldo</span><b class="num">${brl(a.total)}</b></div>
      <div class="ciclo-sub">${a.contas.length} ${a.contas.length === 1 ? "conta" : "contas"} · toque para ver</div></summary>${listaContasCiclo(a.contas)}</details>` : "")
    : `<details class="ciclo agora" ${a.sobra != null && a.sobra < 0 ? "open" : ""}><summary>
      <div class="ciclo-top"><span class="ciclo-tit">Até ${ddmm(a.ate)} (antes do salário)</span><b class="num">${brl(a.total)}</b></div>
      <div class="ciclo-sub">${a.contas.length ? `${a.contas.length} ${a.contas.length === 1 ? "conta vence" : "contas vencem"} ou estão atrasadas` : "nada vence até lá"}${a.saldo != null ? ` · saldo em conta ${brl(a.saldo)}` : ""}</div>
      ${a.sobra != null && a.total > 0 ? `<div class="ciclo-res"><span>Pago com o saldo de hoje</span><b class="num ${a.sobra < 0 ? "crit" : "pos"}">${a.sobra < 0 ? "Falta" : "Sobra"} ${brl(Math.abs(a.sobra))}</b></div>` : ""}
    </summary>${a.contas.length ? listaContasCiclo(a.contas) : ""}</details>`}
    ${ciclos.map((c, i) => blocoCiclo(c, !semAgora && i === 0)).join("")}
    ${ciclos.some((c) => c.fimEstimado) ? `<p class="mini">* fim estimado em 30 dias: lance ou programe o salário seguinte (aba Salário).</p>` : ""}
  </div>`;
}

/* ------------------------------------------------------------------ quitação de dívidas: bola de neve, avalanche e híbrida */
/** Saldo devedor de um parcelamento: valor presente das parcelas que faltam (sem juros = soma das parcelas). */
function saldoDevedor(parcela, n, taxa) {
  const i = taxa / 100;
  return cent(i > 0 ? parcela * (1 - Math.pow(1 + i, -n)) / i : parcela * n);
}
const ESTRATEGIAS = {
  neve: { nome: "Bola de neve", curta: "menor saldo primeiro" },
  avalanche: { nome: "Avalanche", curta: "maior juro primeiro" },
  hibrida: { nome: "Híbrida", curta: "urgentes, vitórias rápidas e depois juros" },
};
/** Ordem de ataque (para onde vai o dinheiro extra). Dívidas com juro até "minimo" % a.m. não recebem extra na avalanche e na
 *  híbrida: guardar rende mais (o que sobra vai para a reserva). A bola de neve ataca todas, das menores para as maiores. */
function ordemQuitacao(estrategia, dividas, extra, minimo = 1.0) {
  const l = [...dividas];
  if (estrategia === "neve") return l.sort((a, b) => a.saldo - b.saldo || b.taxa - a.taxa);
  if (estrategia === "avalanche") return l.filter((d) => d.taxa > minimo).sort((a, b) => b.taxa - a.taxa || a.saldo - b.saldo);
  // híbrida: 1) juros de emergência (≥ 5% a.m.: cheque especial, rotativo, parcelamento de fatura);
  // 2) vitórias rápidas: dívidas pequenas (até 3 meses de extra) somem logo e liberam a parcela; 3) o resto pelo maior juro
  const lim = Math.max(3 * num(extra), 1500);
  const urg = l.filter((d) => d.taxa >= 5).sort((a, b) => b.taxa - a.taxa);
  const rapidas = l.filter((d) => d.taxa < 5 && d.saldo <= lim).sort((a, b) => a.saldo - b.saldo);
  const juros = l.filter((d) => d.taxa < 5 && d.saldo > lim && d.taxa > minimo).sort((a, b) => b.taxa - a.taxa || a.saldo - b.saldo);
  return [...urg, ...rapidas, ...juros];
}
/** Simula mês a mês. Cada dívida paga a parcela normal; o extra (+ parcelas das já quitadas, se "rolar") vai para a 1ª da ordem.
 *  cfg: { inicio:"AAAA-MM", extra, extraDesde:"AAAA-MM", aporte (no 1º mês), rolar:true, meses:120 } */
function simularQuitacao(dividas, ordem, cfg) {
  const ds = dividas.map((d) => ({ ...d, s: d.saldo, juros: 0, pago: 0, fim: null }));
  const alvo = ordem.map((o) => ds.find((d) => d.chave === o.chave));
  const linhas = []; let jurosTot = 0, liberado = 0, libProx = 0, reserva = 0, rendTot = 0; // parcela de quem acabou só fica livre no mês seguinte
  for (let k = 0; k < (cfg.meses || 120); k++) {
    const comp = addMeses(cfg.inicio + "-01", k).slice(0, 7);
    const vivos = ds.filter((d) => d.s > 0.005);
    if (!vivos.length && !(cfg.ate && comp <= cfg.ate)) break; // depois de quitar, segue até o horizonte guardando
    liberado += libProx; libProx = 0;
    let parcelas = 0, juros = 0;
    for (const d of vivos) {
      const j = cent(d.s * d.taxa / 100); d.s = cent(d.s + j); d.juros += j; juros += j;
      const p = Math.min(d.s, d.parcela > 0 ? d.parcela : j); // sem parcela (cheque especial): o mínimo é o juro do mês
      d.s = cent(d.s - p); d.pago += p; parcelas += p;
      if (d.s <= 0.005 && !d.fim) { d.s = 0; d.fim = comp; if (cfg.rolar !== false && d.parcela > 0) libProx += d.parcela; }
    }
    jurosTot += juros;
    let pote = cent((comp >= (cfg.extraDesde || cfg.inicio) ? num(cfg.extra) : 0) + (k === 0 ? num(cfg.aporte) : 0) + (cfg.rolar !== false ? liberado : 0));
    const extraUsado = []; let poteIni = pote;
    for (const d of alvo) {
      if (pote <= 0.005) break;
      if (d.s <= 0.005) continue;
      const v = Math.min(pote, d.s); d.s = cent(d.s - v); d.pago += v; pote = cent(pote - v); extraUsado.push({ nome: d.nome, valor: cent(v) });
      if (d.s <= 0.005 && !d.fim) { d.s = 0; d.fim = comp; if (cfg.rolar !== false && d.parcela > 0) libProx += d.parcela; }
    }
    const guardar = cent(pote); // sem alvo que valha a pena: vai para a reserva, que rende
    const rende = cent(reserva * num(cfg.rendReserva ?? 0.9) / 100); rendTot += rende; reserva = cent(reserva + rende + guardar);
    linhas.push({ comp, parcelas: cent(parcelas), extra: cent(poteIni - pote), guardar, reserva, total: cent(parcelas + poteIni - pote), juros: cent(juros),
      destino: extraUsado, quitadas: ds.filter((d) => d.fim === comp).map((d) => d.nome), saldo: cent(soma(ds, (d) => d.s)) });
  }
  const fim = ds.every((d) => d.fim) ? ds.map((d) => d.fim).sort().at(-1) : null;
  const caras = ds.filter((d) => d.taxa > num(cfg.minimo ?? 1)); // "livre de juros caros": acima do que a reserva rende
  const fimJuros = caras.every((d) => d.fim) ? caras.map((d) => d.fim).sort().at(-1) || cfg.inicio : null;
  return { linhas, juros: cent(jurosTot), rendimento: cent(rendTot), custo: cent(jurosTot - rendTot), fim, fimJuros, dividas: ds, reserva,
    primeira: ds.filter((d) => d.fim).sort((a, b) => a.fim.localeCompare(b.fim))[0] || null };
}

const normQ = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const QUIT_PADRAO = { extra: 500, extraDesde: null, aporte: null, rolar: true, minimo: 1.0, rendReserva: 0.9, estrategia: null, fora: [], dentro: [], taxas: {}, feitos: {} };
const quitCfg = () => ({ ...QUIT_PADRAO, ...(E.plan?.quitacao || {}) });
/** Juro mensal típico quando a dívida não tem taxa cadastrada (estimativa; o usuário corrige no app). */
function taxaPadrao(nome, cat) {
  const t = normQ(`${nome} ${cat || ""}`);
  if (/cheque|rotativo|parcelamento de fatura/.test(t)) return 8;
  if (/\bpan\b|auto|veicul|carro|moto|\bbv\b/.test(t)) return 2.0;
  if (/vitta|imovel|apto|apartamento|constru|habitac|casa propria/.test(t)) return 1.0;
  if (/financ|divida|emprest|credito pessoal|consignado|bradesco|nubank/.test(t)) return 3.5;
  return 0;
}
/** Dívidas que podem entrar no plano: parcelamentos pendentes (agrupados) + cheque especial (conta corrente negativa). */
function dividasQuitacao() {
  return memo("quitDiv", () => {
    const cfg = quitCfg(), grupos = new Map();
    for (const d of (E.todas?.dividas || []).filter((x) => x.status !== "pago")) {
      const k = d.grupo_id || `${chaveTxt(d.descricao)}|${d.total_parcelas || ""}`;
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k).push(d);
    }
    const out = [];
    for (const [k, l] of grupos) {
      l.sort((a, b) => a.data_vencimento.localeCompare(b.data_vencimento));
      const d0 = l[0], nome = d0.descricao.replace(/\s*\(?\d+\/\d+\)?\s*$/, ""), n = l.length, parcela = num(d0.valor);
      const taxaCad = Math.max(...l.map((x) => num(x.taxa_juros_mensal)));
      const taxa = taxaCad > 0 ? taxaCad : cfg.taxas[k] != null ? num(cfg.taxas[k]) : taxaPadrao(nome, d0.categoria);
      const padraoDentro = !d0.recorrente && ((n >= 2 && !/aluguel|condom/.test(normQ(nome))) || /financ|divida|emprest/.test(normQ(d0.categoria || "")) || taxaCad >= 2);
      const dentro = cfg.dentro.includes(k) || (padraoDentro && !cfg.fora.includes(k));
      out.push({ chave: k, nome, categoria: d0.categoria, parcela, n, taxa, estimada: !(taxaCad > 0) && cfg.taxas[k] == null, ids: l.map((x) => x.id),
        saldo: saldoDevedor(parcela, n, taxa), prox: d0.data_vencimento, ultima: l.at(-1).data_vencimento, dentro, recorrente: !!d0.recorrente });
    }
    for (const c of (E.d?.contas || []).filter((x) => x.tipo === "CHECKING" && num(x.saldo) < 0)) {
      const k = `cheque:${c.id}`, taxa = cfg.taxas[k] != null ? num(cfg.taxas[k]) : 8;
      out.push({ chave: k, nome: `Cheque especial ${nomeCartao(c)}`, categoria: "Cheque especial", parcela: 0, n: 0, taxa, estimada: cfg.taxas[k] == null,
        saldo: cent(-num(c.saldo)), dentro: !cfg.fora.includes(k), cheque: true, ids: [] });
    }
    return out.sort((a, b) => b.dentro - a.dentro || b.taxa - a.taxa || b.saldo - a.saldo);
  });
}
/** Roda as 3 estratégias e um cenário "sem plano" (só as parcelas; cheque especial continua). */
function estrategiasQuitacao() {
  return memo("quitEst", () => {
    const cfg = quitCfg(), ds = dividasQuitacao().filter((d) => d.dentro);
    const inicio = hojeComp(), cheque = cent(soma(ds.filter((d) => d.cheque), (d) => d.saldo));
    const aporte = cfg.aporte != null ? num(cfg.aporte) : cheque;
    const extraDesde = cfg.extraDesde || inicio;
    const nMax = Math.max(1, ...ds.map((d) => d.n));
    const ate = addMeses(inicio + "-01", nMax - 1).slice(0, 7);
    const base = { inicio, extra: cfg.extra, extraDesde, aporte, rolar: cfg.rolar, rendReserva: cfg.rendReserva, minimo: cfg.minimo, ate, meses: 120 };
    const sem = simularQuitacao(ds, [], { inicio, extra: 0, aporte: 0, rolar: false, ate, meses: nMax, rendReserva: 0 });
    const r = {};
    for (const e of Object.keys(ESTRATEGIAS)) {
      const ordem = ordemQuitacao(e, ds, cfg.extra, cfg.minimo);
      const sim = simularQuitacao(ds, ordem, base);
      const prim = sim.linhas.find((l) => l.extra > 0 || l.guardar > 0);
      r[e] = { ...ESTRATEGIAS[e], chave: e, ordem, sim, orcamento: prim ? cent(prim.parcelas + prim.extra + prim.guardar) : 0,
        orcamentoDepois: (() => { const l = sim.linhas.find((x) => x.comp >= extraDesde && x.comp > inicio); return l ? cent(l.parcelas + l.extra + l.guardar) : 0; })() };
    }
    // recomendada: a de menor custo líquido (juros − rendimento da reserva); se a diferença for pequena, a híbrida (motivação sem perder dinheiro)
    const porCusto = Object.values(r).sort((a, b) => a.sim.custo - b.sim.custo);
    const rec = porCusto[0].chave !== "hibrida" && r.hibrida.sim.custo - porCusto[0].sim.custo < 300 ? "hibrida" : porCusto[0].chave;
    return { ds, sem, r, rec, aporte, cheque, extraDesde, ate, total: cent(soma(ds, (d) => d.saldo)),
      jurosMes: cent(soma(ds, (d) => d.saldo * d.taxa / 100)) };
  });
}
const TXT_EST = {
  neve: { pro: ["Vitórias rápidas: dívidas somem logo e dão motivação", "Menos boletos para controlar cedo"],
    contra: ["Pode deixar a dívida mais cara rendendo juros por mais tempo", "Antecipa até dívida sem juros (dinheiro que renderia guardado)"] },
  avalanche: { pro: ["Menor custo total: ataca primeiro o juro mais alto", "Não antecipa o que tem juro baixo; o resto vai para a reserva"],
    contra: ["A primeira dívida pode demorar a sumir (menos motivação)", "Depende das taxas estarem corretas"] },
  hibrida: { pro: ["Elimina primeiro o que é emergência (cheque especial, rotativo)", "Pega vitórias rápidas pequenas e depois segue pelo juro"],
    contra: ["Custa um pouco mais que a avalanche pura se houver muitas vitórias rápidas", "Exige rever a ordem quando entrar dívida nova"] },
};
const mesCurto = (c) => `${maiusc(MESES[+c.slice(5, 7) - 1].slice(0, 3))}/${c.slice(2, 4)}`;

function rQuitar() {
  const cfg = quitCfg(), q = estrategiasQuitacao(), escolhida = cfg.estrategia || q.rec, e = q.r[escolhida], todas = dividasQuitacao();
  if (!todas.length) return `<div class="card"><p class="mini">Nenhuma dívida parcelada ou cheque especial encontrado. Lance seus parcelamentos em Dívidas.</p></div>`;
  const card = (x) => `<div class="est ${x.chave === escolhida ? "ativa" : ""}">
    <div class="est-top"><b>${x.nome}</b>${x.chave === q.rec ? `<span class="pill pago">recomendada</span>` : ""}<small>${x.curta}</small></div>
    <div class="est-ordem">${x.ordem.length ? x.ordem.map((d, i) => `<span>${i + 1}. ${esc(d.nome)}</span>`).join("") : "<span>só as parcelas</span>"}</div>
    <div class="est-nums">
      <div><small>Por mês</small><b class="num">${brl(x.orcamentoDepois || x.orcamento)}</b></div>
      <div><small>Juros</small><b class="num">${brl(x.sim.juros)}</b></div>
      <div><small>Quita tudo</small><b>${x.sim.fim ? mesCurto(x.sim.fim) : "—"}</b></div>
      <div><small>Sem juros caros</small><b>${x.sim.fimJuros ? mesCurto(x.sim.fimJuros) : "—"}</b></div>
    </div>
    <div class="est-pc"><div>${TXT_EST[x.chave].pro.map((t) => `<p class="pos">+ ${t}</p>`).join("")}</div><div>${TXT_EST[x.chave].contra.map((t) => `<p class="crit">− ${t}</p>`).join("")}</div></div>
    <p class="mini">Custo líquido até ${mesCurto(q.ate)}: ${brl(x.sim.custo)} (juros − ${brl(x.sim.rendimento)} que a reserva rende)</p>
    ${x.chave === escolhida ? `<span class="mini pos">✔ plano em uso</span>` : `<button class="acao" data-quitest="${x.chave}">Usar esta</button>`}
  </div>`;
  const linhas = e.sim.linhas.filter((l) => l.comp <= (e.sim.fim || q.ate) || l.extra > 0).slice(0, 24);
  return `
  <div class="card hero">
    <div class="rotulo">Dívidas no plano</div>
    <div class="valor num crit">${brl(q.total)}</div>
    <div class="sub2">${q.ds.length} ${q.ds.length === 1 ? "dívida" : "dívidas"} · juros de ~${brl(q.jurosMes)} por mês · sem plano, ${brl(q.sem.juros)} de juros até ${mesCurto(q.ate)}</div>
  </div>

  <div class="card">${cab("ajustes", "Quanto vai para as dívidas")}
    <div class="linha2"><label>Extra por mês (R$)<input id="qt-extra" inputmode="decimal" value="${vIn(cfg.extra)}"></label>
      <label>A partir de<input id="qt-desde" type="month" value="${esc(q.extraDesde)}"></label></div>
    <label>Aporte agora (R$)<input id="qt-aporte" inputmode="decimal" value="${vIn(q.aporte)}" placeholder="0,00"></label>
    <label class="check"><input type="checkbox" id="qt-rolar" ${cfg.rolar ? "checked" : ""}> Quando uma dívida acabar, a parcela dela vai para a próxima (efeito bola de neve)</label>
    <label>Não antecipar dívida com juros até (% a.m.)<input id="qt-min" inputmode="decimal" value="${vIn(cfg.minimo)}"></label>
    <p class="mini">Abaixo disso compensa mais guardar (a reserva rende ~${String(cfg.rendReserva).replace(".", ",")}% a.m. líquido).</p>
    <button class="btn primario" id="qt-salvar">Recalcular</button>
  </div>

  <div class="card">${cab("lista", "Suas dívidas", `<button class="acao" data-quittaxas>taxas</button>`)}
    ${todas.map((d) => `<label class="qt-div ${d.dentro ? "" : "fora"}"><input type="checkbox" data-quitdentro="${esc(d.chave)}" ${d.dentro ? "checked" : ""}>
      <span class="meio"><b>${esc(d.nome)}</b><small>${d.cheque ? "sem parcela fixa" : `${d.n}× ${brl(d.parcela)} · até ${mesCurto(d.ultima.slice(0, 7))}`} · ${String(d.taxa).replace(".", ",")}% a.m.${d.estimada ? " (estimada)" : ""}</small></span>
      <b class="num">${brl(d.saldo)}</b></label>`).join("")}
    <p class="mini">Saldo = valor que falta hoje (parcelas trazidas a valor presente pela taxa). Desmarque o que não é dívida (ex.: aluguel, contas fixas).</p>
  </div>

  <div class="card">${cab("grafico", "Comparação das estratégias")}${["neve", "avalanche", "hibrida"].map((k) => card(q.r[k])).join("")}</div>

  <div class="card">${cab("calendario", `Plano mês a mês · ${e.nome}`)}
    <div class="qt-tab"><div class="th"><span>Mês</span><span>Parcelas</span><span>Extra → para onde</span><span>Saldo</span><span>✓</span></div>
    ${linhas.map((l) => `<div class="tr ${cfg.feitos[l.comp] ? "feito" : ""}"><span>${mesCurto(l.comp)}</span><span class="num">${kBRL(l.parcelas)}</span>
      <span>${l.destino.length ? l.destino.map((x) => `${kBRL(x.valor)} ${esc(x.nome)}`).join("<br>") : l.guardar > 0 ? "" : "—"}${l.guardar > 0 ? `${l.destino.length ? "<br>" : ""}${kBRL(l.guardar)} reserva` : ""}
        ${l.quitadas.length ? `<br><b class="pos">✔ quita ${l.quitadas.map(esc).join(", ")}</b>` : ""}</span>
      <span class="num">${kBRL(l.saldo)}</span><span><input type="checkbox" data-quitfeito="${l.comp}" ${cfg.feitos[l.comp] ? "checked" : ""}></span></div>`).join("")}</div>
    <p class="mini">Marque ✓ quando fizer o pagamento do mês. Antecipar parcelas: peça ao banco a "amortização antecipada" com desconto dos juros (direito do consumidor no CDC, art. 52).</p>
  </div>

  <div class="card">${cab("dica", "Dicas para sair das dívidas")}<ul class="dicas">
    <li>Cheque especial e rotativo primeiro: são os juros mais altos do mercado (até 8% a.m. no cheque especial). Pague com o próximo salário.</li>
    <li>Evite a "ponte no cartão" (pagar contas no cartão a ~5% a.m.): ela troca uma conta sem juros por uma dívida cara.</li>
    <li>Quando uma parcela acabar, não aumente o padrão de vida: mantenha o mesmo valor indo para a próxima dívida.</li>
    <li>Peça a quitação antecipada com desconto e o saldo devedor atualizado antes de pagar. Compare com a taxa real do contrato.</li>
    <li>Dívida com juro menor que o rendimento da reserva (~1% a.m.) não precisa ser antecipada: guarde a diferença.</li>
    <li>Monte uma reserva mínima (1 mês de contas) em paralelo, para não voltar ao cheque especial no primeiro imprevisto.</li>
  </ul></div>`;
}
function salvarQuit(mud) { return salvarPlano("quitacao", { ...(E.plan?.quitacao || {}), ...mud }); }
function editarTaxasQuit() {
  const ds = dividasQuitacao();
  abrirFolha(`<h3>Juros de cada dívida</h3><p class="sub">% ao mês. Veja no contrato ou no app do banco (CET mensal). As marcadas como estimadas usam médias de mercado.</p>
    <div class="orc-edit">${ds.map((d) => `<label class="orc-lin"><span>${esc(d.nome)}<small>${d.estimada ? "estimada" : "informada"} · saldo ${brl(d.saldo)}</small></span>
      <input data-quittaxa="${esc(d.chave)}" inputmode="decimal" value="${vIn(d.taxa)}"></label>`).join("")}</div>
    <button class="btn primario" id="f-ok">Salvar</button><button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = () => executar(async () => {
    const taxas = { ...quitCfg().taxas };
    for (const i of document.querySelectorAll("[data-quittaxa]")) {
      const v = lerNum(i.value), d = ds.find((x) => x.chave === i.dataset.quittaxa);
      if (isNaN(v) || v < 0 || !d) continue;
      if (Math.abs(v - d.taxa) < 0.0001 && !d.estimada) continue;
      if (d.ids.length) await sb.atualizar("dividas_compromissos", `id=in.(${d.ids.join(",")})`, { taxa_juros_mensal: v });
      else taxas[d.chave] = v;
    }
    await salvarQuit({ taxas });
  }, "Taxas salvas ✔");
}
document.addEventListener("click", (ev) => {
  const t = ev.target.closest("[data-quitest],#qt-salvar,[data-quittaxas]");
  if (!t) return;
  if (t.dataset.quitest) return executar(() => salvarQuit({ estrategia: t.dataset.quitest }), "Estratégia escolhida ✔");
  if (t.dataset.quittaxas !== undefined) return editarTaxasQuit();
  if (t.id === "qt-salvar") {
    const ex = lerNum($("#qt-extra").value), ap = $("#qt-aporte").value.trim() === "" ? 0 : lerNum($("#qt-aporte").value), mi = lerNum($("#qt-min").value);
    if ([ex, ap, mi].some((v) => isNaN(v) || v < 0)) return toast("Valor inválido");
    return executar(() => salvarQuit({ extra: ex, aporte: ap, minimo: mi, extraDesde: $("#qt-desde").value || null, rolar: $("#qt-rolar").checked }), "Plano recalculado ✔");
  }
});
document.addEventListener("change", (ev) => {
  const t = ev.target;
  if (t.dataset?.quitdentro) {
    const k = t.dataset.quitdentro, c = quitCfg();
    const fora = new Set(c.fora), dentro = new Set(c.dentro);
    if (t.checked) { fora.delete(k); dentro.add(k); } else { dentro.delete(k); fora.add(k); }
    return executar(() => salvarQuit({ fora: [...fora], dentro: [...dentro] }), t.checked ? "Incluída no plano" : "Fora do plano");
  }
  if (t.dataset?.quitfeito) {
    const f = { ...quitCfg().feitos }; if (t.checked) f[t.dataset.quitfeito] = true; else delete f[t.dataset.quitfeito];
    return executar(() => salvarQuit({ feitos: f }), t.checked ? "Mês marcado como feito ✔" : "Desmarcado");
  }
});


/* ------------------------------------------------------------------ aba Salário */
const SAL_PADRAO = { base: 10500, cert_pct: 5, plantao_horas: 94, he_horas: 0, he_pct: 50, extras: [], descontos: [] };
const HORAS_MES = 160;

/** Cálculo do salário do mês. Plantão (sobreaviso) = ((salário ÷ 160) ÷ 3) × horas. Hora extra = (salário ÷ 160) × (1 + adicional) × horas. */
function calcSalario(s) {
  const base = num(s.base), hora = base / HORAS_MES;
  const cert = cent(base * num(s.cert_pct) / 100);
  const plantao = cent(hora / 3 * num(s.plantao_horas));
  const he = cent(hora * (1 + num(s.he_pct) / 100) * num(s.he_horas));
  const extras = cent(soma(s.extras || [], (e) => e.valor)), desc = cent(soma(s.descontos || [], (d) => d.valor));
  const bruto = cent(base + cert + plantao + he + extras);
  return { base, hora, valorPlantao: hora / 3, cert, plantao, he, extras, desc, bruto, liquido: cent(bruto - desc) };
}
/** Média de horas de plantão dos meses salvos (ou 94 h). */
function mediaPlantao() {
  const hs = (E.todas?.sal || []).map((s) => num(s.plantao_horas)).filter((h) => h > 0);
  return hs.length ? Math.round(soma(hs) / hs.length) : SAL_PADRAO.plantao_horas;
}
const valorRec = (r) => (r ? (num(r.valor_recebido) !== 0 ? num(r.valor_recebido) : num(r.valor_previsto)) : 0);
/** Entrada "Salário" ligada a uma competência (pelo vínculo salvo ou pelo nome). */
function recSalario(comp) {
  const R = E.todas?.receb || [], s = (E.todas?.sal || []).find((x) => x.competencia === comp);
  return (s?.recebimento_id && R.find((r) => r.id === s.recebimento_id))
    || R.find((r) => r.competencia === comp && (/sal[aá]rio/i.test(r.descricao || "") || /sal[aá]rio/i.test(r.categoria || ""))) || null;
}
/** Dados do salário da competência: o salvo ou um modelo a partir do último mês salvo (variáveis zeradas, plantão pela média). */
function salarioDo(comp) {
  const S = E.todas?.sal || [], salvo = S.find((s) => s.competencia === comp);
  const rec = recSalario(comp);
  if (salvo) return { salvo: true, dados: { ...SAL_PADRAO, ...salvo, extras: salvo.extras || [], descontos: salvo.descontos || [],
    data_pagamento: salvo.data_pagamento || rec?.data_prevista || "" } };
  const ant = [...S].filter((s) => s.competencia < comp).sort((a, b) => b.competencia.localeCompare(a.competencia))[0];
  const prog = E.plan?.salario_programa;
  if (prog) return { salvo: false, programado: true, anterior: ant || null, dados: dadosDoPrograma(prog, comp, rec) };
  const diaPag = (rec?.data_prevista || ant?.data_pagamento || (E.todas?.receb || []).filter((r) => /sal[aá]rio/i.test(r.descricao || "")).map((r) => r.data_prevista).filter(Boolean).sort().at(-1) || "")
    .slice(8, 10) || "05";
  return { salvo: false, anterior: ant || null, dados: { ...SAL_PADRAO, base: num(ant?.base) || SAL_PADRAO.base, cert_pct: ant ? num(ant.cert_pct) : SAL_PADRAO.cert_pct,
    he_pct: ant ? num(ant.he_pct) : SAL_PADRAO.he_pct, plantao_horas: mediaPlantao(), extras: [], descontos: [],
    data_pagamento: rec?.data_prevista || diaNoMes(comp, diaPag) } };
}
/** Entradas x saídas do mês trocando a entrada "Salário" pelo líquido calculado. */
function saudeMes(comp, liquido) {
  const m = mesResumo(comp), rec = recSalario(comp);
  const outras = cent(m.entradas - valorRec(rec));
  const entradas = cent(outras + liquido), saidas = m.saidas, resultado = cent(entradas - saidas);
  const fr = entradas > 0 ? saidas / entradas : null;
  const st = fr == null ? ["Sem entrada", "crit"] : fr > 1 ? ["Déficit", "crit"] : fr >= LIMIAR_ATENCAO ? ["Apertado", "alerta"]
    : fr >= 0.7 ? ["Atenção", "alerta"] : ["Saudável", "pos"];
  return { comp, m, rec, outras, liquido, entradas, saidas, resultado, fr, rotulo: st[0], cls: st[1] };
}
function formSalario() {
  if (!E.salForm || E.salForm.comp !== E.comp) {
    const s = salarioDo(E.comp);
    E.salForm = { comp: E.comp, salvo: s.salvo, programado: s.programado, anterior: s.anterior, dados: JSON.parse(JSON.stringify(s.dados)) };
  }
  return E.salForm;
}
const vIn = (v) => (v === "" || v == null ? "" : String(cent(v)).replace(".", ","));
const lerNum = (t) => { const s = String(t || "").trim(); if (!s) return 0; try { return parseValor(s); } catch { return NaN; } };

function linhasVar(lista, chave, pre = "sl") {
  return lista.map((x, i) => `<div class="sl-linha"><input data-${pre}lista="${chave}" data-i="${i}" data-campo="descricao" value="${esc(x.descricao || "")}" placeholder="${chave === "extras" ? "Ex.: PLR, reembolso" : "Ex.: INSS, IR, plano"}">
    <input data-${pre}lista="${chave}" data-i="${i}" data-campo="valor" inputmode="decimal" value="${vIn(x.valor)}" placeholder="0,00">
    <button class="icone" data-${pre}rem="${chave}:${i}" aria-label="Remover">${ic("lixo")}</button></div>`).join("");
}

function segSalario() {
  const seg = E.segSal || "mes";
  return `<div class="seg"><button data-segsal="mes" class="${seg === "mes" ? "ativo" : ""}">Mês de ${mesNome(E.comp)}</button>
    <button data-segsal="meses" class="${seg === "meses" ? "ativo" : ""}">Próximos meses</button></div>`;
}
function rSalario(el) {
  if ((E.segSal || "mes") === "meses") return rSalarioMeses(el);
  const f = formSalario(), d = f.dados, c = calcSalario(d), nm = mesNome(E.comp), media = mediaPlantao();
  el.innerHTML = segSalario() + `
    <div class="card hero">
      <div class="rotulo">Salário de ${nm} ${f.salvo ? "" : `<span class="pill previsto">${f.programado ? "programado" : "prévia"}</span>`}</div>
      <div class="valor num pos" id="sl-liq">${brl(c.liquido)}</div>
      <div class="sub2" id="sl-bruto">bruto ${brl(c.bruto)} · descontos ${brl(c.desc)}</div>
      <div id="sl-comp"></div>
    </div>

    <div class="card">${cab("carteira", "Fixo")}
      <div class="linha2"><label>Salário (R$)<input id="sl-base" inputmode="decimal" value="${vIn(d.base)}"></label>
        <label>Certificação (%)<input id="sl-cert" inputmode="decimal" value="${vIn(d.cert_pct)}"></label></div>
      <div class="kv"><span>Bônus de certificação</span><b class="num" id="sl-v-cert">${brl(c.cert)}</b></div>
    </div>

    <div class="card">${cab("relogio", "Sobreaviso / plantão")}
      <label>Horas de plantão no mês<input id="sl-plantao" inputmode="decimal" value="${vIn(d.plantao_horas)}"></label>
      <div class="chips-meta"><button data-slhoras="0">Sem plantão</button><button data-slhoras="${media}">Média ${media} h</button></div>
      <div class="kv"><span id="sl-f-plantao">((${brl(c.base)} ÷ 160) ÷ 3) × ${num(d.plantao_horas)} h</span><b class="num" id="sl-v-plantao">${brl(c.plantao)}</b></div>
    </div>

    <details class="card" ${num(d.he_horas) ? "open" : ""}><summary class="card-cab"><span class="card-ic">${ic("invest")}</span><h2>Hora extra</h2><b class="num cab-v" id="sl-v-he2">${c.he ? brl(c.he) : "opcional"}</b></summary>
      <div class="linha2"><label>Horas extras<input id="sl-he" inputmode="decimal" value="${vIn(d.he_horas) || ""}" placeholder="0"></label>
        <label>Adicional (%)<input id="sl-hepct" inputmode="decimal" value="${vIn(d.he_pct)}"></label></div>
      <div class="kv"><span id="sl-f-he">(${brl(c.base)} ÷ 160) × ${1 + num(d.he_pct) / 100} × ${num(d.he_horas)} h</span><b class="num" id="sl-v-he">${brl(c.he)}</b></div>
    </details>

    <div class="card">${cab("receber", "Outros recebimentos (variáveis)", `<b class="num cab-v" id="sl-v-extras">${brl(c.extras)}</b>`)}
      <div id="sl-extras">${linhasVar(d.extras, "extras")}</div>
      <button class="acao" data-sladd="extras">+ Adicionar recebimento</button>
    </div>

    <div class="card">${cab("pagar", "Descontos (variáveis)", `<b class="num cab-v crit" id="sl-v-desc">${brl(c.desc)}</b>`)}
      <div id="sl-descontos">${linhasVar(d.descontos, "descontos")}</div>
      <button class="acao" data-sladd="descontos">+ Adicionar desconto</button>
      ${!d.descontos.length && f.anterior?.descontos?.length ? `<button class="acao" data-slrepetir>Repetir descontos de ${mesNome(f.anterior.competencia)}</button>` : ""}
    </div>

    <div class="card">
      <label>Data do pagamento<input id="sl-data" type="date" value="${esc(d.data_pagamento || "")}"></label>
      <button class="btn primario" id="sl-salvar">${f.salvo ? "Salvar alterações" : `Salvar e usar como entrada de ${nm}`}</button>
      <p class="mini">O líquido vira a entrada "Salário" de ${nm}, usada no Início, no Plano e nos alertas.</p>
    </div>

    <div class="card" id="sl-ciclo"></div>`;
  atualizarSalario();
}

/** Lê o formulário, recalcula e atualiza só os números (sem redesenhar os campos). */
function lerFormSalario() {
  const f = formSalario(), d = f.dados, n = (id, def = 0) => { const el = $(id); if (!el) return def; const v = lerNum(el.value); return isNaN(v) ? def : v; };
  d.base = n("#sl-base", d.base); d.cert_pct = n("#sl-cert", d.cert_pct); d.plantao_horas = n("#sl-plantao");
  d.he_horas = n("#sl-he"); d.he_pct = n("#sl-hepct", d.he_pct); d.data_pagamento = $("#sl-data")?.value || d.data_pagamento;
  document.querySelectorAll("[data-sllista]").forEach((inp) => {
    const it = d[inp.dataset.sllista][+inp.dataset.i]; if (!it) return;
    if (inp.dataset.campo === "valor") { const v = lerNum(inp.value); it.valor = isNaN(v) ? 0 : v; } else it.descricao = inp.value;
  });
  return f;
}
function atualizarSalario() {
  const f = lerFormSalario(), d = f.dados, c = calcSalario(d), set = (id, h) => { const el = $(id); if (el) el.innerHTML = h; };
  set("#sl-liq", brl(c.liquido)); set("#sl-bruto", `bruto ${brl(c.bruto)} · descontos ${brl(c.desc)}`);
  set("#sl-v-cert", brl(c.cert)); set("#sl-v-plantao", brl(c.plantao)); set("#sl-v-he", brl(c.he)); set("#sl-v-he2", c.he ? brl(c.he) : "opcional");
  set("#sl-v-extras", brl(c.extras)); set("#sl-v-desc", brl(c.desc));
  set("#sl-f-plantao", `((${brl(c.base)} ÷ 160) ÷ 3) × ${String(num(d.plantao_horas)).replace(".", ",")} h`);
  set("#sl-f-he", `(${brl(c.base)} ÷ 160) × ${String(1 + num(d.he_pct) / 100).replace(".", ",")} × ${String(num(d.he_horas)).replace(".", ",")} h`);
  set("#sl-comp", legenda([["div", `Fixo ${brl(c.base + c.cert)}`], ["fat", `Plantão ${brl(c.plantao)}`], ...(c.he ? [["sobra", `Hora extra ${brl(c.he)}`]] : []),
    ...(c.extras ? [["sobra", `Outros ${brl(c.extras)}`]] : [])]));

  // contas que este salário paga (até o próximo salário)
  const cic = ciclosSalario(8).ciclos.find((x) => x.sal.comp === E.comp);
  let dica = "";
  if (cic) {
    const sobra = cent(c.liquido - cic.total);
    if (sobra < 0 && c.valorPlantao > 0) dica = `<div class="aviso crit">${ic("alerta")}<span>Com ${brl(c.liquido)}, faltam <b>${brl(-sobra)}</b> para as contas até o próximo salário. Seriam cerca de <b>${Math.ceil(-sobra / c.valorPlantao)} h</b> a mais de plantão, ou adiar contas (veja o Plano).</span></div>`;
    else if (sobra > 0) dica = `<div class="aviso ok">${ic("ok")}<span>Com ${brl(c.liquido)}, sobram <b>${brl(sobra)}</b> depois das contas. Veja em Plano › Guardar quanto separar.</span></div>`;
  }
  set("#sl-ciclo", cic ? `${cab("calendario", `O que o salário de ${ddmm(cic.sal.data)} paga`)}
    <p class="mini">Contas que vencem de ${ddmm(cic.de)} até a véspera do próximo salário (${ddmm(addDias(cic.ate, 1))})${f.salvo ? "" : ". Salve o salário para usar o valor desta tela"}.</p>
    ${blocoCiclo(cic, true)}${dica}` : `<p class="mini">${E.comp < hojeComp() ? "Mês passado." : recSalario(E.comp)?.status === "recebido" ? "Salário já recebido: as contas até o próximo saem do saldo em conta (veja no Início)." : "Salve o salário deste mês para ver quais contas ele paga."}</p>`);
}

const limpaVar = (l) => (l || []).filter((x) => num(x.valor) !== 0 || (x.descricao || "").trim()).map((x) => ({ descricao: (x.descricao || "").trim(), valor: cent(x.valor) }));
/** Grava o salário de um mês e a entrada "Salário" ligada a ele (substituir = atualiza a entrada já existente). */
async function gravarSalarioMes(comp, d, substituir) {
  const c = calcSalario(d), rec = recSalario(comp);
  let recId = substituir ? rec?.id : null;
  if (recId) {
    await sb.atualizar("recebimentos", `id=eq.${recId}`, rec.status === "recebido" ? { valor_previsto: c.liquido } : { valor_previsto: c.liquido, data_prevista: d.data_pagamento });
  } else {
    const [n] = await sb.inserir("recebimentos", [{ competencia: comp, descricao: "Salário", categoria: "Salário", origem: "salario",
      valor_previsto: c.liquido, valor_recebido: 0, data_prevista: d.data_pagamento, status: "previsto", recorrente: false }]);
    recId = n.id;
  }
  await sb.req("POST", "salario_mes?on_conflict=competencia", [{ competencia: comp, base: c.base, cert_pct: num(d.cert_pct), plantao_horas: num(d.plantao_horas),
    he_horas: num(d.he_horas), he_pct: num(d.he_pct), extras: limpaVar(d.extras), descontos: limpaVar(d.descontos), bruto: c.bruto, liquido: c.liquido,
    data_pagamento: d.data_pagamento, recebimento_id: recId, atualizado_em: new Date().toISOString() }], { Prefer: "resolution=merge-duplicates,return=representation" });
}

async function salvarSalario() {
  const f = lerFormSalario(), d = f.dados, c = calcSalario(d), comp = E.comp, nm = mesNome(comp);
  if (!(c.base > 0)) return toast("Informe o salário");
  if (!d.data_pagamento) return toast("Informe a data do pagamento");
  const salvoRow = (E.todas?.sal || []).find((s) => s.competencia === comp);
  const rec = recSalario(comp);
  const gravar = async (substituir) => { await gravarSalarioMes(comp, d, substituir); E.salForm = null; if (E.salPlano) delete E.salPlano[comp]; };
  const vinculado = rec && salvoRow?.recebimento_id === rec.id;
  if (rec && !vinculado && Math.abs(valorRec(rec) - c.liquido) > 0.009) {
    abrirFolha(`<h3>Atualizar a entrada de ${nm}?</h3>
      <p class="sub">"${esc(rec.descricao)}" está lançada com <b>${brl(valorRec(rec))}</b>. O salário calculado é <b>${brl(c.liquido)}</b>.</p>
      <button class="btn primario" id="f-ok">Trocar por ${brl(c.liquido)}</button>
      <button class="btn" id="f-sep">Manter as duas (lançar o salário separado)</button>
      <button class="btn" data-fechar>Cancelar</button>`);
    $("#f-ok").onclick = () => executar(() => gravar(true), "Salário salvo ✔");
    $("#f-sep").onclick = () => executar(() => gravar(false), "Salário lançado ✔");
    return;
  }
  await executar(() => gravar(!!rec), "Salário salvo ✔");
}

/* ------------------------------------------------------------------ salário: próximos meses e programação */
const PROG_PADRAO = { base: 10500, cert_pct: 5, plantao_horas: 94, he_pct: 50, dia: 5, reajuste: null, extras: [], descontos: [] };
const clone = (o) => JSON.parse(JSON.stringify(o ?? null));
/** Salário-base do mês pela programação (com reajuste a partir de um mês). */
const baseDoPrograma = (p, comp) => (p.reajuste?.desde && num(p.reajuste.base) > 0 && comp >= p.reajuste.desde ? num(p.reajuste.base) : num(p.base));
function dadosDoPrograma(p, comp, rec = recSalario(comp)) {
  return { base: baseDoPrograma(p, comp), cert_pct: num(p.cert_pct), plantao_horas: num(p.plantao_horas), he_horas: 0, he_pct: num(p.he_pct),
    extras: clone(p.extras || []), descontos: clone(p.descontos || []), data_pagamento: rec?.data_prevista || diaNoMes(comp, p.dia || 5) };
}
/** Programação em edição (a salva ou uma montada a partir do último mês salvo). */
function progForm() {
  if (!E.progForm) {
    const salvo = E.plan?.salario_programa;
    if (salvo) E.progForm = { ...PROG_PADRAO, ...clone(salvo) };
    else {
      const ult = [...(E.todas?.sal || [])].sort((a, b) => b.competencia.localeCompare(a.competencia))[0];
      const dia = (ult?.data_pagamento || recSalario(hojeComp())?.data_prevista || "").slice(8, 10);
      E.progForm = { ...PROG_PADRAO, ...(ult ? { base: num(ult.base), cert_pct: num(ult.cert_pct), he_pct: num(ult.he_pct), descontos: clone(ult.descontos || []) } : {}),
        plantao_horas: mediaPlantao(), dia: +dia || 5 };
    }
  }
  return E.progForm;
}
const mesesPlano = () => Array.from({ length: E.salN || 12 }, (_, k) => addMeses(hojeComp() + "-01", k).slice(0, 7));
/** Dados de um mês na lista: edição em andamento > salvo > programação. */
function dadosPlanoMes(comp) {
  E.salPlano ||= {};
  if (E.salPlano[comp]) return { dados: E.salPlano[comp], estado: "editado" };
  const s = salarioDo(comp);
  return { dados: s.dados, estado: s.salvo ? "salvo" : s.programado ? "programado" : "prévia" };
}

function rSalarioMeses(el) {
  const p = progForm(), n = E.salN || 12, nSuj = Object.keys(E.salPlano || {}).length;
  el.innerHTML = segSalario() + `
    <div class="card hero" id="pm-hero"></div>
    <div class="card">${cab("calendario", "Mês a mês", `<div class="chips-meta mini-chips">${[6, 12].map((k) => `<button data-saln="${k}" class="${n === k ? "ativo" : ""}">${k}</button>`).join("")}</div>`)}
      <p class="mini">Ajuste as horas de cada mês. Para extras, descontos ou datas, toque em "detalhes".</p>
      <div id="pm-lista">${mesesPlano().map((c) => linhaPlanoMes(c)).join("")}</div>
      <button class="btn primario" id="pm-salvar" ${nSuj ? "" : "disabled"}>${nSuj ? `Salvar ${nSuj} ${nSuj === 1 ? "mês alterado" : "meses alterados"}` : "Altere as horas para salvar"}</button>
      <button class="btn" id="pm-tudo">Salvar os ${n} meses como entradas</button>
    </div>

    <details class="card" id="pm-prog" ${E.progAberta ? "open" : ""}><summary class="card-cab"><span class="card-ic">${ic("ajustes")}</span><h2>Programação</h2><span class="mini">${E.plan?.salario_programa ? "ativa" : "definir"}</span></summary>
      <p class="mini">Vale para os meses que você ainda não salvou. Mudou algo? Aplique de novo.</p>
      <div class="linha2"><label>Salário (R$)<input id="pg-base" inputmode="decimal" value="${vIn(p.base)}"></label>
        <label>Certificação (%)<input id="pg-cert" inputmode="decimal" value="${vIn(p.cert_pct)}"></label></div>
      <div class="linha2"><label>Plantão padrão (h)<input id="pg-plantao" inputmode="decimal" value="${vIn(p.plantao_horas)}"></label>
        <label>Dia do pagamento<input id="pg-dia" type="number" min="1" max="31" value="${num(p.dia) || 5}"></label></div>
      <div class="linha2"><label>Reajuste: novo salário<input id="pg-rbase" inputmode="decimal" value="${p.reajuste ? vIn(p.reajuste.base) : ""}" placeholder="opcional"></label>
        <label>A partir de<input id="pg-rdesde" type="month" value="${esc(p.reajuste?.desde || "")}"></label></div>
      <label>Adicional da hora extra (%)<input id="pg-hepct" inputmode="decimal" value="${vIn(p.he_pct)}"></label>
      <h4 class="sub-tit">Descontos fixos todo mês</h4><div id="pg-descontos">${linhasVar(p.descontos, "descontos", "pg")}</div>
      <button class="acao" data-pgadd="descontos">+ Desconto fixo</button>
      <h4 class="sub-tit">Recebimentos fixos todo mês</h4><div id="pg-extras">${linhasVar(p.extras, "extras", "pg")}</div>
      <button class="acao" data-pgadd="extras">+ Recebimento fixo</button>
      <label class="check"><input type="checkbox" id="pg-sobrescrever"> Refazer também os meses já salvos</label>
      <button class="btn primario" id="pg-aplicar">Aplicar aos próximos ${n} meses</button>
    </details>`;
  atualizarPlanoMeses();
}

function linhaPlanoMes(comp) {
  const { dados: d, estado } = dadosPlanoMes(comp);
  return `<div class="pm-mes" data-pmcomp="${comp}">
    <div class="pm-top"><b>${maiusc(mesNome(comp))} ${comp.slice(0, 4)}</b><span class="pill ${estado === "salvo" ? "pago" : estado === "editado" ? "hoje" : "previsto"}" id="pm-st-${comp}">${estado}</span>
      <span class="pm-liq num" id="pm-liq-${comp}"></span></div>
    <div class="pm-campos"><label>Plantão (h)<input data-pmcampo="plantao_horas" data-comp="${comp}" inputmode="decimal" value="${vIn(d.plantao_horas)}"></label>
      <label>Hora extra (h)<input data-pmcampo="he_horas" data-comp="${comp}" inputmode="decimal" value="${vIn(d.he_horas) || ""}" placeholder="0"></label>
      <div class="pm-res"><small>Sobra do mês</small><b class="num" id="pm-res-${comp}"></b></div></div>
    <div class="pm-det"><span id="pm-det-${comp}"></span><button class="acao" data-slmes="${comp}">detalhes ›</button></div>
  </div>`;
}

/** Recalcula valores, totais e gráfico da lista de meses (sem redesenhar os campos). */
function atualizarPlanoMeses() {
  const linhas = mesesPlano().map((comp) => {
    const { dados, estado } = dadosPlanoMes(comp), c = calcSalario(dados), sm = saudeMes(comp, c.liquido);
    return { comp, estado, c, sm };
  });
  const set = (id, h) => { const el = document.getElementById(id); if (el) el.innerHTML = h; };
  for (const l of linhas) {
    set(`pm-liq-${l.comp}`, brl(l.c.liquido));
    set(`pm-res-${l.comp}`, `<span class="${l.sm.resultado < 0 ? "crit" : "pos"}">${l.sm.resultado > 0 ? "+" : ""}${brl(l.sm.resultado)}</span>`);
    set(`pm-det-${l.comp}`, `fixo ${kBRL(l.c.base + l.c.cert)} · plantão ${kBRL(l.c.plantao)}${l.c.he ? ` · HE ${kBRL(l.c.he)}` : ""}${l.c.extras ? ` · +${kBRL(l.c.extras)}` : ""}${l.c.desc ? ` · −${kBRL(l.c.desc)}` : ""} · saídas ${kBRL(l.sm.saidas)}`);
    const st = document.getElementById(`pm-st-${l.comp}`); if (st) { st.textContent = l.estado; st.className = `pill ${l.estado === "salvo" ? "pago" : l.estado === "editado" ? "hoje" : "previsto"}`; }
  }
  const tl = cent(soma(linhas, (l) => l.c.liquido)), ts = cent(soma(linhas, (l) => l.sm.saidas)), te = cent(soma(linhas, (l) => l.sm.entradas));
  const neg = linhas.filter((l) => l.sm.resultado < 0);
  const pj = linhas.map((l) => ({ comp: l.comp, div: l.sm.m.div, fat: l.sm.m.fat, saidas: l.sm.saidas, renda: l.sm.entradas, rendaEst: l.estado !== "salvo" }));
  set("pm-hero", `<div class="rotulo">Salário dos próximos ${linhas.length} meses</div>
    <div class="valor num pos">${brl(tl)}</div>
    <div class="sub2">entradas ${brl(te)} · saídas ${brl(ts)} · ${te - ts >= 0 ? "sobra" : "falta"} ${brl(Math.abs(te - ts))}</div>
    ${graficoProjecao(pj)}
    ${legenda([["div", "Contas"], ["fat", "Cartões"], ["renda", "Entradas"]])}
    ${neg.length ? `<div class="aviso crit">${ic("alerta")}<span>${neg.length === 1 ? "1 mês fica" : `${neg.length} meses ficam`} no negativo: ${neg.map((l) => `${compCurta(l.comp)} (${brl(l.sm.resultado)})`).join(", ")}.</span></div>`
      : `<div class="aviso ok">${ic("ok")}<span>Todos os meses fecham no positivo com esse salário.</span></div>`}`);
  const b = $("#pm-salvar"), nSuj = Object.keys(E.salPlano || {}).length;
  if (b) { b.disabled = !nSuj; b.textContent = nSuj ? `Salvar ${nSuj} ${nSuj === 1 ? "mês alterado" : "meses alterados"}` : "Altere as horas para salvar"; }
}

function lerProgForm() {
  const p = progForm(), n = (id, def) => { const el = $(id); if (!el) return def; const v = lerNum(el.value); return isNaN(v) ? def : v; };
  p.base = n("#pg-base", p.base); p.cert_pct = n("#pg-cert", p.cert_pct); p.plantao_horas = n("#pg-plantao", p.plantao_horas);
  p.dia = Math.min(31, Math.max(1, Math.round(n("#pg-dia", p.dia)) || 5)); p.he_pct = n("#pg-hepct", p.he_pct);
  const rb = n("#pg-rbase", 0), rd = $("#pg-rdesde")?.value || "";
  p.reajuste = rb > 0 && rd ? { base: rb, desde: rd } : null;
  document.querySelectorAll("[data-pglista]").forEach((inp) => {
    const it = p[inp.dataset.pglista][+inp.dataset.i]; if (!it) return;
    if (inp.dataset.campo === "valor") { const v = lerNum(inp.value); it.valor = isNaN(v) ? 0 : v; } else it.descricao = inp.value;
  });
  return p;
}

/** Salva vários meses de uma vez; avisa antes de trocar entradas "Salário" lançadas com outro valor. */
function salvarMeses(lista, msg, antes) {
  if (!lista.length) return toast("Nada para salvar");
  const conflitos = lista.map(({ comp, dados }) => {
    const rec = recSalario(comp), salvo = (E.todas?.sal || []).find((x) => x.competencia === comp), liq = calcSalario(dados).liquido;
    return rec && salvo?.recebimento_id !== rec.id && Math.abs(valorRec(rec) - liq) > 0.009 ? { comp, rec, liq } : null;
  }).filter(Boolean);
  const go = () => executar(async () => {
    if (antes) await antes();
    for (const x of lista) await gravarSalarioMes(x.comp, x.dados, true);
    E.salPlano = {}; E.salForm = null;
  }, msg);
  if (!conflitos.length) return go();
  abrirFolha(`<h3>Trocar entradas já lançadas?</h3><p class="sub">Estes meses já têm uma entrada "Salário" com outro valor:</p>
    ${conflitos.map((x) => `<div class="kv"><span>${maiusc(mesNome(x.comp))}: ${esc(x.rec.descricao)}</span><b class="num">${brl(valorRec(x.rec))} → ${brl(x.liq)}</b></div>`).join("")}
    <button class="btn primario" id="f-ok">Salvar ${lista.length} ${lista.length === 1 ? "mês" : "meses"}</button><button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = go;
}

document.addEventListener("input", (ev) => {
  const t = ev.target;
  if (t.dataset?.pmcampo) {
    E.salPlano ||= {};
    const comp = t.dataset.comp, d = (E.salPlano[comp] ||= clone(dadosPlanoMes(comp).dados));
    const v = lerNum(t.value); d[t.dataset.pmcampo] = isNaN(v) ? 0 : v;
    return atualizarPlanoMeses();
  }
  if (t.closest?.("#pm-prog")) lerProgForm();
});
document.addEventListener("toggle", (ev) => { if (ev.target.id === "pm-prog") E.progAberta = ev.target.open; }, true);
document.addEventListener("click", (ev) => {
  const t = ev.target.closest("[data-segsal],[data-saln],[data-slmes],#pm-salvar,#pm-tudo,#pg-aplicar,[data-pgadd],[data-pgrem]");
  if (!t) return;
  if (t.dataset.segsal) { E.segSal = t.dataset.segsal; window.scrollTo(0, 0); return render(); }
  if (t.dataset.saln) { E.salN = +t.dataset.saln; return render(); }
  if (t.dataset.slmes) {
    const comp = t.dataset.slmes;
    if (E.salPlano?.[comp]) { E.salForm = { comp, salvo: false, dados: clone(E.salPlano[comp]) }; }
    E.segSal = "mes"; E.comp = comp; window.scrollTo(0, 0); return carregar();
  }
  if (t.id === "pm-salvar") return salvarMeses(Object.entries(E.salPlano || {}).map(([comp, dados]) => ({ comp, dados })), "Meses salvos ✔");
  if (t.id === "pm-tudo") return salvarMeses(mesesPlano().map((comp) => ({ comp, dados: clone(dadosPlanoMes(comp).dados) })), "Salários salvos como entradas ✔");
  if (t.id === "pg-aplicar") {
    const p = lerProgForm();
    if (!(p.base > 0)) return toast("Informe o salário");
    const prog = { ...clone(p), extras: limpaVar(p.extras), descontos: limpaVar(p.descontos) };
    const sobrescrever = $("#pg-sobrescrever").checked, salvos = new Set((E.todas?.sal || []).map((x) => x.competencia));
    const lista = mesesPlano().filter((c) => sobrescrever || !salvos.has(c)).map((comp) => ({ comp, dados: dadosDoPrograma(prog, comp) }));
    if (!lista.length) return executar(() => salvarPlano("salario_programa", prog), "Programação salva (todos os meses já estavam salvos)");
    E.progForm = null;
    return salvarMeses(lista, `Programação aplicada a ${lista.length} ${lista.length === 1 ? "mês" : "meses"} ✔`, () => salvarPlano("salario_programa", prog));
  }
  const p = lerProgForm();
  if (t.dataset.pgadd) p[t.dataset.pgadd].push({ descricao: "", valor: 0 });
  if (t.dataset.pgrem) { const [k, i] = t.dataset.pgrem.split(":"); p[k].splice(+i, 1); }
  $("#pg-extras").innerHTML = linhasVar(p.extras, "extras", "pg");
  $("#pg-descontos").innerHTML = linhasVar(p.descontos, "descontos", "pg");
  if (t.dataset.pgadd) { const ins = document.querySelectorAll(`[data-pglista="${t.dataset.pgadd}"][data-campo="descricao"]`); ins[ins.length - 1]?.focus(); }
});

/* ------------------------------------------------------------------ aba Guardado */
const TIPOS_GUARDADO = [["CAIXINHA", "Caixinha / cofrinho"], ["POUPANCA", "Poupança"], ["CDB", "CDB / RDB"], ["LCI_LCA", "LCI / LCA"], ["TESOURO", "Tesouro Direto"],
  ["FUNDO", "Fundo de investimento"], ["ACOES", "Ações / FIIs / ETFs"], ["PREVIDENCIA", "Previdência"], ["CRIPTO", "Cripto"], ["DINHEIRO", "Dinheiro guardado"], ["OUTRO", "Outro"]];
const FINALIDADES = [["reserva", "Reserva de emergência", "res"], ["investimento", "Investimento (longo prazo)", "inv"], ["objetivo", "Objetivo (viagem, carro…)", "obj"]];
function rotuloTipo(i) {
  const m = { COFRINHO: "Cofrinho", FIXED_INCOME: i.subtipo || "Renda fixa", MUTUAL_FUND: "Fundo", EQUITY: "Ações", ETF: "ETF", SECURITY: "Previdência", COE: "COE", OTHER: "Outro" };
  const t = m[i.tipo] || (TIPOS_GUARDADO.find(([k]) => k === i.tipo) || [])[1] || i.tipo || "";
  return String(t).replace(/_/g, " ").replace(/^TREASURY$/, "Tesouro");
}
/** Tudo o que está guardado: investimentos do Open Finance, poupanças conectadas e lançamentos manuais. */
function guardado() {
  return memo("guardado", () => {
    const fins = E.plan?.guardado_fin || {};
    const inv = (E.todas?.inv || []).filter((i) => i.ativo !== false && num(i.saldo) > 0).map((i) => ({ ...i, chave: `i${i.id}`, origem: i.manual ? "manual" : "of" }));
    const poup = (E.d?.contas || []).filter((c) => c.subtipo === "SAVINGS_ACCOUNT" && num(c.saldo) > 0).map((c) => ({
      chave: `c${c.id}`, id: c.id, nome: "Poupança", instituicao: c.nome, tipo: "POUPANCA", saldo: num(c.saldo), finalidade: fins[`c${c.id}`] || "reserva", origem: "conta" }));
    const cofs = cofrinhos().guardados.map((c) => ({ chave: `k:${c.nome}`, nome: nomeCofrinho(c.nome), instituicao: "Mercado Pago", tipo: "COFRINHO",
      saldo: c.saldo, finalidade: "reserva", origem: "cofrinho", cofrinho: c.nome }));
    const itens = [...inv, ...poup, ...cofs].sort((a, b) => num(b.saldo) - num(a.saldo));
    const porFin = { reserva: 0, investimento: 0, objetivo: 0 };
    for (const i of itens) porFin[i.finalidade in porFin ? i.finalidade : "reserva"] += num(i.saldo);
    for (const k in porFin) porFin[k] = cent(porFin[k]);
    const rend = itens.filter((i) => i.rendimento != null);
    return { itens, porFin, total: cent(soma(itens, (i) => i.saldo)), rendimento: rend.length ? cent(soma(rend, (i) => i.rendimento)) : null,
      resgatados: (E.todas?.inv || []).filter((i) => i.ativo === false).length,
      emConta: cent(soma((E.d?.contas || []).filter((c) => c.tipo === "CHECKING" && c.subtipo !== "SAVINGS_ACCOUNT"), (c) => c.saldo)) };
  });
}

function rGuardado(el) {
  const g = guardado(), r = reserva(), a = aporte(E.comp), nm = mesNome(E.comp);
  const ritmoRes = a.reserva > 0 && r.falta > 0 ? Math.ceil(r.falta / a.reserva) : null;
  const porInst = new Map();
  for (const i of g.itens) { const k = i.instituicao || "Sem instituição"; if (!porInst.has(k)) porInst.set(k, []); porInst.get(k).push(i); }
  const lista = [...porInst.entries()].sort((x, y) => soma(y[1], (i) => i.saldo) - soma(x[1], (i) => i.saldo)).map(([inst, its]) => `
    <div class="grupo-inst"><div class="gi-cab">${avatar({ nome: inst, instituicao: inst }, true)}<span>${esc(inst)}</span><b class="num">${brl(soma(its, (i) => i.saldo))}</b></div>
    <ul class="lista">${its.map((i) => `<li class="item" data-gdedit="${i.chave}">
      <div class="meio"><div class="tit">${esc(i.nome)}</div>
        <div class="det">${esc(rotuloTipo(i))}${i.taxa ? ` · ${esc(i.taxa)}` : ""}${i.vencimento ? ` · vence ${dataBR(i.vencimento).slice(3)}` : ""} · <span class="tag-${i.origem}">${i.origem === "manual" ? "manual" : "Open Finance"}</span></div></div>
      <div class="dir"><div class="v num">${brl(i.saldo)}</div><div class="det">${(FINALIDADES.find(([k]) => k === i.finalidade) || FINALIDADES[0])[1].split(" (")[0]}</div></div></li>`).join("")}</ul></div>`).join("");

  el.innerHTML = `
    <div class="card hero">
      <div class="rotulo">Guardado e investido</div>
      <div class="valor num pos">${brl(g.total)}</div>
      <div class="sub2">${g.itens.length} ${g.itens.length === 1 ? "aplicação" : "aplicações"}${g.rendimento != null ? ` · rendimento ${brl(g.rendimento)}` : ""}</div>
      ${g.total > 0 ? pilha([["res", g.porFin.reserva], ["inv", g.porFin.investimento], ["obj", g.porFin.objetivo]], g.total) : ""}
      ${legenda([["res", `Reserva ${brl(g.porFin.reserva)}`], ["inv", `Investimentos ${brl(g.porFin.investimento)}`], ["obj", `Objetivos ${brl(g.porFin.objetivo)}`]])}
    </div>

    <div class="card">${cab("alvo", `Quanto guardar em ${nm}`, `<b class="num cab-v pos">${a.base > 0 ? brl(a.total) : "—"}</b>`)}
      ${a.base > 0 ? `<div class="sub2">de uma sobra estimada de ${brl(a.base)} · ideal ${brl(a.ideal)} (20% da renda)</div>
        <ul class="passos-ap">${a.passos.filter((p) => p.v > 0).map((p) => `<li><span class="p-ic">${ic(p.icone)}</span>
          <div class="meio"><div class="tit">${esc(p.txt)}</div><div class="det">${esc(p.det)}</div></div><b class="num">${brl(p.v)}</b></li>`).join("")}</ul>
        <p class="mini">Base: o menor entre o resultado do mês (${brl(a.resultado)})${a.caixaFim != null ? `, o saldo previsto em conta no fim do mês (${brl(a.caixaFim)})` : ""}${a.ciclo != null ? ` e a sobra do salário depois das contas até o próximo (${brl(a.ciclo)})` : ""}.</p>`
        : a.ciclo != null && a.ciclo <= 0 && a.resultado > 0
          ? `<p class="mini">O salário cobre as contas de ${nm}, mas não as que vencem até o próximo salário (faltam ${brl(-a.ciclo)}). Segure esse valor na conta: ele paga as contas do mês seguinte.</p>`
        : a.resultado > 0 && a.caixaFim != null && a.caixaFim <= 0
          ? `<p class="mini">As contas de ${nm} cabem na renda (sobra ${brl(a.resultado)}), mas o saldo previsto em conta no fim do mês é ${brl(a.caixaFim)}. Guarde quando o dinheiro entrar e as contas estiverem pagas.</p>`
          : `<p class="mini">Sem sobra prevista em ${nm}: faltam ${brl(a.corte || 0)}. Adie compras não essenciais e evite parcelar no cartão.</p>`}
    </div>

    <div class="card">${cab("escudo", "Reserva de emergência", `<button class="acao" data-reserva>meta</button>`)}
      ${barra(r.fr, null, "pos")}
      <div class="kv"><span>Guardado para emergências</span><b class="num">${brl(r.atual)}</b></div>
      <div class="kv"><span>Meta (${r.metaPropria ? "valor próprio" : `${r.meses} meses × ${brl(r.custo)} de custo essencial`})</span><b class="num">${brl(r.meta)}</b></div>
      <div class="kv forte"><span>${r.falta > 0 ? "Falta" : "Meta atingida"}</span><b class="num ${r.falta > 0 ? "" : "pos"}">${r.falta > 0 ? brl(r.falta) : "✔"}</b></div>
      ${r.cobertura != null ? `<p class="mini">Cobre ${String((r.cobertura).toFixed(1)).replace(".", ",")} ${r.cobertura >= 1 && r.cobertura < 2 ? "mês" : "meses"} das contas essenciais${ritmoRes ? `. No ritmo sugerido (${brl(a.reserva)}/mês), completa em ${ritmoRes} ${ritmoRes === 1 ? "mês" : "meses"}` : ""}. Onde guardar: liquidez diária e baixo risco (Tesouro Selic, CDB com liquidez diária ou conta remunerada).</p>` : ""}
      <div class="chips-meta">${[3, 6, 12].map((n) => `<button data-metameses="${n}" class="${!r.metaPropria && r.meses === n ? "ativo" : ""}">${n} meses</button>`).join("")}</div>
    </div>

    <div class="card">${cab("banco", "Onde está o dinheiro")}
      ${g.itens.length ? lista : `<div class="vazio">Nada guardado ainda. Lance abaixo o que você tem em caixinhas, poupança ou investimentos.</div>`}
      <button class="btn primario" data-gdnovo>+ Adicionar valor guardado</button>
      <p class="mini">Os investimentos dos bancos conectados (Open Finance) se atualizam todo dia. O que não aparecer, lance à mão.
        ${g.resgatados ? ` ${g.resgatados} ${g.resgatados === 1 ? "aplicação já resgatada fica oculta" : "aplicações já resgatadas ficam ocultas"}.` : ""}</p>
      <div class="kv"><span>Saldo em conta corrente (dia a dia, fora do total)</span><b class="num ${g.emConta < 0 ? "crit" : ""}">${brl(g.emConta)}</b></div>
    </div>`;
}

function editarGuardado(chave) {
  const g = guardado(), it = chave ? g.itens.find((i) => i.chave === chave) : null;
  if (it?.origem === "cofrinho") return editarCofrinho(it.cofrinho);
  const manual = !it || it.origem === "manual";
  const finSel = (v) => `<label>Para que serve<select id="g-fin">${FINALIDADES.map(([k, t]) => `<option value="${k}" ${k === (v || "reserva") ? "selected" : ""}>${t}</option>`).join("")}</select></label>`;
  if (!manual) {
    abrirFolha(`<h3>${esc(it.nome)}</h3><p class="sub">${esc(it.instituicao || "")} · ${brl(it.saldo)}<br>${it.origem === "conta" ? "Poupança conectada" : "Atualizado pelo Open Finance"}: o valor vem do banco.</p>
      ${finSel(it.finalidade)}<button class="btn primario" id="f-ok">Salvar</button><button class="btn" data-fechar>Cancelar</button>`);
    $("#f-ok").onclick = () => {
      const fin = $("#g-fin").value;
      executar(() => it.origem === "conta" ? salvarPlano("guardado_fin", { ...(E.plan?.guardado_fin || {}), [it.chave]: fin })
        : sb.atualizar("investimentos", `id=eq.${it.id}`, { finalidade: fin }), "Atualizado ✔");
    };
    return;
  }
  abrirFolha(`<h3>${it ? "Editar valor guardado" : "Adicionar valor guardado"}</h3>
    <label>Nome<input id="g-nome" value="${esc(it?.nome || "")}" placeholder="Ex.: Caixinha reserva, CDB 110%"></label>
    <div class="linha2"><label>Onde está<input id="g-inst" value="${esc(it?.instituicao || "")}" placeholder="Ex.: Mercado Pago"></label>
      <label>Tipo<select id="g-tipo">${TIPOS_GUARDADO.map(([k, t]) => `<option value="${k}" ${k === (it?.tipo || "CAIXINHA") ? "selected" : ""}>${t}</option>`).join("")}</select></label></div>
    <div class="linha2"><label>Valor hoje (R$)<input id="g-saldo" inputmode="decimal" value="${it ? vIn(it.saldo) : ""}" placeholder="0,00"></label>
      <label>Rende (opcional)<input id="g-taxa" value="${esc(it?.taxa || "")}" placeholder="Ex.: 100% CDI"></label></div>
    ${finSel(it?.finalidade)}
    <button class="btn primario" id="f-ok">Salvar</button>
    ${it ? `<button class="btn perigo" id="f-del">${ic("lixo")} Excluir</button>` : ""}
    <button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = () => {
    const nome = $("#g-nome").value.trim(), saldo = lerNum($("#g-saldo").value);
    if (!nome) return toast("Dê um nome");
    if (isNaN(saldo) || saldo < 0) return toast("Valor inválido");
    const dados = { nome, instituicao: $("#g-inst").value.trim() || null, tipo: $("#g-tipo").value, saldo: cent(saldo), taxa: $("#g-taxa").value.trim() || null,
      finalidade: $("#g-fin").value, manual: true, ativo: true, atualizado_em: new Date().toISOString() };
    executar(() => it ? sb.atualizar("investimentos", `id=eq.${it.id}`, dados) : sb.inserir("investimentos", [dados]), it ? "Atualizado ✔" : "Adicionado ✔");
  };
  if (it) $("#f-del").onclick = () => executar(() => sb.excluir("investimentos", `id=eq.${it.id}`), "Excluído");
}

/* eventos das abas Salário e Guardado */
document.addEventListener("input", (ev) => { if (ev.target.closest('section[data-aba="salario"]') && ev.target.matches("input")) atualizarSalario(); });
document.addEventListener("click", (ev) => {
  const t = ev.target.closest("[data-slhoras],[data-sladd],[data-slrem],[data-slrepetir],#sl-salvar,[data-gdedit],[data-gdnovo]");
  if (!t) return;
  if (t.dataset.gdedit) return editarGuardado(t.dataset.gdedit);
  if (t.dataset.gdnovo !== undefined) return editarGuardado(null);
  if (t.id === "sl-salvar") { t.disabled = true; return salvarSalario().finally(() => { t.disabled = false; }); }
  const f = lerFormSalario();
  if (t.dataset.slhoras != null) { f.dados.plantao_horas = +t.dataset.slhoras; $("#sl-plantao").value = vIn(f.dados.plantao_horas); return atualizarSalario(); }
  if (t.dataset.sladd) { f.dados[t.dataset.sladd].push({ descricao: "", valor: 0 }); }
  if (t.dataset.slrem) { const [k, i] = t.dataset.slrem.split(":"); f.dados[k].splice(+i, 1); }
  if (t.dataset.slrepetir !== undefined) f.dados.descontos = JSON.parse(JSON.stringify(f.anterior?.descontos || []));
  $("#sl-extras").innerHTML = linhasVar(f.dados.extras, "extras");
  $("#sl-descontos").innerHTML = linhasVar(f.dados.descontos, "descontos");
  if (t.dataset.sladd) { const ins = document.querySelectorAll(`[data-sllista="${t.dataset.sladd}"][data-campo="descricao"]`); ins[ins.length - 1]?.focus(); }
  if (t.dataset.slrepetir !== undefined) t.remove();
  atualizarSalario();
});

/* ------------------------------------------------------------------ navegação e eventos */
function irPara(aba) {
  if (aba === "guardado") { E.segPlano = "guardar"; aba = "plano"; }  // o Guardado agora fica dentro do Plano
  const nova = ["resumo", "painel", "cartoes", "contas", "lancar", "plano", "salario"].includes(aba) ? aba : "resumo";
  if (nova !== E.aba && nova === "cartoes" && !E.abrirCartaoDireto) E.cartaoSel = null;
  E.abrirCartaoDireto = false;
  E.aba = nova;
  document.querySelectorAll("main > section").forEach((s) => (s.hidden = s.dataset.aba !== E.aba));
  document.querySelectorAll(".abas a").forEach((a) => a.classList.toggle("ativo", a.dataset.aba === E.aba));
  if (E.d) render();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", () => irPara(location.hash.slice(1)));

document.addEventListener("click", (ev) => {
  const t = ev.target.closest("[data-pagar],[data-receber],[data-limite],[data-editar],[data-seg],[data-seglanc],[data-fechar],#sair," +
    "[data-periodo],[data-sopend],[data-linha],[data-cartao],[data-voltar],[data-segcartao],[data-fatura]," +
    "[data-novocartao],[data-compra],[data-excluircompra],[data-editcompra],[data-editfatura]," +
    "[data-ir],[data-rolar],[data-reserva],[data-metameses],[data-lanc-receb]," +
    "[data-chatsug],[data-chatok],[data-chatnao],[data-iaajustes],[data-iaaba],[data-forasaldo],[data-cofrinho],[data-avisolimite],#ia-salvar," +
    "[data-filtrocat],[data-segplano],#pt-salvar,[data-ptparc],[data-ptcartao],[data-ptexcluir],[data-ptincluir],[data-ptfeito]");
  if (!t) return;
  if (t.dataset.chatsug) return enviarChat(t.dataset.chatsug);
  if (t.dataset.chatok) { const [i, k] = t.dataset.chatok.split(":").map(Number); t.disabled = true; return executarAcaoChat(i, k); }
  if (t.dataset.chatnao) { const [i, k] = t.dataset.chatnao.split(":").map(Number); const a = E.chat[i]?.acoes?.[k]; if (a) a.estado = "cancelado"; salvarChat(); return renderChat(); }
  if (t.dataset.iaajustes !== undefined) { ev.preventDefault(); fecharChat(); return abrirAjustes(); }
  if (t.dataset.cofrinho !== undefined) return editarCofrinho(t.dataset.cofrinho);
  if (t.dataset.avisolimite) return editarAvisoLimite(t.dataset.avisolimite);
  if (t.dataset.forasaldo) {
    const c = E.d.contas.find((x) => String(x.id) === t.dataset.forasaldo);
    if (!c) return;
    const emAjustes = !!$("#bloco-ia");
    return executar(() => sb.atualizar("contas_conectadas", `id=eq.${c.id}`, { fora_do_saldo: !c.fora_do_saldo }),
      c.fora_do_saldo ? "Conta volta para o saldo ✔" : "Conta fora do saldo ✔").then(() => { if (emAjustes) abrirAjustes(); });
  }
  if (t.dataset.iaaba) { E.iaAba = t.dataset.iaaba; return redesenharIA(); }
  if (t.id === "ia-salvar") {
    const prov = t.dataset.prov, chave = $("#ia-chave").value.trim(), modelo = $("#ia-modelo")?.value;
    const tem = prov === "claude" ? E.ia?.temClaude : E.ia?.temGemini;
    if (!chave && !tem) return toast(prov === "claude" ? "Cole a chave da Anthropic (sk-ant-…)" : "Cole a chave do Gemini");
    t.disabled = true; t.textContent = chave ? "Testando a chave…" : "Salvando…";
    const req = chave ? { acao: "chave", provedor: prov, chave, modelo } : { acao: "usar", provedor: prov, modelo };
    return chamarFuncao("assistente", req).then((j) => iaStatus().then(() => { E.iaAba = null; redesenharIA(); toast(`Assistente pronto ✔ (${j.modelo})`); }))
      .catch((e) => { t.disabled = false; t.textContent = "Salvar"; toast(e.message); });
  }
  if (t.dataset.filtrocat) { E.catsAbertas = true; E.busca = t.dataset.filtrocat; return render(); }
  if (t.dataset.segplano) { E.segPlano = t.dataset.segplano; if (E.aba !== "plano") { location.hash = "#plano"; return; } window.scrollTo(0, 0); return render(); }
  if (t.id === "pt-salvar") {
    let meta, taxa;
    try { meta = parseValor($("#pt-meta").value); taxa = parseValor($("#pt-taxa").value); } catch { return toast("Valor inválido"); }
    if (taxa < 0 || taxa > 30) return toast("Taxa entre 0 e 30% ao mês");
    return salvarPonte({ meta, taxa });
  }
  if (t.dataset.ptparc) return salvarPonte({ parcelas: +t.dataset.ptparc });
  if (t.dataset.ptcartao) {
    const ids = cartoes().filter((c) => c.disp != null && ciclosCartao(c)).map((c) => c.id), id = +t.dataset.ptcartao;
    const atual = ponteCfg().cartoes || ids, novo = atual.includes(id) ? atual.filter((x) => x !== id) : [...atual, id];
    return salvarPonte({ cartoes: novo.length === ids.length ? null : novo });
  }
  if (t.dataset.ptexcluir) return salvarPonte({ excluir: [...new Set([...(ponteCfg().excluir || []), t.dataset.ptexcluir])] }, "Essa conta não vai para o cartão");
  if (t.dataset.ptincluir) return salvarPonte({ excluir: (ponteCfg().excluir || []).filter((x) => x !== t.dataset.ptincluir) });
  if (t.dataset.ptfeito) {
    const c = cartoes().find((x) => x.id === +t.dataset.ptcard);
    return executar(() => sb.atualizar("dividas_compromissos", `id=eq.${t.dataset.ptfeito}`,
      { status: "pago", data_pagamento: hojeISO(), forma_pagamento: `cartão ${nomeCartao(c)}`.slice(0, 40) }), "Marcada como paga no cartão ✔");
  }
  if (t.dataset.rolar) return document.querySelector(t.dataset.rolar)?.scrollIntoView({ behavior: "smooth", block: "start" });
  if (t.dataset.ir) {
    ev.preventDefault();
    if (t.dataset.segalvo) E.segContas = t.dataset.segalvo;
    if (t.dataset.segsalAlvo) E.segSal = t.dataset.segsalAlvo;
    if (t.dataset.ir === "contas") E.periodo = "mes";
    if (location.hash === "#" + t.dataset.ir) return irPara(t.dataset.ir);
    location.hash = "#" + t.dataset.ir; return;
  }
  if (t.dataset.reserva !== undefined) return editarReserva();
  if (t.dataset.metameses) {
    return executar(() => salvarPlano("reserva", { meses: +t.dataset.metameses, meta: null }), `Meta de ${t.dataset.metameses} meses`);
  }
  if (t.dataset.lancReceb !== undefined) { E.segLancar = "recebimento"; return; }
  if (t.dataset.editcompra) return editarCompra(t.dataset.editcompra);
  if (t.dataset.editfatura) return editarFatura(t.dataset.editfatura);
  if (t.dataset.novocartao !== undefined) return pedirNovoCartao();
  if (t.dataset.compra) return pedirCompra(t.dataset.compra);
  if (t.dataset.excluircompra) { ev.stopPropagation(); return pedirExclusaoCompra(t.dataset.excluircompra); }
  if (t.dataset.periodo) { E.periodo = t.dataset.periodo; return render(); }
  if (t.dataset.sopend !== undefined) { E.soPend = t.checked; return render(); }
  if (t.dataset.linha) { const [tp, ...id] = t.dataset.linha.split(":"); return detalheLinha(tp, id.join(":")); }
  if (t.dataset.cartao) { E.cartaoSel = +t.dataset.cartao; E.segCartao = "faturas"; E.faturaAberta = null; E.busca = ""; window.scrollTo(0, 0); return render(); }
  if (t.dataset.voltar !== undefined) { E.cartaoSel = null; return render(); }
  if (t.dataset.segcartao) { E.segCartao = t.dataset.segcartao; return render(); }
  if (t.dataset.fatura) return abrirFatura(t.dataset.fatura === "todas" ? "todas" : +t.dataset.fatura);
  if (t.dataset.fechar !== undefined) return fecharFolha();
  if (t.id === "sair") { fecharFolha(); sb.sair(); return mostrarLogin(); }
  if (t.dataset.pagar) { const [tp, id] = t.dataset.pagar.split(":"); return pedirPagamento(tp, id); }
  if (t.dataset.receber) return pedirRecebimento(t.dataset.receber);
  if (t.dataset.limite) return pedirLimite(t.dataset.limite);
  if (t.dataset.editar) { const [tp, id] = t.dataset.editar.split(":"); return pedirEdicao(tp, id); }
  if (t.dataset.seg) { E.segContas = t.dataset.seg; return render(); }
  if (t.dataset.seglanc) { E.segLancar = t.dataset.seglanc; return render(); }
});

document.addEventListener("submit", async (ev) => {
  if (ev.target.id !== "form-lanc") return;
  ev.preventDefault();
  const btn = ev.target.querySelector("button[type=submit]");
  btn.disabled = true;
  try {
    const n = await salvarLancamento(ev.target);
    toast(n > 1 ? `${n} parcelas lançadas` : "Lançado ✔");
    E.comp = compDe(new FormData(ev.target).get("data"));
    E.segContas = E.segLancar === "divida" ? "dividas" : "recebimentos";
    location.hash = "#contas";
    await carregar();
  } catch (e) { if (e.message !== "401") toast(e.message); }
  finally { btn.disabled = false; }
});

async function sincronizarAgora(btn) {
  btn.disabled = true; btn.textContent = "Sincronizando… (até 2 min)";
  try {
    await sb.garantirToken();
    const { url, key } = sb.cfg();
    const r = await fetch(`${url}/functions/v1/sync-pluggy`, {
      method: "POST", headers: { apikey: key, Authorization: `Bearer ${sb.sessao.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ modo: "sync" }),
    });
    const j = await r.json().catch(() => ({}));
    fecharFolha();
    toast(j.status === "ok" ? "Bancos sincronizados ✔" : j.status === "parcial" ? "Sincronizado com avisos" : (j.resumo?.erro || j.erro || `Erro ${r.status}`));
  } catch (e) { if (e.message !== "401") toast(e.message); }
  await carregar();
}
document.addEventListener("click", (ev) => { const b = ev.target.closest("#sincronizar"); if (b) sincronizarAgora(b); });

document.addEventListener("input", (ev) => {
  if (ev.target.id !== "busca-lanc") return;
  E.busca = ev.target.value;
  const pos = ev.target.selectionStart;
  render();
  const b = $("#busca-lanc"); if (b) { b.focus(); b.setSelectionRange(pos, pos); }
});

$("#mes-ant").onclick = () => { E.comp = addMeses(E.comp + "-01", -1).slice(0, 7); carregar(); };
$("#mes-prox").onclick = () => { E.comp = addMeses(E.comp + "-01", 1).slice(0, 7); carregar(); };
$("#recarregar").onclick = () => carregar();
$("#ajustes").onclick = () => abrirAjustes();
$("#assistente").onclick = () => abrirChat();
$("#chat-fechar").onclick = () => fecharChat();
$("#chat-limpar").onclick = () => { if (E.chatPensando) return; E.chat = []; salvarChat(); renderChat(); };
$("#chat-form").onsubmit = (ev) => { ev.preventDefault(); const t = $("#chat-txt"); const v = t.value; t.value = ""; t.style.height = ""; enviarChat(v); };
$("#chat-txt").addEventListener("keydown", (ev) => { if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); $("#chat-form").requestSubmit(); } });
$("#chat-txt").addEventListener("input", (ev) => { const t = ev.target; t.style.height = ""; t.style.height = Math.min(120, t.scrollHeight) + "px"; });

/* ------------------------------------------------------------------ login */
function mostrarLogin(msg = "") {
  $("#app").hidden = true; $("#tela-login").hidden = false;
  const { url, key } = sb.cfg(), form = $("#form-login");
  form.url.value = url; form.key.value = key;
  $("#cfg-supabase").open = !(url && key);
  $("#erro-login").textContent = msg;
}
function mostrarApp() {
  $("#tela-login").hidden = true; $("#app").hidden = false;
  irPara(location.hash.slice(1) || "resumo");
  carregar();
}
$("#form-login").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const f = ev.target, btn = f.querySelector("button");
  btn.disabled = true; $("#erro-login").textContent = "";
  try {
    store.set("cfg", { url: f.url.value.trim(), key: f.key.value.trim() });
    await sb.login(f.email.value.trim(), f.senha.value);
    f.senha.value = "";
    mostrarApp();
  } catch (e) {
    $("#erro-login").textContent = e.message === "Failed to fetch" ? "Sem conexão com o Supabase. Confira a URL e a internet." : e.message;
  } finally { btn.disabled = false; }
});

$("#criar-acesso").addEventListener("click", async () => {
  const f = $("#form-login"), btn = $("#criar-acesso");
  if (!f.email.value || f.senha.value.length < 8) {
    $("#erro-login").textContent = "Preencha o e-mail e uma senha com pelo menos 8 caracteres.";
    return;
  }
  btn.disabled = true; $("#erro-login").textContent = "";
  try {
    store.set("cfg", { url: f.url.value.trim(), key: f.key.value.trim() });
    const entrou = await sb.cadastrar(f.email.value.trim(), f.senha.value);
    if (entrou) { f.senha.value = ""; mostrarApp(); }
    else $("#erro-login").textContent = "Acesso criado! Abra o e-mail de confirmação do Supabase, toque no link e depois volte aqui e toque em Entrar.";
  } catch (e) { $("#erro-login").textContent = e.message; }
  finally { btn.disabled = false; }
});

sb.sessao ? mostrarApp() : mostrarLogin();
