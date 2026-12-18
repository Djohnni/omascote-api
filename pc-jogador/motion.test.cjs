"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createCanvas}=require("@napi-rs/canvas");
const {placement,typography}=require("./motion.cjs");
const {palette}=require("./palette.cjs");
const {isClip,layered}=require("../src/orders/player-crest/clip.js");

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