"use strict";

const path = require("node:path");
const fs = require("node:fs/promises");
const { createHash, randomBytes } = require("node:crypto");
const { promisify } = require("node:util");
const { setTimeout: esperar } = require("node:timers/promises");
const express = require("express");
const multer = require("multer");
const sharp = require("sharp");
const { gerarPacote } = require("./pacote");
const { camisetaValida } = require("./uniformes");
const { revisar, motivoValido, chaveTime } = require("./revisao");
const { MAX_PATROCINADORES, PatrocinadoresInvalidos, validarPatrocinadores } = require("./patrocinadores");

const MB = 1024 ** 2;
const TAMANHO_IMAGEM = 25 * MB;
const ARQUIVOS_BASE = 150; // Escudo, camiseta, até 100 fotos e margem para substituições.
const HORA = 3600000;
const HEX = /^[0-9a-f]{32}$/;
const ID = /^[0-9a-f]{64}$/;
const unico = () => randomBytes(16).toString("hex");
const rota = fn => (req,res,next) => Promise.resolve().then(() => fn(req,res,next)).catch(next);
function exigir(cond, status, mensagem) {
  if (!cond) throw Object.assign(new Error(mensagem), { publico: status });
}
async function ler(file) {
  try { return JSON.parse(await fs.readFile(file, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}
async function salvar(file, obj) {
  const tmp = file + "." + unico() + ".part";
  try {
    await fs.writeFile(tmp, JSON.stringify(obj), { flag: "wx", mode: 0o600 });
    for (let i=0; ; i++) {
      try { return await fs.rename(tmp, file); }
      catch (err) {
        // No Windows uma leitura simultânea do painel pode reter o arquivo
        // por alguns milissegundos. Repetir a troca sem remover o anterior.
        if (process.platform !== "win32" || i>=5 || !["EPERM","EBUSY","EACCES"].includes(err.code)) throw err;
        await esperar(25*(i+1));
      }
    }
  } catch (err) {
    await fs.rm(tmp, {force:true}).catch(()=>{});
    throw err;
  }
}
function areaValida({x,y,w,h}) {
  return [x,y,w,h].every(Number.isFinite) && w >= 0.000001 && h >= 0.000001 &&
    x >= 0 && y >= 0 && x < 1 && y < 1 && x+w <= 1.000001 && y+h <= 1.000001;
}
function mascaraValida(mask) {
  // Um bit por pixel. Buffer.from aceita variações de base64, por isso a comparação final.
  const tamanho = 256 * 256 / 8;
  if (typeof mask !== "string" || mask.length !== 4 * Math.ceil(tamanho / 3)) return false;
  const bytes = Buffer.from(mask, "base64");
  return bytes.length === tamanho && bytes.toString("base64") === mask;
}
function separarMascaras(players, linhas, photos) {
  const coletivas = new Set(photos.filter(f => f.group).map(f => f.id));
  return players.map((p, i) => {
    const u = linhas[i].uniform;
    if (u == null) return null;
    const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
    exigir(coletivas.has(p.photoId) && typeof u === "object" && !Array.isArray(u) &&
      areaValida(u) && cx >= u.x && cx <= u.x + u.w && cy >= u.y && cy <= u.y + u.h &&
      (u.review === undefined || typeof u.review === "boolean") && mascaraValida(u.mask),
      400, "Confira a referência do uniforme de cada jogador.");
    p.uniform = { x: u.x, y: u.y, w: u.w, h: u.h };
    if (u.review !== undefined) p.uniform.review = u.review;
    return u.mask;
  });
}
function elenco(body) {
  exigir(HEX.test(String(body?.logo)) && typeof body.logo === "string",400,"Envie o logo do time.");
  exigir(Array.isArray(body.players) && body.players.length > 0 && body.players.length <= 100,
    400,"Confira a quantidade de jogadores da fila.");
  return body.players.map(row => {
    const {photoId,x,y,w,h,name} = row || {};
    const nome = typeof name === "string" ? name.normalize("NFC").trim() : "";
    exigir(nome && nome.length <= 80 && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(nome),
      400,"Preencha o nome de cada jogador.");
    exigir(typeof photoId === "string" && HEX.test(photoId) && photoId !== body.logo &&
      areaValida(row),400,"Confira os recortes dos jogadores.");
    return {name:nome, photoId, x, y, w, h};
  });
}
function createTimeRouter({dataDir, auth, authOpcional, isAdmin, readCustomers, ip, avaliar = revisar, montarPacote = gerarPacote}) {
  const router = express.Router();
  const base = path.resolve(dataDir, "homenagens");
  const root = id => path.join(base,id);
  const meta = id => path.join(root(id),"pedido.json");
  const arquivo = (id,file) => path.join(root(id),file);
  const mascaras = id => arquivo(id, "mascaras.json");
  const tickets = new Map(), limites = new Map();
  let filaImagens = Promise.resolve();
  const usando = new Set(), baixando = new Set();
  let simultaneos = 0, revisoes = 0, limpando = false;
  const temp = multer({storage:multer.diskStorage({
    destination(req,file,cb){cb(null,root(req.pedidoId));},
    filename(req,file,cb){cb(null,unico()+".part");}
  }), limits:{files:1,fields:0,fileSize:TAMANHO_IMAGEM,parts:2}}).single("arquivo");
  const previa = multer({storage:multer.memoryStorage(), limits:{files:1,fields:2,
    fieldSize:40,fileSize:800*1024,parts:4}}).single("arquivo");
  function cota(chave, max, periodo = HORA) {
    const agora = Date.now();
    let grupo = limites.get(chave);
    if (!grupo || grupo.ate <= agora) {
      grupo = {n:0,ate:agora+periodo};
      limites.set(chave,grupo);
    }
    exigir(++grupo.n <= max,429,"Muitos envios em sequência. Aguarde e tente novamente.");
  }
  async function espaco(minimo) {
    const stat = await fs.statfs(base);
    exigir(stat.bavail * stat.bsize > minimo + 256 * MB,507,
      "Sem espaço para concluir agora. Fale com O Mascote.");
  }
  // Nunca apagar automaticamente uma homenagem confirmada.
  async function limpar() {
    if(limpando) return;
    limpando=true;
    try {
      const agora=Date.now();
      for (const [key,v] of limites) if (v.ate<=agora) limites.delete(key);
      for (const [key,v] of tickets) if (v.ate<=agora) tickets.delete(key);
      const ids = await fs.readdir(base).catch(()=>[]);
      for (const id of ids.filter(id=>ID.test(id))) {
        if (usando.has(id) || baixando.has(id)) continue;
        usando.add(id);
        try {
          const data = (await fs.stat(root(id))).mtimeMs;
          if (agora-data < HORA) continue;
          if (!await ler(meta(id))) {
            if(agora-data>24*HORA) await fs.rm(root(id),{recursive:true,force:true});
          }
        } catch { /* Repetir no próximo ciclo. */ }
        finally { usando.delete(id); }
      }
    } finally {limpando=false;}
  }
  setInterval(limpar, 15*60*1000).unref();
  setTimeout(limpar, 5000).unref();

  router.use((req,res,next)=>{
    // As demais rotas GET /time/:slug pertencem à página pública do clube.
    if (["GET","HEAD"].includes(req.method) && !/^\/(admin\/pedidos|sistema\/status|baixar\/[^/]+)\/?$/i.test(req.path)) return next("router");
    res.set({"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"});
    next();
  });
  router.get("/sistema/status",(req,res)=>res.json({
    ok:true, revisao:Boolean(chaveTime()), sponsors:true, sponsorNameOptional:true, shirt:true
  }));
  function sessao(req,res,next) {
    const chave=req.get("X-Time-Key");
    exigir(chave && ID.test(chave),400,"Reabra a página de envio.");
    req.pedidoId=createHash("sha256").update(chave).digest("hex");
    req.origem=ip(req) || req.ip || "local";
    cota("envio:"+req.origem,650);
    next();
  }
  async function exclusivo(req, fn) {
    const id = req.pedidoId;
    exigir(!usando.has(id),409,"Aguarde o envio anterior.");
    exigir(simultaneos < 5,503,"Envios em andamento. Tente de novo em instantes.");
    usando.add(id);
    simultaneos++;
    try { return await fn(id); }
    finally { usando.delete(id); simultaneos--; }
  }

  router.post("/revisar",sessao,rota(async (req,res)=>{
    cota("previa:"+req.origem,150);
    await promisify(previa)(req,res);
    const {motivo,score}=req.body || {};
    if(!req.file || !motivoValido(motivo,score ? Number(score) : NaN)) {
      return res.json({ok:true,revisao:null});
    }
    cota("visao:"+req.origem,35);
    cota("visao-pedido:"+req.pedidoId,16);
    cota("visao-global",500,24*HORA);
    if(revisoes>=4) return res.json({ok:true,revisao:null});
    revisoes++;
    try {
      const triagem=await avaliar(req.file.buffer,motivo).catch(()=>null);
      res.json({ok:true,revisao:triagem});
    } finally {revisoes--;}
  }));

  router.post("/arquivo/:file",sessao,rota((req,res)=>exclusivo(req,async id=>{
    const file=req.params.file;
    exigir(HEX.test(file),400,"Foto inválida.");
    if(await ler(meta(id))) return res.json({ok:true,concluido:true});
    await fs.mkdir(base,{recursive:true,mode:0o700});
    const dados=await fs.stat(root(id)).catch(()=>null);
    if(!dados) {
      cota("novo:"+req.origem,15);
      cota("novo-global",300);
      await fs.mkdir(root(id),{mode:0o700});
    }
    const arquivos=(await fs.readdir(root(id))).filter(f=>HEX.test(f));
    if(arquivos.includes(file)) return res.json({ok:true});
    // Pode haver arquivos substituídos depois de uma falha de rede.
    exigir(arquivos.length < ARQUIVOS_BASE + MAX_PATROCINADORES,413,"Muitas tentativas neste envio. Reabra a página.");
    await espaco(30*MB);
    try {
      await promisify(temp)(req,res);
      exigir(req.file,400,"Selecione uma imagem.");
      // A participação de mais marcas não aumenta o limite de disco por envio.
      if (arquivos.length >= ARQUIVOS_BASE) {
        const tamanhos = await Promise.all(arquivos.map(f => fs.stat(arquivo(id,f))));
        const bytes = tamanhos.reduce((total, info) => total + info.size, req.file.size);
        exigir(bytes <= ARQUIVOS_BASE * TAMANHO_IMAGEM,413,"Reduza o tamanho das imagens deste pedido.");
      }
      const origem=req.file.path;
      let info;
      try {
        const foto=sharp(origem,{limitInputPixels:60000000,failOn:"error"});
        info=await foto.metadata();
        if (!(["jpg","jpeg","webp","png","avif"].includes(info.format) ||
            (info.format==="heif" && info.compression==="av1")) || info.pages>1) throw Error();
        // Confirma a decodificação antes de emitir um recibo para o cliente.
        const lerImagem=filaImagens.then(()=>foto.resize(48,48,{fit:"inside"}).raw().toBuffer());
        filaImagens=lerImagem.catch(()=>{});
        await lerImagem;
      } catch { exigir(false,422,"Use uma foto válida em JPG, PNG, WebP ou AVIF, de até 60 megapixels."); }
      await fs.rename(origem,arquivo(id,file));
      req.file.path=null;
    } finally {
      if(req.file?.path) await fs.rm(req.file.path,{force:true}).catch(()=>{});
    }
    res.json({ok:true});
  })));

  router.post("/concluir",sessao,authOpcional,express.json({limit:"1200kb"}),rota((req,res)=>exclusivo(req,async id=>{
    const anterior=await ler(meta(id));
    if(anterior) return res.json({ok:true,code:anterior.code,sponsors:anterior.sponsors?.length ?? 0});
    const players=elenco(req.body), logo={file:req.body.logo};
    const grupos=req.body.groupPhotos ?? [];
    exigir(Array.isArray(grupos) && grupos.length<=100 &&
      grupos.every(id=>players.some(j=>j.photoId===id)),400,"Confira as fotos coletivas.");
    const photos=[...new Set(players.map(p=>p.photoId))].map(file=>({
      file,id:file,group:grupos.includes(file)||players.filter(j=>j.photoId===file).length>1
    }));
    const masks = separarMascaras(players, req.body.players, photos);
    const sponsors = validarPatrocinadores({ sponsors:req.body.sponsors, logo, photos });
    const ativos=new Set([logo.file,...photos.map(p=>p.file)]);
    for (const {file} of sponsors) if (file) ativos.add(file);
    const {shirt} = req.body;
    if (shirt !== undefined) {
      exigir(camisetaValida(shirt, logo, photos, sponsors), 400, "Confira a foto da camiseta do time.");
      ativos.add(shirt);
    }
    const arquivos=await fs.readdir(root(id)).catch(()=>[]);
    exigir([...ativos].every(f=>arquivos.includes(f)),409,"Faltam fotos. Toque em enviar novamente.");
    for(const f of arquivos) if(HEX.test(f)&& !ativos.has(f)) await fs.rm(arquivo(id,f),{force:true});
    const cliente=req.user?.whatsapp && readCustomers()[req.user.whatsapp];
    const pedido={
      id,code:id.slice(0,10).toUpperCase(),createdAt:new Date().toISOString(),
      cliente: String(cliente?.nome_time || cliente?.nome || "").slice(0,80),players,logo,photos
    };
    if (sponsors.length) pedido.sponsors = sponsors;
    if (shirt !== undefined) pedido.shirt = {file:shirt};
    // Publicar o pedido apenas após guardar as máscaras, sem sobrecarregar a listagem.
    if (masks.some(Boolean)) await salvar(mascaras(id), masks);
    else if (arquivos.includes("mascaras.json")) await fs.rm(mascaras(id), { force: true });
    await salvar(meta(id),pedido);
    res.status(201).json({ok:true,code:pedido.code,sponsors:sponsors.length});
  })));

  router.use("/admin",auth,(req,res,next)=>{
    const conta = isAdmin(req) && readCustomers()[req.user?.whatsapp];
    exigir(conta && conta.ativo!==false,403,"Acesso exclusivo do administrador.");
    next();
  });
  router.get("/admin/pedidos",rota(async(req,res)=>{
    const ids=await fs.readdir(base).catch(e=>{if(e.code==="ENOENT")return [];throw e;});
    const pedidos=[];
    for(const id of ids.filter(v=>ID.test(v))) {
      const p=await ler(meta(id));
      if(p) pedidos.push({
        id,code:p.code,createdAt:p.createdAt,players:p.players.length,photos:p.photos.length,
        sponsors:p.sponsors?.length ?? 0,
        firstNames:p.players.slice(0,5).map(j=>j.name),cliente:p.cliente,downloadedAt:p.downloadedAt||null
      });
    }
    pedidos.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
    res.json({ok:true,pedidos});
  }));
  async function confirmado(id){
    const pedido=ID.test(id) && await ler(meta(id));
    exigir(pedido,404,"Envio não encontrado.");
    return pedido;
  }
  async function paraDownload(id, pedido) {
    if (!pedido.players.some(p => p.uniform)) return pedido;
    const masks = await ler(mascaras(id));
    // Só esta cópia recebe os bits. A confirmação de download salva o pedido sem eles.
    const players = pedido.players.map((p,i) => {
      if (!p.uniform) return p;
      const { uniform, ...atleta } = p;
      if (Array.isArray(masks) && mascaraValida(masks[i])) {
        atleta.uniform = { ...uniform, mask: masks[i] };
      }
      return atleta;
    });
    return { ...pedido, players };
  }
  router.post("/admin/:id/download",rota(async(req,res)=>{
    const id=req.params.id;
    await confirmado(id);
    exigir(!usando.has(id),409,"O pedido está sendo atualizado.");
    if(baixando.size) return res.status(202).json({ok:true,status:"preparing"});
    const ticket=unico()+unico();
    tickets.set(ticket,{id,ate:Date.now()+120000});
    res.json({ok:true,status:"ready",url:"/time/baixar/"+ticket});
  }));
  router.get("/baixar/:ticket",rota(async(req,res)=>{
    const ticket=tickets.get(req.params.ticket);
    exigir(req.method==="GET" && ticket && ticket.ate>Date.now(),404,"Link expirado. Gere outro no painel.");
    tickets.delete(req.params.ticket);
    const {id}=ticket;
    const pedido=await confirmado(id);
    exigir(!usando.has(id) && !baixando.size,409,"Download em andamento.");
    baixando.add(id);
    try {
      // Monta direto no fluxo HTTP. O disco não precisa de uma segunda cópia.
      res.attachment("Homenagem-"+pedido.code+".zip");
      await montarPacote(root(id),await paraDownload(id,pedido),res);
      if(res.writableFinished) {
        pedido.downloadedAt=new Date().toISOString();
        await salvar(meta(id),pedido);
      }
    } catch {
      if(!res.headersSent && !res.destroyed){
        res.removeHeader("Content-Disposition");
        res.status(500).type("text/plain").send("Não foi possível gerar o ZIP. Tente novamente.");
      }
    } finally { baixando.delete(id); }
  }));
  router.delete("/admin/:id",rota(async(req,res)=>{
    const {id}=req.params, p=await confirmado(id);
    exigir(p.downloadedAt,409,"Baixe e confira a cópia antes de excluir.");
    exigir(!usando.has(id) && !baixando.has(id),409,"Aguarde o download terminar.");
    usando.add(id);
    try {
      await fs.rm(root(id),{recursive:true,force:true});
      for (const [key,t] of tickets) if(t.id===id) tickets.delete(key);
      res.json({ok:true});
    } finally {usando.delete(id);}
  }));
  router.use((err,req,res,next)=>{
    if(res.headersSent) return next(err);
    if(err instanceof PatrocinadoresInvalidos) return res.status(400).json({ok:false,error:err.message});
    if (err.publico) return res.status(err.publico).json({ok:false,error:err.message});
    if (err instanceof multer.MulterError || err.status===413 || err.status===400) {
      return res.status(400).json({ok:false,error:"Confira o envio. Cada foto pode ter até 25 MB."});
    }
    res.status(500).json({ok:false,error:"Não foi possível concluir. Tente novamente."});
  });
  return router;
}
module.exports={createTimeRouter};
