"use strict";

const { createHash, randomBytes } = require("node:crypto");
const { createWriteStream } = require("node:fs");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
const { promisify } = require("node:util");
const express = require("express");
const multer = require("multer");
const sharp = require("sharp");
const { criarContador, siteIa4tube } = require("./contador");

const MB = 1024 * 1024;
const LIMITE_LOGO = 8 * MB;
const VAGAS = 10;
const MAX_ESPERA = 40;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const CODIGO = /^NT-[A-F0-9]{10}$/;
const FORMATOS = new Map([["image/jpeg", "jpeg"], ["image/png", "png"], ["image/webp", "webp"]]);
const TRANSICOES = {
  recebido: ["processando", "erro"],
  processando: ["pronto", "erro"],
  erro: ["processando"],
  pronto: []
};
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const rota = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next);

class Falha extends Error {
  constructor(status, mensagem) {
    super(mensagem);
    this.status = status;
  }
}

function exigir(valido, status, mensagem) {
  if (!valido) throw new Falha(status, mensagem);
}

function texto(valor, campo) {
  const s = typeof valor === "string" ? valor.normalize("NFC").trim() : "";
  exigir(s.length <= 60 && /[\p{L}\p{N}]/u.test(s) && !/[<>\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(s),
    400, "Confira o " + campo + " da empresa. Use até 60 caracteres.");
  return s.replace(/ +/g, " ");
}

function ficha(body) {
  const { requestId, nome, ramo, whatsapp } = body || {};
  exigir(typeof requestId === "string" && UUID.test(requestId), 400, "Envio inválido. Reabra o formulário.");
  const id = hash(requestId.toLowerCase());
  const campos = Object.keys(body);
  if (campos.length === 1) return { id, nome: "", ramo: "", whatsapp: "" };
  // Aceita também abas ainda abertas com a ficha antiga, mas nunca fichas parciais.
  exigir(campos.length === 4 && ["nome", "ramo", "whatsapp"].every(k => Object.hasOwn(body, k)),
    400, "Confira o formulário e envie uma única logo.");
  exigir(typeof whatsapp === "string" && /^\+?[0-9 ().-]{10,25}$/.test(whatsapp.trim()),
    400, "Informe o WhatsApp com DDD.");
  const numero = whatsapp.replace(/\D/g, "");
  const local = numero.length > 11 && numero.startsWith("55") ? numero.slice(2) : numero;
  exigir(/^[1-9]\d{9,10}$/.test(local) && !/^(\d)\1+$/.test(local), 400, "Confira o WhatsApp com DDD.");
  return { id, nome: texto(nome, "nome"), ramo: texto(ramo, "ramo"), whatsapp: "55" + local };
}

async function imagem(file) {
  try {
    const foto = sharp(file.buffer, { limitInputPixels: 20_000_000, failOn: "error" });
    const info = await foto.metadata();
    if (info.format !== FORMATOS.get(file.mimetype) || info.pages > 1) throw new Error();
    // Decodifica e regrava sem EXIF, orientação pendente ou nome fornecido pelo cliente.
    const png = await foto.rotate().resize(2048, 2048, { fit: "inside", withoutEnlargement: true })
      .toColourspace("srgb").png().toBuffer();
    if (png.length > 16 * MB) throw new Error();
    const { channels } = await sharp(png).stats();
    if (info.hasAlpha && channels.at(-1).max === 0) {
      throw new Falha(422, "A imagem está totalmente transparente. Escolha outra logo.");
    }
    // A silhueta de uma marca de cor única pode estar inteiramente no canal alfa.
    exigir(channels.some(c => c.max > c.min), 422, "A imagem tem apenas uma cor. Envie uma logo visível.");
    return png;
  } catch (e) {
    if (e instanceof Falha) throw e;
    throw new Falha(422, "Envie uma logo válida em JPG, PNG ou WebP, sem animação e de até 20 megapixels.");
  }
}

function createNatalRouter({ dataDir, auth, isAdmin, ip, limitePorHora = 30,
  prazoEnvioMs = 90_000, prazoFilaMs = 30_000 }) {
  if (!Number.isSafeInteger(limitePorHora) || limitePorHora < 0 ||
      !Number.isSafeInteger(prazoFilaMs) || prazoFilaMs < 1 ||
      !Number.isSafeInteger(prazoEnvioMs) || prazoEnvioMs < 1) throw new TypeError("Limites de Natal inválidos.");
  const router = express.Router();
  const base = path.resolve(dataDir, "natal");
  const contador = criarContador(dataDir);
  const porCodigo = new Map(), porId = new Map(), limites = new Map();
  let iniciado = false, fila = Promise.resolve(), enviando = 0;

  // Set mantém a ordem de chegada e permite tirar um celular desconectado da fila.
  // O corpo não é consumido até obter vaga. A sessão em espera não guarda a logo na RAM.
  const espera = new Set();
  async function aguardar(req, res) {
    if (enviando < VAGAS) {
      enviando++;
      return true;
    }
    exigir(espera.size < MAX_ESPERA, 503, "Aguardando vaga para enviar a logo.");
    req.pause();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        retirar();
        reject(new Falha(503, "Aguardando vaga para enviar a logo."));
      }, prazoFilaMs);
      function retirar() {
        clearTimeout(timer);
        espera.delete(admitir);
        req.off("aborted", cancelar);
        res.off("close", cancelar);
      }
      function cancelar() { retirar(); resolve(false); }
      function admitir() { retirar(); resolve(true); }
      espera.add(admitir);
      req.once("aborted", cancelar);
      res.once("close", cancelar);
    });
  }

  function liberar() {
    const proximo = espera.values().next().value;
    if (proximo) proximo(); // Transfere a vaga sem abrir espaço para furar a fila.
    else enviando--;
  }

  async function receber(req, res, destino) {
    let timer, escrita;
    const cancelar = new AbortController();
    const upload = promisify(multer({
      // Limitar o uso de memória com dez logos grandes. O arquivo temporário é
      // privado e removido no finally da rota, inclusive em erro de validação.
      storage: {
        _handleFile(_req, file, concluir) {
          const saida = createWriteStream(destino, { flags: "wx", mode: 0o600 });
          escrita = pipeline(file.stream, saida, { signal: cancelar.signal }).then(
            () => concluir(null, { path: destino, size: saida.bytesWritten }), concluir);
        },
        _removeFile(_req, _file, concluir) { concluir(null); }
      },
      // O parser sinaliza o limite ao atingir o último byte.
      limits: { files: 1, fields: 4, fieldSize: 320, fieldNameSize: 32, parts: 6, fileSize: LIMITE_LOGO + 1 }
    }).single("logo"));
    const expiracao = new Promise((_, rejeitar) => {
      timer = setTimeout(() => {
        res.set("Connection", "close");
        req.unpipe();
        req.resume();
        rejeitar(new Falha(408, "O envio demorou demais. Tente novamente."));
      }, prazoEnvioMs);
    });
    try {
      await Promise.race([upload(req, res), expiracao]);
    } catch (err) {
      if (err instanceof Falha) throw err;
      if (err.code === "LIMIT_FILE_SIZE") throw new Falha(413, "A logo pode ter até 8 MB.");
      throw new Falha(400, "Confira o formulário e envie uma única logo.");
    } finally {
      clearTimeout(timer);
      cancelar.abort();
      await escrita;
    }
  }

  function registrar(p) {
    porCodigo.set(p.codigo, p);
    porId.set(p.id, p);
  }

  // Uma instância do servidor. Serializa alterações de status e criação por UUID.
  // A fila de Natal fica separada dos produtos faturáveis do bot.
  function exclusivo(fn) {
    const tarefa = fila.then(async () => {
      if (!iniciado) {
        await fs.mkdir(base, { recursive: true, mode: 0o700 });
        for (const id of await fs.readdir(base)) {
          if (!/^[a-f0-9]{64}$/.test(id)) continue;
          const p = JSON.parse(await fs.readFile(path.join(base, id, "pedido.json"), "utf8"));
          if (p.id !== id || !CODIGO.test(p.codigo) || !Object.hasOwn(TRANSICOES, p.status)) {
            throw new Error("Registro de Natal inválido");
          }
          registrar(p);
        }
        iniciado = true;
      }
      return fn();
    });
    fila = tarefa.catch(() => {});
    return tarefa;
  }

  function limitar(origem, res) {
    const agora = Date.now();
    for (const [chave, limite] of limites) if (limite.ate <= agora) limites.delete(chave);
    if (!limites.has(origem)) {
      exigir(limites.size < 5000, 429, "Muitos envios. Aguarde um pouco.");
      limites.set(origem, { n: 0, invalidos: 0, ate: agora + 15 * 60 * 1000 });
    }
    const limite = limites.get(origem);
    // Clientes em uma mesma rede podem enviar juntos. Recusas por fila cheia
    // não gastam as tentativas do cliente e formulários inválidos continuam limitados.
    exigir(limite.n < 30 && limite.invalidos < 12, 429, "Muitos envios. Aguarde alguns minutos e tente novamente.");
    limite.n++;
    res.once("finish", () => {
      if (res.statusCode === 503) limite.n--;
      else if (res.statusCode >= 400 && res.statusCode < 500) limite.invalidos++;
    });
  }

  async function criar(dados, file) {
    const entrada = hash(file.buffer);
    const anterior = porId.get(dados.id);
    const conflito = "Este envio já foi concluído com outros dados. Inicie um novo pedido.";
    if (anterior) {
      exigir(anterior.nome === dados.nome && anterior.ramo === dados.ramo &&
        anterior.whatsapp === dados.whatsapp, 409, conflito);
    }
    const inicio = Date.now() - 3600000;
    const pedidos = [...porCodigo.values()];
    const recentes = pedidos.filter(p => Date.parse(p.criadoEm) > inicio);
    // Enquanto não há entrega, outra aba ou um PC offline por horas não pode gerar novo custo.
    const candidatos = anterior ? [anterior] : pedidos.filter(p => p.status !== "pronto" || Date.parse(p.criadoEm) > inicio);
    const iguais = candidatos.filter(p => p.whatsapp === dados.whatsapp &&
      p.nome.toLowerCase() === dados.nome.toLowerCase() && p.ramo.toLowerCase() === dados.ramo.toLowerCase());
    let repetido = iguais.find(p => p.entrada === entrada);
    if (repetido) return { codigo: repetido.codigo, criado: false };
    const png = await imagem(file);
    const sha256 = hash(png);
    // Mesma arte com outro nome, metadados ou compressão ainda é o mesmo envio.
    repetido = iguais.find(p => p.sha256 === sha256);
    if (repetido) return { codigo: repetido.codigo, criado: false };
    exigir(!anterior, 409, conflito);
    exigir(recentes.length < limitePorHora, 429, "O limite de pedidos da última hora foi atingido. Tente mais tarde.");
    // Não entregue o recibo de uma ficha antiga a quem informou dados diferentes.
    exigir(!candidatos.some(p => p.status !== "pronto" && p.sha256 === sha256),
      409, "Já existe um pedido com esta logo em andamento. Consulte o atendimento.");
    const espaco = await fs.statfs(base);
    exigir(espaco.bavail * espaco.bsize > png.length + 256 * MB, 507, "Sem espaço para receber a logo no momento.");
    let codigo;
    do { codigo = "NT-" + randomBytes(5).toString("hex").toUpperCase(); } while (porCodigo.has(codigo));
    const p = { ...dados, codigo, entrada, sha256, criadoEm: new Date().toISOString(), status: "recebido" };
    // Só um diretório completo pode ser visto pelo PC ou recuperado após reinício.
    const temporario = await fs.mkdtemp(path.join(base, ".envio-"));
    try {
      await fs.writeFile(path.join(temporario, "logo.png"), png, { mode: 0o600 });
      await fs.writeFile(path.join(temporario, "pedido.json"), JSON.stringify(p), { mode: 0o600 });
      await fs.rename(temporario, path.join(base, p.id));
    } catch (err) {
      if (path.dirname(temporario) === base && path.basename(temporario).startsWith(".envio-")) {
        await fs.rm(temporario, { recursive: true, force: true }).catch(() => {});
      }
      throw err;
    }
    registrar(p);
    return { codigo, criado: true };
  }

  function localizar(codigo) {
    const p = porCodigo.get(codigo);
    exigir(p, 404, "Pedido não encontrado.");
    return p;
  }

  router.use((req, res, next) => {
    res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
    next();
  });

  router.post("/contar", (req, res, next) => {
    if (!siteIa4tube(req)) return res.sendStatus(403);
    if (!req.is("text/plain")) return res.sendStatus(415);
    if (!contador.admitir(ip(req) || req.ip)) return res.sendStatus(429);
    next();
  }, express.text({ limit: 24, inflate: false }), rota(async (req, res) => {
    if (!["entrada", "video", "fim", "whatsapp"].includes(req.body)) return res.sendStatus(400);
    await contador.somar(req.body);
    res.status(204).end();
  }));

  router.post("/pedidos", rota(async (req, res) => {
    limitar(ip(req) || req.ip || "local", res);
    exigir(req.is("multipart/form-data"), 415, "Envie o formulário com a logo.");
    exigir(Number(req.get("content-length") || 0) <= LIMITE_LOGO + 65536, 413, "A logo pode ter até 8 MB.");
    if (!await aguardar(req, res)) return;
    let temporario;
    try {
      temporario = await fs.mkdtemp(path.join(os.tmpdir(), "natal-logo-"));
      if (req.destroyed || res.destroyed) return;
      await receber(req, res, path.join(temporario, "logo"));
      exigir(req.file?.size, 400, "Selecione a logo da empresa.");
      exigir(FORMATOS.has(req.file.mimetype), 415, "Use JPG, PNG ou WebP.");
      const dados = ficha(req.body);
      // Só uma leitura, normalização via Sharp e persistência por vez.
      const resultado = await exclusivo(async () => criar(dados, {
        mimetype: req.file.mimetype, buffer: await fs.readFile(req.file.path)
      }));
      // Só uma criação confirmada na fila vale uma logo. Uma falha estatística nunca
      // impede a entrega do código ou provoca novo envio para a produção.
      if (resultado.criado && siteIa4tube(req)) {
        contador.somar("logos").catch(() => console.warn("Natal: falha ao contabilizar logo."));
      }
      res.status(resultado.criado ? 201 : 200).json({ ok: true, codigo: resultado.codigo });
    } finally {
      liberar();
      if (temporario) await fs.rm(temporario, { recursive: true, force: true, maxRetries: 3 });
    }
  }));

  router.use("/admin", auth, (req, res, next) => {
    exigir(isAdmin(req) === true, 403, "Acesso exclusivo do administrador.");
    next();
  });

  router.get("/admin/contagem", rota(async (req, res) => {
    res.json({ ok: true, ...await contador.ler() });
  }));

  router.get("/admin/pedidos", rota(async (req, res) => {
    const pedidos = await exclusivo(() => [...porCodigo.values()].filter(p => p.status !== "pronto")
      .sort((a, b) => a.criadoEm.localeCompare(b.criadoEm))
      .map(({ codigo, nome, ramo, whatsapp, criadoEm, status, sha256 }) =>
        ({ codigo, nome, ramo, whatsapp, criadoEm, status, sha256 })));
    res.json({ ok: true, pedidos });
  }));

  router.get("/admin/pedidos/:codigo/logo", rota(async (req, res) => {
    const p = await exclusivo(() => localizar(req.params.codigo));
    const png = await fs.readFile(path.join(base, p.id, "logo.png"));
    exigir(hash(png) === p.sha256, 500, "A logo não passou na conferência de integridade.");
    res.type("image/png").send(png);
  }));

  router.post("/admin/pedidos/:codigo/status", express.json({ limit: "1kb" }), rota(async (req, res) => {
    const { status, reserva } = req.body || {};
    exigir(["processando", "pronto", "erro"].includes(status), 400, "Status inválido.");
    exigir(typeof reserva === "string" && UUID.test(reserva), 400, "Reserva inválida.");
    const chave = hash(reserva.toLowerCase());
    await exclusivo(async () => {
      const p = localizar(req.params.codigo);
      exigir(!p.reserva || p.reserva === chave, 409, "Pedido reservado por outro computador.");
      if (p.status === status) return;
      exigir(TRANSICOES[p.status].includes(status), 409, "Mudança de status não permitida.");
      const atualizado = { ...p, status, reserva: chave };
      const arquivo = path.join(base, p.id, "pedido.json");
      const temporario = arquivo + ".part";
      await fs.writeFile(temporario, JSON.stringify(atualizado), { mode: 0o600 });
      await fs.rename(temporario, arquivo);
      registrar(atualizado);
    });
    res.json({ ok: true });
  }));

  router.use((req, res) => res.status(404).json({ ok: false, error: "Página não encontrada." }));
  router.use((err, req, res, next) => {
    if (res.destroyed) return;
    if (res.headersSent) return next(err);
    if (err instanceof Falha && err.status === 503) {
      res.set({ "Retry-After": "3", "Connection": "close" });
      return res.status(503).json({ ok: false, code: "NATAL_FILA", retryAfter: 3, error: err.message });
    }
    if (err instanceof Falha) return res.status(err.status).json({ ok: false, error: err.message });
    if (err.status === 400 || err.status === 413 || err.status === 415) {
      return res.status(err.status).json({ ok: false, error: "Dados inválidos." });
    }
    res.status(500).json({ ok: false, error: "Não foi possível concluir. Tente novamente." });
  });
  return router;
}

module.exports = { createNatalRouter };
