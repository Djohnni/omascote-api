"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { setTimeout: esperar } = require("node:timers/promises");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const express = require("express");
const cors = require("cors");
const { createCorsOptions } = require("../config/cors");
const sharp = require("sharp");
const { createNatalRouter } = require("./rotas");

const foto = (width, height) => sharp({ create: {
  width, height, channels: 4, background: { r: 224, g: 80, b: 10, alpha: 0.6 }
} }).composite([{ input: { create: {
  width: Math.ceil(width / 2), height: Math.ceil(height / 2), channels: 4, background: "#17264b"
} } }]);

async function iniciar(t, opcoes = {}) {
  const dataDir = await fs.mkdtemp(path.join(__dirname, ".teste-natal-"));
  const servidores = [];
  t.after(async () => {
    for (const servidor of servidores) {
      const fechado = new Promise(resolve => servidor.close(resolve));
      servidor.closeAllConnections();
      await fechado;
    }
    assert.equal(path.dirname(dataDir), __dirname);
    assert.ok(path.basename(dataDir).startsWith(".teste-natal-"));
    await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
  });
  let origem;
  async function subir() {
    const app = express();
    app.use(cors(createCorsOptions({})));
    app.use("/natal", createNatalRouter({
      dataDir,
      auth(req, res, next) {
        if (!req.get("Authorization")) return res.status(401).json({ ok: false, error: "Sem sessão." });
        next();
      },
      isAdmin: req => req.get("Authorization") === "admin",
      ip: req => req.ip,
      ...opcoes
    }));
    const servidor = app.listen(0, "127.0.0.1");
    servidores.push(servidor);
    await once(servidor, "listening");
    origem = "http://127.0.0.1:" + servidor.address().port + "/natal";
  }
  await subir();
  const logo = await foto(2700, 900).withExif({ IFD0: { Artist: "Teste" } }).png().toBuffer();
  const solicitar = (rota, opcoes = {}) => fetch(origem + rota, {
    redirect: "error", signal: AbortSignal.timeout(6000), ...opcoes
  });
  function enviar(dados = {}, bytes = logo, mime = "image/png", headers = {}) {
    const body = new FormData();
    const entrada = { requestId: randomUUID(), nome: " Mercado   Exemplo ", ramo: " Supermercado ",
      whatsapp: "+55 (11) 90000-1234", ...dados };
    for (const [k, v] of Object.entries(entrada)) if (v != null) body.append(k, v);
    if (bytes) body.append("logo", new Blob([bytes], { type: mime }), "logo.png");
    return solicitar("/pedidos", { method: "POST", body, headers });
  }
  const admin = (sufixo = "", dados, usuario = "admin") => solicitar("/admin/pedidos" + sufixo, {
    headers: { Authorization: usuario, "Content-Type": "application/json" },
    method: dados ? "POST" : "GET", body: dados ? JSON.stringify(dados) : undefined
  });
  const listar = async () => (await (await admin()).json()).pedidos;
  const atualizar = (codigo, status, reserva) => admin("/" + codigo + "/status", { status, reserva });
  const soLogo = (dados = {}, bytes = logo, mime, headers) => enviar(
    { nome: null, ramo: null, whatsapp: null, ...dados }, bytes, mime, headers);
  return { origem, dataDir, subir, enviar, soLogo, solicitar, admin, listar, atualizar };
}

test("Mascote e iA4tube recebem o código e compartilham a fila de Natal", async t => {
  const { soLogo, listar } = await iniciar(t);
  const mascote = "https://omascote.com.br";
  const ia4tube = "https://ia4tube.com";
  const logoA = await foto(128, 96).png().toBuffer();
  const logoB = await foto(150, 150).png().toBuffer();
  const codigos = [];
  for (const [Origin, logo] of [[mascote, logoA], [ia4tube, logoB]]) {
    const res = await soLogo({}, logo, "image/png", { Origin });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get("access-control-allow-origin"), Origin);
    assert.equal(res.headers.get("access-control-allow-credentials"), null);
    codigos.push((await res.json()).codigo);
  }
  assert.equal(new Set(codigos).size, 2);
  const repetido = await soLogo({}, logoA, "image/png", { Origin: ia4tube });
  assert.equal(repetido.status, 200);
  assert.equal((await repetido.json()).codigo, codigos[0]);
  assert.deepEqual((await listar()).map(p => p.codigo).sort(), codigos.sort());
});


test("Contagem da iA4tube isolada, agregada e privada, inclusive após reiniciar", async t => {
  const { solicitar, soLogo, subir, listar } = await iniciar(t);
  const ia = "https://ia4tube.com", mascote = "https://omascote.com.br";
  const dados = (Authorization = "admin") => solicitar("/admin/contagem", { headers: { Authorization, Origin: ia } });
  const postar = (body, Origin = ia) => solicitar("/contar", { method: "POST", body, headers: { Origin } });
  assert.equal((await solicitar("/admin/contagem")).status, 401);
  assert.equal((await dados("usuario")).status, 403);
  const painel = await dados();
  assert.equal(painel.headers.get("access-control-allow-origin"), null);
  assert.equal(painel.headers.get("cache-control"), "private, no-store");
  assert.deepEqual((await painel.json()).dias, []);
  for (const origem of [mascote, ia + ".outra.org", "null", "http://ia4tube.com"]) {
    const resposta = await postar("entrada", origem);
    assert.equal(resposta.status, 403);
    assert.equal(resposta.headers.get("access-control-allow-origin"), null);
  }
  for (const valor of ["logos", "constructor", "NT-1234567890", "um email", "video\n"]) {
    assert.equal((await postar(valor)).status, 400);
  }
  assert.equal((await postar("a".repeat(1000))).status, 413);
  const envios = await Promise.all(Array.from({ length: 20 }, () => postar("entrada")));
  assert.ok(envios.every(r => r.status === 204 && r.headers.get("access-control-allow-origin") === ia));
  for (const nome of ["video", "fim", "whatsapp"]) assert.equal((await postar(nome)).status, 204);
  assert.equal((await listar()).length, 0);
  const logo = await foto(100, 70).png().toBuffer();
  const enviar = (arquivo, Origin = ia) => soLogo({}, arquivo, "image/png", { Origin });
  assert.equal((await enviar(Buffer.from("invalido"))).status, 422);
  assert.equal((await enviar(logo)).status, 201);
  assert.equal((await enviar(logo)).status, 200);
  assert.equal((await enviar(await foto(98, 71).png().toBuffer(), mascote)).status, 201);
  const resultado = await (await dados()).json();
  assert.deepEqual(resultado.dias, [{ data: resultado.hoje, entrada: 20, video: 1, fim: 1, logos: 1, whatsapp: 1 }]);
  await subir();
  assert.deepEqual(await (await dados()).json(), resultado);
});

test("Dias de Brasília e controle temporário independente da fila", async t => {
  const { criarContador } = require("./contador");
  const { dataDir } = await iniciar(t);
  let hora = Date.parse("2026-12-19T02:59:59.800Z");
  const medidor = criarContador(dataDir, () => hora);
  for (let i = 0; i < 240; i++) assert.equal(medidor.admitir("local"), true);
  assert.equal(medidor.admitir("local"), false);
  await medidor.somar("entrada");
  hora += 400;
  assert.equal(medidor.admitir("local"), true);
  await medidor.somar("video");
  const leitura = await medidor.ler();
  assert.equal(leitura.hoje, "2026-12-19");
  assert.deepEqual(leitura.dias.map(d => [d.data, d.entrada, d.video]), [["2026-12-19", 0, 1], ["2026-12-18", 1, 0]]);
});

test("CORS do formulário de Natal não permite acessar o painel pela iA4tube", async t => {
  const { solicitar, listar } = await iniciar(t);
  const preflight = (rota, Origin) => solicitar(rota, {
    method: "OPTIONS", headers: { Origin, "Access-Control-Request-Method": "POST" }
  });
  for (const site of ["https://ia4tube.com", "https://www.ia4tube.com"]) {
    const envio = await preflight("/pedidos", site);
    assert.equal(envio.headers.get("access-control-allow-origin"), site);
    assert.equal(envio.headers.get("access-control-allow-methods"), "POST");
    for (const rota of ["/admin/pedidos", "/admin/pedidos/exemplo/status", "/outro"]) {
      assert.equal((await preflight(rota, site)).headers.get("access-control-allow-origin"), null);
    }
    const leitura = await solicitar("/pedidos", { headers: { Origin: site } });
    assert.equal(leitura.headers.get("access-control-allow-origin"), null);
    const erro = await solicitar("/pedidos", { method: "POST", headers: { Origin: site } });
    assert.equal(erro.status, 415);
    assert.equal(erro.headers.get("access-control-allow-origin"), site);
  }
  for (const site of ["http://ia4tube.com", "https://ia4tube.com.exemplo.org"]) {
    assert.equal((await preflight("/pedidos", site)).headers.get("access-control-allow-origin"), null);
  }
  assert.deepEqual(await listar(), []);
});

async function recusa(res, status) {
  assert.equal(res.status, status);
  const dados = await res.json();
  assert.deepEqual(Object.keys(dados).sort(), ["error", "ok"]);
  assert.equal(dados.ok, false);
  assert.ok(dados.error);
}

test("recusa logo totalmente transparente antes de entrar na fila", async t => {
  const { enviar, listar } = await iniciar(t);
  const vazia = await sharp({create:{width:64,height:64,channels:4,background:"#00000000"}}).png().toBuffer();
  await recusa(await enviar({}, vazia),422);
  assert.deepEqual(await listar(),[]);
});

test("recusa cor uniforme e aceita marca preta com recorte no canal alfa", async t => {
  const { soLogo, listar } = await iniciar(t);
  const uniforme = background => sharp({ create: { width: 100, height: 100, channels: 4, background } });
  await recusa(await soLogo({}, await uniforme("#ffffff").jpeg().toBuffer(), "image/jpeg"), 422);
  await recusa(await soLogo({}, await uniforme("#000000").png().toBuffer()), 422);
  await recusa(await soLogo({}, await uniforme("#ff990080").png().toBuffer()), 422);
  const preta = await uniforme("#00000000").composite([{ input: {
    create: { width: 55, height: 30, channels: 4, background: "#000000" }
  } }]).png().toBuffer();
  assert.equal((await soLogo({}, preta)).status, 201);
  assert.equal((await listar()).length, 1);
});

test("só logo e requestId bastam e não se inventam dados do cliente", async t => {
  const { soLogo, listar, admin, atualizar, subir } = await iniciar(t);
  const requestId = randomUUID();
  const res = await soLogo({ requestId });
  assert.equal(res.status, 201);
  const recibo = await res.json();
  const { codigo } = recibo;
  assert.match(codigo, /^NT-[A-F0-9]{10}$/);
  assert.deepEqual(recibo, { ok: true, codigo });
  await subir();
  const png = Buffer.from(await (await admin("/" + codigo + "/logo")).arrayBuffer());
  const [pedido] = await listar();
  assert.deepEqual(pedido, { codigo, criadoEm: pedido.criadoEm, nome: "", ramo: "", whatsapp: "",
    status: "recebido", sha256: createHash("sha256").update(png).digest("hex") });
  const reserva = randomUUID();
  assert.equal((await atualizar(codigo, "processando", reserva)).status, 200);
  await recusa(await atualizar(codigo, "processando", randomUUID()), 409);
  assert.equal((await atualizar(codigo, "pronto", reserva)).status, 200);
  assert.deepEqual(await listar(), []);
  assert.deepEqual(await (await soLogo({ requestId })).json(), recibo);
  assert.deepEqual(await (await soLogo()).json(), recibo);
});

test("recusa metadados inesperados, fichas incompletas, identificador repetido e logo ausente", async t => {
  const { soLogo, listar, solicitar } = await iniciar(t);
  for (const dados of [{ requestId: null }, { status: "pronto" }, { nome: "Empresa" },
    { ramo: "Mercado", whatsapp: "11900001234" }, { nome: "Empresa", ramo: "", whatsapp: "" },
    { nome: "Empresa", ramo: "Mercado", reserva: randomUUID() }, { "config[modo]": "flow" }]) {
    await recusa(await soLogo(dados), 400);
  }
  await recusa(await soLogo({}, null), 400);
  const body = new FormData();
  body.append("requestId", randomUUID());
  body.append("requestId", randomUUID());
  body.append("logo", new Blob([await foto(20, 20).png().toBuffer()], { type: "image/png" }), "logo.png");
  await recusa(await solicitar("/pedidos", { method: "POST", body }), 400);
  assert.deepEqual(await listar(), []);
});

test("logo normalizada deduplica após reinício, mesmo no limite e com outro requestId", async t => {
  const { soLogo, listar, subir } = await iniciar(t, { limitePorHora: 1 });
  const requestId = randomUUID();
  const a = await foto(200, 140).png({ compressionLevel: 0 }).toBuffer();
  const b = await foto(200, 140).withExif({ IFD0: { Artist: "Outro teste" } }).png().toBuffer();
  assert.notDeepEqual(a, b);
  const respostas = await Promise.all([soLogo({ requestId }, a), soLogo({}, b)]);
  assert.deepEqual(respostas.map(r => r.status).sort(), [200, 201]);
  const [recibo, outro] = await Promise.all(respostas.map(r => r.json()));
  assert.deepEqual(recibo, outro);
  await subir();
  assert.deepEqual(await (await soLogo({ requestId }, b)).json(), recibo);
  assert.deepEqual(await (await soLogo({}, a)).json(), recibo);
  await recusa(await soLogo(), 429);
  assert.equal((await listar()).length, 1);
});

test("pedido pendente há mais de uma hora não é gerado novamente e preserva sua reserva", async t => {
  const { soLogo, enviar, dataDir, listar, atualizar, subir } = await iniciar(t);
  const requestId = randomUUID(), reserva = randomUUID();
  const recibo = await (await soLogo({ requestId })).json();
  const arquivo = path.join(dataDir, "natal", createHash("sha256").update(requestId).digest("hex"), "pedido.json");
  const pedido = JSON.parse(await fs.readFile(arquivo, "utf8"));
  pedido.criadoEm = new Date(Date.now() - 7200000).toISOString();
  await fs.writeFile(arquivo, JSON.stringify(pedido));
  await subir();
  assert.deepEqual(await (await soLogo()).json(), recibo);
  assert.equal((await atualizar(recibo.codigo, "processando", reserva)).status, 200);
  await subir();
  assert.deepEqual(await (await soLogo()).json(), recibo);
  await recusa(await enviar(), 409);
  await recusa(await atualizar(recibo.codigo, "pronto", randomUUID()), 409);
  assert.equal((await listar()).length, 1);
  assert.equal((await atualizar(recibo.codigo, "pronto", reserva)).status, 200);
  assert.deepEqual(await (await soLogo({ requestId })).json(), recibo);
  assert.equal((await soLogo()).status, 201);
});

test("guarda só logo normalizada e dados mínimos, sem expor a fila publicamente", async t => {
  const { enviar, admin, listar, solicitar, dataDir } = await iniciar(t);
  const requestId = randomUUID();
  const resposta = await enviar({ requestId });
  assert.equal(resposta.status, 201);
  const recibo = await resposta.json();
  const { codigo } = recibo;
  assert.deepEqual(recibo, { ok: true, codigo });
  assert.match(codigo, /^NT-[A-F0-9]{10}$/);
  assert.deepEqual(await fs.readdir(dataDir), ["natal"]);
  await recusa(await solicitar("/pedidos/" + codigo), 404);
  await recusa(await solicitar("/admin/pedidos"), 401);
  await recusa(await admin("", null, "cliente"), 403);
  await recusa(await admin("/" + codigo + "/logo", null, "cliente"), 403);
  await recusa(await admin("/" + codigo + "/status", { status: "pronto" }, "cliente"), 403);
  const img = await admin("/" + codigo + "/logo");
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.match(img.headers.get("cache-control"), /no-store/);
  const png = Buffer.from(await img.arrayBuffer());
  const info = await sharp(png).metadata();
  assert.equal(info.format, "png");
  assert.equal(info.hasAlpha, true);
  assert.equal(info.exif, undefined);
  assert.equal(info.width, 2048);
  const [p] = await listar();
  assert.equal(new Date(p.criadoEm).toISOString(), p.criadoEm);
  assert.deepEqual(p, { nome: "Mercado Exemplo", ramo: "Supermercado", whatsapp: "5511900001234", codigo,
    criadoEm: p.criadoEm, status: "recebido", sha256: createHash("sha256").update(png).digest("hex") });
  const pasta = path.join(dataDir, "natal", createHash("sha256").update(requestId).digest("hex"));
  await fs.writeFile(path.join(pasta, "logo.png"), "alterada");
  await recusa(await admin("/" + codigo + "/logo"), 500);
});

test("aceita JPEG e WebP com DDD local e recusa formato falso, imagem enorme e campos inválidos", async t => {
  const { enviar, listar } = await iniciar(t);
  for (const tipo of ["jpeg", "webp"]) {
    const img = await foto(150, 90)[tipo]().toBuffer();
    const r = await enviar({ nome: tipo, whatsapp: "11 3333-0000" }, img, "image/" + tipo);
    assert.equal(r.status, 201);
  }
  await recusa(await enviar({}, Buffer.from("não é uma imagem")), 422);
  await recusa(await enviar({}, await foto(20, 20).jpeg().toBuffer()), 422);
  await recusa(await enviar({}, await foto(4700, 4300).png().toBuffer()), 422);
  await recusa(await enviar({}, Buffer.alloc(8 * 1024 * 1024 + 1)), 413);
  await recusa(await enviar({}, null), 400);
  await recusa(await enviar({ nome: "abc\u202edef" }), 400);
  await recusa(await enviar({ ramo: "a".repeat(61) }), 400);
  await recusa(await enviar({ whatsapp: "000" }), 400);
  await recusa(await enviar({ requestId: "../x" }), 400);
  await recusa(await enviar({ status: "pronto" }), 400);
  const lista = await listar();
  assert.deepEqual(lista.map(p => p.nome), ["jpeg", "webp"]);
  assert.equal(lista[0].whatsapp, "551133330000");
});

test("reenvio simultâneo, reinício e duplicata de outra aba não criam geração extra", async t => {
  const { enviar, subir, listar } = await iniciar(t, { limitePorHora: 1 });
  const requestId = randomUUID();
  const respostas = await Promise.all([enviar({ requestId }), enviar({ requestId })]);
  assert.deepEqual(respostas.map(r => r.status).sort(), [200, 201]);
  const [a, b] = await Promise.all(respostas.map(r => r.json()));
  assert.deepEqual(a, b);
  await subir();
  assert.deepEqual(await (await enviar({ requestId })).json(), a);
  assert.deepEqual(await (await enviar({ nome: "mercado exemplo" })).json(), a);
  await recusa(await enviar({ requestId, nome: "Outra loja" }), 409);
  await recusa(await enviar({ requestId }, await foto(20, 20).png().toBuffer()), 409);
  await recusa(await enviar({ nome: "Outra loja" }), 429);
  assert.equal((await listar()).length, 1);
});

test("dois PCs só conseguem uma reserva, mantida após erro e reinício. Pronto é terminal", async t => {
  const { enviar, listar, atualizar, subir } = await iniciar(t);
  const { codigo } = await (await enviar()).json();
  const chaves = [randomUUID(), randomUUID()];
  await recusa(await atualizar(codigo, "processando"), 400);
  await recusa(await atualizar(codigo, "pronto", chaves[0]), 409);
  const rr = await Promise.all(chaves.map(chave => atualizar(codigo, "processando", chave)));
  assert.deepEqual(rr.map(r => r.status).sort(), [200, 409]);
  const dono = chaves[rr.findIndex(r => r.ok)], outro = chaves.find(x => x !== dono);
  assert.deepEqual(await (await atualizar(codigo, "processando", dono)).json(), { ok: true });
  assert.equal((await atualizar(codigo, "erro", dono)).status, 200);
  await subir();
  const [registro] = await listar();
  assert.equal(registro.status, "erro");
  assert.equal(Object.hasOwn(registro, "reserva"), false);
  await recusa(await atualizar(codigo, "processando", outro), 409);
  assert.equal((await atualizar(codigo, "processando", dono)).status, 200);
  await recusa(await atualizar(codigo, "pronto", outro), 409);
  assert.equal((await atualizar(codigo, "pronto", dono)).status, 200);
  await subir();
  assert.deepEqual(await listar(), []);
  assert.equal((await atualizar(codigo, "pronto", dono)).status, 200);
  await recusa(await atualizar(codigo, "processando", dono), 409);
  await recusa(await atualizar("NT-INVALIDO", "processando", dono), 404);
});

test("o limite por IP também vale para formulários recusados", async t => {
  const { solicitar } = await iniciar(t);
  for (let i = 0; i < 13; i++) {
    await recusa(await solicitar("/pedidos", { method: "POST", body: "x" }), i < 12 ? 415 : 429);
  }
});

test("interrompe upload parado e libera a capacidade do servidor", async t => {
  const { origem, enviar } = await iniciar(t, { prazoEnvioMs: 150 });
  const req = http.request(origem + "/pedidos", { method: "POST",
    headers: { "Content-Type": "multipart/form-data; boundary=limite" } });
  req.write("--limite\r\n");
  const [res] = await once(req, "response");
  req.destroy();
  assert.equal(res.statusCode, 408);
  assert.equal((await enviar()).status, 201);
});

async function ate(condicao) {
  const prazo = Date.now() + 5000;
  while (!condicao()) {
    assert.ok(Date.now() < prazo, "Tempo excedido ao aguardar o estado da fila.");
    await esperar(10);
  }
}

// Só falta o delimitador final de cada formulário. Assim podemos ocupar as
// vagas e liberá-las uma a uma sem depender da velocidade do disco ou do Sharp.
async function lote(t, quantidade, opcoes = {}) {
  const entradas = [], envios = [];
  const api = await iniciar(t, { ip(req) {
    entradas.push(req);
    return req.ip;
  }, ...opcoes });
  t.after(() => envios.forEach(envio => envio.abortar()));
  for (let i = 0; i < quantidade; i++) {
    const logo = await foto(30 + i, 36).png().toBuffer();
    const req = http.request(api.origem + "/pedidos", {
      method: "POST", headers: { "Content-Type": "multipart/form-data; boundary=lote" }
    });
    const resposta = new Promise(resolve => {
      req.once("error", () => resolve(null));
      req.once("response", res => {
        const partes = [];
        res.on("data", x => partes.push(x));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers,
          dados: JSON.parse(Buffer.concat(partes)) }));
      });
    });
    req.write('--lote\r\nContent-Disposition: form-data; name="requestId"\r\n\r\n' + randomUUID() + '\r\n' +
      '--lote\r\nContent-Disposition: form-data; name="logo"; filename="marca.png"\r\nContent-Type: image/png\r\n\r\n');
    req.write(logo);
    envios.push({ resposta, abortar: () => req.destroy(),
      concluir() { req.end("\r\n--lote--\r\n"); return resposta; } });
    await ate(() => entradas.length === i + 1);
  }
  await ate(() => entradas.slice(0, 10).every(req => req.readableFlowing === true));
  return { ...api, entradas, envios };
}

test("20 clientes na mesma rede: dez envios ativos, dez aguardando sem leitura, ordem FIFO", async t => {
  const { entradas, envios, listar } = await lote(t, 20);
  const codigos = new Set();
  for (let i = 0; i < 10; i++) {
    assert.ok(entradas.slice(10 + i).every(req => req.readableFlowing === false && !req.file && !req.body));
    const res = await envios[i].concluir();
    assert.equal(res.status, 201);
    codigos.add(res.dados.codigo);
    await ate(() => entradas[10 + i].readableFlowing === true);
  }
  for (const res of await Promise.all(envios.slice(10).map(x => x.concluir()))) {
    assert.equal(res.status, 201);
    codigos.add(res.dados.codigo);
  }
  assert.equal(codigos.size, 20);
  assert.equal((await listar()).length, 20);
});

test("desistir durante a espera ou no upload cede a vaga ao próximo sem gerar pedido", async t => {
  const { entradas, envios, listar, soLogo } = await lote(t, 12);
  envios[10].abortar();
  await ate(() => entradas[10].destroyed);
  envios[3].abortar();
  await ate(() => entradas[11].readableFlowing === true);
  assert.equal((await envios[11].concluir()).status, 201);
  assert.equal((await soLogo()).status, 201);
  assert.equal((await listar()).length, 2);
});

test("espera expirada sinaliza reenvio automático e não retém a vaga", async t => {
  const { envios, listar, soLogo } = await lote(t, 11, { prazoFilaMs: 200 });
  const res = await envios[10].resposta;
  assert.equal(res.status, 503);
  assert.equal(res.headers["retry-after"], "3");
  assert.equal(res.dados.code, "NATAL_FILA");
  assert.equal(res.dados.retryAfter, 3);
  assert.deepEqual(await listar(), []);
  assert.equal((await envios[5].concluir()).status, 201);
  assert.equal((await soLogo()).status, 201);
});

test("repetição em lote devolve o mesmo código sem duplicar a produção", async t => {
  const { soLogo, listar } = await iniciar(t);
  const dados = { requestId: randomUUID() };
  const bytes = await foto(64, 64).png().toBuffer();
  const respostas = await Promise.all(Array.from({ length: 20 }, () => soLogo(dados, bytes)));
  assert.equal(respostas.filter(res => res.status === 201).length, 1);
  assert.equal(respostas.filter(res => res.status === 200).length, 19);
  const codigos = await Promise.all(respostas.map(async r => (await r.json()).codigo));
  assert.equal(new Set(codigos).size, 1);
  assert.equal((await listar()).length, 1);
});
