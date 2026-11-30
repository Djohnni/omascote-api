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
const steps = new Set([
  "chegada","vitrine","rolagem","primeira_acao","oferta","ajuda","login_aberto","google_iniciado","google_credencial",
  "google_confirmado","bonus_disponivel","catalogo_guiado","navegador_saida","navegador_chegada","link_copiado",
  "produto","galeria","versao","modelo","formulario","validacao","pedido_aceito","bonus_usado","pix_aberto",
  "pix_confirmado","download","saida_observada"
]);
const actions = new Set([
  "primeira_acao","oferta","ajuda","google_iniciado","navegador_saida","link_copiado","produto","modelo","pedido_aceito"
]);
const transitions = [
  ["chegada","vitrine"],["vitrine","primeira_acao"],["oferta","login_aberto"],["ajuda","login_aberto"],
  ["navegador_saida","navegador_chegada"],["login_aberto","google_iniciado"],
  ["google_iniciado","google_confirmado"],["google_confirmado","bonus_disponivel"],
  ["catalogo_guiado","produto"],["produto","galeria"],["galeria","modelo"],["modelo","formulario"],
  ["formulario","pedido_aceito"],["pedido_aceito","bonus_usado"],["pedido_aceito","pix_aberto"],
  ["pix_aberto","pix_confirmado"],["pedido_aceito","download"]
];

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
    orderRef:name === "pedido_aceito" && payload.tipo_pedido === "pix_pendente" &&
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

async function campaignReport(readDay, query, now = Date.now(), readPix = async () => null) {
  const start = period(query.inicio), end = period(query.fim);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || end - start >= 31 * DAY) {
    throw new RangeError("Selecione um período de até 31 dias.");
  }
  const filters = {
    source:cleanFilter(query.origem), medium:cleanFilter(query.midia),
    campaign:cleanFilter(query.campanha), creative:cleanFilter(query.criativo),
    browser:cleanFilter(query.ambiente, value => ["interno","externo"].includes(value) ? value : "")
  };
  const product = cleanFilter(query.produto,key);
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
  const confirmedOrders = new Map();
  const counts = transitions.map(([de,para]) => ({de,para,iniciaram:0,avancaram:0,encerraram:0}));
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
    if (product && !events.some(event => event.name === "produto" && event.product === product)) continue;
    const recent = events.at(-1);
    const closed = now - recent.at >= INACTIVITY;
    // Pix can settle after the browser closes. The saved order is authoritative.
    const pending = events.filter(event => event.orderRef);
    for (const order of pending) {
      if (!confirmedOrders.has(order.orderRef)) confirmedOrders.set(order.orderRef, await readPix(order.orderRef));
      const confirmedAt = confirmedOrders.get(order.orderRef);
      if (!Number.isFinite(confirmedAt) || confirmedAt < order.at - 60000 || confirmedAt > now) continue;
      events.push({name:"pix_confirmado",at:Math.max(confirmedAt,order.at),product:order.product,stage:true});
    }
    if (pending.length) events.sort((a,b) => a.at - b.at);
    const names = new Set(events.map(event => event.name));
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

    const origem = entry.source || "(direto)", midia = entry.medium || "(sem mídia)";
    const originKey = JSON.stringify([origem,midia]);
    if (!sources.has(originKey)) sources.set(originKey,{origem,midia,visitas:0,so_abriu:0,pedidos:0});
    const source = sources.get(originKey);
    source.visitas++;
    if (onlyOpened) source.so_abriu++;
    if (names.has("pedido_aceito")) source.pedidos++;

    if (closed) {
      const stage = events.findLast(event => event.stage) || entry;
      const detail = [stage.product, stage.name === "formulario" ? stage.formStep : ""].filter(Boolean).join(":");
      const label = detail ? stage.name + ":" + detail : stage.name;
      last.set(label,(last.get(label) || 0) + 1);
    }
    for (const count of counts) {
      const from = events.findIndex(event => event.name === count.de);
      if (from < 0) continue;
      count.iniciaram++;
      if (events.some((event,index) => index > from && event.name === count.para)) count.avancaram++;
      else if (closed) count.encerraram++;
    }
  }
  return {
    resumo:summary, passagens:counts,
    ultimas:[...last].map(([etapa,visitas]) => ({etapa,visitas})).sort((a,b) => b.visitas - a.visitas),
    origens:[...sources.values()].sort((a,b) => b.visitas - a.visitas),
    opcoes:Object.fromEntries(Object.entries(options).map(([name,values]) => [name,[...values].sort()]))
  };
}

module.exports = {campaignReport};
