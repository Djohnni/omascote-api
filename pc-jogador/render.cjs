"use strict";
const {createCanvas,loadImage,Path2D,}=require('@napi-rs/canvas');
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process'), {once}=require('node:events');
let poster;const W=720,H=1280,seconds=8, audioHz=44100;const started=performance.now();
const input=process.argv[2], output=process.argv[3];
const outCanvas=createCanvas(W,H),gfx=outCanvas.getContext("2d");
const w=864,h=1536, duration=6, tau=Math.PI*2;

const clamp=(n,a=0,b=1)=>Math.min(b,Math.max(a,n));
function smooth(a,b,t){const p=clamp((t-a)/(b-a)); return p*p*(3-2*p);}
function bump(x,u,s){return Math.exp(-((x-u)**2)/(s*s));}
let seed=50894;
function rand(){return ((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);}
function layer(width,height){
 const c=createCanvas(width,height); return c;
}
const sparks=Array.from({length:156},(_,i)=>({
 x:rand()*1010-70,y:860+rand()*614,progress:rand(),z:rand()**2,dx:rand()*145-72,drift:rand()*25+12,
 range:150+rand()*720, glint:rand()*6, color:i%4, close:i%13===0
}));
const flashes=Array.from({length:56},(_,i)=>{
 let x=rand()*864, y=787-73*((x-430)/430)**2+rand()*102;
 return {x,y,t:rand()*6,scale:.35+rand()*.8};
});
let fog, halo, star, beam, metallic, ember;
function makeLight(stops,n=192){
 const sprite=layer(n,n),g=sprite.getContext('2d'),m=n/2;
 const grad=g.createRadialGradient(m,m,0,m,m,m);
 for(const [off,col] of stops)grad.addColorStop(off,col);
 g.fillStyle=grad;g.fillRect(0,0,n,n);return sprite;
}
function prep(){
 halo=makeLight([[0,'#ffffff'],[.08,'#ddffbfdb'],[.26,'#87ff7999'],[.55,'#54ed5530'],[1,'#31f66b00']]);
 star=makeLight([[0,'#fff'],[.045,'#fff'],[.14,'#f4ffe8ee'],[.32,'#deffafa0'],[1,'#8dff6000']],96);
 ember=makeLight([[0,'#f9fff6'],[.2,'#cfff8ad9'],[.4,'#71fa4c85'],[1,'#2adc3900']],48);
 fog=layer(400,196);
 const f=fog.getContext('2d'), pixels=f.createImageData(400,196), noise=Float32Array.from({length:256*256},rand);
 function n(x,y) {
   const a=Math.floor(x),b=Math.floor(y), u=smooth(0,1,x-a), v=smooth(0,1,y-b);
   const i=(b<<8)+a;
   return (noise[i]*(1-u)+noise[i+1]*u)*(1-v)+(noise[i+256]*(1-u)+noise[i+257]*u)*v;
 }
 for(let y=0;y<196;y++)for(let x=0;x<400;x++){
   let a=0, freq=.014, amp=.51;
   const bend= 64*n(x*.013+21,y*.02+42);
   for(let oc=0;oc<6;oc++){
     a+=amp*n((x+bend)*freq,(y+bend)*freq*1.5);
     amp*=.53;freq*=1.92;
   }
   const r=Math.sqrt(((x-200)/200)**2+((y-98)/98)**2);
   const density=clamp((a-.31)*2.4)**1.6*(1-smooth(.26,1,r));
   pixels.data.set([192,255,222,Math.round(255*density)],(y*400+x)*4);
 }
 f.putImageData(pixels,0,0);
 // Isolate metallic highlights once instead of inspecting pixels during playback.
 metallic=layer(w,330);
 const m=metallic.getContext('2d',{willReadFrequently:true});
 m.drawImage(poster,0,1180,w,330,0,0,w,330);
 const data=m.getImageData(0,0,w,330);
 for(let j=0;j<data.data.length;j+=4){
   const b=data.data[j+2],r=data.data[j],green=data.data[j+1];
   data.data[j+3]=255*smooth(39,95,Math.min(b,r,green));
   data.data[j]=data.data[j+1]=data.data[j+2]=255;
 }
 m.putImageData(data,0,0);
}
function glow(ctx,s,x,y,rx,ry,a){
 if(a<.003)return;
 ctx.globalAlpha=clamp(a);
 ctx.drawImage(s,x-rx,y-ry,rx*2,ry*2);
}
function flare(g,x,y,p,size){
 if(p<.008)return;
 glow(g,halo,x,y,size,size,.63*p);
 glow(g,star,x,y,size*1.1,size*.018,p);
 glow(g,star,x,y,size*.042,size*.24,p);
 glow(g,star,x,y,size*.125,size*.125,p);
}
const masked=layer(w,330), maskCtx=masked.getContext('2d');
function finale(g,t) {
 const q=t/duration, a=tau*q;
 const shift=(1-Math.cos(a))*.5, ease=smooth(.06,1.25,t)*(1-smooth(5.0,6,t));
 const opening=1-smooth(.12,.94,t)+smooth(5.48,6,t);
 const dim=(1-smooth(.04,.75,t)+smooth(5.55,6,t));
 g.setTransform(W/w,0,0,H/h,0,0);
 g.globalAlpha=1;g.globalCompositeOperation='source-over';
 g.save();
 g.drawImage(poster,0,0,w,h);
 g.fillStyle='rgba(0,12,9,'+(.12*dim+.035)+')';g.fillRect(0,0,w,h);
 g.globalCompositeOperation='lighter';
 g.save();
 for(const side of [-1,1]){
   const x=432+side*394,y=66;
   const flash=bump(t,side<0?.33:.6,.16)+.71*bump(t,side<0?3.66:3.84,.25);
   const intensity=.44+.16*Math.sin(a*2+side)+flash*.58;
   g.save();g.translate(x,y);
   g.rotate(side*(.55+.31*Math.sin(a+side*.45)));
   g.globalAlpha=clamp(intensity*.72);g.drawImage(beam,-210,0,420,1100);
   g.rotate(-side*.34);g.globalAlpha=clamp(intensity*.49);g.drawImage(beam,-140,0,280,915);
   g.restore();
   flare(g,x,y,intensity,240+flash*165);
   glow(g,halo,x,y,470,380,flash*.4);
 }
 for(let i=0;i<9;i++){
   const p=(q+i*.328)%1, k=i%2===0?1:-1;
   const alpha=(Math.sin(p*Math.PI)**2)*(.57+.09*Math.cos(i*8));
   const x=(i%3)*329+73+k*(p-.5)*446;
   const y=i<3?185-p*139:1068-p*(i>5?356:190);
   glow(g,fog,x,y,426+43*Math.sin(i),143+66*p,alpha);
 }
 for(const [x,y,at] of [[38,723,1.09],[172,749,1.35],[603,790,1.56],[715,773,1.69],[827,753,1.85],[812,754,4.29],[689,782,4.46],[145,749,4.68],[30,725,4.89]]){
   const r=bump(t,at,.13);
   if(r<.01)continue;
   flare(g,x,y,.92*r,142);
   g.save();g.translate(x,y);g.rotate(x>420?-.63:.63);
   g.globalAlpha=.52*r;g.drawImage(beam,-123,0,246,400);g.restore();
 }
 for (const el of flashes){
   const p=bump(t,el.t,.065)*ease;
   if(p>.02)flare(g,el.x,el.y,p*.98,68*el.scale);
 }
 g.restore();
 // The foreground is independent of camera travel.
 glow(g,halo,386,570,365,690,.087*bump(t,.85,.34));
 const lightX=-147+1150*smooth(1.48,3.05,t);
 if(t>1.48&&t<3.05){
   maskCtx.globalCompositeOperation='source-over';maskCtx.clearRect(0,0,w,330);
   maskCtx.drawImage(metallic,0,0);
   maskCtx.globalCompositeOperation='source-in';
   const grad=maskCtx.createLinearGradient(lightX-166,0,lightX+160,98);
   grad.addColorStop(0,'rgba(145,255,163,0)');grad.addColorStop(.38,'rgba(205,255,213,.46)');
   grad.addColorStop(.5,'#fff');grad.addColorStop(.55,'rgba(232,255,226,.65)');grad.addColorStop(1,'rgba(199,255,204,0)');
   maskCtx.fillStyle=grad;maskCtx.fillRect(0,0,w,330);
   g.globalAlpha=.95;g.drawImage(masked,0,1180);
   glow(g,halo,lightX-40,1355,128,220,.22*bump(t,2.25,.47));
   flare(g,lightX-54,1426,.87*bump(t,2.28,.34),155);
 }
 glow(g,halo,432,1449,455,25,.25+.18*Math.sin(2*a-.4));
 flare(g,432+257*Math.sin(a-2.8),1448,.71*bump(t,2.63,.32)+.55*bump(t,4.82,.38),242);
 g.restore();g.globalCompositeOperation='lighter';
 // Parallax embers with continuous paths, motion trails and defocused foreground.
 for(const el of sparks){
   const f=(q+el.progress)%1;
   const x=el.x+el.dx*f+el.drift*Math.sin(tau*f+el.glint);
   const y=el.y-f*el.range;
   const faceFade=1-(1-smooth(50,105,Math.abs(x-400)))*(1-smooth(85,140,Math.abs(y-320)));
   const opacity=Math.sin(Math.PI*f)**1.55*(.59+.34*Math.cos(4*a+el.glint))*(1-.41*opening)*faceFade;
   const r=1.12+el.z*2.96;
   if(el.close){
     glow(g,ember,x,y,15+r*6,15+r*6,opacity*.62);
   }else{
     glow(g,ember,x,y,r*3.3,r*3.3,opacity*.79);
     g.globalAlpha=clamp(opacity*1.3);
     g.fillStyle=el.color===1?'#fcffe4':'#b4ff7d';
     g.beginPath();g.ellipse(x,y,r*.43,r*(.65+el.z),.42*Math.cos(el.glint+a),0,tau);g.fill();
   }
 }
 g.globalAlpha=1;g.globalCompositeOperation='source-over';
}



let night,letters,crest,grain,roof;

const outCubic=x=>1-Math.pow(1-clamp(x),3);
const ramp=(x,a,b)=>outCubic((x-a)/(b-a));
const neon='#aeff37';
function grad(g,x,y,x1,y1,stops){
 const z=g.createLinearGradient(x,y,x1,y1);
 for(const [pos,c]of stops) z.addColorStop(pos,c);
 return z;
}
function prepArt(){
 beam=layer(218,466);
 const bc=beam.getContext('2d'), arr=bc.createImageData(218,466);
 for(let y=0;y<466;y++)for(let x=0;x<218;x++){
   const a=y/466,tip=(x-109)/(9+a*99);
   const light=(1-a)**2*(.52+.22*Math.sin(tip*21)*a)*Math.exp(-3.22*tip*tip);
   const p=(y*218+x)*4;
   arr.data[p]=201;arr.data[p+1]=255;arr.data[p+2]=207;arr.data[p+3]=Math.round(255*light);
 }
 bc.putImageData(arr,0,0);
 const noiseC=layer(216,384),ng=noiseC.getContext('2d');
 for(let i=0;i<12050;i++){
  ng.fillStyle='rgba(222,255,225,'+(rand()*.19)+')';ng.fillRect(rand()*216,rand()*384,.8,1);
 }
 grain=noiseC;
 const stadium=layer(w,h),b=stadium.getContext('2d');
 b.fillStyle='#03110e';b.fillRect(0,0,w,h);
 b.fillStyle=grad(b,0,0,0,1400,[[0,'#030b08'],[.27,'#04100afc'],[.44,'#02110ab0'],[.72,'#051712d5'],[1,'#020705']]);b.fillRect(0,0,w,h);
 const atm=b.createRadialGradient(408,707,10,424,761,690);
 atm.addColorStop(0,'#55fc4a99');atm.addColorStop(.58,'#0663378a');atm.addColorStop(1,'#00000030');
 b.fillStyle=atm;b.fillRect(0,0,w,h);b.globalAlpha=.34;b.drawImage(grain,0,0,w,h);b.globalAlpha=1;
 night=stadium;
 roof=layer(300,160);const l=roof.getContext('2d');
 l.globalCompositeOperation='lighter';
 for(let j=0;j<2;j++)for(let i=0;i<6;i++){const x=58+i*37, y=50+j*41;glow(l,halo,x,y,60,60,.8);l.fillStyle='#fff';l.beginPath();l.arc(x,y,13,0,tau);l.fill()}
}
function roofLights(g,t,y=100){
 g.save();g.globalCompositeOperation="lighter";
 for(const side of [-1,1]){
  const x=432+side*367;
  const f=.64+.17*Math.sin(t*5+side);
  g.save();g.translate(x,y);g.rotate(side*(.62+.42*Math.sin(t*1.9+side)));g.globalAlpha=f;g.drawImage(beam,-201,-5,402,1140);g.rotate(.51*side);g.drawImage(beam,-133,-3,266,844);g.restore();
  g.save();g.translate(x,y);g.rotate(-side*.31);g.globalAlpha=.76;g.drawImage(roof,-147,-80,294,160);g.restore();
  flare(g,x,y,f,265);
 }
 g.restore();
}
function glitter(g,t,alpha,sideOnly=false){
 g.save();g.globalCompositeOperation='lighter';
 for(const s of sparks){
  const k=(s.progress+t*(.18+.35*s.z))%1,x=s.x+(k-.5)*s.dx*1.75+22*Math.sin(t*1.8+s.glint),y=1670-1910*k;
  if(sideOnly&&x>230&&x<650&&y>188&&y<630)continue;
  const f=alpha*Math.sin(k*Math.PI)**.55;
  const r=1.8+s.z*3.45;
  if(s.close){glow(g,ember,x,y,34,38,f*.5);continue;}
  g.save();g.translate(x,y);g.rotate((s.z-.6)*.65+.38);
  glow(g,ember,0,0,3*r,5*r,.59*f);
  g.fillStyle=s.color===1?'#f2ffdd':'#c1fe42';g.globalAlpha=clamp(f*.9);
  g.fillRect(-r*.26,0,r*.52,r*(s.color===2?4.5:1.7));g.restore();
 }g.restore()
}


const crestFile=process.argv[4], previewFile=process.argv[5];
const title=String(process.argv[6] || '').normalize('NFC').replace(/[\p{N}\p{C}#]+/gu,' ').trim().toLocaleUpperCase('pt-BR');
const profile=new Path2D('M0 -259 Q85 -200 202 -179 C210 43 135 175 0 260 C-135 175 -210 43 -202 -179 Q-85 -200 0 -259 Z');
function typePlate(name) {
 const c=layer(856,300),tc=c.getContext('2d');
 tc.font='232px Impact,Arial';tc.textAlign='center';tc.translate(426,241);tc.transform(1,0,-.088,1,0,0);
 const f=Math.min(1,722/Math.max(1,tc.measureText(name).width));
 tc.translate(0,(f-1)*92);tc.scale(f,f);
 tc.fillStyle='#18271a';tc.fillText(name,-6,11);tc.fillStyle=neon;tc.fillText(name,-3,7);
 tc.fillStyle=grad(tc,0,-211,0,3,[[0,'#fff'],[.53,'#fbfffa'],[1,'#c2d5c5']]);tc.fillText(name,0,0);
 return c;
}
function fit(c,img,x,y,width,height) {
 const f=Math.min(width/img.width,height/img.height);
 const a=img.width*f,b=img.height*f;
 c.drawImage(img,x-a/2,y-b/2,a,b);
}
function paintIntro(g,t){
 g.drawImage(night,0,0);
 g.save();g.globalCompositeOperation='lighter';
 for(let i=0;i<4;i++)glow(g,fog,110+i*242+135*Math.sin(i*4+t),1080-t*179,475,330,.3);
 glow(g,halo,432,647,522,628,.64+.13*Math.sin(t*7));g.restore();
 roofLights(g,t,127);
 g.save();g.translate(432,656);
 for(let j=4;j>=1;j--){
  g.save();const s=1+j*.206;
  g.scale(s,s);g.lineWidth=1.8/s;g.strokeStyle='#bcff8e';
  g.globalAlpha=.064+.15*(1-.17*j);g.stroke(profile);
  g.setLineDash([106,673]);g.lineDashOffset=-1160*t+j*138;g.strokeStyle='#b2ff42';g.globalAlpha=.42*(1-.12*j);g.lineWidth=3/s;g.stroke(profile);
  g.restore();
 }
 g.restore();
 glitter(g,t,.66);
 g.save();g.translate(432,656);

 g.shadowColor='#61fa18';g.shadowBlur=26; fit(g,crest,0,0,450,510);g.shadowBlur=0;
 g.globalCompositeOperation='lighter';flare(g,0,-286,bump(t,.51,.19),152);g.restore();
 g.save();g.translate(432,1080+(1-ramp(t,0,.34))*48);g.drawImage(letters,-428,-150);g.restore();
 g.save();g.globalCompositeOperation='lighter';
 glow(g,halo,432,1220,355,18,.67);
 flare(g,136+595*smooth(.02,1.32,t),1220,.94*bump(t,.7,.47),167);g.restore();
}
function paintHero(g,t){
 g.drawImage(poster,0,0,w,h);
 g.fillStyle=grad(g,0,0,0,h,[[0,'#04120950'],[.32,'#04110905'],[.68,'#02100700'],[.79,'#04100ef6'],[1,'#020807']]);
 g.fillRect(0,0,w,h);
 roofLights(g,t+2,64);
 g.save();g.globalCompositeOperation='lighter';
 for(let i=0;i<3;i++)glow(g,fog,96+i*342+128*Math.sin(t*1.4+i),1150-t*88,440,230,.27);
 g.restore();
 glitter(g,t+1.5,.82,true);
 const f=ramp(t,.07,.52);
 g.save();g.translate(432-860*(1-f),1314);g.rotate(-.042);
 g.drawImage(letters,-428,-150);
 g.fillStyle=neon;g.fillRect(-167,135,334,3);g.restore();
 g.save();g.globalCompositeOperation='lighter';const swipe=smooth(.69,1.74,t);
 flare(g,90+683*swipe,1460-swipe*27,.86*bump(t,1.21,.34),211);
 flare(g,154,686,.93*bump(t,.37,.17),224);g.restore();
}
function wipe(g,t){
 if(Math.abs(t)>.32)return;
 const x=432+3570*t;
 g.save();g.translate(x,0);g.transform(1,0,-.31,1,240,0);
 for(const [p,wid,color] of [[-292,13,'#bdff26'],[-238,28,'#e6ffe5'],[-178,309,'#07140f'],[-116,134,'#adff22'],[39,28,'#a5fd20'],[109,65,'#dfffbe'],[211,12,'#aaff1f']]){
   g.fillStyle=color;g.fillRect(p,0,wid,1536);
 }
 g.restore();
 g.save();g.globalCompositeOperation='lighter';glow(g,halo,x+114,669,560,1380,.8);flare(g,x+103,637,.9,575);g.restore();
}
function render(t){
 const g=gfx;
 g.setTransform(W/w,0,0,H/h,0,0);
 g.globalAlpha=1;g.globalCompositeOperation='source-over';
 if(t<1.5)paintIntro(g,t);
 else if(t<4)paintHero(g,t-1.5);
 else {finale(g,(t-4)*1.5);glitter(g,t,.54,true);}
 g.save();g.globalCompositeOperation='lighter';
 for (let dt of [t-1.61,t-4.09])if(Math.abs(dt)<.28){
  g.globalAlpha=clamp(.51*bump(dt,0,.086));g.fillStyle='#d4ffac';g.fillRect(0,0,w,h);
 }
 g.restore();
 wipe(g,t-1.5);wipe(g,t-4);
 if(t>7.78){g.fillStyle='rgba(0,8,2,'+smooth(7.78,8.03,t)+')';g.fillRect(0,0,w,h)}
}



function audio(){
 const hz=audioHz,total=seconds*hz, l=new Float32Array(total),r=l.slice();
 let rnd=40876;
 const white=()=>((rnd=(1664525*rnd+1013904223)>>>0)/2147483648-1);
 const sine=(n)=>Math.sin(tau*n);
 function add(i,x,p=0){if(i<0||i>=total)return;l[i]+=x*(1-p);r[i]+=x*(1+p);}
 function tone(at,len,fn,pan=0){
  const start=Math.round(at*hz);
  for(let j=0;j<hz*len;j++){
   const t=j/hz;add(j+start,fn(t,j)*clamp(t*1800)*clamp((len-t)*240),pan)
  }
 }
 function drum(at,root,v,pan=0){
   let b=0;
   tone(at,1.24,(t)=>{
     const f=t*root+2.75*(1-Math.exp(-30*t))+.53*(1-Math.exp(-480*t));
     b+=.4*(white()-b);
     return v*(.56*sine(f)*Math.exp(-6*t)+.38*sine(f*1.985)*Math.exp(-11*t)+.26*sine(f*3.02)*Math.exp(-23*t)+.18*sine(f*5.25)*Math.exp(-35*t)+b*(.87*Math.exp(-54*t)+.19*Math.exp(-9*t)));
   },pan)
 }
 function crack(at,v,p=0){
   let b=0,h=0;
   tone(at,.49,t=>{
    const w=white();b+=.59*(w-b);h+=.1*(w-h);
    return v*((b-h)*(Math.exp(-21*t)*.88+.26*Math.exp(-8*t))+.26*sine(177*t+.42*(1-Math.exp(-60*t)))*Math.exp(-24*t));
   },p)
 }
 function clap(at,v){
  for(let j=0;j<9;j++){
   let lo=0,hi=0;
   tone(at+.06*Math.pow(j/9,1.5),.3,t=>{
     const n=white();lo+=.29*(n-lo);hi+=.64*(n-hi);
     return ((hi-lo)+.11*lo)*Math.exp(-t*27)*v*.68
   },white()*.79)
  }
 }
 for(const [t,g] of [[0,1.1],[.375,.78],[.75,.6],[1,1],[1.375,.54],[1.5,1.19],[2,.93],[2.375,.7],[2.75,.62],[3,.98],[3.375,.55],[3.75,.7],[4,1.34],[4.375,.65],[4.75,.66],[5,1],[5.5,.5],[5.875,.65],[6,1],[6.375,.74],[6.75,.53],[7,1.2]])drum(t,49,g);
 for(const at of [.5,1.5,2.5,3.5,4.5,5.5,6.5,7]){clap(at,.8);crack(at,.7);drum(at,97,.45,-.14)}
 for(const base of [1.0,3.5,6.5]){
   for(let i=0;i<5;i++){drum(base+[.02,.12,.24,.31,.38][i],[123,112,108,88,74][i],.45+i*.055,(i-2)*.25);crack(base+i*.092,.15+.09*i)}
 }
 for(let j=0;j<28;j++){
  let last=0;
  tone(j*.25,.19,t=>{const n=white(),v=n-last;last=n;return v*.037*(j%2?1:.56)*Math.exp(-t*(j%4===3?21:57))},j%2?.35:-.4)
 }
 // Stacked, slightly detuned stadium brass, with different envelopes on the overtones.
 const riffs=[[0,49,.31],[.375,49,.28],[.75,58.27,.21],[1,65.41,.29],[1.5,73.416,.43],[2,49,.32],[2.375,49,.24],[2.75,58.27,.16],[3,65.41,.52],[3.75,43.654,.17],[4,49,.67],[4.75,58.27,.18],[5,65.41,.33],[5.5,73.416,.21],[5.875,65.41,.1],[6,58.27,.33],[6.375,58.27,.3],[6.75,43.654,.22],[7,49,.67]];
 for(const [at,n,d] of riffs){
   tone(at,d+.12,t=>.33*sine(t*n)*smooth(0,.028,t)*(1-smooth(.73*d,d+.1,t)));
   for(let [mul,p,level] of [[2,-.18,.185],[2.006,.34,.121],[2.997,-.51,.09],[4.007,.38,.058]]){
    tone(at,d+.26,t=>{
      const f=t*n*mul-.033*Math.exp(-21*t)+.018*sine(5*t);
      let a=.86*sine(f)+.47*sine(f*2)+.28*sine(3*f)+Math.exp(-5*t)*(.23*sine(4*f)+.17*sine(5*f)+.15*sine(7*f));
      return level*a*smooth(0,.037,t)*(1-smooth(.58*d,d+.245,t))*(.7+.3*Math.exp(-4*t));
    },p)
   }
 }
 // Panned rushes, stadium air and audience swell.
 for(let j=0;j<2;j++){
  const side=j===0?-1:1;
  let low=0,high=0,wind=0;const state=[0,0,0];
  for(let i=0;i<total;i++){
   const t=i/hz,w=white();
   const rush=bump(t,1.5,.17)+bump(t,4,.21)+.6*bump(t,2.02,.11)+.35*bump(t,6.37,.18)+.38*bump(t,.095,.13);
   low+=.014*(w-low);high+=.14*(w-high);wind+=(.065+.18*rush)*(w-wind);
   const roar=.14+.29*bump(t,1.98,.64)+.46*bump(t,4.56,1.18)+.28*bump(t,7,.65);
   const air=(high-low)*roar*.32;
   const fx=(wind-low)*rush*.68;
   add(i,air+fx,side*.9);
  }
  for(const [at,lv] of [[.01,.105],[1.56,.12],[4.06,.2],[7,.11]]){
    let prev=0;
    tone(at,1.72,t=>{const n=white();const dif=n-prev;prev=n;return (.47*dif+.24*n)*lv*Math.exp(-3.7*t)},side*.67)
  }
 }
 for(let i=0;i<total;i++){
   for(const [delay,amt]of[[2423,.136],[4049,.112],[6867,.088],[9631,.076],[15789,.053]]){
    if(i>delay){l[i]+=r[i-delay]*amt;r[i]+=l[i-delay-139]*amt||0;}
   }
 }
 const bytes=Buffer.alloc(total*4);
 for(let i=0;i<total;i++){
  const f=clamp(i/85)*smooth(0,hz*.39,total-i)*.877;
  bytes.writeInt16LE(Math.round(32766*f*Math.tanh(l[i]*1.27)),4*i);
  bytes.writeInt16LE(Math.round(32766*f*Math.tanh(r[i]*1.27)),4*i+2)
 }
 return bytes;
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
async function main(){
 const folder=path.dirname(output),af=path.join(folder,'audio.pcm'),logo=path.join(folder,'marca.png');
 const image=await loadImage(input);
 poster=layer(w,h);
 const bg=poster.getContext("2d");bg.fillStyle="#030b08";bg.fillRect(0,0,w,h);fit(bg,image,w/2,h/2,w,h);
 crest=await loadImage(crestFile);
 letters=typePlate(title||"EM DESTAQUE");
 prep();prepArt();
 const ff=program=>program+(process.platform==="win32"?".exe":"");
 fs.writeFileSync(af,audio());fs.writeFileSync(logo,protectedOverlay());
 const codec=process.env.PLAYER_CLIP_CPU==="1" ?
  ['-c:v','libx264','-threads','3','-preset','veryfast','-crf','22'] :
  ['-c:v','h264_nvenc','-preset','p4','-tune','hq','-rc','vbr','-b:v','1650k','-rc-lookahead','12','-multipass','qres'];
 const args=['-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgba','-s','720x1280','-r','24','-i','pipe:0',
  '-f','s16le','-ar','44100','-ac','2','-i',af,'-i',logo,'-filter_complex_threads','2','-filter_complex',
  '[0:v]scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p,split=2[full][copy];[copy]fps=12,scale=324:576[small];[small][2:v]overlay=0:0:eof_action=repeat,format=yuv420p[marked]',
  '-map','[full]','-map','1:a',...codec,'-maxrate','2350k','-bufsize','2650k','-profile:v','high','-g','48','-bf','2',
  '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-af','volume=-6.7dB','-c:a','aac','-b:a','112k','-movflags','+faststart',output,
  '-map','[marked]','-an','-c:v','libx264','-threads','2','-preset','veryfast','-crf','27','-maxrate','405k','-bufsize','560k','-movflags','+faststart',previewFile];
 const encoder=spawn(ff("ffmpeg"),args,{stdio:['pipe','ignore','inherit'],windowsHide:true,timeout:75000});
 const closed=once(encoder,"close");
 encoder.stdin.on("error",()=>{});
 for(let i=0;i<seconds*24;i++){
   render(i/24);
   if(!encoder.stdin.write(Buffer.from(outCanvas.data())))await once(encoder.stdin,"drain");
 }
 encoder.stdin.end();
 const [status]=await closed;
 if(status)throw Error("encoder");
 for(const file of [output,previewFile]){
   const report=JSON.parse(require("node:child_process").execFileSync(ff("ffprobe"),['-v','error','-show_streams','-of','json',file],{windowsHide:true,timeout:8000}));
   const v=report.streams.find(s=>s.codec_type==="video"), full=file===output;
   if(v?.codec_name!=="h264" || v.width!==(full?720:324) || v.height!==(full?1280:576) ||
      Math.abs(Number(v.duration)-8)>.12 || Number(v.nb_frames)!==(full?192:96) ||
      report.streams.some(s=>s.codec_name==="aac")!==full) throw Error('validation');
 }
 console.log(JSON.stringify({ms:Math.round(performance.now()-started),final:fs.statSync(output).size,preview:fs.statSync(previewFile).size}));
}
main().catch(()=>{console.error("player_clip_failed");process.exitCode=1});
