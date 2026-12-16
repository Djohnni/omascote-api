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
  assert.equal(elenco.version, 3);
  assert.ok(!Object.hasOwn(elenco, "sponsors"));
  assert.ok(!Object.hasOwn(elenco, "shirt"));
  assert.equal(elenco.createdAt, pedido.createdAt);
  assert.deepEqual(elenco.players.map(p => p.file), ["Jogadores/001 - César.jpg", "Jogadores/002 - César.jpg"]);
  const csv = zip.get("elenco.csv").toString();
  assert.ok(csv.startsWith("\uFEFF"));
  assert.match(csv, /"2";"César";"Jogadores\/002 - César.jpg";"Originais\/001.png"/);
  for (const p of elenco.players) {
    assert.equal(p.source, "recorte");
    assert.equal(p.uniform, null);
    assert.equal(p.review, true);
    assert.deepEqual(p.references, [p.file]);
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

test("camiseta preserva extensão real e bytes, inclusive transparência, sem virar referência de atleta", async t => {
  const { dir, saida, pedido } = await preparar(t);
  const file = "a".repeat(32);
  pedido.shirt = { file };
  const imagens = {
    png: await sharp({ create: { width: 62, height: 80, channels: 4, background: "#12345688" } }).png().toBuffer(),
    jpg: await amostra(80, 120, "red").jpeg().toBuffer(),
    webp: await amostra(80, 120, "blue").webp().toBuffer(),
    avif: await amostra(80, 120, "yellow").avif().toBuffer()
  };
  for (const [ext, bytes] of Object.entries(imagens)) {
    await fs.writeFile(path.join(dir, file), bytes);
    await gerarPacote(dir, pedido, saida);
    const zip = await entradas(saida);
    const dados = JSON.parse(zip.get("elenco.json"));
    assert.equal(dados.shirt, "Camiseta/camiseta." + ext);
    assert.deepEqual(zip.get(dados.shirt), bytes);
    assert.equal(zip.size, 7);
    assert.equal(dados.photos.length, 1);
    assert.ok(!Object.hasOwn(dados, "sponsors"));
    assert.ok(dados.players.every(p => !p.references.includes(dados.shirt)));
    await fs.unlink(saida);
  }
});

test("camiseta ausente no disco, inválida ou compartilhada com outro campo não cria ZIP parcial", async t => {
  const { dir, saida, pedido, foto, logo } = await preparar(t);
  const escudo = "a".repeat(32), grupo = "b".repeat(32), marca = "c".repeat(32);
  for (const [id, bytes] of [[escudo, logo], [grupo, foto], [marca, logo]]) await fs.writeFile(path.join(dir, id), bytes);
  pedido.logo.file = escudo;
  pedido.photos[0].file = grupo;
  pedido.sponsors = [{ file: marca }];
  for (const file of ["../externo", "escudo", "f".repeat(32), escudo, grupo, marca]) {
    await assert.rejects(gerarPacote(dir, { ...pedido, shirt: { file } }, saida));
    await assert.rejects(fs.access(saida), { code: "ENOENT" });
  }
});

test("sete patrocinadores preservam ordem, nomes, transparência e formato original sem recortes", async t => {
  const { dir, saida, pedido } = await preparar(t);
  const logos = [
    await sharp({create:{width:130,height:82,channels:4,background:"#abba0099"}}).png().toBuffer(),
    await amostra(42,90,"orange").webp().toBuffer(),
    await amostra(320,115,"gray").jpeg().toBuffer(),
    await amostra(128,250,"red").avif().toBuffer()
  ];
  const ids = ["1","2","3","4"].map(c=>c.repeat(32));
  for (const [i,id] of ids.entries()) await fs.writeFile(path.join(dir,id),logos[i]);
  pedido.sponsors = [
    {name:"Padaria",file:ids[0]}, {name:"Ótica", file:""}, {name:"Café",file:ids[1]},
    {name:"Academia"}, {name:"Loja",file:ids[2]}, {name:"Loja"}, {name:"Autopeças",file:ids[3]}
  ];
  await gerarPacote(dir,pedido,saida);
  const zip = await entradas(saida);
  const dados = JSON.parse(zip.get("elenco.json"));
  const caminhos = ["001.png", "", "003.webp", "", "005.jpg", "", "007.avif"];
  assert.equal(dados.version, 3);
  assert.equal(dados.players.length, 2);
  assert.equal(dados.photos.length, 1);
  assert.deepEqual(dados.sponsors, pedido.sponsors.map(({name},i)=>({
    order:i+1,name,file:caminhos[i] ? "Patrocinadores/"+caminhos[i] : ""
  })));
  assert.equal(zip.size, 6 + logos.length);
  assert.deepEqual(dados.sponsors.filter(s=>s.file).map(s=>zip.get(s.file)), logos);
  assert.ok(!zip.get("elenco.csv").includes("Padaria"));
});

test("ZIP mantém o nome vazio no elenco e a logo original para patrocinadores sem nome", async t => {
  const { dir, saida, pedido } = await preparar(t);
  const logo = await amostra(230, 70, "green").png().toBuffer();
  const ids = ["a", "b", "c"].map(c => c.repeat(32));
  for (const id of ids) await fs.writeFile(path.join(dir, id), logo);
  pedido.sponsors = [{ file: ids[0] }, { name: "", file: ids[1] }, { name: "   ", file: ids[2] }];
  await gerarPacote(dir, pedido, saida);
  const zip = await entradas(saida);
  const { sponsors } = JSON.parse(zip.get("elenco.json"));
  assert.deepEqual(sponsors, [1, 2, 3].map(order => ({
    order, name: "", file: "Patrocinadores/00" + order + ".png"
  })));
  for (const { file } of sponsors) assert.deepEqual(zip.get(file), logo);
});

test("arquivo de patrocinador ausente ou indevido não cria pacote parcial", async t => {
  const { dir, saida, pedido } = await preparar(t);
  for (const file of ["../externo", "f".repeat(32), "escudo", "grupo.jpg"]) {
    pedido.sponsors = [{ name:"Patrocínio", file }];
    await assert.rejects(gerarPacote(dir,pedido,saida));
    await assert.rejects(fs.access(saida), {code:"ENOENT"});
  }
  pedido.sponsors = [];
  await gerarPacote(dir,pedido,saida);
  assert.ok(!Object.hasOwn(JSON.parse((await entradas(saida)).get("elenco.json")), "sponsors"));
});

test("foto coletiva com apenas um jogador mantido conserva o recorte orientado e o nome seguro", async t => {
  const { dir, saida, pedido } = await preparar(t);
  const orig = await amostra(240, 640, "red")
    .composite([{ input: await amostra(240, 320, "blue").png().toBuffer(), left: 0, top: 0 }])
    .withMetadata({ orientation: 6 }).jpeg().toBuffer();
  await fs.writeFile(path.join(dir, "grupo.jpg"), orig);
  pedido.photos[0].group = true;
  const nome = '=1;"../../C:\\PRN<>*?|';
  pedido.players = [{ name: nome, photoId: "a", x: 0.8, y: 0.3, w: 0.2, h: 0.3 }];
  await gerarPacote(dir, pedido, saida);
  const zip = await entradas(saida);
  assert.deepEqual(zip.get("Originais/001.jpg"), orig);
  const { players, photos } = JSON.parse(zip.get("elenco.json"));
  assert.equal(photos[0].width, 640);
  assert.equal(photos[0].height, 240);
  assert.equal(players[0].name, nome);
  assert.equal(players[0].source, "recorte");
  assert.match(players[0].file, /^Jogadores\/001 - 1 C PRN\.jpg$/);
  assert.equal(players[0].crop.left + players[0].crop.width, 640);
  const img = sharp(zip.get(players[0].file));
  assert.equal((await img.metadata()).orientation, undefined);
  assert.ok((await img.stats()).channels[2].mean > 250);
  assert.ok(zip.get("elenco.csv").toString().includes(';"\'=1;""'));
});

test("JPEG individual em Jogadores conserva todos os bytes, inclusive dimensões e orientação EXIF", async t => {
  const { dir, saida, pedido } = await preparar(t);
  const original = await amostra(480, 800, "#218e4e")
    .withMetadata({ orientation: 6 }).jpeg({ quality: 87 }).toBuffer();
  await fs.writeFile(path.join(dir, "grupo.jpg"), original);
  pedido.players = [pedido.players[0]];
  await gerarPacote(dir, pedido, saida);
  const zip = await entradas(saida);
  const { players } = JSON.parse(zip.get("elenco.json"));
  assert.equal(players.length, 1);
  const [p] = players;
  assert.equal(p.source, "original");
  assert.equal(p.crop, null);
  assert.equal(p.uniform, null);
  assert.equal(p.review, false);
  assert.deepEqual(p.references, [p.file]);
  assert.equal(p.file, "Jogadores/001 - César.jpg");
  assert.equal(p.original, "Originais/001.jpg");
  assert.deepEqual(zip.get(p.original), original);
  assert.deepEqual(zip.get(p.file), original);
  const meta = await sharp(zip.get(p.file)).metadata();
  assert.equal(meta.width, 480);
  assert.equal(meta.height, 800);
  assert.equal(meta.orientation, 6);
});

function selecao(teste, area = {x:0,y:0,w:1,h:1}) {
  const bits=Buffer.alloc(8192);
  for (let i=0; i<65536; i++) {
    if (teste((i%256+.5)/256,(Math.floor(i/256)+.5)/256)) bits[i>>3] |= 1<<(i&7);
  }
  return {...area,mask:bits.toString("base64")};
}

test("duas referências por atleta preservam a ordem, escondem a outra camisa e não carregam a máscara", async t => {
  const {dir,saida,pedido,foto}=await preparar(t);
  pedido.players[0].uniform=selecao((x,y)=>x>.51 && x<.95 && y>.05 && y<.96);
  pedido.players[1].uniform=selecao((x,y)=>x>.11 && x<.97 && y>.06 && y<.96,{x:0,y:.015,w:.5,h:.98});
  await gerarPacote(dir,pedido,saida);
  const zip=await entradas(saida);
  const {players}=JSON.parse(zip.get("elenco.json"));
  assert.equal(zip.size,8);
  assert.deepEqual(zip.get("Originais/001.png"),foto);
  assert.ok(!zip.get("elenco.json").toString().includes("mask"));
  for (const [i,p] of players.entries()) {
    assert.equal(p.review,false);
    assert.equal(p.uniform,"Uniformes/00"+(i+1)+" - César.jpg");
    assert.deepEqual(p.references,[p.file,p.uniform]);
    assert.ok(zip.get("elenco.csv").toString().includes(p.uniform));
    assert.ok(p.uniformCrop.height>p.crop.height);
    for (const nome of p.references) {
      const img=sharp(zip.get(nome));
      const {data,info}=await img.raw().toBuffer({resolveWithObject:true});
      assert.equal(info.channels,3);
      let vistos=0;
      for (let k=0;k<data.length;k+=3) {
        const diferenca=(data[k+2]-data[k])*(i?-1:1);
        assert.ok(diferenca>-50,"a cor da outra camisa deve estar oculta");
        if(diferenca>120) vistos++;
      }
      assert.ok(vistos>info.width*info.height*.35);
    }
  }
});

test("uma máscara sem seleção confiável sinaliza revisão e nunca oferece o grupo como uniforme", async t => {
  const {dir,saida,pedido}=await preparar(t);
  pedido.players[0].uniform=selecao(()=>false);
  pedido.players[1].uniform=selecao(()=>true);
  await gerarPacote(dir,pedido,saida);
  const zip=await entradas(saida);
  for(const p of JSON.parse(zip.get("elenco.json")).players) {
    assert.equal(p.review,true);
    assert.equal(p.uniform,null);
    assert.deepEqual(p.references,[p.file]);
  }
  assert.match(zip.get("elenco.csv").toString(),/Separar uniforme manualmente/);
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

test("originais individuais em AVIF, PNG e WebP mantêm o formato verdadeiro e a ordem da fila", async t => {
  const { dir, saida, pedido, foto } = await preparar(t);
  await amostra(100, 140, "green").webp().toFile(path.join(dir, "logo.webp"));
  const avif = await amostra(320, 240, "blue").avif().toBuffer();
  const webp = await amostra(300, 240, "orange").webp().toBuffer();
  await fs.writeFile(path.join(dir, "atleta.avif"), avif);
  await fs.writeFile(path.join(dir, "foto-sem-extensao"), webp);
  pedido.logo.file = "logo.webp";
  pedido.photos.push({ id: "b", file: "atleta.avif" }, { id: "c", file: "foto-sem-extensao", group: false });
  pedido.players[0].photoId = "b";
  pedido.players.push({ ...pedido.players[0], name: "Vitória", photoId: "c" });
  await gerarPacote(dir, pedido, saida);
  const zip = await entradas(saida);
  assert.ok(zip.has("Escudo.webp"));
  const { players } = JSON.parse(zip.get("elenco.json"));
  assert.deepEqual(players.map(p => p.original), ["Originais/002.avif", "Originais/001.png", "Originais/003.webp"]);
  assert.deepEqual(players.map(p => p.file), [
    "Jogadores/001 - César.avif", "Jogadores/002 - César.png", "Jogadores/003 - Vitória.webp"
  ]);
  const csv = zip.get("elenco.csv").toString();
  for (const [i, original] of [avif, foto, webp].entries()) {
    const p = players[i];
    assert.equal(p.source, "original");
    assert.equal(p.crop, null);
    assert.deepEqual(zip.get(p.original), original);
    assert.deepEqual(zip.get(p.file), original);
    assert.ok(csv.includes(p.file));
  }
});

test("pedido misto intercala recortes da foto compartilhada com a foto individual intacta", async t => {
  const { dir, saida, pedido, foto } = await preparar(t);
  const individual = await amostra(360, 600, "gold").webp().toBuffer();
  await fs.writeFile(path.join(dir, "individual"), individual);
  pedido.photos.push({ id: "b", file: "individual" });
  pedido.players.splice(1, 0, { ...pedido.players[0], name: "Luan", photoId: "b" });
  await gerarPacote(dir, pedido, saida);
  const zip = await entradas(saida);
  const { players } = JSON.parse(zip.get("elenco.json"));
  assert.deepEqual(players.map(p => p.source), ["recorte", "original", "recorte"]);
  assert.deepEqual(players.map(p => p.file), [
    "Jogadores/001 - César.jpg", "Jogadores/002 - Luan.webp", "Jogadores/003 - César.jpg"
  ]);
  assert.deepEqual(zip.get("Originais/001.png"), foto);
  assert.deepEqual(zip.get("Originais/002.webp"), individual);
  assert.equal(players[1].crop, null);
  assert.deepEqual(zip.get(players[1].file), individual);
  for (const p of [players[0], players[2]]) {
    assert.equal(p.original, "Originais/001.png");
    const meta = await sharp(zip.get(p.file)).metadata();
    assert.equal(meta.format, "jpeg");
    assert.equal(meta.width, p.crop.width);
    assert.equal(meta.height, p.crop.height);
    assert.ok(meta.width < 600 && meta.height < 400);
  }
});
