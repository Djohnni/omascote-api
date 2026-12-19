"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createCanvas}=require("@napi-rs/canvas");
const {placement,typography,playerBox}=require("./motion.cjs");
const {stadiumSmoke,chargeName}=require("./effects.cjs");
const {palette}=require("./palette.cjs");
const {isClip,layered}=require("../src/orders/player-crest/clip.js");

test("O recorte preserva as proporções da foto e mantém toda a estampa no quadro",()=>{
 const c=createCanvas(720,1280).getContext("2d");
 c.fillStyle="white";
 c.fillRect(88,45,535,1150);
 const pixels=c.getImageData(0,0,720,1280).data;
 for(const [width,height] of [[1080,1440],[600,600],[1300,720],[480,1280]]){
   const {rect:[x,y,w,h]}=playerBox(pixels,{width,height});
   assert(Math.abs(w/h-width/height)<1e-6);
   assert(x+88*w/720>0 && x+623*w/720<720);
   assert(y+45*h/1280>=70 && y+1195*h/1280<960);
 }
});

test("Preserva os clipes antigos e separa a nova entrega da entrega de fotos",()=>{
 const old={categoria:"jogador_escudo",entrega:"player_crest_clip_v1"};
 const next={...old,entrega:"player_crest_clip_v2"};
 assert.ok(isClip(old)&&!layered(old));
 assert.ok(isClip(next)&&layered(next));
 assert.ok(!isClip({categoria:old.categoria}));
 assert.ok(!isClip({...next,categoria:"contratacao"}));
});
test("A posição do escudo acompanha o espaço disponível para os dois lados",()=>{
 const c=createCanvas(720,1280).getContext("2d");
 const m=createCanvas(160,202);
 m.getContext("2d").fillRect(0,0,160,202);
 for(const [x,left] of [[0,false],[405,true]]){
   c.clearRect(0,0,720,1280);c.fillStyle="white";c.fillRect(x,0,315,930);
   const layout=placement(c.getImageData(0,0,720,1280).data,m);
   assert.equal(layout.cx<360,left);
   assert.ok(layout.cx-layout.bw/2>=22 && layout.cx+layout.bw/2<=698);
   assert.ok(layout.cy-layout.bh/2>=40);
 }
});
test("Nome e posição ficam dentro da tela com rastro de luz em ambos os casos",()=>{
 const colors=palette(Uint8ClampedArray.from([220,111,52,255]));
 for(const name of ["JOA","JOSÉ LUIZ DA SILVA"]){
   const {hi,lo,base,plate}=typography(name,"GOLEIRO",colors,new Uint8Array(720*1280*4));
   assert(hi.length>10 && hi.length===lo.length);
   assert(base+plate.height<=1280);
 }
});

test("A fumaça acompanha os dois lados do atleta, sem cobrir rosto ou rodapé",()=>{
 const src=createCanvas(720,1280).getContext("2d");
 const dst=createCanvas(720,1280).getContext("2d");
 const colors=palette(Uint8ClampedArray.from([225,155,28,255]));
 const alpha=(x,y,w,h)=>{
   const rgba=dst.getImageData(x,y,w,h).data;
   let a=0;
   for(let i=3;i<rgba.length;i+=4)a+=rgba[i];
   return a/(w*h);
 };
 for(const center of [178,542]){
   src.clearRect(0,0,720,1280);
   src.fillStyle="white";
   src.fillRect(center-40,28,80,107);
   src.fillRect(center-101,135,202,475);
   src.fillRect(center-68,610,136,310);
   const mask=src.getImageData(0,0,720,1280).data;
   const draw=stadiumSmoke(mask,935,{cx:720-center,cy:360,bw:332,bh:388},colors);
   const frame=t=>{
     dst.clearRect(0,0,720,1280);
     draw(dst,t);
     assert.equal(alpha(center-39,30,78,96),0);
     assert.equal(alpha(0,1000,720,280),0);
     assert(alpha(center-141,428,38,110)>12);
     assert(alpha(center+104,428,38,110)>12);
     assert(alpha(center+71,428,27,110)>alpha(center-10,428,20,110));
     return dst.getImageData(center-140,420,280,100).data;
   };
   const first=frame(0);
   assert.notDeepEqual(first,frame(3.25));
   assert.deepEqual(first,frame(0));
 }
});

test("Raios aparecem desde o início e preservam a área de leitura do nome",()=>{
 const ctx=createCanvas(720,1280).getContext("2d");
 const colors=palette(Uint8ClampedArray.from([225,155,28,255]));
 for(const name of ["LÉO","BERALDO","JOSÉ LUIZ DA SILVA"]){
   const label=typography(name,"MEIA-ATACANTE",colors,new Uint8Array(720*1280*4));
   const draw=chargeName(label,()=>{});
   for(const t of [0,.5,1.5,2.1,3.92,4,5.25,6.5,7.95]){
     ctx.clearRect(0,0,720,1280);
     draw(ctx,t);
     const light=(top,h)=>{
       const pixels=ctx.getImageData(0,label.base+top,720,h).data;
       let count=0;
       for(let i=3;i<pixels.length;i+=4)if(pixels[i]>175)count++;
       return count;
     };
     assert(light(label.yTop-24,36)>80);
     assert(light(label.rail-15,30)>80);
     assert.equal(light(label.yTop+49,20),0);
   }
 }
});
