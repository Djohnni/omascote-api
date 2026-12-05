"use strict";

const DAY = 86400000;
const INACTIVITY = 30 * 60 * 1000;
const formatDay = new Intl.DateTimeFormat("sv-SE", {
  timeZone:"America/Sao_Paulo", year:"numeric", month:"2-digit", day:"2-digit"
});
const period = value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const time = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === value ? time : NaN;
};
const tag = value => typeof value === "string" && /^[\p{L}\p{N} _+.-]{1,96}$/u.test(value) ? value : "";
const key = value => typeof value === "string" && /^[a-zA-Z0-9_/-]{1,72}$/.test(value) ? value : "";
const id = value => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
const chatSteps = [
  "chat_pronto","chat_erro","chat_tentou_reabrir","formato","mensagem","exemplo_video","campo","anexo","opcional",
  "envio_tentado","pedido_erro","login_tentado","login_confirmado","login_erro","login_fechado","pix_copiado",
  "saldo_aberto","pacote_escolhido","pedidos_abertos","historico_aberto","whatsapp_aberto","arte_exibida"
];
const steps = new Set([
  "chegada","vitrine","rolagem","primeira_acao","oferta","ajuda","login_aberto","google_iniciado","google_credencial",
  "google_confirmado","bonus_disponivel","catalogo_guiado","navegador_saida","navegador_chegada","link_copiado",
  "produto","galeria","versao","modelo","formulario","validacao","pedido_aceito","bonus_usado","pix_aberto",
  "pix_confirmado","download","saida_observada", ...chatSteps
]);
const actions = new Set([
  "primeira_acao","oferta","ajuda","google_iniciado","navegador_saida","link_copiado","produto","modelo","pedido_aceito",
  "mensagem","campo","anexo","envio_tentado","formato","exemplo_video","saldo_aberto","pedidos_abertos","whatsapp_aberto"
]);
const transitions = [
  ["chegada","vitrine"],["vitrine","primeira_acao"],["oferta","login_aberto"],["ajuda","login_aberto"],
  ["navegador_saida","navegador_chegada"],["login_aberto","google_iniciado"],
  ["google_iniciado","google_confirmado"],["google_confirmado","bonus_disponivel"],
  ["catalogo_guiado","produto"],["produto","galeria"],["galeria","modelo"],["modelo","formulario"],
  ["formulario","pedido_aceito"],["pedido_aceito","bonus_usado"],["pedido_aceito","pix_aberto"],
  ["pix_aberto","pix_confirmado"],["pedido_aceito","download"]
];
const chatTransitions = [
  ["chegada","chat_pronto"],["chat_pronto","primeira_acao"],["galeria","produto"],
  ["produto","formulario"],["formulario","envio_tentado"],["envio_tentado","pedido_aceito"],
  ["login_aberto","login_confirmado"],["pix_aberto","pix_confirmado"],["pedido_aceito","arte_pronta"],
  ["arte_pronta","arte_exibida"],["arte_exibida","download"]
];
const chatFunnel = ["chegada","chat_pronto","primeira_acao","produto","formulario","envio_tentado","pedido_aceito","arte_pronta","download"];
const chatDetails = new Set([...chatSteps,"produto","galeria","versao","modelo","oferta","ajuda","validacao","login_aberto","pix_aberto"]);
const format = value => ["image","imagem"].includes(value) ? "image" :
  ["image_video","video"].includes(value) ? "image_video" : "";
const surfaces = ["chat","vitrine","historico"];
const selectValue = (values, value) => values.includes(value) ? value : "";

function normalize(row) {
  const payload = row?.payload || {};
  const name = typeof row?.evento === "string" && row.evento.startsWith("campanha_") ? row.evento.slice(9) : "";
  if (!steps.has(name) || name === "pix_confirmado" || !id(row.sessao) || !id(payload.evento_id)) return null;
  const received = Date.parse(row.data);
  if (!Number.isFinite(received)) return null;
  const observed = payload.ocorrido_em_ms;
  const at = Number.isInteger(observed) && Math.abs(received - observed) <= 5 * 60 * 1000 ? observed : received;
  return {
    name, at, visit:row.sessao, event:payload.evento_id, stage:payload.marca_etapa === 1,
    product:key(payload.produto), formStep:key(payload.etapa_formulario),
    format:format(payload.formato), target:key(payload.alvo), version:key(payload.versao),
    surface:selectValue(surfaces,payload.superficie) || "historico",
    orderRef:name === "pedido_aceito" && (payload.superficie === "chat" || payload.tipo_pedido === "pix_pendente") &&
      typeof payload.pedido_ref === "string" && /^[a-zA-Z0-9_-]{1,120}$/.test(payload.pedido_ref) ? payload.pedido_ref : "",
    source:tag(payload.utm_source), medium:tag(payload.utm_medium),
    campaign:tag(payload.utm_campaign), creative:tag(payload.utm_content),
    browser:payload.ambiente_navegacao === "interno" ? "interno" : "externo"
  };
}

function cleanFilter(value, clean = tag) {
  if (value === undefined || value === "") return "";
  const cleanValue = clean(value);
  if (!cleanValue) throw new RangeError("Filtro de campanha inválido.");
  return cleanValue;
}

async function campaignReport(readDay, query, now = Date.now(), readOrder = async () => null) {
  const start = period(query.inicio), end = period(query.fim);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start >= 31 * DAY) {
    throw new RangeError("Selecione um período de até 31 dias.");
  }
  const filters = {
    source:cleanFilter(query.origem), medium:cleanFilter(query.midia),
    campaign:cleanFilter(query.campanha), creative:cleanFilter(query.criativo),
    browser:cleanFilter(query.ambiente, value => selectValue(["interno","externo"],value)),
    surface:cleanFilter(query.superficie, value => selectValue(surfaces,value))
  };
  const product = cleanFilter(query.produto,key);
  const requestedFormat = cleanFilter(query.formato,format);
  const grouped = new Map();
  const visitedEvents = new Set();
  // Read adjacent files because the API's disk partitions and Brasília may have different dates.
  for (let day = start - DAY; day <= end + 2 * DAY; day += DAY) {
    const rows = await readDay(new Date(day).toISOString().slice(0,10));
    for (const row of rows) {
      const event = normalize(row);
      if (!event || event.at > now || visitedEvents.has(event.event)) continue;
      visitedEvents.add(event.event);
      if (!grouped.has(event.visit)) grouped.set(event.visit,[]);
      grouped.get(event.visit).push(event);
    }
  }
  const summary = {visitas:0,so_abriu:0,apenas_rolou:0,com_acao:0,em_andamento:0,pedidos:0,bonus:0,pix:0};
  const options = {origens:new Set(),midias:new Set(),campanhas:new Set(),criativos:new Set()};
  const sources = new Map(), last = new Map();
  const orderStates = new Map();
  const counts = (filters.surface === "chat" ? chatTransitions : transitions)
    .map(([de,para]) => ({de,para,iniciaram:0,avancaram:0,encerraram:0}));
  const funnel = new Map(chatFunnel.map(etapa => [etapa,0]));
  const preferences = new Map();
  const interactions = new Map();
  const formats = new Map([["image",0],["image_video",0]]);
  for (const events of grouped.values()) {
    events.sort((a,b) => a.at - b.at);
    const entry = events.find(event => event.name === "chegada");
    if (!entry) continue;
    const date = formatDay.format(entry.at);
    if (date < query.inicio || date > query.fim) continue;
    for (const [option,property] of [["origens","source"],["midias","medium"],["campanhas","campaign"],["criativos","creative"]]) {
      if (entry[property]) options[option].add(entry[property]);
    }
    if (Object.entries(filters).some(([property,value]) => value && entry[property] !== value)) continue;
    const formatSignals = events.filter(event => event.format &&
      ["formato","produto","galeria","modelo","formulario","pedido_aceito"].includes(event.name));
    if (product && !events.some(event => event.product === product)) continue;
    if (requestedFormat && !formatSignals.some(event => event.format === requestedFormat && (!product || !event.product || event.product === product))) continue;
    const recent = events.at(-1);
    const closed = now - recent.at >= INACTIVITY;
    // Payment and generation may finish after the browser closes.
    const pending = events.filter(event => event.orderRef);
    for (const order of pending) {
      if (!orderStates.has(order.orderRef)) orderStates.set(order.orderRef, await readOrder(order.orderRef));
      const outcome = orderStates.get(order.orderRef);
      if (!outcome) continue;
      const milestones = [["pix_confirmado",outcome.pixAt]];
      if (entry.surface === "chat") milestones.push(["arte_pronta",outcome.readyAt]);
      for (const [name,at] of milestones) {
        if (!Number.isFinite(at) || at < order.at - 60000 || at > now) continue;
        events.push({name,at:Math.max(at,order.at),product:order.product,format:order.format,stage:entry.surface !== "chat"});
      }
    }
    if (pending.length) events.sort((a,b) => a.at - b.at);
    const relevant = events.filter(event => (!product || !event.product || event.product === product) &&
      (!requestedFormat || !event.format || event.format === requestedFormat || event.name === "chat_pronto"));
    const names = new Set(relevant.map(event => event.name));
    const interacted = events.some(event => actions.has(event.name));
    const onlyOpened = closed && !interacted && !names.has("rolagem");
    summary.visitas++;
    if (!closed) summary.em_andamento++;
    if (onlyOpened) summary.so_abriu++;
    if (closed && !interacted && names.has("rolagem")) summary.apenas_rolou++;
    if (interacted) summary.com_acao++;
    if (names.has("pedido_aceito")) summary.pedidos++;
    if (names.has("bonus_usado")) summary.bonus++;
    if (names.has("pix_confirmado")) summary.pix++;
    if (entry.surface === "chat") {
      for (const step of chatFunnel) if (names.has(step)) funnel.set(step,funnel.get(step) + 1);
      for (const value of new Set(formatSignals.filter(event => !product || !event.product || event.product === product).map(event => event.format))) {
        if (!requestedFormat || value === requestedFormat) formats.set(value,formats.get(value) + 1);
      }
      const byProduct = new Map();
      const seenInteractions = new Set();
      for (const event of relevant) {
        if (event.product) {
          if (!byProduct.has(event.product)) byProduct.set(event.product,new Set());
          byProduct.get(event.product).add(event.name);
        }
        if (!chatDetails.has(event.name)) continue;
        const detail = event.formStep || event.version || event.target || "";
        const code = JSON.stringify([event.name,event.product || "",detail]);
        if (seenInteractions.has(code)) continue;
        seenInteractions.add(code);
        if (!interactions.has(code)) interactions.set(code,{etapa:event.name,produto:event.product || "",detalhe:detail,visitas:0});
        interactions.get(code).visitas++;
      }
      for (const [produto, reached] of byProduct) {
        if (!preferences.has(produto)) preferences.set(produto,{produto,selecoes:0,exemplos:0,formularios:0,pedidos:0,artes_prontas:0});
        const totals = preferences.get(produto);
        for (const [name,key] of [["produto","selecoes"],["galeria","exemplos"],["formulario","formularios"],
          ["pedido_aceito","pedidos"],["arte_pronta","artes_prontas"]]) {
          if (reached.has(name)) totals[key]++;
        }
      }
    }

    const origem = entry.source || "(direto)", midia = entry.medium || "(sem mídia)";
    const originKey = JSON.stringify([origem,midia]);
    if (!sources.has(originKey)) sources.set(originKey,{origem,midia,visitas:0,so_abriu:0,pedidos:0});
    const source = sources.get(originKey);
    source.visitas++;
    if (onlyOpened) source.so_abriu++;
    if (names.has("pedido_aceito")) source.pedidos++;

    if (closed) {
      const stage = relevant.findLast(event => event.stage) || entry;
      const detail = stage.formStep || stage.version || (stage.name === "login_aberto" ? stage.target : "") || "";
      const label = stage.product || detail ? [stage.name,stage.product || "",detail].join(":") : stage.name;
      last.set(label,(last.get(label) || 0) + 1);
    }
    for (const count of counts) {
      const from = relevant.findIndex(event => event.name === count.de);
      if (from < 0) continue;
      count.iniciaram++;
      if (relevant.some((event,index) => index > from && event.name === count.para)) count.avancaram++;
      else if (closed) count.encerraram++;
    }
  }
  return {
    resumo:summary, passagens:counts,
    funil_chat:[...funnel].map(([etapa,visitas]) => ({etapa,visitas})),
    produtos_chat:[...preferences.values()].filter(item => item.selecoes || item.exemplos || item.formularios || item.pedidos)
      .sort((a,b) => b.selecoes - a.selecoes || b.exemplos - a.exemplos),
    acoes_chat:[...interactions.values()].sort((a,b) => b.visitas - a.visitas),
    formatos_chat:[...formats].map(([formato,visitas]) => ({formato,visitas})),
    ultimas:[...last].map(([etapa,visitas]) => ({etapa,visitas})).sort((a,b) => b.visitas - a.visitas),
    origens:[...sources.values()].sort((a,b) => b.visitas - a.visitas),
    opcoes:Object.fromEntries(Object.entries(options).map(([name,values]) => [name,[...values].sort()]))
  };
}

module.exports = {campaignReport};
