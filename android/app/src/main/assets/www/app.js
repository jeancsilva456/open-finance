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
  segCartao: "faturas",  // faturas | parcelados
  faturaAberta: null,
  txFatura: {},          // compras por fatura (carregadas sob demanda)
  todas: null,           // dívidas/faturas de todos os meses + compras parceladas
  d: null, // dados carregados
};

async function carregar() {
  const c = E.comp, hoje = hojeISO(), lim = iso(new Date(Date.now() + DIAS_VENC * 864e5));
  document.body.classList.add("carregando");
  try {
    const [receb, dividas, faturas, contas, gastos, vencD, vencF, historico, logSync] = await Promise.all([
      sb.get("recebimentos", `competencia=eq.${c}&order=data_prevista.asc.nullslast`),
      sb.get("dividas_compromissos", `competencia=eq.${c}&order=data_vencimento.asc`),
      sb.get("faturas_cartao", `competencia=eq.${c}&select=*,contas_conectadas(nome,instituicao)&order=data_vencimento.asc`),
      sb.get("contas_conectadas", `order=tipo.asc,nome.asc`),
      sb.get("transacoes_cartao", `select=categoria,valor,faturas_cartao!inner(competencia)&faturas_cartao.competencia=eq.${c}&valor=gt.0`),
      sb.get("dividas_compromissos", `status=eq.pendente&data_vencimento=gte.${hoje}&data_vencimento=lte.${lim}&order=data_vencimento.asc`),
      sb.get("faturas_cartao", `status=in.(aberta,fechada)&data_vencimento=gte.${hoje}&data_vencimento=lte.${lim}&select=*,contas_conectadas(nome,instituicao)`),
      sb.get("historico_alertas", `order=enviado_em.desc&limit=30`),
      sb.get("sync_log", `modo=eq.sync&order=id.desc&limit=1`).catch(() => []),
    ]);
    E.d = { receb, dividas, faturas, contas, gastos, vencD, vencF, historico, sync: logSync[0] || null };
    await carregarTodas();
    const syncs = contas.map((x) => x.ultima_sincronizacao).filter(Boolean).sort();
    $("#sync-info").textContent = syncs.length ? `sincronizado ${dataBR(syncs.at(-1))} ${syncs.at(-1).slice(11, 16)}` : "";
    render();
  } catch (e) {
    if (e.message !== "401") toast(e.message);
  } finally {
    document.body.classList.remove("carregando");
  }
}

async function carregarTodas() {
  const [dividas, faturas, parc] = await Promise.all([
    sb.get("dividas_compromissos", "order=data_vencimento.asc"),
    sb.get("faturas_cartao", "select=*,contas_conectadas(nome,instituicao)&order=data_vencimento.asc"),
    sb.get("transacoes_cartao", "select=id,estabelecimento,valor,parcela_atual,total_parcelas,data_compra,categoria," +
      "fatura_id,faturas_cartao!inner(conta_id,competencia)&total_parcelas=gt.1&limit=5000"),
  ]);
  E.todas = { dividas, faturas, parc };
  E.txFatura = {};
}

/* ------------------------------------------------------------------ cálculos */
function fluxo() {
  const { receb, dividas, faturas } = E.d;
  const valorReceb = (r) => (num(r.valor_recebido) !== 0 ? num(r.valor_recebido) : num(r.valor_previsto));
  const entradas = cent(receb.reduce((s, r) => s + valorReceb(r), 0));
  const recebidas = cent(receb.filter((r) => r.status === "recebido").reduce((s, r) => s + valorReceb(r), 0));
  const fat = cent(faturas.filter((f) => f.status !== "paga").reduce((s, f) => s + num(f.valor_total), 0));
  const div = cent(dividas.filter((d) => d.status !== "pago").reduce((s, d) => s + num(d.valor), 0));
  const saidas = cent(fat + div);
  return { entradas, recebidas, previstas: cent(entradas - recebidas), fat, div, saidas, saldo: cent(entradas - saidas),
    comp: entradas > 0 ? saidas / entradas : null };
}
function cartoes() {
  return E.d.contas.filter((c) => c.tipo === "CREDIT_CARD").map((c) => {
    const total = c.limite_total == null ? null : num(c.limite_total);
    const disp = c.limite_disponivel == null ? null : num(c.limite_disponivel);
    const usado = total != null && disp != null ? cent(total - disp) : null;
    return { ...c, total, disp, usado, uso: usado != null && total ? usado / total : null, nomeExib: c.nome || c.instituicao || "Cartão" };
  });
}
function vencimentos() {
  const { vencD, vencF } = E.d;
  return [
    ...vencD.map((d) => ({ tipo: "divida", id: d.id, desc: d.descricao + (d.credor ? ` · ${d.credor}` : ""), valor: num(d.valor), venc: d.data_vencimento })),
    ...vencF.map((f) => ({ tipo: "fatura", id: f.id, desc: `Fatura ${f.contas_conectadas?.nome || f.contas_conectadas?.instituicao || "cartão"}`, valor: num(f.valor_total), venc: f.data_vencimento })),
  ].sort((a, b) => a.venc.localeCompare(b.venc));
}
const saldoConta = () => {
  const cc = E.d.contas.filter((c) => c.tipo === "CHECKING" && c.saldo != null);
  return cc.length ? cent(cc.reduce((s, c) => s + num(c.saldo), 0)) : null;
};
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
  return [...g.values()].map((p) => {
    const restantes = Math.max(0, p.total_parcelas - p.parcela_atual);
    return { ...p, restantes, saldo: cent(restantes * num(p.valor)), fim: addMeses(p.comp + "-01", restantes).slice(0, 7) };
  }).filter((p) => p.restantes > 0 || p.comp >= hojeComp).sort((a, b) => b.saldo - a.saldo || b.valor - a.valor);
}

/** Parcelas que ainda vão cair em faturas que o banco ainda não informou (projeção). */
function projecoes() {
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
      tipo: "fatura", id: f.id, nome: `Fatura ${nomeCartao(f.contas_conectadas)}`, comp: f.competencia,
      venc: f.data_vencimento, valor: num(f.valor_total), status: f.status })),
    ...T.dividas.map((d) => ({
      tipo: "divida", id: d.id, nome: d.descricao + (d.total_parcelas ? ` (${d.parcela_atual}/${d.total_parcelas})` : ""),
      extra: d.credor || (d.recorrente ? "recorrente" : ""), comp: d.competencia, venc: d.data_vencimento,
      valor: num(d.valor), status: statusEfetivo(d.status, d.data_vencimento), juros: num(d.taxa_juros_mensal) })),
    ...projecoes(),
  ];
  const c = E.comp;
  const noPeriodo = (r) => (E.periodo === "mes" ? r.comp === c : E.periodo === "anteriores" ? r.comp < c : r.comp > c);
  return rows.filter(noPeriodo).filter((r) => !E.soPend || !ehPago(r.status))
    .sort((a, b) => (a.venc || "").localeCompare(b.venc || "") || b.valor - a.valor);
}

/* ------------------------------------------------------------------ telas */
function render() {
  $("#mes-titulo").textContent = compTitulo(E.comp);
  const tela = $(`section[data-aba="${E.aba}"]`);
  ({ painel: rPainel, cartoes: rCartoes, contas: rContas, lancar: rLancar, alertas: rAlertas })[E.aba](tela);
  const n = vencimentos().length;
  $("#badge").hidden = !n; $("#badge").textContent = n;
}

function barra(fr, marca, neutra = false) {
  const p = Math.max(0, Math.min(1, fr || 0)) * 100;
  const cls = neutra ? "" : fr >= 1 ? "crit" : fr >= (marca ?? 2) ? "alerta" : "";
  return `<div class="barra"><i class="${cls}" style="width:${p}%"></i>${marca ? `<span class="marca85" style="left:${marca * 100}%"></span>` : ""}</div>`;
}

function rPainel(el) {
  const f = fluxo(), cs = cartoes().filter((c) => c.total != null), venc = vencimentos();
  let aviso = "";
  if (f.saidas > f.entradas) aviso = `<div class="aviso crit"><b>Déficit de ${brl(f.saidas - f.entradas)}.</b> Priorize as dívidas com juros mais altos na aba Contas.</div>`;
  else if (f.comp != null && f.comp >= LIMIAR_ATENCAO) aviso = `<div class="aviso alerta"><b>${pct(f.comp)} da renda comprometida.</b> Evite novas compras parceladas.</div>`;
  const totLim = cs.reduce((s, c) => s + c.total, 0), totDisp = cs.reduce((s, c) => s + (c.disp || 0), 0);

  const cat = {};
  E.d.gastos.forEach((g) => { cat[g.categoria || "Outros"] = (cat[g.categoria || "Outros"] || 0) + num(g.valor); });
  const cats = Object.entries(cat).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const maxCat = cats[0]?.[1] || 1;

  el.innerHTML = `
    <div class="card destaque">
      <div class="rotulo">Saldo projetado do mês</div>
      <div class="valor num ${f.saldo < 0 ? "crit" : "pos"}">${brl(f.saldo)}</div>
      <div class="grade2">
        <div class="mini">Entradas<b class="num">${brl(f.entradas)}</b>${f.previstas > 0 ? `${brl(f.previstas)} a receber` : "tudo recebido"}</div>
        <div class="mini">Saídas pendentes<b class="num">${brl(f.saidas)}</b>dívidas ${brl(f.div)} · faturas ${brl(f.fat)}</div>
      </div>
      ${barra(f.comp ?? (f.saidas > 0 ? 1 : 0), LIMIAR_ATENCAO)}
      <div class="legenda"><span>Comprometimento ${pct(f.comp)}</span><span>limite ${pct(LIMIAR_ATENCAO)}</span></div>
      ${aviso}
    </div>
    ${cs.length ? `<a href="#cartoes" class="card" style="display:block;color:inherit;text-decoration:none">
      <h2>Cartões</h2>
      <div class="grade2"><div class="mini">Disponível<b class="num">${brl(totDisp)}</b></div>
      <div class="mini">Limite total<b class="num">${brl(totLim)}</b></div></div>
      ${barra(totLim ? (totLim - totDisp) / totLim : 0, LIMIAR_CARTAO)}
      <div class="legenda"><span>${pct(totLim ? (totLim - totDisp) / totLim : null)} usado</span><span>ver detalhes ›</span></div></a>` : ""}
    <div class="card"><h2>Próximos ${DIAS_VENC} dias</h2>${listaVenc(venc.slice(0, 4))}</div>
    ${cats.length ? `<div class="card"><h2>Gastos no cartão</h2>${cats.map(([n, v]) => `
      <div class="cat"><span>${esc(n)}</span><b class="num">${brl(v)}</b>${barra(v / maxCat, null, true)}</div>`).join("")}</div>` : ""}`;
}

function listaVenc(itens) {
  if (!itens.length) return `<div class="vazio">Nada vencendo. 👌</div>`;
  return `<ul class="lista">${itens.map((i) => {
    const d = diasAte(i.venc);
    return `<li class="item"><div class="meio"><div class="tit">${esc(i.desc)}</div>
      <div class="det">${dataBR(i.venc)} · <span class="pill ${d <= 1 ? "hoje" : ""}">${quando(d)}</span></div></div>
      <div class="dir"><div class="v num">${brl(i.valor)}</div>
      <button class="acao" data-pagar="${i.tipo}:${i.id}">Pagar</button></div></li>`;
  }).join("")}</ul>`;
}

function rCartoes(el) {
  if (E.cartaoSel != null) return rCartaoDetalhe(el);
  const cs = cartoes();
  if (!cs.length) { el.innerHTML = `<div class="card vazio">Nenhum cartão sincronizado ainda. Rode o sync do Meu Pluggy.</div>`; return; }
  el.innerHTML = cs.map((c) => {
    const fat = E.d.faturas.filter((f) => f.conta_id === c.id);
    const alto = c.uso != null && c.uso >= LIMIAR_CARTAO;
    return `<div class="card">
      <h2>${esc(c.nomeExib)}</h2>
      ${c.total == null ? `<div class="vazio">Limite não informado pelo banco.</div>` : `
      <div class="destaque"><div class="rotulo">Disponível</div><div class="valor num ${alto ? "alerta" : ""}">${brl(c.disp)}</div></div>
      ${barra(c.uso, LIMIAR_CARTAO)}
      <div class="legenda"><span>${pct(c.uso)} usado</span><span>limite ${brl(c.total)}</span></div>
      <div class="grade2" style="margin-top:12px">
        <div class="mini">Usado<b class="num">${brl(c.usado)}</b></div>
        <div class="mini">Pagamento mínimo<b class="num">${c.pagamento_minimo != null ? brl(c.pagamento_minimo) : "—"}</b></div>
      </div>
      ${alto ? `<div class="aviso alerta">Acima de ${pct(LIMIAR_CARTAO)} do limite: segure novas compras neste cartão.</div>` : ""}`}
      <ul class="lista" style="margin-top:12px">${fat.map((f) => `
        <li class="item"><div class="meio"><div class="tit">Fatura de ${compTitulo(E.comp)}</div>
        <div class="det">vence ${dataBR(f.data_vencimento)} · <span class="pill ${f.status}">${f.status}</span></div></div>
        <div class="dir"><div class="v num">${brl(f.valor_total)}</div>
        ${f.status !== "paga" ? `<button class="acao" data-pagar="fatura:${f.id}">Pagar</button>` : ""}</div></li>`).join("")}</ul>
      <div class="acoes"><button class="acao" data-cartao="${c.id}">Faturas e parcelamentos ›</button>
      <button class="acao" data-limite="${c.id}">Ajustar limite</button></div>
    </div>`;
  }).join("");
}

function rCartaoDetalhe(el) {
  const c = cartoes().find((x) => x.id === E.cartaoSel);
  if (!c) { E.cartaoSel = null; return rCartoes(el); }
  const fats = (E.todas?.faturas || []).filter((f) => f.conta_id === c.id).sort((a, b) => b.competencia.localeCompare(a.competencia));
  const parcs = parcelamentos(c.id);
  const comprometido = parcs.reduce((s, p) => s + p.saldo, 0);
  const seg = E.segCartao;
  let corpo = "";
  if (seg === "faturas") {
    corpo = fats.length ? `<ul class="lista">${fats.map((f) => {
      const aberta = E.faturaAberta === f.id, txs = E.txFatura[f.id];
      return `<li class="item fatura-item" data-fatura="${f.id}"><div class="meio"><div class="tit">${compTitulo(f.competencia)}</div>
          <div class="det">vence ${dataBR(f.data_vencimento)} · <span class="pill ${f.status}">${f.status}</span></div></div>
          <div class="dir"><div class="v num">${brl(f.valor_total)}</div><div class="det">${aberta ? "▲" : "▼"} compras</div></div></li>
        ${aberta ? `<li class="compras">${!txs ? `<div class="vazio">Carregando…</div>` : !txs.length ? `<div class="vazio">Sem compras registradas.</div>`
          : txs.map((t) => `<div class="compra"><div class="meio"><div class="tit">${esc(t.estabelecimento)}</div>
              <div class="det">${dataBR(t.data_compra)} · ${esc(t.categoria || "")}${t.total_parcelas > 1 ? ` · <span class="pill parc">${t.parcela_atual}/${t.total_parcelas}</span>` : ""}</div></div>
              <div class="v num ${num(t.valor) < 0 ? "pos" : ""}">${brl(t.valor)}</div></div>`).join("")}
          ${f.status !== "paga" ? `<button class="acao" data-pagar="fatura:${f.id}">Marcar fatura como paga</button>` : ""}</li>` : ""}`;
    }).join("")}</ul>` : `<div class="vazio">Nenhuma fatura sincronizada.</div>`;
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
  el.innerHTML = `<button class="voltar" data-voltar>‹ Cartões</button>
    <div class="card"><h2>${esc(c.nomeExib)}</h2>
      ${c.total != null ? `<div class="grade3"><div class="mini">Disponível<b class="num">${brl(c.disp)}</b></div>
        <div class="mini">Usado<b class="num">${brl(c.usado)}</b></div><div class="mini">Limite<b class="num">${brl(c.total)}</b></div></div>
        ${barra(c.uso, LIMIAR_CARTAO)}` : ""}</div>
    <div class="seg"><button data-segcartao="faturas" class="${seg === "faturas" ? "ativo" : ""}">Faturas</button>
      <button data-segcartao="parcelados" class="${seg === "parcelados" ? "ativo" : ""}">Parcelados (${parcs.filter((p) => p.restantes > 0).length})</button></div>
    <div class="card">${corpo}</div>`;
}

async function abrirFatura(id) {
  E.faturaAberta = E.faturaAberta === id ? null : id;
  render();
  if (E.faturaAberta && !E.txFatura[id]) {
    try { E.txFatura[id] = await sb.get("transacoes_cartao", `fatura_id=eq.${id}&order=data_compra.desc&limit=1000`); }
    catch (e) { E.txFatura[id] = []; if (e.message !== "401") toast(e.message); }
    render();
  }
}

function detalheLinha(tipo, id) {
  if (tipo === "projecao") {
    const r = linhasDividas().find((x) => x.tipo === "projecao" && x.id === id) || projecoes().find((x) => x.id === id);
    if (!r) return;
    abrirFolha(`<h3>${esc(r.nome)}</h3><p class="sub">${compTitulo(r.comp)} · estimado ${brl(r.valor)}</p>
      <ul class="lista">${r.itens.map((p) => `<li class="item"><div class="meio"><div class="tit">${esc(p.estabelecimento)}</div>
      <div class="det">parcela ${p.parcela_atual + difMeses(p.comp, r.comp)} de ${p.total_parcelas}</div></div>
      <div class="dir"><div class="v num">${brl(p.valor)}</div></div></li>`).join("")}</ul>
      <button class="btn" data-fechar>Fechar</button>`);
    return;
  }
  if (tipo === "fatura") {
    const f = (E.todas?.faturas || []).find((x) => String(x.id) === String(id));
    if (f && f.status !== "paga") return pedirPagamento("fatura", id);
    if (f) { E.cartaoSel = f.conta_id; E.segCartao = "faturas"; location.hash = "#cartoes"; abrirFatura(f.id); }
    return;
  }
  const d = (E.todas?.dividas || []).find((x) => String(x.id) === String(id));
  if (!d) return;
  if (!ehPago(d.status)) return pedirPagamento("divida", id);
  pedirEdicao("divida", id);
}

function rContas(el) {
  const seg = E.segContas;
  const cab = `<div class="seg"><button data-seg="dividas" class="${seg === "dividas" ? "ativo" : ""}">Dívidas</button>
    <button data-seg="recebimentos" class="${seg === "recebimentos" ? "ativo" : ""}">Recebimentos</button></div>`;
  if (seg === "dividas") { el.innerHTML = cab + htmlDividas(); return; }
  const rs = E.d.receb;
  const falta = rs.filter((r) => r.status !== "recebido").reduce((s, r) => s + num(r.valor_previsto), 0);
  el.innerHTML = cab + `<div class="card"><h2>A receber em ${compTitulo(E.comp)}: ${brl(falta)}</h2>${rs.length ? `<ul class="lista">${rs.map((r) => `
    <li class="item"><div class="meio" data-editar="recebimento:${r.id}"><div class="tit">${esc(r.descricao)}</div>
    <div class="det">${dataBR(r.data_efetiva || r.data_prevista)} · ${esc(r.categoria || "")} · <span class="pill ${r.status}">${r.status}</span>${r.origem === "pluggy" ? " · banco" : ""}</div></div>
    <div class="dir"><div class="v num">${brl(r.status === "recebido" && num(r.valor_recebido) ? r.valor_recebido : r.valor_previsto)}</div>
    ${r.status !== "recebido" ? `<button class="acao" data-receber="${r.id}">Recebi</button>` : ""}</div></li>`).join("")}</ul>`
    : `<div class="vazio">Nenhum recebimento neste mês.</div>`}</div>`;
}

function htmlDividas() {
  const linhas = linhasDividas();
  const total = linhas.reduce((s, r) => s + r.valor, 0);
  const pago = linhas.filter((r) => ehPago(r.status)).reduce((s, r) => s + r.valor, 0);
  const proj = linhas.filter((r) => r.tipo === "projecao").reduce((s, r) => s + r.valor, 0);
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
      ${proj > 0 ? `<p class="mini" style="margin:10px 0 0">Inclui ${brl(proj)} de parcelas futuras estimadas dos cartões.</p>` : ""}
    </div>`;
  if (!linhas.length) return html + `<div class="card vazio">Nada neste período.</div>`;
  const grupos = new Map();
  for (const r of linhas) { if (!grupos.has(r.comp)) grupos.set(r.comp, []); grupos.get(r.comp).push(r); }
  const ordem = [...grupos.keys()].sort((a, b) => (E.periodo === "anteriores" ? b.localeCompare(a) : a.localeCompare(b)));
  html += `<div class="card tabela">
    <div class="tab-cab"><span>Dívida</span><span>Venc.</span><span>Valor</span></div>`;
  for (const comp of ordem) {
    const rs = grupos.get(comp);
    const sub = rs.reduce((s, r) => s + r.valor, 0), subPend = rs.filter((r) => !ehPago(r.status)).reduce((s, r) => s + r.valor, 0);
    if (E.periodo !== "mes") {
      html += `<div class="tab-grupo"><span>${compTitulo(comp)}</span><span class="num">${brl(sub)}${subPend !== sub ? ` · pend. ${brl(subPend)}` : ""}</span></div>`;
    }
    html += rs.map((r) => `
      <div class="tab-linha ${ehPago(r.status) ? "paga" : ""}" data-linha="${r.tipo}:${r.id}">
        <div class="nome"><div class="tit">${esc(r.nome)}</div>
          <div class="det">${r.tipo === "projecao" ? `<span class="pill">estimado</span>` : `<span class="pill ${r.status}">${r.status}</span>`}${r.extra ? ` ${esc(r.extra)}` : ""}${r.juros ? ` · <b class="${r.juros >= 5 ? "crit" : ""}">${r.juros.toFixed(2).replace(".", ",")}% a.m.</b>` : ""}</div></div>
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
      <label>Descrição<input name="descricao" required placeholder="${seg === "divida" ? "Ex.: Aluguel" : "Ex.: Salário"}"></label>
      <div class="linha2"><label>Valor (R$)<input name="valor" inputmode="decimal" required placeholder="0,00"></label>
      <label>${seg === "divida" ? "Vencimento" : "Data prevista"}<input name="data" type="date" value="${hoje}" required></label></div>
      ${seg === "divida" ? `
        <div class="linha2"><label>Credor<input name="credor"></label><label>Categoria<input name="categoria" placeholder="Moradia, Empréstimo..."></label></div>
        <div class="linha2"><label>Juros % ao mês<input name="juros" inputmode="decimal" placeholder="0"></label>
        <label>Forma de pagamento<select name="forma"><option value="">—</option><option>boleto</option><option>débito automático</option><option>pix</option><option>cartão</option></select></label></div>
        <div class="linha2"><label>Parcela atual<input name="parcela" type="number" min="1" placeholder="—"></label>
        <label>Total de parcelas<input name="parcelas" type="number" min="1" placeholder="—"></label></div>
        <label class="check"><input type="checkbox" name="recorrente"> Conta fixa todo mês</label>`
      : `<label>Categoria<input name="categoria" value="Salário"></label>
        <label class="check"><input type="checkbox" name="recorrente"> Repete todo mês</label>
        <label class="check"><input type="checkbox" name="recebido"> Já recebi</label>`}
      <button class="btn primario" type="submit">Salvar</button>
    </form>`;
}

function rAlertas(el) {
  const venc = vencimentos(), saldo = saldoConta(), total = venc.reduce((s, i) => s + i.valor, 0);
  const atras = E.d.dividas.filter((d) => statusEfetivo(d.status, d.data_vencimento) === "atrasado");
  const nomes = { DEFICIT: "🚨 Déficit", LIMITE_85: "⚠️ Comprometimento alto", VENCIMENTO_PROXIMO: "📅 Vencimento" };
  const s = E.d.sync;
  const stTxt = !s ? "Nenhuma sincronização ainda." : s.status === "rodando" ? "Sincronizando agora…"
    : `${s.status === "ok" ? "✔ Concluída" : s.status === "parcial" ? "⚠ Concluída com avisos" : "✖ Falhou"} em ${dataBR(s.finalizado_em || s.iniciado_em)} ${new Date(s.finalizado_em || s.iniciado_em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
  const avisos = s?.resumo?.erro ? [s.resumo.erro] : (s?.resumo?.avisos || []);
  el.innerHTML = `
    <div class="card"><h2>Bancos (Open Finance)</h2>
      <div class="det">${esc(stTxt)}${s?.resumo?.contas ? ` · ${s.resumo.contas} contas, ${s.resumo.transacoes_cartao} transações` : ""}</div>
      ${avisos.length ? `<div class="aviso ${s.status === "erro" ? "crit" : "alerta"}">${avisos.slice(0, 4).map(esc).join("<br>")}</div>` : ""}
      <button class="btn primario" id="sincronizar">Sincronizar bancos agora</button>
      <p class="mini" style="margin:8px 0 0">Automático todo dia às 07h55.</p>
    </div>
    <div class="card"><h2>Vencendo em até ${DIAS_VENC} dias</h2>
      ${venc.length ? `<div class="grade2" style="margin-bottom:8px"><div class="mini">Total<b class="num">${brl(total)}</b></div>
      <div class="mini">Saldo em conta<b class="num ${saldo != null && saldo < total ? "crit" : ""}">${saldo != null ? brl(saldo) : "—"}</b></div></div>` : ""}
      ${listaVenc(venc)}</div>
    ${atras.length ? `<div class="card"><h2 class="crit">Em atraso</h2><ul class="lista">${atras.map((d) => `
      <li class="item"><div class="meio"><div class="tit">${esc(d.descricao)}</div><div class="det">venceu ${dataBR(d.data_vencimento)}</div></div>
      <div class="dir"><div class="v num">${brl(d.valor)}</div><button class="acao" data-pagar="divida:${d.id}">Pagar</button></div></li>`).join("")}</ul></div>` : ""}
    <div class="card"><h2>Alertas enviados</h2>${E.d.historico.length ? `<ul class="lista">${E.d.historico.map((h) => `
      <li class="item"><div class="meio"><div class="tit">${nomes[h.tipo_alerta] || h.tipo_alerta}</div>
      <div class="det">${dataBR(h.enviado_em)} ${String(h.enviado_em).slice(11, 16)} · ${esc(h.canais || "")}</div></div>
      <div class="dir det">${esc(h.competencia)}</div></li>`).join("")}</ul>` : `<div class="vazio">Nenhum alerta enviado ainda.</div>`}
    </div>
    <button class="btn perigo" id="sair">Sair (${esc(sb.sessao?.email || "")})</button>`;
}

/* ------------------------------------------------------------------ ações */
function abrirFolha(html) { $("#folha-conteudo").innerHTML = html; $("#folha").hidden = false; }
function fecharFolha() { $("#folha").hidden = true; }
let toastT;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2600); }

async function executar(fn, ok) {
  try { await fn(); fecharFolha(); if (ok) toast(ok); await carregar(); }
  catch (e) { if (e.message !== "401") toast(e.message); }
}

function pedirPagamento(tipo, id) {
  const T = E.todas || { faturas: [], dividas: [] };
  const lista = tipo === "fatura" ? [...E.d.faturas, ...E.d.vencF, ...T.faturas] : [...E.d.dividas, ...E.d.vencD, ...T.dividas];
  const it = lista.find((x) => String(x.id) === String(id)) || {};
  const nome = tipo === "fatura" ? "a fatura" : `"${esc(it.descricao || "")}"`;
  abrirFolha(`<h3>Marcar ${nome} como paga?</h3><p class="sub">${brl(tipo === "fatura" ? it.valor_total : it.valor)}</p>
    ${tipo === "divida" ? `<label>Data do pagamento<input type="date" id="f-data" value="${hojeISO()}"></label>` : ""}
    <button class="btn primario" id="f-ok">Confirmar pagamento</button><button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = () => executar(() => tipo === "fatura"
    ? sb.atualizar("faturas_cartao", `id=eq.${id}`, { status: "paga" })
    : sb.atualizar("dividas_compromissos", `id=eq.${id}`, { status: "pago", data_pagamento: $("#f-data").value }), "Pago ✔");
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

function pedirLimite(id) {
  const c = cartoes().find((x) => String(x.id) === String(id));
  const v = (n) => (n == null ? "" : String(n.toFixed(2)).replace(".", ","));
  abrirFolha(`<h3>Limite — ${esc(c.nomeExib)}</h3><p class="sub">O próximo sync substitui se o banco informar o limite.</p>
    <div class="linha2"><label>Limite total<input id="f-total" inputmode="decimal" value="${v(c.total)}"></label>
    <label>Disponível<input id="f-disp" inputmode="decimal" value="${v(c.disp)}"></label></div>
    <button class="btn primario" id="f-ok">Salvar</button><button class="btn" data-fechar>Cancelar</button>`);
  $("#f-ok").onclick = () => executar(() => sb.atualizar("contas_conectadas", `id=eq.${id}`,
    { limite_total: parseValor($("#f-total").value), limite_disponivel: parseValor($("#f-disp").value) }), "Limite salvo");
}

function pedirEdicao(tipo, id) {
  const tabela = tipo === "divida" ? "dividas_compromissos" : "recebimentos";
  const x = (tipo === "divida" ? [...E.d.dividas, ...(E.todas?.dividas || [])] : E.d.receb).find((y) => String(y.id) === String(id));
  const campoValor = tipo === "divida" ? "valor" : "valor_previsto", campoData = tipo === "divida" ? "data_vencimento" : "data_prevista";
  abrirFolha(`<h3>Editar</h3>
    <label>Descrição<input id="e-desc" value="${esc(x.descricao)}"></label>
    <div class="linha2"><label>Valor<input id="e-valor" inputmode="decimal" value="${String(num(x[campoValor]).toFixed(2)).replace(".", ",")}"></label>
    <label>Data<input type="date" id="e-data" value="${(x[campoData] || "").slice(0, 10)}"></label></div>
    ${x.status === "pago" || x.status === "recebido" ? `<button class="btn" id="e-reabrir">Desfazer baixa</button>` : ""}
    <button class="btn primario" id="f-ok">Salvar</button>
    <button class="btn perigo" id="e-excluir">Excluir lançamento</button>`);
  $("#f-ok").onclick = () => executar(() => {
    const data = $("#e-data").value;
    return sb.atualizar(tabela, `id=eq.${id}`, { descricao: $("#e-desc").value, [campoValor]: parseValor($("#e-valor").value), [campoData]: data, competencia: compDe(data) });
  }, "Salvo");
  const reabrir = $("#e-reabrir");
  if (reabrir) reabrir.onclick = () => executar(() => sb.atualizar(tabela, `id=eq.${id}`, tipo === "divida"
    ? { status: "pendente", data_pagamento: null } : { status: "previsto", valor_recebido: 0, data_efetiva: null }), "Baixa desfeita");
  $("#e-excluir").onclick = () => {
    abrirFolha(`<h3>Excluir "${esc(x.descricao)}"?</h3><p class="sub">Esta ação não pode ser desfeita.</p>
      <button class="btn perigo" id="f-ok">Excluir</button><button class="btn" data-fechar>Cancelar</button>`);
    $("#f-ok").onclick = () => executar(() => sb.excluir(tabela, `id=eq.${id}`), "Excluído");
  };
}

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
  const linhas = [];
  for (let p = total ? inicio : 1, i = 0; p <= (total || 1); p++, i++) {
    const venc = addMeses(data, i);
    linhas.push({
      competencia: compDe(venc), descricao: f.get("descricao").trim(), categoria: f.get("categoria") || "Dívidas",
      credor: f.get("credor") || null, valor, data_vencimento: venc, parcela_atual: total ? p : null, total_parcelas: total,
      taxa_juros_mensal: juros, forma_pagamento: f.get("forma") || null, status: "pendente",
      recorrente: !total && f.get("recorrente") === "on", grupo_id: grupo,
    });
  }
  await sb.inserir("dividas_compromissos", linhas);
  return linhas.length;
}

/* ------------------------------------------------------------------ navegação e eventos */
function irPara(aba) {
  const nova = ["painel", "cartoes", "contas", "lancar", "alertas"].includes(aba) ? aba : "painel";
  if (nova !== E.aba && nova === "cartoes" && E.aba !== "contas") E.cartaoSel = null;
  E.aba = nova;
  document.querySelectorAll("main > section").forEach((s) => (s.hidden = s.dataset.aba !== E.aba));
  document.querySelectorAll(".abas a").forEach((a) => a.classList.toggle("ativo", a.dataset.aba === E.aba));
  if (E.d) render();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", () => irPara(location.hash.slice(1)));

document.addEventListener("click", (ev) => {
  const t = ev.target.closest("[data-pagar],[data-receber],[data-limite],[data-editar],[data-seg],[data-seglanc],[data-fechar],#sair," +
    "[data-periodo],[data-sopend],[data-linha],[data-cartao],[data-voltar],[data-segcartao],[data-fatura]");
  if (!t) return;
  if (t.dataset.periodo) { E.periodo = t.dataset.periodo; return render(); }
  if (t.dataset.sopend !== undefined) { E.soPend = t.checked; return render(); }
  if (t.dataset.linha) { const [tp, ...id] = t.dataset.linha.split(":"); return detalheLinha(tp, id.join(":")); }
  if (t.dataset.cartao) { E.cartaoSel = +t.dataset.cartao; E.segCartao = "faturas"; E.faturaAberta = null; window.scrollTo(0, 0); return render(); }
  if (t.dataset.voltar !== undefined) { E.cartaoSel = null; return render(); }
  if (t.dataset.segcartao) { E.segCartao = t.dataset.segcartao; return render(); }
  if (t.dataset.fatura) return abrirFatura(+t.dataset.fatura);
  if (t.dataset.fechar !== undefined) return fecharFolha();
  if (t.id === "sair") { sb.sair(); return mostrarLogin(); }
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
    toast(j.status === "ok" ? "Bancos sincronizados ✔" : j.status === "parcial" ? "Sincronizado com avisos" : (j.resumo?.erro || j.erro || `Erro ${r.status}`));
  } catch (e) { if (e.message !== "401") toast(e.message); }
  await carregar();
}
document.addEventListener("click", (ev) => { const b = ev.target.closest("#sincronizar"); if (b) sincronizarAgora(b); });

$("#mes-ant").onclick = () => { E.comp = addMeses(E.comp + "-01", -1).slice(0, 7); carregar(); };
$("#mes-prox").onclick = () => { E.comp = addMeses(E.comp + "-01", 1).slice(0, 7); carregar(); };
$("#recarregar").onclick = () => carregar();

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
  irPara(location.hash.slice(1) || "painel");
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
