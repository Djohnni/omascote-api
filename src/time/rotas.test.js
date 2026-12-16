"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const path = require("node:path");
const { setTimeout: esperar } = require("node:timers/promises");
const express = require("express");
const sharp = require("sharp");
const { createTimeRouter } = require("./rotas");
const { revisar, chaveTime } = require("./revisao");

test("a revisão usa o projeto de jogadores ou a configuração específica das homenagens", () => {
  const env = { OPENAI_API_KEY: " geral ", PLAYER_CREST_OPENAI_API_KEY: " jogadores " };
  assert.equal(chaveTime(env), "jogadores");
  assert.equal(chaveTime({ ...env, OMASCOTE_TIME_OPENAI_API_KEY: " equipe " }), "equipe");
  assert.equal(chaveTime({ ...env, PLAYER_CREST_OPENAI_API_KEY: " " }), "geral");
  assert.equal(chaveTime({}), undefined);
});

if (process.platform === "win32") sharp.cache(false);
const token = bytes => randomBytes(bytes).toString("hex");
const foto = (width, height, background) => sharp({ create: { width, height, channels: 3, background } });
const jogador = (photoId, name = "César") => ({ photoId, name, x: 0.2, y: 0.3, w: 0.15, h: 0.24 });
const uniforme = () => ({ x: 0.1, y: 0.2, w: 0.4, h: 0.8, mask: randomBytes(8192).toString("base64") });

async function sucesso(resposta) {
  const dados = await resposta.json();
  assert.ok(resposta.ok && dados.ok, resposta.status + " " + JSON.stringify(dados));
  return dados;
}

async function recusado(resposta) {
  assert.ok(resposta.status >= 400 && resposta.status < 500, "HTTP " + resposta.status);
  const dados = await resposta.json();
  assert.equal(dados.ok, false);
  assert.ok(dados.error);
}

async function iniciar(t, montarPacote) {
  const dataDir = await fs.mkdtemp(path.join(__dirname, ".teste-rotas-"));
  const clientes = { admin: { ativo: true }, cliente: { ativo: true, senha_hash: "DADO_PRIVADO" } };
  function authOpcional(req, res, next) {
    const usuario = req.get("Authorization")?.replace(/^Bearer /, "");
    req.user = Object.hasOwn(clientes, usuario) ? { whatsapp: usuario } : null;
    next();
  }
  function auth(req, res, next) {
    authOpcional(req, res, () => {
      if (!req.user) return res.status(401).json({ ok: false, error: "Sem token" });
      next();
    });
  }
  const chamadas = [];
  const app = express();
  app.use("/time", createTimeRouter({
    dataDir, auth, authOpcional, montarPacote, isAdmin: req => req.user?.whatsapp === "admin",
    readCustomers: () => clientes, ip: () => "127.0.0.1",
    avaliar: async (buffer, motivo) => {
      chamadas.push({ buffer, motivo });
      return { resultado: "rosto", rostos: [] };
    }
  }));
  app.use(express.json());
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    const fechado = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await fechado;
    assert.equal(path.dirname(dataDir), __dirname);
    assert.ok(path.basename(dataDir).startsWith(".teste-rotas-"));
    await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
  });
  await once(server, "listening");
  const origem = "http://127.0.0.1:" + server.address().port;
  const chave = token(32), logo = token(16), grupo = token(16);
  const jpg = await foto(960, 640, "#244698").jpeg().toBuffer();
  const png = await foto(300, 300, "#259824").png().toBuffer();

  function pedido(url, { key, user, method = "GET", body } = {}) {
    assert.ok(url.startsWith("/time/"), url);
    const headers = {};
    if (key) headers["x-time-key"] = key;
    if (user) headers.Authorization = "Bearer " + user;
    if (body && !(body instanceof FormData)) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(body);
    }
    return fetch(origem + url, {
      method, headers, body, redirect: "manual", signal: AbortSignal.timeout(10000)
    });
  }
  function enviar(id, imagem = jpg, key = chave) {
    const body = new FormData();
    const escudo = id === logo;
    body.append("arquivo", new Blob([imagem], { type: escudo ? "image/png" : "image/jpeg" }),
      escudo ? "escudo.png" : "foto.jpg");
    return pedido("/time/arquivo/" + id, { key, method: "POST", body });
  }
  async function carregar() {
    await sucesso(await enviar(logo, png));
    await sucesso(await enviar(grupo));
  }
  const concluir = (players, key = chave, escudo = logo) =>
    pedido("/time/concluir", { method: "POST", key, body: { logo: escudo, players } });
  const admin = (url, method = "GET", user = "admin") =>
    pedido("/time/admin/" + url, { method, user });
  async function listar() {
    return (await sucesso(await admin("pedidos"))).pedidos;
  }
  return { dataDir, clientes, chamadas, chave, grupo, logo, pedido, enviar, carregar, concluir, admin, listar };
}

test("preserva a indicação de foto coletiva quando só um atleta dela ficou na fila", async t => {
  const { dataDir, chave, grupo, logo, pedido, enviar, carregar, listar } = await iniciar(t);
  await carregar();
  const individual = token(16);
  await sucesso(await enviar(individual));
  const players = [{...jogador(grupo), uniform: uniforme()}, {...jogador(individual, "Bento"), uniform: null}];
  const fechar = groupPhotos => pedido("/time/concluir", {
    method: "POST", key: chave, body: { logo, players, groupPhotos }
  });
  await recusado(await fechar([token(16)]));
  await recusado(await fechar(grupo));
  await recusado(await fechar([]));
  await sucesso(await fechar([grupo]));
  const [reg] = await listar();
  const gravado = JSON.parse(await fs.readFile(path.join(dataDir, "homenagens", reg.id, "pedido.json"), "utf8"));
  assert.deepEqual(gravado.photos.map(p => [p.id, p.group]), [[grupo, true], [individual, false]]);
  assert.deepEqual(gravado.players[0].uniform, { x: 0.1, y: 0.2, w: 0.4, h: 0.8 });
  assert.equal(gravado.players[1].uniform, undefined);
});

test("rejeita referência fora da foto ou do centro do rosto, máscara malformada e revisão inválida", async t => {
  const { grupo, carregar, concluir, listar } = await iniciar(t);
  await carregar();
  const valido = uniforme();
  const zeros = Buffer.alloc(8192).toString("base64");
  const invalidos = [
    false, "máscara", [], {}, { ...valido, x: -0.01 }, { ...valido, w: 0 }, { ...valido, h: "0.8" },
    { ...valido, x: 0.31 }, { ...valido, y: 0.44, h: 0.5 }, { ...valido, w: 0.99 },
    { ...valido, h: 0.95 }, { ...valido, review: null }, { ...valido, review: "false" },
    { ...valido, mask: null }, { ...valido, mask: zeros.slice(0, -1) },
    { ...valido, mask: Buffer.alloc(8191).toString("base64") },
    { ...valido, mask: Buffer.alloc(8193).toString("base64") },
    { ...valido, mask: zeros.slice(0, -2) + "B=" }, { ...valido, mask: "!" + zeros.slice(1) }
  ];
  for (const uniform of invalidos) {
    await recusado(await concluir([{ ...jogador(grupo), uniform }, { ...jogador(grupo), x: 0.5 }]));
  }
  assert.deepEqual(await listar(), []);
});

test("apenas o gerador de download recebe as máscaras privadas na ordem correta", async t => {
  const pacotes = [];
  const { dataDir, grupo, carregar, pedido, concluir, listar, admin } = await iniciar(t,
    async (dir, dados, saida) => {
      pacotes.push(dados);
      await new Promise(resolve=>saida.end("ok",resolve));
    });
  await carregar();
  const a = { ...uniforme(), review: true };
  const b = { ...uniforme(), x: 0.6, review: false };
  const fila = [
    { ...jogador(grupo), uniform: { ...a, descartado: "privado" } },
    { ...jogador(grupo, "Luan"), x: 0.45, uniform: null },
    { ...jogador(grupo, "Bento"), x: 0.7, uniform: b }
  ];
  await sucesso(await concluir(fila));
  const lista = await listar();
  const { id } = lista[0];
  const pasta = path.join(dataDir, "homenagens", id);
  const privado = path.join(pasta, "mascaras.json");
  const lerMeta = async () => JSON.parse(await fs.readFile(path.join(pasta, "pedido.json"), "utf8"));
  assert.ok(!JSON.stringify(lista).includes("uniform"));
  assert.ok(!JSON.stringify(lista).includes(a.mask));
  assert.deepEqual(JSON.parse(await fs.readFile(privado, "utf8")), [a.mask, null, b.mask]);
  const antes = await lerMeta();
  assert.ok(!JSON.stringify(antes).includes('"mask"'));
  assert.ok(!JSON.stringify(antes).includes("descartado"));
  const obterLink = async () => {
    const r = await sucesso(await admin(id + "/download", "POST"));
    assert.equal(r.status, "ready");
    return r.url;
  };
  const url = await obterLink();
  assert.equal(pacotes.length, 0);
  assert.equal(await (await pedido(url)).text(), "ok");
  assert.deepEqual(pacotes[0].players.map(p => p.uniform), [a, undefined, b]);
  let depois = await lerMeta();
  for (let i = 0; i < 100 && !depois.downloadedAt; i++) {
    await esperar(50);
    depois = await lerMeta();
  }
  assert.ok(depois.downloadedAt);
  assert.deepEqual(depois.players, antes.players);

  // Pedidos antigos ou sem os bits ainda devem ser baixados.
  await fs.unlink(privado);
  assert.equal(await (await pedido(await obterLink())).text(), "ok");
  assert.ok(pacotes[1].players.every(p => p.uniform === undefined));
});

test("uma foto coletiva gera um pedido privado e um ZIP completo, removível após a baixa", async t => {
  const { dataDir, clientes, chamadas, chave, grupo, pedido, enviar, carregar, concluir, admin, listar } = await iniciar(t);
  await carregar();
  await sucesso(await enviar(grupo));
  const players = [jogador(grupo), { ...jogador(grupo, "Luan"), x: 0.65 }];
  const resposta = await sucesso(await concluir(players));
  assert.ok(resposta.code);
  assert.equal(resposta.sponsors, 0);
  assert.equal((await sucesso(await concluir(players))).code, resposta.code);
  assert.equal(chamadas.length, 0);
  assert.equal((await admin("pedidos", "GET", null)).status, 401);
  assert.equal((await admin("pedidos", "GET", "cliente")).status, 403);
  clientes.admin.ativo = false;
  assert.equal((await admin("pedidos")).status, 403);
  clientes.admin.ativo = true;
  const lista = await listar();
  assert.equal(lista.length, 1);
  const [registro] = lista;
  assert.equal(registro.code, resposta.code);
  assert.equal(registro.players, 2);
  assert.equal(registro.photos, 1);
  assert.equal(registro.sponsors, 0);
  assert.ok(!registro.downloadedAt);
  assert.match(String(registro.firstNames), /César/);
  const detalhes = JSON.stringify(lista);
  for (const privado of [chave, "DADO_PRIVADO", path.basename(dataDir)]) {
    assert.ok(!detalhes.includes(privado));
  }
  const id = registro.id;
  const iniciarDownload = () => admin(id + "/download", "POST");
  assert.equal((await admin(id + "/download", "POST", "cliente")).status, 403);
  assert.equal((await admin(id, "DELETE", "cliente")).status, 403);
  await recusado(await admin(id, "DELETE"));
  let arquivo = await sucesso(await iniciarDownload());
  for (let i = 0; i < 5 && arquivo.status === "preparing"; i++) {
    await esperar(2000);
    arquivo = await sucesso(await iniciarDownload());
  }
  assert.equal(arquivo.status, "ready");
  assert.match(arquivo.url, /^\/time\/baixar\/.+/);
  assert.ok(!arquivo.url.includes(chave));
  await recusado(await admin(id, "DELETE"));
  const baixa = await pedido(arquivo.url);
  assert.equal(baixa.status, 200);
  assert.match(baixa.headers.get("content-disposition"), /attachment/i);
  assert.match(baixa.headers.get("cache-control"), /no-store/i);
  const zip = Buffer.from(await baixa.arrayBuffer());
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.ok(!zip.includes("Camiseta/"));
  assert.ok(!Object.hasOwn(JSON.parse(await fs.readFile(path.join(dataDir, "homenagens", id, "pedido.json"), "utf8")), "shirt"));
  assert.equal((await pedido(arquivo.url)).status, 404);
  for (const arquivo of ["elenco.csv", "elenco.json", "Escudo.png", "Originais/001.jpg",
    "Jogadores/001 - César.jpg", "Jogadores/002 - Luan.jpg"]) assert.ok(zip.includes(arquivo), arquivo);
  assert.ok(!zip.includes(chave));
  let [final] = await listar();
  for (let i = 0; i < 20 && !final.downloadedAt; i++) {
    await esperar(50);
    [final] = await listar();
  }
  assert.ok(final.downloadedAt);
  const reserva = await sucesso(await iniciarDownload());
  await sucesso(await admin(id, "DELETE"));
  assert.deepEqual(await listar(), []);
  assert.equal((await pedido(reserva.url)).status, 404);
});

test("cada envio usa sua própria chave, exige imagens válidas e valida os dados da fila", async t => {
  const { enviar, carregar, concluir, grupo, logo, listar, chamadas } = await iniciar(t);
  await recusado(await enviar(grupo, undefined, ""));
  await recusado(await enviar(grupo, undefined, "invalida"));
  await recusado(await enviar("invalido"));
  await recusado(await enviar(token(16), Buffer.from("arquivo de texto")));
  await carregar();
  const p = jogador(grupo);
  const outraChave = token(32);
  const outraFoto = token(16);
  await sucesso(await enviar(outraFoto, undefined, outraChave));
  await recusado(await concluir([p], outraChave, logo));
  await recusado(await concluir([jogador(outraFoto)]));
  await recusado(await concluir([p], undefined, token(16)));
  for (const invalido of [[], [{ ...p, name: "  " }], [{ ...p, x: -0.01 }],
    [{ ...p, w: 0 }], [{ ...p, y: 0.99 }], [{ ...p, h: null }],
    [{ ...p, x: 1, w: 0.0000001 }], [{ ...p, y: 1, h: 0.0000001 }]]) {
    await recusado(await concluir(invalido));
  }
  assert.deepEqual(await listar(), []);
  assert.equal(chamadas.length, 0);
});

test("sete patrocinadores com e sem logo acompanham o elenco, na ordem, com recibo idempotente", async t => {
  const {dataDir, carregar, enviar, grupo, logo, pedido, chave, listar, admin, chamadas} = await iniciar(t);
  assert.equal((await sucesso(await pedido("/time/sistema/status"))).sponsors, true);
  await carregar();
  const marca = token(16), removida = token(16), outra = token(16);
  const png = await foto(310, 60, "#447755").png().toBuffer();
  await sucesso(await enviar(removida));
  await sucesso(await enviar(marca, png));
  await sucesso(await enviar(outra));
  const sponsors = [
    { name: "   Farma\u0301cia ", file: marca, order: 88, extra: "descartar" },
    { name: "Mercado", file: "" }, { name: "Padaria" }, { name: "Oficina", file: outra },
    { name: "Posto" }, { name: "Gráfica" }, { name: "Serralheria" }
  ];
  const players = [{...jogador(grupo),uniform:uniforme()}, {...jogador(grupo, "Luan"), x:0.65}];
  const fechar = lista => pedido("/time/concluir", {
    method:"POST",key:chave,body:{logo,players,sponsors:lista}
  });
  const recibo = await sucesso(await fechar(sponsors));
  assert.equal(recibo.sponsors, 7);
  assert.deepEqual(await sucesso(await fechar([])), recibo);
  const [p] = await listar();
  assert.equal(p.players, 2);
  assert.equal(p.photos, 1);
  assert.equal(p.sponsors, 7);
  assert.ok(!JSON.stringify(p).includes(marca));
  const dir = path.join(dataDir, "homenagens", p.id);
  const salvo = JSON.parse(await fs.readFile(path.join(dir, "pedido.json"), "utf8"));
  assert.deepEqual(salvo.sponsors, sponsors.map(({name,file = ""})=>({name:name.trim().normalize("NFC"),file})));
  assert.deepEqual(await fs.readFile(path.join(dir, marca)), png);
  assert.ok(!(await fs.readdir(dir)).includes(removida));
  const download = await sucesso(await admin(p.id+"/download", "POST"));
  const zip = Buffer.from(await (await pedido(download.url)).arrayBuffer());
  assert.ok(zip.includes("Patrocinadores/001.png"));
  assert.ok(zip.includes("Patrocinadores/004.jpg"));
  assert.ok(zip.includes("Farmácia"));
  assert.ok(!zip.includes(marca));
  assert.equal(chamadas.length, 0);
});

test("concluir guarda logo sem nome e nome sem logo, mantendo ordem e recibo", async t => {
  const { dataDir, carregar, enviar, grupo, logo, pedido, chave, listar, admin } = await iniciar(t);
  await carregar();
  const marcas = [token(16), token(16), token(16)];
  for (const id of marcas) await sucesso(await enviar(id));
  const sponsors = [
    { file: marcas[0] }, { name: "   ", file: marcas[1] },
    { name: "", file: marcas[2] }, { name: "  Mercado  " }
  ];
  const recibo = await sucesso(await pedido("/time/concluir", {
    method: "POST", key: chave, body: { logo, players: [jogador(grupo)], sponsors }
  }));
  assert.equal(recibo.sponsors, 4);
  const [registro] = await listar();
  assert.equal(registro.sponsors, 4);
  const caminho = path.join(dataDir, "homenagens", registro.id, "pedido.json");
  assert.deepEqual(JSON.parse(await fs.readFile(caminho, "utf8")).sponsors, [
    ...marcas.map(file => ({ name: "", file })), { name: "Mercado", file: "" }
  ]);
  const download = await sucesso(await admin(registro.id + "/download", "POST"));
  const zip = Buffer.from(await (await pedido(download.url)).arrayBuffer());
  for (const posicao of ["001", "002", "003"]) assert.ok(zip.includes("Patrocinadores/" + posicao + ".jpg"));
  assert.ok(!zip.includes("Patrocinadores/004."));
});

test("recusa patrocinadores inválidos, arquivos repetidos ou de outro envio e permite corrigir", async t => {
  const { carregar, enviar, grupo, logo, pedido, chave, listar, chamadas } = await iniciar(t);
  await carregar();
  const file = token(16), externo = token(16), name = "Loja";
  await sucesso(await enviar(file));
  await sucesso(await enviar(externo, undefined, token(32)));
  const fechar = sponsors => pedido("/time/concluir", {
    method:"POST",key:chave,body:{logo,players:[jogador(grupo)],sponsors}
  });
  for (const invalido of [
    null, {}, "teste", [null], [false], [{}], [{name:12}], [{name:"  "}],
    [{file:""}], [{name:" ",file:""}], [{name:12,file}], [{name:null,file}], [{name:[],file}],
    [{name:"a".repeat(81),file}], [{name:"A\u0000B",file}], [{file:null}], [{file:"../foto"}],
    [{file:logo}], [{file:grupo}], [{file},{file}], [{file:externo}], [{file:token(16)}],
    [{name:"a".repeat(81)}], [{name:"A\u202eB"}], [{name:"A\u0000B"}], [{name:"A\ud800"}],
    [{name,file:null}], [{name,file:[file]}], [{name,file:"../foto"}], [{name,file:logo}],
    [{name,file:grupo}], [{name,file},{name:"Outra",file}], [{name,file:externo}],
    [{name,file:token(16)}], Array.from({length:101},()=>({name}))
  ]) await recusado(await fechar(invalido));
  assert.deepEqual(await listar(), []);
  await sucesso(await fechar([{name:"A".repeat(80),file}]));
  assert.equal((await listar())[0].sponsors, 1);
  assert.equal(chamadas.length, 0);
});

test("camiseta opcional tem envio exclusivo, fica no pedido e no ZIP, separada do elenco e das marcas", async t => {
  const { dataDir, carregar, enviar, grupo, logo, pedido, chave, listar, admin, chamadas } = await iniciar(t);
  const status = await sucesso(await pedido("/time/sistema/status"));
  assert.equal(status.shirt, true);
  assert.equal(status.sponsorNameOptional, true);
  await carregar();
  const camisa = token(16), marca = token(16), externa = token(16), substituida = token(16);
  const imagem = await foto(180, 220, "red").webp().toBuffer();
  await sucesso(await enviar(camisa, imagem));
  await sucesso(await enviar(marca));
  await sucesso(await enviar(substituida));
  await sucesso(await enviar(externa, imagem, token(32)));
  const fechar = shirt => pedido("/time/concluir", {
    method: "POST", key: chave, body: { logo, players: [jogador(grupo)], sponsors: [{ file: marca }], shirt }
  });
  for (const invalida of [null, "", 1, false, [camisa], { file: camisa }, "../camisa", "a".repeat(33),
    logo, grupo, marca, externa, token(16)]) await recusado(await fechar(invalida));
  assert.deepEqual(await listar(), []);
  const recibo = await sucesso(await fechar(camisa));
  assert.deepEqual(await sucesso(await fechar(substituida)), recibo);
  const [registro] = await listar();
  assert.equal(registro.photos, 1);
  assert.equal(registro.sponsors, 1);
  assert.ok(!JSON.stringify(registro).includes(camisa));
  const dir = path.join(dataDir, "homenagens", registro.id);
  const salvo = JSON.parse(await fs.readFile(path.join(dir, "pedido.json"), "utf8"));
  assert.deepEqual(salvo.shirt, { file: camisa });
  assert.deepEqual(salvo.photos.map(p => p.file), [grupo]);
  assert.deepEqual(salvo.sponsors, [{ name: "", file: marca }]);
  assert.deepEqual(await fs.readFile(path.join(dir, camisa)), imagem);
  assert.ok(!(await fs.readdir(dir)).includes(substituida));
  const download = await sucesso(await admin(registro.id + "/download", "POST"));
  const zip = Buffer.from(await (await pedido(download.url)).arrayBuffer());
  assert.ok(zip.includes("Camiseta/camiseta.webp"));
  assert.ok(zip.includes("Patrocinadores/001.jpg"));
  assert.ok(!zip.includes(camisa));
  assert.equal(chamadas.length, 0);
});

test("100 fotos individuais, 100 logos, escudo e camiseta cabem juntos sem alterar os limites", async t => {
  const { carregar, enviar, grupo, pedido, chave, logo, listar, chamadas } = await iniciar(t);
  await carregar();
  const fila = [jogador(grupo)];
  for (let i = 1; i < 100; i++) {
    const fotoId = token(16);
    await sucesso(await enviar(fotoId));
    fila.push(jogador(fotoId, "Atleta " + (i + 1)));
  }
  const sponsors = Array.from({length:100}, (_,i)=>({ name:"Marca "+(i+1), file:token(16) }));
  const png = await foto(60, 30, "#559922").png().toBuffer();
  for (const {file} of sponsors) await sucesso(await enviar(file, png));
  const shirt = token(16);
  await sucesso(await enviar(shirt));
  const recibo = await sucesso(await pedido("/time/concluir", {
    method:"POST",key:chave,body:{logo,players:fila,sponsors,shirt}
  }));
  const [registro] = await listar();
  assert.equal(registro.sponsors, 100);
  assert.equal(recibo.sponsors, 100);
  assert.equal(registro.players, 100);
  assert.equal(registro.photos, 100);
  assert.equal(chamadas.length, 0);
});

test("a fila aceita cem rostos com máscaras em uma única foto e recusa excesso de tamanho", async t => {
  const { dataDir, grupo, carregar, concluir, listar } = await iniciar(t);
  await carregar();
  const fila = Array.from({ length: 100 }, (_, i) => ({
    name: "Atleta " + (i + 1), photoId: grupo,
    x: (i % 10) / 10, y: Math.floor(i / 10) / 10, w: 0.07, h: 0.07,
    uniform: { ...uniforme(), x: (i % 10) / 10, y: Math.floor(i / 10) / 10, w: 0.1, h: 0.1 }
  }));
  await recusado(await concluir([...fila, jogador(grupo)]));
  await recusado(await concluir([{ ...jogador(grupo), excesso: "x".repeat(1250 * 1024) }]));
  assert.deepEqual(await listar(), []);
  await sucesso(await concluir(fila));
  const [pedido] = await listar();
  assert.equal(pedido.players, 100);
  assert.equal(pedido.photos, 1);
  const pasta = path.join(dataDir, "homenagens", pedido.id);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(pasta, "mascaras.json"), "utf8")),
    fila.map(p => p.uniform.mask));
  assert.ok((await fs.stat(path.join(pasta, "pedido.json"))).size < 64 * 1024);
});

test("uma classificação segura ou um motivo desconhecido nunca aciona a avaliação externa", async t => {
  const { chamadas, chave, pedido } = await iniciar(t);
  const jpeg = await foto(192, 192, "#7da287").jpeg().toBuffer();
  function avaliar(motivo, score) {
    const body = new FormData();
    body.append("motivo", motivo);
    body.append("score", String(score));
    body.append("arquivo", new Blob([jpeg], { type: "image/jpeg" }), "recorte.jpg");
    return pedido("/time/revisar", { key: chave, method: "POST", body });
  }
  for (const par of [["incerto", 0.65], ["incerto", 0.99], ["livre", 0.12], ["incerto", -1]]) {
    const res = await avaliar(...par);
    assert.ok(res.status < 500);
    await res.arrayBuffer();
  }
  assert.equal(chamadas.length, 0);
  await sucesso(await avaliar("incerto", 0.55));
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].motivo, "incerto");
  assert.equal((await sharp(chamadas[0].buffer).metadata()).format, "jpeg");
});

test("revisão usa somente uma imagem reduzida, sem EXIF, e descarta coordenadas inválidas", async () => {
  const jpg = await foto(1600, 960, "#ed872d").jpeg().withMetadata().toBuffer();
  let chamada;
  const resposta = { resultado: "rosto", rostos: [
    { x: 0.1, y: 0.5, w: 0.1, h: 0.1 }, { x: 1.1, y: 0, w: 0.2, h: 0.3 },
    { x: 0.1, y: 0.3, w: -0.1, h: 0.1 }, { x: 0.2, y: 0.3, w: 0.1, h: 0.9 }
  ] };
  const request = async (url, options) => {
    assert.match(url, /\/v1\/responses$/);
    chamada = JSON.parse(options.body);
    const content = [{ type: "output_text", text: JSON.stringify(resposta) }];
    return { ok: true, json: async () => ({ output: [{ content }] }) };
  };
  for (const [motivo, max] of [["ausente", 1280], ["incerto", 384]]) {
    const resultado = await revisar(jpg, motivo, { apiKey: "teste", request });
    assert.equal(chamada.store, false);
    const imagens = chamada.input.flatMap(i => i.content).filter(i => i.type === "input_image");
    assert.equal(imagens.length, 1);
    const meta = await sharp(Buffer.from(imagens[0].image_url.split(",")[1], "base64")).metadata();
    assert.ok(meta.width <= max && meta.height <= max);
    assert.equal(meta.exif, undefined);
    assert.deepEqual(resultado.rostos, motivo === "ausente" ? [resposta.rostos[0]] : []);
  }
  assert.equal(await revisar(jpg, "ausente", { apiKey: "", request }), null);
});
