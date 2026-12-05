"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {campaignReport} = require("./campaign-analytics");

test("counts Brasília arrivals, deduplicates retries and joins the browser handoff", async () => {
  const now = Date.parse("2026-12-01T03:55:00Z");
  let number = 0;
  const record = (visit,name,time,details = {}) => ({
    evento:"campanha_" + name, sessao:visit.repeat(32), data:time,
    payload:{
      evento_id:(++number).toString(16).padStart(32,"0"), ocorrido_em_ms:Date.parse(time),
      marca_etapa:1, utm_source:"ig", utm_medium:"paid", utm_campaign:"primeira_arte",
      utm_content:"mascote_01", ambiente_navegacao:"interno", ...details
    }
  });
  const a = record("a","chegada","2026-11-30T23:00:00Z");
  const byDay = {
    "2026-11-30":[a,a,record("b","chegada","2026-11-30T23:20:00Z"),record("b","rolagem","2026-11-30T23:21:00Z")],
    "2026-12-01":[
      record("c","chegada","2026-12-01T02:55:00Z"),
      record("c","primeira_acao","2026-12-01T02:56:00Z"),
      record("c","navegador_saida","2026-12-01T02:59:00Z"),
      record("c","navegador_chegada","2026-12-01T03:04:00Z",{ambiente_navegacao:"externo"}),
      record("c","google_confirmado","2026-12-01T03:05:00Z",{ambiente_navegacao:"externo"}),
      record("c","produto","2026-12-01T03:06:00Z",{produto:"mascote_uniforme"}),
      record("c","formulario","2026-12-01T03:07:00Z",{produto:"mascote_uniforme",etapa_formulario:"mascot"}),
      record("c","pedido_aceito","2026-12-01T03:09:00Z",{produto:"mascote_uniforme"}),
      record("c","bonus_usado","2026-12-01T03:10:00Z",{produto:"mascote_uniforme"}),
      record("d","chegada","2026-12-01T02:58:00Z"),
      record("d","vitrine","2026-12-01T03:30:00Z"),
      record("e","chegada","2026-12-01T03:15:00Z")
    ]
  };
  const read = date => byDay[date] || [];
  const filters = {inicio:"2026-11-30",fim:"2026-11-30",midia:"paid"};
  const report = await campaignReport(read,filters,now);
  assert.deepEqual(report.resumo,{visitas:4,so_abriu:1,apenas_rolou:1,com_acao:1,em_andamento:1,pedidos:1,bonus:1,pix:0});
  assert.deepEqual(report.passagens.find(row => row.de === "navegador_saida"),
    {de:"navegador_saida",para:"navegador_chegada",iniciaram:1,avancaram:1,encerraram:0});
  assert.deepEqual(report.origens,[{origem:"ig",midia:"paid",visitas:4,so_abriu:1,pedidos:1}]);
  assert.equal((await campaignReport(read,{...filters,produto:"mascote_uniforme"},now)).resumo.visitas,1);
  assert.equal((await campaignReport(read,{...filters,ambiente:"externo"},now)).resumo.visitas,0);
  await assert.rejects(campaignReport(read,{inicio:"2026-11-31",fim:"2026-12-01"},now),RangeError);
});

test("uses the confirmed order even when the visitor closed the browser before paying", async () => {
  const now = Date.parse("2026-11-30T19:00:00Z");
  const rows = [
    ["chegada","1","2026-11-30T15:00:00Z",{}],
    ["pedido_aceito","2","2026-11-30T15:03:00Z",{pedido_ref:"pedido_123",tipo_pedido:"pix_pendente"}],
    ["pix_aberto","3","2026-11-30T15:04:00Z",{}]
  ].map(([event,unique,time,fields]) => ({
    evento:"campanha_" + event, sessao:"a".repeat(32), data:time,
    payload:{...fields,evento_id:unique.repeat(32),marca_etapa:1}
  }));
  const read = day => day === "2026-11-30" ? rows : [];
  const filters = {inicio:"2026-11-30",fim:"2026-11-30"};
  const before = await campaignReport(read,filters,now);
  assert.equal(before.resumo.pix,0);
  const after = await campaignReport(read,filters,now,async orderId => {
    assert.equal(orderId,"pedido_123");
    return {pixAt:Date.parse("2026-11-30T15:45:00Z")};
  });
  assert.equal(after.resumo.pix,1);
  assert.deepEqual(after.passagens.find(row => row.de === "pix_aberto"),
    {de:"pix_aberto",para:"pix_confirmado",iniciaram:1,avancaram:1,encerraram:0});
});

test("reports chat drop-offs, favorite products and order completion after exit", async () => {
  const start = Date.parse("2026-12-05T11:00:00Z");
  const now = start + 60 * 60000;
  let event = 0;
  const record = (visit,name,options = {}) => {
    const at = start + ++event * 1000;
    return {
      evento:"campanha_" + name,sessao:visit.repeat(32),data:new Date(at).toISOString(),
      payload:{evento_id:event.toString(16).padStart(32,"0"),ocorrido_em_ms:at,
        marca_etapa:name === "primeira_acao" ? 0 : 1,superficie:"chat", ...options}
    };
  };
  const image = {produto:"escudo3d",formato:"image"};
  const video = {produto:"mascote_uniforme",formato:"image_video"};
  const rows = [
    record("a","chegada"),record("a","chat_pronto"),
    record("b","chegada"),record("b","chat_pronto"),record("b","primeira_acao"),
    record("b","galeria",video),record("b","galeria",video),record("b","produto",video),
    record("b","formulario",video),record("b","campo",{...video,etapa_formulario:"team_crest"}),
    record("c","chegada"),record("c","chat_pronto"),record("c","primeira_acao"),record("c","produto",image),
    record("c","formulario",image),record("c","envio_tentado",image),
    record("c","pedido_aceito",{...image,pedido_ref:"escudo_1"}),record("c","pix_aberto"),
    record("d","chegada",{superficie:"historico"})
  ];
  const read = day => day === "2026-12-05" ? rows : [];
  const filters = {inicio:"2026-12-05",fim:"2026-12-05",superficie:"chat"};
  const report = await campaignReport(read,filters,now,async id => {
    assert.equal(id,"escudo_1");
    return {pixAt:start + 20 * 60000,readyAt:start + 35 * 60000};
  });
  assert.equal(report.resumo.visitas,3);
  assert.equal(report.resumo.so_abriu,1);
  assert.equal(report.resumo.pix,1);
  assert.equal(report.funil_chat.find(row => row.etapa === "arte_pronta").visitas,1);
  assert.ok(report.ultimas.some(row => row.etapa === "campo:mascote_uniforme:team_crest" && row.visitas === 1));
  assert.ok(report.ultimas.some(row => row.etapa === "pix_aberto" && row.visitas === 1));
  assert.equal(report.produtos_chat.find(row => row.produto === "mascote_uniforme").exemplos,1);
  assert.equal(report.produtos_chat.find(row => row.produto === "escudo3d").artes_prontas,1);
  assert.equal((await campaignReport(read,{...filters,formato:"image_video"},now)).resumo.visitas,1);
  assert.equal((await campaignReport(read,{...filters,superficie:"historico"},now)).resumo.visitas,1);
});
