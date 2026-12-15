"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const sharp = require("sharp");
const { gerarPacote } = require("./pacote");

// Evita que o cache do libvips mantenha os arquivos de teste abertos no Windows.
if (process.platform === "win32") sharp.cache(false);

// Leitor mínimo para as amostras ZIP STORE destes testes, sem dependências novas.
async function entradas(caminho) {
  const zip = await fs.readFile(caminho);
  const final = zip.length - 22;
  assert.equal(zip.readUInt32LE(final), 0x06054b50);
  const total = zip.readUInt16LE(final + 10);
  let pos = zip.readUInt32LE(final + 16);
  const arquivos = new Map();
  for (let i = 0; i < total; i++) {
    assert.equal(zip.readUInt32LE(pos), 0x02014b50);
    assert.equal(zip.readUInt16LE(pos + 10), 0);
    const base = zip.readUInt32LE(pos + 42);
    const inicio = base + 30 + zip.readUInt16LE(base + 26) + zip.readUInt16LE(base + 28);
    const bytes = zip.readUInt32LE(pos + 24);
    const n = zip.readUInt16LE(pos + 28);
    const nome = zip.toString("utf8", pos + 46, pos + 46 + n);
    assert.ok(!arquivos.has(nome));
    arquivos.set(nome, zip.subarray(inicio, inicio + bytes));
    pos += 46 + n + zip.readUInt16LE(pos + 30) + zip.readUInt16LE(pos + 32);
  }
  assert.equal(pos, final);
  return arquivos;
}

const amostra = (width, height, background) => sharp({ create: { width, height, channels: 3, background } });

async function preparar(t) {
  const temp = await fs.mkdtemp(path.join(__dirname, ".teste-elenco-"));
  t.after(async () => {
    assert.equal(path.dirname(temp), __dirname);
    assert.ok(path.basename(temp).startsWith(".teste-elenco-"));
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 3 });
  });
  const dir = path.join(temp, "pedido");
  const saida = path.join(temp, "time.zip");
  await fs.mkdir(dir);
  const logo = await amostra(64, 64, "#008747").png().toBuffer();
  const foto = await amostra(600, 400, "red")
    .composite([{ input: await amostra(300, 400, "blue").png().toBuffer(), left: 300, top: 0 }])
    .png().toBuffer();
  await fs.writeFile(path.join(dir, "escudo"), logo);
  await fs.writeFile(path.join(dir, "grupo.jpg"), foto);
  const pedido = {
    id: "pedido-teste", createdAt: "2026-12-15T09:00:00Z",
    logo: { file: "escudo" }, photos: [{ id: "a", file: "grupo.jpg" }],
    players: [
      { name: "César", photoId: "a", x: 0.52, y: 0.3, w: 0.16, h: 0.24 },
      { name: "César", photoId: "a", x: 0.32, y: 0.3, w: 0.16, h: 0.24 }
    ]
  };
  return { temp, dir, saida, foto, logo, pedido };
}

test("arquivos originais exatos, fila com homônimos e recortes sem o rosto vizinho", async t => {
  const { dir, saida, foto, logo, pedido } = await preparar(t);
  assert.equal(await gerarPacote(dir, pedido, saida), saida);
  const zip = await entradas(saida);
  assert.equal(zip.size, 6);
  assert.deepEqual(zip.get("Escudo.png"), logo);
  assert.deepEqual(zip.get("Originais/001.png"), foto);
  assert.deepEqual(await fs.readFile(path.join(dir, "grupo.jpg")), foto);
  const elenco = JSON.parse(zip.get("elenco.json"));
  assert.equal(elenco.id, pedido.id);
  assert.equal(elenco.createdAt, pedido.createdAt);
  assert.deepEqual(elenco.players.map(p => p.file), ["Jogadores/001 - César.jpg", "Jogadores/002 - César.jpg"]);
  const csv = zip.get("elenco.csv").toString();
  assert.ok(csv.startsWith("\uFEFF"));
  assert.match(csv, /"2";"César";"Jogadores\/002 - César.jpg";"Originais\/001.png"/);
  for (const p of elenco.players) {
    assert.ok(p.crop.height > 200);
    assert.ok(p.crop.top < 90);
    const img = sharp(zip.get(p.file));
    const meta = await img.metadata();
    assert.equal(meta.format, "jpeg");
    assert.equal(meta.width, p.crop.width);
    assert.equal(meta.height, p.crop.height);
    const cor = (await img.stats()).channels;
    assert.ok(cor[p.order === 1 ? 2 : 0].mean > 252);
    assert.ok(cor[p.order === 1 ? 0 : 2].mean < 3);
  }
});

test("auto-orientação EXIF e nome seguro no Windows e no Excel", async t => {
  const { dir, saida, pedido } = await preparar(t);
  const orig = await amostra(240, 640, "red")
    .composite([{ input: await amostra(240, 320, "blue").png().toBuffer(), left: 0, top: 0 }])
    .withMetadata({ orientation: 6 }).jpeg().toBuffer();
  await fs.writeFile(path.join(dir, "grupo.jpg"), orig);
  const nome = '=1;"../../C:\\PRN<>*?|';
  pedido.players = [{ name: nome, photoId: "a", x: 0.8, y: 0.3, w: 0.2, h: 0.3 }];
  await gerarPacote(dir, pedido, saida);
  const zip = await entradas(saida);
  assert.deepEqual(zip.get("Originais/001.jpg"), orig);
  const { players, photos } = JSON.parse(zip.get("elenco.json"));
  assert.equal(photos[0].width, 640);
  assert.equal(photos[0].height, 240);
  assert.equal(players[0].name, nome);
  assert.match(players[0].file, /^Jogadores\/001 - 1 C PRN\.jpg$/);
  assert.equal(players[0].crop.left + players[0].crop.width, 640);
  const img = sharp(zip.get(players[0].file));
  assert.equal((await img.metadata()).orientation, undefined);
  assert.ok((await img.stats()).channels[2].mean > 250);
  assert.ok(zip.get("elenco.csv").toString().includes(';"\'=1;""'));
});

test("100 jogadores em uma única imagem e limite na fila", async t => {
  const { dir, saida, pedido } = await preparar(t);
  pedido.players = Array.from({ length: 100 }, (_, i) => ({
    photoId: "a", name: "Ana", x: i % 10 / 10, y: Math.floor(i / 10) / 10, w: 0.08, h: 0.08
  }));
  await gerarPacote(dir, pedido, saida);
  const zip = await entradas(saida);
  assert.equal(zip.size, 104);
  assert.ok(zip.has("Jogadores/100 - Ana.jpg"));
  pedido.players.push(pedido.players[0]);
  await assert.rejects(gerarPacote(dir, pedido, saida), /elenco_invalido/);
  assert.equal((await entradas(saida)).size, 104);
});

test("nenhum ZIP incompleto em erros de caminho, coordenadas, referência ou gravação", async t => {
  const { temp, dir, saida, pedido } = await preparar(t);
  pedido.logo.file = "../externo";
  await assert.rejects(gerarPacote(dir, pedido, saida), /caminho_imagem_invalido/);
  pedido.logo.file = "escudo";
  pedido.players[0].photoId = "b";
  await assert.rejects(gerarPacote(dir, pedido, saida), /jogador_invalido/);
  pedido.players[0].photoId = "a";
  pedido.players[0].w = 2;
  await assert.rejects(gerarPacote(dir, pedido, saida), /coordenadas_invalidas/);
  pedido.players[0].w = 0.16;
  await assert.rejects(gerarPacote(dir, pedido, path.join(temp, "inexistente", "time.zip")));
  await assert.rejects(gerarPacote(dir, pedido, dir));
  assert.deepEqual(await fs.readdir(temp), ["pedido"]);
});

test("WebP e AVIF preservados, coordenadas de fotos distintas e ordem estável", async t => {
  const { dir, saida, pedido } = await preparar(t);
  await amostra(100, 140, "green").webp().toFile(path.join(dir, "logo.webp"));
  await amostra(320, 240, "blue").avif().toFile(path.join(dir, "atleta.avif"));
  pedido.logo.file = "logo.webp";
  pedido.photos.push({ id: "b", file: "atleta.avif" });
  pedido.players[0].photoId = "b";
  await gerarPacote(dir, pedido, saida);
  const zip = await entradas(saida);
  assert.ok(zip.has("Escudo.webp"));
  assert.deepEqual(zip.get("Originais/002.avif"), await fs.readFile(path.join(dir, "atleta.avif")));
  assert.deepEqual(JSON.parse(zip.get("elenco.json")).players.map(p => p.original), ["Originais/002.avif", "Originais/001.png"]);
});
