"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const multer = require("multer");
const sharp = require("sharp");
const crest = require("./crest");

const arena = require("../catalog/arena");
const {voiceJob} = require("../catalog/narration");
const version = "player_crest_clip_v2";
const legacyVersion = "player_crest_clip_v1";
const layered = p => p?.categoria === "jogador_escudo" && p.entrega === version;
const originalPhoto = p => layered(p) && p.clip_source === "photo_v1";
const isClip = p => arena.owns(p) || layered(p) || (p?.categoria === "jogador_escudo" && p.entrega === legacyVersion);
const video = "resultado_video.mp4", sample = "previa_video.mp4";
const revision = p => p?.ajuste_solicitado_em || "original";
const delivered = p => isClip(p) && p.clip_revision === revision(p);
// Read the movie header produced by the PC. Existing 8 s orders retain their original filenames.
function movieSeconds(bytes) {
  const offset=bytes.indexOf("mvhd",4,"ascii");
  if(offset<8 || offset+36>bytes.length)return 0;
  const v=bytes[offset+4];
  if(v!==0 && v!==1)return 0;
  const start=offset+(v?24:16);
  const scale=bytes.readUInt32BE(start);
  const length=v?Number(bytes.readBigUInt64BE(start+4)):bytes.readUInt32BE(start+4);
  return scale?Math.round(length/scale):0;
}
function ready(base, p) {
  return delivered(p) && [video, sample].every(name =>
    fs.statSync(path.join(base, name), {throwIfNoEntry:false})?.size > 0);
}
function info(p) {
  const f = p.fields || {};
  return String(f.player_name || f.players?.[0]?.nome || p.data || "")
    .normalize("NFC").replace(/[\p{C}\p{N}#]+/gu, " ").replace(/\s+/g," ").trim().slice(0,56);
}

// Each ticket binds one order revision. The API owns the files and the client never receives the ticket.
function create({dir, read, write, status, setStatus}) {
  const file = key => path.join(dir, key + ".json");
  const leases = new Map(), waiters = new Set();
  let lastSeen = 0, lastArena = 0;
  const arenaOnline = () => Date.now() - lastArena < 120000;
  const online = () => Date.now() - lastSeen < 120000;
  function save(key, job) {
    const tmp = file(key) + "." + randomUUID() + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(job));
    fs.renameSync(tmp, file(key));
  }
  function remove(key) {
    leases.delete(key);
    fs.rmSync(file(key), {force:true});
  }
  function enqueue(base,p) {
    if (!isClip(p) || ready(base,p)) return;
    const rev = revision(p);
    const key = createHash("sha256").update(JSON.stringify([base,rev])).digest("hex");
    fs.mkdirSync(dir, {recursive:true});
    if (!fs.existsSync(file(key))) save(key, {base,rev,since:Date.now(),attempts:0});
    for (const done of waiters) done();
  }
  function get(key) {
    if (!/^[a-f0-9]{64}$/.test(key) || !fs.existsSync(file(key))) return;
    const job = JSON.parse(fs.readFileSync(file(key),"utf8"));
    const p = read(job.base);
    if (!isClip(p) || job.rev !== revision(p) || !["em_producao","novo","ajuste_pendente"].includes(status(job.base))) {
      remove(key);
      return;
    }
    if (ready(job.base,p)) {
      setStatus(job.base,"pronto");
      remove(key);
      return;
    }
    return {job,p};
  }
  function claim(canLayer,canArena,canPhoto){
    if (!fs.existsSync(dir)) return;
    const jobs = fs.readdirSync(dir).filter(f=>f.endsWith(".json")).map(f=>f.slice(0,-5))
      .filter(key=>(leases.get(key)?.until||0)<Date.now())
      .sort((a,b)=>fs.statSync(file(a)).birthtimeMs-fs.statSync(file(b)).birthtimeMs);
    for(const key of jobs){
      const current = get(key);
      if (!current || arena.owns(current.p)!==canArena || current.job.retryAt > Date.now() || (layered(current.p) && !canLayer)) continue;
      if(originalPhoto(current.p) && !canPhoto)continue;
      const lease = randomUUID();
      leases.set(key,{lease,until:Date.now()+(canArena?330000:120000)});
      const position=String(current.p.fields?.player_position || current.p.fields?.players?.[0]?.posicao || "")
        .replace(/[\p{N}\p{C}#]+/gu," ").trim().slice(0,50);
      return {key,lease,orderId:path.basename(current.job.base),name:info(current.p),
        ...(current.p.clip_narration==="pt_br_v1" && (canArena || layered(current.p)) ? {narration:voiceJob(current.p)} : {}),
        ...(originalPhoto(current.p) ? {originalPlayer:true} : {}),
        ...(canArena ? arena.job(current.p) : {}),
        ...(layered(current.p) ? {layered:true,position} : {}),queued_ms:Date.now()-current.job.since};
    }
  }
  const claimPath="/bot/clipes";
  function mount(app,auth,isAdmin,wrap) {
    function admin(req,res,next){
      res.set("Cache-Control","private, no-store");
      if (!isAdmin(req)) return res.sendStatus(403);
      next();
    }
    function leased(req,res,next) {
      const {key}=req.params, lease=leases.get(key);
      if(!lease || lease.until<Date.now() || lease.lease!==req.get("X-Clip-Lease") || !get(key)) return res.sendStatus(409);
      next();
    }
    app.post([claimPath+"/proximo",claimPath+"/arena/proximo"],auth,admin,wrap(async(req,res)=>{
      const canArena=req.path.endsWith("/arena/proximo");
      if(canArena && req.body?.renderer!==arena.version)return res.sendStatus(400);
      if(canArena)lastArena=Date.now();
      const canLayer=req.body?.renderer===version;
      const canPhoto=canLayer && !canArena && req.body?.originalPlayer===true;
      if(canLayer && !canArena)lastSeen=Date.now();
      let job=claim(canLayer,canArena,canPhoto);
      if(!job && req.body?.wait===true && waiters.size<4) {
        await new Promise(resolve=>{
          const done=()=>{clearTimeout(timer); waiters.delete(done);res.off("close",done);resolve();};
          const timer=setTimeout(done,18000);
          waiters.add(done);res.once("close",done);
        });
        if(res.destroyed) return;
        job=claim(canLayer,canArena,canPhoto);
      }
      res.json({ok:true,job:job||null,...(canArena?{renderer:arena.version}: {})});
    }));
    app.get(claimPath+"/:key/:asset",auth,admin,leased,wrap(async(req,res)=>{
      const {job,p}=get(req.params.key);
      if(req.params.asset==="arte") return res.type("png").sendFile(path.join(job.base,"resultado_final.png"));
      if((layered(p) && req.params.asset==="escudo-original") ||
         (originalPhoto(p) && req.params.asset==="jogador")){
        const player=req.params.asset==="jogador", limit=player?1920:1024;
        const bytes=await sharp(path.join(job.base,player?"mascote.png":"escudo1.png"),{limitInputPixels:60000000})
          .rotate().resize(limit,limit,{fit:"inside",withoutEnlargement:true}).png().toBuffer();
        return res.type("png").send(bytes);
      }
      const second=arena.owns(p) && p.categoria==="proximo_jogo" && req.params.asset==="escudo2";
      if(req.params.asset!=="escudo" && !second)return res.sendStatus(404);
      if(layered(p) && p.clip_crest_key) {
        // The same immutable PNG is served across all leases for this revision.
        return res.type("png").sendFile(crest.assetPath(job.base,p.clip_crest_key));
      }
      // Orders that were already waiting for the PC at deployment have no prepared layer.
      // Decode client files in the existing bounded image decoder, never in a command shell.
      const bytes=await sharp(path.join(job.base,second?"escudo2.png":"escudo1.png"),{limitInputPixels:60000000})
        .rotate().resize(640,640,{fit:"inside",withoutEnlargement:true}).png().toBuffer();
      return res.type("png").send(bytes);
    }));
    app.post(claimPath+"/:key/falha",auth,admin,leased,(req,res)=>{
      const {key}=req.params;
      const {job,p}=get(key);
      if(++job.attempts>=3) {
        write(job.base,{...p,status:"erro",clip_error:"falha_na_montagem"});
        setStatus(job.base,"erro");remove(key);
      } else {
        job.retryAt=Date.now()+job.attempts*15000;
        save(key,job);leases.delete(key);
      }
      res.json({ok:true});
    });
    const upload=multer({storage:multer.memoryStorage(),limits:{files:3,fields:0,fileSize:6*1024*1024}})
      .fields([{name:"final",maxCount:1},{name:"previa",maxCount:1},{name:"capa",maxCount:1}]);
    app.post(claimPath+"/:key/pronto",auth,admin,leased,upload,leased,wrap(async(req,res)=>{
      const {key}=req.params;
      const {job,p}=get(key);
      const final=req.files?.final?.[0]?.buffer, preview=req.files?.previa?.[0]?.buffer;
      const mp4=b=>b?.length>4000 && b.toString("ascii",4,8)==="ftyp" &&
        b.includes(Buffer.from("moov")) && b.includes(Buffer.from("mdat"));
      if(!mp4(final)|| !mp4(preview) || preview.length>=final.length || preview.length>1200000) return res.sendStatus(422);
      const files=[[video,final],[sample,preview]];
      if(layered(p) || arena.owns(p)){
        const cover=req.files?.capa?.[0]?.buffer;
        if(!cover || cover.length>850000)return res.sendStatus(422);
        const meta=await sharp(cover,{limitInputPixels:1200000}).metadata().catch(()=>null);
        if(meta?.format!=="jpeg" || meta.width!==720 || meta.height!==1280)return res.sendStatus(422);
        const protectedCover=await require("../image-preview").protectedJpeg(cover);
        if(originalPhoto(p))files.push(["resultado_final.png",await sharp(cover).png().toBuffer()]);
        if(leases.get(key)?.lease!==req.get("X-Clip-Lease") || !get(key))return res.sendStatus(409);
        files.push(["preview_ia4tube.jpg",protectedCover]);
      }
      for(const [name,bytes] of files) {
        const dest=path.join(job.base,name);
        fs.writeFileSync(dest+".tmp",bytes);
        fs.renameSync(dest+".tmp",dest);
      }
      const at=new Date().toISOString();
      const patch={...p,...(p.clip_narration==="pt_br_v1" ? {clip_audio:req.get("X-Clip-Audio")==="voice"?"voice":"music"}:{}),
        ...(layered(p)?{clip_seconds:movieSeconds(final)===10?10:8}:{}),status:"pronto",clip_revision:job.rev,resultado_enviado_em:at,
        aprovado_cliente:false,baixado_cliente:false};
      write(job.base,patch);
      setStatus(job.base,"pronto");
      remove(key);
      console.log(arena.owns(p)?"[clipe_arena]":"[clipe_jogador]",JSON.stringify({id:path.basename(job.base),stage_ms:Date.now()-job.since,
        total_ms:Date.now()-Date.parse(p.criado_em),video:final.length,preview:preview.length}));
      res.json({ok:true});
    }));
  }
  return {mount,enqueue,online,arenaOnline};
}

module.exports={version,layered,isClip,delivered,ready,create,sample,movieSeconds};
