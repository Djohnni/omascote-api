'use strict';
const {spawn}=require('node:child_process'),{once}=require('node:events');
const fs=require('node:fs'),path=require('node:path');
const {layer,loadImage}=require('./fx.cjs');
const variants=['M','P1','P2','P3','P4','E'];
async function main(){
 const [folder,kind,id,mode]=process.argv.slice(2),track=Number(id);
 if(!variants.includes(kind)||!Number.isInteger(track)||track<0||track>=6)throw Error('variant');
 const art=await loadImage(path.join(folder,'arte.png'));
 const sample=mode==='example';
 const live=sample?{}:await require('./compose.cjs')(folder,kind,art);
 const draw=kind==='M'?await require('./wolf.cjs')(art,live.badge)
   :kind==='E'?await require('./storm.cjs')(live.plate||art,live.outline)
   :await require('./duel.cjs')(live.plate||art,kind,{...live.layout,beat:[2,4].includes(track)?.5:.625});
 await encode(folder,draw,track);
}
function protectedOverlay() {
 const surface=layer(324,576),ctx=surface.getContext("2d");
 ctx.translate(162,288);ctx.rotate(-.31);ctx.textAlign="center";
 ctx.lineJoin="round";ctx.strokeStyle="rgba(255,255,255,.62)";ctx.fillStyle="rgba(3,5,10,.87)";
 for(let i=-4;i<=4;i++){
  const x=(i%2)*22;
  ctx.font='900 44px "Arial Black",Arial';ctx.lineWidth=2.6;
  ctx.strokeText("PRÉVIA",x,88*i+4);ctx.fillText("PRÉVIA",x,88*i+4);
  ctx.font='900 16px "Arial Black",Arial';ctx.lineWidth=1.5;
  ctx.strokeText("O MASCOTE",x,88*i+24);ctx.fillText("O MASCOTE",x,88*i+24);
 }
 return surface.toBuffer("image/png");
}
async function encode(folder,draw,track){
 const started=performance.now(),seconds=10;
 const output=path.join(folder,'clip.mp4'),previewFile=path.join(folder,'previa.mp4'),coverFile=path.join(folder,'cover.jpg');
 const logo=path.join(folder,'marca.png'),af=path.join(__dirname,track+'.m4a');
 const outCanvas=layer(),g=outCanvas.getContext('2d');
 const ff=program=>program+(process.platform==="win32"?".exe":"");
 fs.writeFileSync(logo,protectedOverlay());
 const codec=process.env.PLAYER_CLIP_CPU==="1" ?
  ['-c:v','libx264','-threads','3','-preset','veryfast','-crf','22'] :
  ['-c:v','h264_nvenc','-preset','p4','-tune','hq','-rc','vbr','-b:v','2000k','-rc-lookahead','12','-multipass','qres'];
 const args=['-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgba','-s','720x1280','-r','24','-i','pipe:0',
  '-i',af,'-i',logo,'-filter_complex_threads','2','-filter_complex',
  '[0:v]scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p,split=2[full][copy];[copy]fps=12,scale=324:576[small];[small][2:v]overlay=0:0:eof_action=repeat,format=yuv420p[marked]',
  '-map','[full]','-map','1:a',...codec,'-maxrate','3350k','-bufsize','3800k','-profile:v','high','-g','48','-bf','2',
  '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-c:a','copy','-movflags','+faststart',output,
  '-map','[marked]','-an','-c:v','libx264','-threads','2','-preset','veryfast','-crf','27','-maxrate','405k','-bufsize','560k','-movflags','+faststart',previewFile];
 const encoder=spawn(ff("ffmpeg"),args,{stdio:['pipe','ignore','inherit'],windowsHide:true,timeout:75000});
 const closed=once(encoder,"close");
 encoder.stdin.on("error",()=>{});
 try{
 for(let i=0;i<seconds*24;i++){
   g.save();draw(g,i/24);g.restore();
   if(i===21 && coverFile)fs.writeFileSync(coverFile,outCanvas.toBuffer("image/jpeg",88));
   if(!encoder.stdin.write(Buffer.from(outCanvas.data())))await once(encoder.stdin,"drain");
 }
 }finally{encoder.stdin.end();}
 const [status]=await closed;
 if(status)throw Error("encoder");
 for(const file of [output,previewFile]){
   const report=JSON.parse(require("node:child_process").execFileSync(ff("ffprobe"),['-v','error','-show_streams','-of','json',file],{windowsHide:true,timeout:8000}));
   const v=report.streams.find(s=>s.codec_type==="video"), full=file===output;
   if(v?.codec_name!=="h264" || v.width!==(full?720:324) || v.height!==(full?1280:576) ||
      Math.abs(Number(v.duration)-seconds)>.12 || Number(v.nb_frames)!==(full?240:120) ||
      report.streams.some(s=>s.codec_name==="aac")!==full) throw Error('validation');
 }
 console.log(JSON.stringify({track,ms:Math.round(performance.now()-started),final:fs.statSync(output).size,preview:fs.statSync(previewFile).size}));
}

main().catch(e=>{console.error(e.message);process.exitCode=1});
