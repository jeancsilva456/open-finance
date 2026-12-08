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
    const [receb, dividas, faturas, contas, gastos, vencD, vencF, logSync] = await Promise.all([
      sb.get("recebimentos", `competencia=eq.${c}&order=data_prevista.asc.nullslast`),
      sb.get("dividas_compromissos", `competencia=eq.${c}&order=data_vencimento.asc`),
      sb.get("faturas_cartao", `competencia=eq.${c}&select=*,contas_conectadas(nome,instituicao)&order=data_vencimento.asc`),
      sb.get("contas_conectadas", `order=tipo.asc,nome.asc`),
      sb.get("transacoes_cartao", `select=categoria,valor,faturas_cartao!inner(competencia)&faturas_cartao.competencia=eq.${c}&valor=gt.0`),
      sb.get("dividas_compromissos", `status=eq.pendente&data_vencimento=gte.${hoje}&data_vencimento=lte.${lim}&order=data_vencimento.asc`),
      sb.get("faturas_cartao", `status=in.(aberta,fechada)&data_vencimento=gte.${hoje}&data_vencimento=lte.${lim}&select=*,contas_conectadas(nome,instituicao)`),
      sb.get("sync_log", `modo=eq.sync&order=id.desc&limit=1`).catch(() => []),
    ]);
    E.d = { receb, dividas, faturas, contas, gastos, vencD, vencF, sync: logSync[0] || null };
    await carregarTodas();
    const syncs = contas.map((x) => x.ultima_sincronizacao).filter(Boolean).sort();
    $("#sync-info").textContent = syncs.length ? `sincronizado ${dataBR(syncs.at(-1))} ${syncs.at(-1).slice(11, 16)}` : "";
    render();
    window.verPagamentoPendente();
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
  const chipSel = tela.querySelector("#chips-faturas .ativo");
  if (chipSel) chipSel.scrollIntoView({ block: "nearest", inline: "center" });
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
      <button class="acao" data-linha="${i.tipo}:${i.id}">Pagar</button></div></li>`;
  }).join("")}</ul>`;
}

function rCartoes(el) {
  if (E.cartaoSel != null) return rCartaoDetalhe(el);
  const cs = cartoes();
  const novo = `<button class="btn" data-novocartao>+ Adicionar cartão manual</button>
    <p class="mini" style="text-align:center">Para cartões que não estão conectados pela Pluggy.</p>`;
  if (!cs.length) { el.innerHTML = `<div class="card vazio">Nenhum cartão ainda.</div>` + novo; return; }
  el.innerHTML = cs.map((c) => {
    const fat = E.d.faturas.filter((f) => f.conta_id === c.id);
    const alto = c.uso != null && c.uso >= LIMIAR_CARTAO;
    return `<div class="card cartao-click" data-cartao="${c.id}">
      <h2>${esc(c.nomeExib)}${c.manual ? ` <span class="pill">manual</span>` : ""} <span class="abrir">ver lançamentos ›</span></h2>
      ${c.total == null ? `<div class="vazio">Limite não informado${c.manual ? "" : " pelo banco"}.</div>` : `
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
        ${f.status !== "paga" ? `<button class="acao" data-linha="fatura:${f.id}">Pagar</button>` : ""}</div></li>`).join("")}</ul>
      <div class="acoes"><button class="acao" data-cartao="${c.id}">Lançamentos e parcelas ›</button>
      <button class="acao" data-compra="${c.id}">+ Lançar compra</button>
      <button class="acao" data-limite="${c.id}">Ajustar cartão</button></div>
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
    <div class="card"><h2>${esc(c.nomeExib)}</h2>
      ${c.total != null ? `<div class="grade3"><div class="mini">Disponível<b class="num">${brl(c.disp)}</b></div>
        <div class="mini">Usado<b class="num">${brl(c.usado)}</b></div><div class="mini">Limite<b class="num">${brl(c.total)}</b></div></div>
        ${barra(c.uso, LIMIAR_CARTAO)}` : ""}</div>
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
  const topCats = Object.entries(cats).sort((a, b) => b[1] - a[1]).slice(0, 4);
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
    ${topCats.length ? `<div class="cats-mini">${topCats.map(([n, v]) => `<span>${esc(n)} <b class="num">${brl(v)}</b></span>`).join("")}</div>` : ""}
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

async function abrirFatura(id) {
  E.faturaAberta = id;
  render();
  return;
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
        <label>Chave Pix (opcional)<input name="chave" placeholder="e-mail, CPF, CNPJ, celular ou aleatória" autocapitalize="off"></label>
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
    <div class="card"><h2>Notificações</h2>
      <p class="mini" style="margin:0">Pushover às 10h e 16h com o resumo do dia. No dia do vencimento, um aviso por conta a cada 2h
      (08h às 22h), com o botão <strong>Pagar no Mercado Pago</strong>, até você marcar como paga.</p></div>
    ${atras.length ? `<div class="card"><h2 class="crit">Em atraso</h2><ul class="lista">${atras.map((d) => `
      <li class="item"><div class="meio"><div class="tit">${esc(d.descricao)}</div><div class="det">venceu ${dataBR(d.data_vencimento)}</div></div>
      <div class="dir"><div class="v num">${brl(d.valor)}</div><button class="acao" data-linha="divida:${d.id}">Pagar</button></div></li>`).join("")}</ul></div>` : ""}
    <button class="btn perigo" id="sair">Sair (${esc(sb.sessao?.email || "")})</button>`;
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

const v2 = (n) => (n == null ? "" : String(num(n).toFixed(2)).replace(".", ","));

/** Dia de fechamento/vencimento do cartão: informado > fatura mais recente > padrão. */
function diasCartao(c) {
  const ult = (E.todas?.faturas || []).filter((f) => f.conta_id === c.id && f.data_vencimento)
    .sort((a, b) => b.data_vencimento.localeCompare(a.data_vencimento))[0];
  const venc = c.dia_vencimento || (ult ? +ult.data_vencimento.slice(8, 10) : 10);
  const fech = c.dia_fechamento || (((venc - 8 + 31) % 31) + 1);
  return { venc, fech, estimado: !c.dia_vencimento || !c.dia_fechamento };
}
function naData(iso, d) {
  const ult = new Date(+iso.slice(0, 4), +iso.slice(5, 7), 0).getDate();
  return `${iso.slice(0, 7)}-${String(Math.min(d, ult)).padStart(2, "0")}`;
}
/** Fechamento e vencimento da fatura em que cai uma compra feita em dataISO. */
function faturaDaData(dataISO, dias) {
  let fech = naData(dataISO, dias.fech);
  if (dataISO > fech) fech = naData(addMeses(dataISO.slice(0, 8) + "01", 1), dias.fech);
  const mesVenc = dias.venc > dias.fech ? fech : addMeses(fech.slice(0, 8) + "01", 1);
  return { fech, venc: naData(mesVenc, dias.venc) };
}

function formCartao(c) {
  const d = c ? diasCartao(c) : { venc: "", fech: "" };
  return `
    <label>Nome do cartão<input id="c-nome" value="${esc(c?.nomeExib || "")}" ${c && !c.manual ? "disabled" : ""} placeholder="Ex.: Nubank, Inter, Bradesco Elo"></label>
    <div class="linha2"><label>Limite total<input id="c-total" inputmode="decimal" value="${v2(c?.total)}" placeholder="0,00"></label>
    <label>Disponível${c?.manual || !c ? " (opcional)" : ""}<input id="c-disp" inputmode="decimal" value="${c?.manual ? v2(c.limite_disponivel) : v2(c?.disp)}" placeholder="${c?.manual || !c ? "calcula sozinho" : "0,00"}"></label></div>
    <div class="linha2"><label>Dia do fechamento<input id="c-fech" type="number" min="1" max="31" value="${c?.dia_fechamento ?? ""}" placeholder="${d.fech}"></label>
    <label>Dia do vencimento<input id="c-venc" type="number" min="1" max="31" value="${c?.dia_vencimento ?? ""}" placeholder="${d.venc}"></label></div>`;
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
  const d = diasCartao(c);
  abrirFolha(`<h3>Lançar compra — ${esc(c.nomeExib)}</h3>
    <p class="sub">Fecha dia ${d.fech}, vence dia ${d.venc}${d.estimado ? " (estimado — ajuste em \"Ajustar cartão\")" : ""}.</p>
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
      const f = faturaDaData($("#p-data").value || hojeISO(), d);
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
  const dias = diasCartao(c), base = faturaDaData(data, dias), hoje = hojeISO(), grupo = uuid();
  const existentes = new Map((E.todas?.faturas || []).filter((f) => f.conta_id === c.id).map((f) => [f.competencia, f.id]));
  const linhas = [];
  for (let i = 0; i < n; i++) {
    const venc = naData(addMeses(base.venc.slice(0, 8) + "01", i), dias.venc);
    const fech = naData(addMeses(base.fech.slice(0, 8) + "01", i), dias.fech);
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
    { status: "pendente", data_pagamento: null }), "Pagamento desfeito");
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

/* ------------------------------------------------------------------ navegação e eventos */
function irPara(aba) {
  const nova = ["painel", "cartoes", "contas", "lancar", "alertas"].includes(aba) ? aba : "painel";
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
    "[data-novocartao],[data-compra],[data-excluircompra],[data-editcompra],[data-editfatura]");
  if (!t) return;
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
