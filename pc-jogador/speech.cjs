"use strict";
const fs=require("node:fs");
const path=require("node:path");
const run=require("node:util").promisify(require("node:child_process").execFile);
const options={windowsHide:true,timeout:6500,maxBuffer:1024*128};
const tracks={
  J:["Five Armies","USUAN1100875"],
  M:["Final Battle of the Dark Wizards","USUAN1500085"],
  P:["Epical Drums 05"],
  E:["Strength of the Titans","USUAN1900052"]
};
const credit=kind=>{
  const [title,isrc]=tracks[kind];
  const artist=isrc?"Kevin MacLeod":"Grigoriy Nuzhny";
  const license=isrc?"CC BY 4.0":"Mixkit";
  const url=isrc?"https://incompetech.com/music/royalty-free/index.html?isrc="+isrc+" · https://creativecommons.org/licenses/by/4.0/":
    "https://mixkit.co/free-stock-music/orchestral-hybrid/ · https://mixkit.co/license/";
  return {artist,line:title+" · "+artist+" · "+license,url};
};
async function soundtrack(folder, source, audio, kind) {
  const output=path.join(folder,"narrated.mp4");
  const subtitle=path.join(folder,"credits.srt");
  const {artist,line,url}=credit(kind);
  fs.writeFileSync(subtitle,"1\n00:00:07,800 --> 00:00:09,950\n"+line+"\n");
  // Copy compressed streams. Keep attribution with the delivered MP4 even when shared off-site.
  await run("ffmpeg",["-nostdin","-hide_banner","-v","error","-y","-i",source,"-i",audio,"-i",subtitle,
    "-map","0:v:0","-map","1:a:0","-map","2:s:0","-c:v","copy","-c:a","copy","-c:s","mov_text",
    "-metadata:s:s:0","language=por","-metadata:s:s:0","title=Créditos da música","-disposition:s:0","0",
    "-metadata","artist="+artist,"-metadata","copyright="+line,"-metadata","comment=Narração por IA. Trecho musical editado e mixado. "+line+" · "+url,
    "-movflags","+faststart",output],options);
  const {stdout}=await run("ffprobe",["-v","error","-show_entries","stream=codec_name,duration","-of","json",output],options);
  const streams=JSON.parse(stdout).streams;
  for(const codec of ["h264","aac"]) {
    if(!streams.some(s=>s.codec_name===codec && Math.abs(Number(s.duration)-10)<.1))throw Error("duration");
  }
  if(fs.statSync(output).size>6*1024*1024)throw Error("size");
  return output;
}
async function prepare(job,folder,python,local) {
  const n=job.narration;
  if(!n || !Object.hasOwn(tracks,n.kind) || typeof n.text!=="string" || n.text.length>140 ||
    n.kind!==(job.layered?"J":job.arena?.[0])) return null;
  const assetDir=path.join(__dirname,"voice-assets"), generic=path.join(assetDir,n.kind+".m4a");
  const start=Date.now();
  let report={source:"recorded"};
  if((n.text || n.withClub) && (!local || process.env.CLIP_TEST_TTS==="google")) {
    try {
      fs.writeFileSync(path.join(folder,"voice.json"),JSON.stringify({kind:n.kind,text:n.text,withClub:n.withClub,key:job.key}));
      const {stdout}=await run(python,["-B",path.join(__dirname,"narrate.py"),folder],{...options,timeout:20000,cwd:folder});
      report=JSON.parse(stdout);
    } catch(e) {
      report={source:"fallback",reason:e.killed?"timeout":"unavailable"};
    }
  }
  return {kind:n.kind,report:{...report,voice_ms:Date.now()-start},generic,
    audio:["cache","google"].includes(report.source)?path.join(folder,"voice.m4a"):generic};
}
async function previewSound(folder,master) {
  // Only the marked, low-resolution stream supplies pixels. Reuse the final AAC,
  // including on a music-only fallback. No extra voice synthesis or video encoding.
  const preview=path.join(folder,"previa.mp4"), output=path.join(folder,"marked-audio.mp4");
  await run("ffmpeg",["-nostdin","-hide_banner","-v","error","-y","-i",preview,"-i",master,
    "-map","0:v:0","-map","1:a:0","-map","1:s:0?","-map_metadata","1","-c","copy",
    "-movflags","+faststart",output],options);
  const size=fs.statSync(output).size;
  if(size>1200000 || size>=fs.statSync(master).size)throw Error("preview size");
  fs.renameSync(output,preview);
}
async function finish(folder,pending,log) {
  const source=path.join(folder,"clip.mp4");
  const voice=await pending;
  if(!voice)return false;
  const start=Date.now();
  try {
    let output;
    try {output=await soundtrack(folder,source,voice.audio,voice.kind);}
    catch(e){
      if(voice.audio===voice.generic)throw e;
      voice.report.source="fallback";voice.report.reason="mix";
      output=await soundtrack(folder,source,voice.generic,voice.kind);
    }
    fs.renameSync(output,source);
  }catch{
    voice.report={source:"music"};
  }
  await previewSound(folder,source);
  log("narracao",{kind:voice.kind,...voice.report,join_ms:Date.now()-start});
  return voice.report.source!=="music";
}
module.exports={prepare,finish,soundtrack,credit};
