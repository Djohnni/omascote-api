"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const DAY = 86400000;
const steps = ["cartao", "abriu", "play", "fim", "repetiu", "loop", "erro_video", "pix_video", "pix_cartao",
  "pix_historico", "pix_aberto", "pix_copiado", "pix_erro", "copia_manual", "pergunta"];
const reasons = ["preco", "resultado", "teste", "pix", "depois"];
const paid = row => row.pagamento.rotulo === "Pago · Pix";
const ratio = (value, total) => total ? Math.round(value * 10000 / total) / 100 : null;

// One record per order across visits and devices. The browser can report actions, never a sale.
async function videoConversion(rows, filter, analyticsDir, now) {
  const ready = rows.filter(row => row.video_pronto);
  const records = new Map(ready.map(row => [row.id, {
    row, created: Date.parse(row.criado_em), actions: new Set(), reason: "", answered: 0
  }]));
  const end = Math.min(filter.end + DAY, now + 1);
  if (records.size) for (let day = filter.start - DAY; day < end + DAY; day += DAY) {
    const file = new Date(day).toISOString().slice(0, 10) + ".json";
    let entries;
    try { entries = JSON.parse(await fs.readFile(path.join(analyticsDir, file), "utf8")); }
    catch (error) { if (error.code === "ENOENT") continue; throw error; }
    if (!Array.isArray(entries)) throw new Error("Dados de interação inválidos");
    for (const event of entries) {
      const p = event?.payload;
      if (!p || !/^[a-f0-9]{32}$/.test(p.evento_id) || !/^[a-f0-9]{32}$/.test(event.sessao)) continue;
      const record = records.get(p.pedido_ref);
      if (!record) continue;
      const received = Date.parse(event.data);
      if (!Number.isFinite(received) || received >= end || received < record.created - 60000) continue;
      let action;
      if (event.evento === "campanha_video_previa") action = p.alvo;
      else if (event.evento === "campanha_pix_aberto") action = "pix_aberto";
      else if (event.evento === "campanha_pix_copiado") action = "pix_copiado";
      else continue;
      if (steps.includes(action)) record.actions.add(action);
      if (action === "cartao" && (!record.card || record.card > received)) record.card = received;
      if (typeof action === "string" && action.startsWith("motivo_") &&
          reasons.includes(action.slice(7)) && received > record.answered) {
        record.reason = action.slice(7);
        record.answered = received;
      }
    }
  }
  const measured = [...records.values()].filter(r => r.actions.size || r.reason);
  const count = fn => measured.filter(fn).length;
  const clicked = r => ["pix_video", "pix_cartao", "pix_historico"].some(s => r.actions.has(s));
  const actions = Object.fromEntries(steps.map(s => [s, count(r => r.actions.has(s))]));
  const respondents = measured.filter(r => r.reason);
  const clients = new Set(ready.map(r => r.cliente.id)).size;
  const sales = ready.filter(paid);
  const buyers = new Set(sales.map(r => r.cliente.id)).size;
  const waits = measured.filter(r => r.card >= r.created).map(r => r.card - r.created).sort((a,b) => a-b);
  const midpoint = Math.floor(waits.length / 2);
  const median = waits.length ? Math.round((waits[midpoint] + waits[Math.floor((waits.length-1)/2)]) / 2000) : null;
  return {
    pedidos: rows.length, erros: rows.filter(r => r.status === "erro").length,
    prontos: ready.length, pagos: sales.length, clientes: clients, compradores: buyers,
    faturamento: sales.reduce((n,r) => n + Math.round(r.pagamento.valor * 100), 0) / 100,
    taxa_video: ratio(sales.length, ready.length), taxa_cliente: ratio(buyers, clients),
    mediana_espera_s: median, acompanhados: measured.length,
    etapas: { ...actions, pix_tentado: count(clicked), pix_pago: count(r => paid(r.row)),
      sem_pix: count(r => r.actions.has("cartao") && !r.actions.has("pix_aberto") && !paid(r.row)),
      pix_sem_compra: count(r => r.actions.has("pix_aberto") && !paid(r.row)) },
    respostas: respondents.length, respostas_pagas: respondents.filter(r => paid(r.row)).length,
    motivos: reasons.map(motivo => {
      const n = respondents.filter(r => r.reason === motivo).length;
      return { motivo, quantidade:n, percentual:ratio(n, respondents.length) };
    }),
    produtos: [...new Set(rows.map(r => r.categoria))].sort().map(id => {
      const group = ready.filter(r => r.categoria === id);
      const sold = group.filter(paid).length;
      const seen = group.map(r => records.get(r.id));
      return { id, prontos:group.length, pagos:sold, taxa:ratio(sold,group.length),
        play:seen.filter(r => r.actions.has("play")).length, fim:seen.filter(r => r.actions.has("fim")).length,
        pix_aberto:seen.filter(r => r.actions.has("pix_aberto")).length };
    })
  };
}
module.exports = { videoConversion };
