"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { pipeline } = require("node:stream/promises");
const { ZipArchive } = require("archiver");
const sharp = require("sharp");
const { prepararUniforme, referencia, camisetaValida } = require("./uniformes");
const { validarPatrocinadores } = require("./patrocinadores");

const opcoes = { limitInputPixels: 60_000_000, failOn: "error" };
const numero = n => String(n).padStart(3, "0");

function nomeArquivo(nome) {
  // O prefixo numérico também resolve nomes iguais e dispositivos reservados do Windows.
  const seguro = nome.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}_'’()-]+/gu, " ");
  return Array.from(seguro.trim()).slice(0, 60).join("").trim() || "Jogador";
}

function campoCSV(valor) {
  let campo = String(valor).replace(/[\r\n\t]+/g, " ").trim();
  if (/^[=+\-@]/u.test(campo.normalize("NFKC"))) campo = "'" + campo;
  return '"' + campo.replace(/"/g, '""') + '"';
}

function montarCSV(jogadores) {
  const linhas = [["Ordem", "Nome", "Foto para a arte", "Foto original", "Referência", "Corpo e uniforme", "Conferência"]];
  for (const p of jogadores) linhas.push([p.order, p.name, p.file, p.original,
    p.source === "original" ? "Foto inteira" : "Rosto", p.uniform || "",
    p.review ? (p.uniform ? "Conferir recorte" : "Separar uniforme manualmente") : ""]);
  return "\uFEFF" + linhas.map(linha => linha.map(campoCSV).join(";")).join("\r\n") + "\r\n";
}

async function abrirImagem(raiz, arquivo, destino) {
  if (typeof arquivo !== "string" || !arquivo || path.isAbsolute(arquivo) ||
      arquivo.includes(":") || arquivo.split(/[\\/]/).includes("..")) {
    throw new Error("caminho_imagem_invalido");
  }
  const origem = await fs.promises.realpath(path.resolve(raiz, arquivo));
  const relativo = path.relative(raiz, origem);
  if (!relativo || relativo === ".." || relativo.startsWith(".." + path.sep) ||
      path.isAbsolute(relativo) || (destino && !path.relative(origem, destino)) ||
      !(await fs.promises.stat(origem)).isFile()) {
    throw new Error("caminho_imagem_invalido");
  }
  const meta = await sharp(origem, opcoes).metadata();
  const ext = meta.format === "heif" && meta.compression === "av1" ? "avif" :
    { jpeg: "jpg", png: "png", webp: "webp", avif: "avif" }[meta.format];
  if (!ext || meta.pages > 1) throw new Error("formato_imagem_invalido");
  const { width, height } = meta.autoOrient;
  return { origem, ext, width, height };
}

function validarRosto(atleta) {
  const { x, y, w, h } = atleta;
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0 ||
      x < 0 || y < 0 || x >= 1 || y >= 1 || x + w > 1.000001 || y + h > 1.000001) {
    throw new Error("coordenadas_invalidas");
  }
}

function recorte(atleta, vizinhos, foto) {
  const { x, y, w, h } = atleta;
  // Margens para cabelo e ombros. Se outro rosto entrar no retrato, limitar
  // pelo espaço entre as duas faces no eixo onde elas estão mais separadas.
  let l = x - w * 0.52, r = x + 1.52 * w;
  let t = y - h * 0.52, b = y + 2.04 * h;
  for (const v of vizinhos) {
    if (v === atleta || v.x >= x + 1.52 * w || v.x + v.w <= x - 0.52 * w ||
        v.y >= y + 2.04 * h || v.y + v.h <= y - 0.52 * h) continue;
    const dx = Math.max(v.x - x - w, x - v.x - v.w) / w;
    const dy = Math.max(v.y - y - h, y - v.y - v.h) / h;
    if (dx >= dy) {
      if (v.x + v.w / 2 < x + w / 2) l = Math.max(l, Math.min(x, (x + v.x + v.w) / 2));
      else r = Math.min(r, Math.max(x + w, (x + w + v.x) / 2));
    } else {
      if (v.y + v.h / 2 < y + h / 2) t = Math.max(t, Math.min(y, (y + v.y + v.h) / 2));
      else b = Math.min(b, Math.max(y + h, (y + h + v.y) / 2));
    }
  }
  const left = Math.max(0, Math.floor(l * foto.width));
  const top = Math.max(0, Math.floor(t * foto.height));
  const width = Math.min(foto.width, Math.ceil(r * foto.width)) - left;
  const height = Math.min(foto.height, Math.ceil(b * foto.height)) - top;
  return { left, top, width, height };
}

async function preparar(raiz, pedido, destino) {
  const { id, createdAt, logo, photos, players } = pedido;
  if (!Array.isArray(players) || !players.length || players.length > 100 ||
      !Array.isArray(photos) || !photos.length) throw new Error("elenco_invalido");
  const sponsors = validarPatrocinadores(pedido);
  const escudo = await abrirImagem(raiz, logo.file, destino);
  const arquivos = new Map();
  const dados = { version: 3, id, createdAt, logo: { file: "Escudo." + escudo.ext }, photos: [], players: [] };
  let camiseta;
  if (pedido.shirt !== undefined) {
    const file = pedido.shirt?.file;
    if (!camisetaValida(file, logo, photos, sponsors)) throw new Error("camiseta_invalida");
    camiseta = await abrirImagem(raiz, file, destino);
    dados.shirt = "Camiseta/camiseta." + camiseta.ext;
  }
  for (const foto of photos) {
    if (foto.id == null || arquivos.has(foto.id)) throw new Error("foto_invalida");
    const imagem = await abrirImagem(raiz, foto.file, destino);
    const file = "Originais/" + numero(arquivos.size + 1) + "." + imagem.ext;
    const rostos = players.filter(p => p.photoId === foto.id);
    // Uma foto coletiva continua coletiva mesmo se o cliente só quiser um dos atletas.
    const group = foto.group === true || rostos.length > 1;
    dados.photos.push({ id: foto.id, file, width: imagem.width, height: imagem.height, group });
    arquivos.set(foto.id, { ...imagem, file, group, rostos, jogadores: [] });
  }
  for (const p of players) {
    const { photoId, x, y, w, h } = p;
    const foto = arquivos.get(photoId);
    if (!foto || typeof p.name !== "string" || !p.name.trim()) throw new Error("jogador_invalido");
    const order = dados.players.length + 1;
    const name = p.name.trim();
    validarRosto(p);
    const base = numero(order) + " - " + nomeArquivo(name);
    const file = "Jogadores/" + base + "." + (foto.group ? "jpg" : foto.ext);
    const mascara = foto.group ? prepararUniforme(p, foto.rostos, foto) : null;
    const crop = foto.group ? recorte(p, mascara ? [] : foto.rostos, foto) : null;
    if (mascara) {
      // A camisa tem uma referência própria. Aproximar o retrato sem perder o cabelo.
      crop.top = Math.max(0, Math.floor((p.y-.64*p.h)*foto.height));
      crop.height = Math.min(foto.height, Math.ceil((p.y+1.33*p.h)*foto.height))-crop.top;
    }
    const source = foto.group ? "recorte" : "original";
    const uniform = mascara ? "Uniformes/" + base + ".jpg" : null;
    const review = foto.group && (!mascara || mascara.review);
    const jogador = { order, name, file, source, photoId, original: foto.file, x, y, w, h, crop,
      uniform, uniformCrop:mascara?.crop || null, review, references:uniform ? [file,uniform] : [file] };
    dados.players.push(jogador);
    foto.jogadores.push({ ...jogador, mascara });
  }
  const marcas = [];
  if (sponsors.length) dados.sponsors = [];
  for (const [i, sponsor] of sponsors.entries()) {
    const order = i + 1;
    let file = "";
    if (sponsor.file) {
      const imagem = await abrirImagem(raiz, sponsor.file, destino);
      file = "Patrocinadores/" + numero(order) + "." + imagem.ext;
      marcas.push({ origem: imagem.origem, file });
    }
    dados.sponsors.push({ order, name: sponsor.name, file });
  }
  return { dados, escudo, camiseta, arquivos, marcas };
}

async function anexarFoto(foto, anexar) {
  await anexar(fs.createReadStream(foto.origem), foto.file);
  // A arte individual usa o arquivo recebido, sem reamostrar ou recomprimir a foto.
  if (!foto.group) {
    if (foto.jogadores.length) await anexar(fs.createReadStream(foto.origem), foto.jogadores[0].file);
    return;
  }
  // Decodificar a foto coletiva apenas uma vez. Para arquivos muito grandes,
  // deixar o libvips ler o trecho necessário sem manter outro bitmap em JS.
  let pixels;
  if (foto.jogadores.length > 1 && foto.width * foto.height <= 20_000_000) {
    pixels = await sharp(foto.origem, opcoes).autoOrient()
      .flatten({ background: "#fff" }).toColourspace("srgb").raw().toBuffer();
  }
  for (const p of foto.jogadores) {
    const abrir = () => pixels
      ? sharp(pixels, { raw: { width: foto.width, height: foto.height, channels: 3 } })
      : sharp(foto.origem, opcoes).autoOrient().flatten({ background: "#fff" });
    await anexar(await referencia(abrir(), p.crop, p.mascara), p.file);
    if (p.uniform) await anexar(await referencia(abrir(), p.uniformCrop, p.mascara), p.uniform);
  }
}

async function gerarPacote(dir, pedido, saida) {
  const raiz = await fs.promises.realpath(dir);
  const destino = typeof saida === "string" ? path.resolve(saida) : null;
  const { dados, escudo, camiseta, arquivos, marcas } = await preparar(raiz, pedido, destino);
  const temporario = destino && destino + "." + randomUUID() + ".part";
  const zip = new ZipArchive({ store: true });
  const controle = new AbortController();
  const gravacao = pipeline(zip, temporario ? fs.createWriteStream(temporario, { flags: "wx", mode: 0o600 }) : saida);
  gravacao.catch(erro => controle.abort(erro));
  zip.on("warning", erro => zip.destroy(erro));

  // Esperar cada entrada ser consumida antes de preparar o próximo recorte.
  async function anexar(conteudo, name) {
    const leitura = conteudo instanceof fs.ReadStream;
    try {
      controle.signal.throwIfAborted();
      if (leitura) conteudo.on("error", erro => zip.destroy(erro));
      const pronto = once(zip, "entry", { signal: controle.signal });
      zip.append(conteudo, { name });
      await pronto;
    } finally {
      if (leitura) conteudo.destroy();
    }
  }

  try {
    await anexar(fs.createReadStream(escudo.origem), dados.logo.file);
    if (camiseta) await anexar(fs.createReadStream(camiseta.origem), dados.shirt);
    await anexar(JSON.stringify(dados, null, 2) + "\n", "elenco.json");
    await anexar(montarCSV(dados.players), "elenco.csv");
    for (const foto of arquivos.values()) await anexarFoto(foto, anexar);
    for (const marca of marcas) await anexar(fs.createReadStream(marca.origem), marca.file);
    await Promise.all([zip.finalize(), gravacao]);
    if (temporario) await fs.promises.rename(temporario, destino);
    return destino;
  } catch (erro) {
    zip.abort();
    zip.destroy();
    await gravacao.catch(() => {});
    if (temporario) await fs.promises.rm(temporario, { force: true });
    throw erro;
  }
}

module.exports = { gerarPacote };
