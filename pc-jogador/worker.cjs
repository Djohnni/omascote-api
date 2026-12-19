"use strict";
// This companion uses the same bot session as the existing Windows queue. No separate credentials.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {execFile}=require("node:child_process");
const run=require("node:util").promisify(execFile);
const speech=require("./speech.cjs");
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const production="https://api.omascote.com.br";
const root=process.env.CLIP_TEST_URL||production;
const local=/^http:\/\/127\.0\.0\.1:\d+$/.test(root);
if(root!==production && !local) throw Error("Host inválido");
const home=local ? process.env.CLIP_TEST_HOME : __dirname;
const modelDir=local && process.env.CLIP_MODEL_DIR || __dirname;
const python=process.env.PLAYER_CLIP_PYTHON || path.join(process.env.LOCALAPPDATA||"","Python","pythoncore-3.14-64","python.exe");
const supportsLayers=()=>[python,path.join(modelDir,'person.onnx'),path.join(os.homedir(),'.u2net','isnet-general-use.onnx'),
  path.join(__dirname,'segment.py'),path.join(__dirname,'motion.cjs')].every(f=>fs.existsSync(f));
const token=()=>local ? process.env.CLIP_TEST_BOT : fs.readFileSync(path.resolve(__dirname,"../bot_token.txt"),"utf8").trim();
function log(event, data={}) {
  const line=JSON.stringify({at:new Date().toISOString(),event,...data});
  const dest=path.join(home,"atividade.log");
  if(fs.statSync(dest,{throwIfNoEntry:false})?.size>1024*1024) fs.renameSync(dest,dest+".old");
  fs.appendFileSync(dest,line+"\n");
}
async function api(endpoint,job,body) {
  const headers={Authorization:"Bearer "+token()};
  if(job)headers["X-Clip-Lease"]=job.lease;
  if(job?.narrated && endpoint.endsWith("/pronto"))headers["X-Clip-Audio"]="voice";
  if(body && typeof body==="string")headers["Content-Type"]="application/json";
  const res=await fetch(root+"/bot/clipes/"+endpoint,{method:body?"POST":"GET",headers,body,
    redirect:"error",signal:AbortSignal.timeout(40000)});
  if(!res.ok)throw Object.assign(new Error("http"),{status:res.status});
  return res;
}
async function task(job) {
  if(!/^[a-f0-9]{64}$/.test(job.key))throw Error("ticket");
  const start=Date.now();
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"omascote-clip-"));
  const file=n=>path.join(tmp,n);
  let step="download";
  let voice;
  try{
    const assets=["arte","escudo"];
    if(job.originalPlayer)assets.push("jogador");
    if(job.originalPlayer && job.narration?.withClub)assets.push("escudo-original");
    const sizes=await Promise.all(assets.map(async name=>{
      const response=await api(job.key+"/"+name,job);
      const bytes=Buffer.from(await response.arrayBuffer());
      fs.writeFileSync(file(name+".png"),bytes);
      return bytes.length;
    }));
    const inputReady=Date.now();
    voice=speech.prepare(job,tmp,python,local);
    const args=[path.join(__dirname,"render.cjs"),file("arte.png"),file("clip.mp4"),file("escudo.png"),file("previa.mp4"),job.name];
    let maskMs=0;
    if(job.layered){
      step="mask";
      const photo=job.originalPlayer?file("jogador.png"):file("arte.png");
      await run(python,["-B",path.join(__dirname,"segment.py"),photo,file("mask.png"),modelDir],
        {windowsHide:true,cwd:tmp,timeout:35000});
      maskMs=Date.now()-inputReady;
      args.push(file("mask.png"),file("cover.jpg"),job.position||"");
      if(job.originalPlayer)args.push(photo);
    }
    step="render";
    const opts={windowsHide:true,cwd:tmp,timeout:58000};
    let result;
    try{result=await run(process.execPath,args,opts)}
    catch(error){
      if(error.killed || process.env.PLAYER_CLIP_CPU==="1")throw error;
      result=await run(process.execPath,args,{...opts,env:{...process.env,PLAYER_CLIP_CPU:"1"}});
    }
    const metrics=JSON.parse(result.stdout.trim());
    job.narrated=await speech.finish(tmp,voice,log);
    metrics.final=fs.statSync(file("clip.mp4")).size;
    metrics.preview=fs.statSync(file("previa.mp4")).size;
    step="upload";
    const rendered=Date.now(),form=new FormData();
    for(const [name,filename] of [["final","clip.mp4"],["previa","previa.mp4"]]){
      const bytes=fs.readFileSync(file(filename));
      form.append(name,new Blob([bytes],{type:"video/mp4"}),filename);
      if(local && process.env.CLIP_COPY_TEST==="1")fs.copyFileSync(file(filename),path.join(home,filename));
    }
    if(job.layered){
      const jpg=fs.readFileSync(file("cover.jpg"));
      form.append("capa",new Blob([jpg],{type:"image/jpeg"}),"cover.jpg");
    }
    await api(job.key+"/pronto",job,form);
    log("pronto",{queue_ms:job.queued_ms,download_ms:inputReady-start,input_bytes:sizes,
      mask_ms:maskMs,render_ms:rendered-inputReady-maskMs,upload_ms:Date.now()-rendered,total_ms:Date.now()-start,
      bytes:metrics.final,preview_bytes:metrics.preview});
  }catch(e){
    log("retry",{step,status:e.status||0});
    await api(job.key+"/falha",job,"{}").catch(()=>{});
    if(local) throw e;
  }finally{
    await voice?.catch(()=>{});
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
  }
}
async function main(){
  let failures=0,count=0;
  for(;;) {
    try{
      const res=await api("proximo",null,JSON.stringify({wait:true,originalPlayer:true,renderer:supportsLayers()?"player_crest_clip_v2":"player_crest_clip_v1"}));
      const {job}=await res.json();
      if(failures || count%20===0)log("online",{layers:supportsLayers()});
      count++;failures=0;
      if(job){
        await task(job);
        if(local && process.env.CLIP_ONCE==="1")return;
      }
    }catch(e){
      if(local && process.env.CLIP_ONCE==="1")throw e;
      if(++failures===1 || failures%60===0)log("offline",{status:e.status||0});
      await sleep(Math.min(15000,1500*failures));
    }
  }
}
if(local)main().catch(()=>process.exitCode=1);
else{
 // One resident process. Windows releases the loopback socket if it stops.
 const lock=require("node:net").createServer(socket=>socket.end());
 lock.on("error",()=>process.exit(1));
 lock.listen(41740,"127.0.0.1",()=>main().catch(()=>process.exit(1)));
}
