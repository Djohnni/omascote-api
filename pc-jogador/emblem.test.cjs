"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {createCanvas} = require("@napi-rs/canvas");
const {prepareEmblem} = require("./emblem.cjs");

function mark(bg) {
  const canvas=createCanvas(120,140),g=canvas.getContext("2d");
  const rect=(color,...xy)=>{g.fillStyle=color;g.fillRect(...xy);};
  if(bg)rect(bg,0,0,120,140);
  rect("#dfa10c",20,30,80,80);
  rect("#064d89",24,46,72,30);
  rect("white",30,54,60,14);
  rect("#dfa10c",38,10,10,10);
  rect("#dfa10c",72,10,10,10);
  return canvas;
}
function pixel(image,x,y) {
  return Array.from(image.getContext("2d").getImageData(x,y,1,1).data);
}

test("Remove papel exterior e mantém duas estrelas e faixa branca interna",()=>{
  const {image,cut,colors}=prepareEmblem(mark("#fefefe"));
  assert.ok(cut);
  assert.equal(image.width,84);
  assert.equal(image.height,104);
  assert.equal(pixel(image,5,5)[3],0);
  assert.equal(pixel(image,25,7)[3],255);
  assert.equal(pixel(image,58,7)[3],255);
  assert.deepEqual(pixel(image,40,52),[255,255,255,255]);
  assert.match(colors.main,/^#ff/);
  assert.match(colors.accent,/ff$/);
});
test("Preserva transparência e cores de um PNG recortado",()=>{
  const {image,cut,framed}=prepareEmblem(mark(null));
  assert.equal(cut,false);
  assert.equal(framed,false);
  assert.equal(pixel(image,41,4)[3],0);
  assert.deepEqual(pixel(image,20,43),[6,77,137,255]);
});
test("Usa uma moldura quando a borda não é uniforme",()=>{
  const src=mark("#fffbfc"),g=src.getContext("2d");
  g.fillStyle="#044069";g.fillRect(0,0,58,140);
  const {image,framed,cut}=prepareEmblem(src);
  assert.ok(framed && !cut);
  assert.equal(pixel(image,4,4)[3],255);
});
test("O branco em forma de letra sobre fundo de outra cor permanece",()=>{
  const m=mark("#045323");
  const {image,cut}=prepareEmblem(m);
  assert.ok(cut);
  assert.deepEqual(pixel(image,40,52),[255,255,255,255]);
});
test("Não esvazia logotipo muito claro nem corta área chapada",()=>{
  const c=createCanvas(160,160),g=c.getContext("2d");
  g.fillStyle="#fff";g.fillRect(0,0,160,160);
  g.fillStyle="#eee";g.fillRect(30,30,100,100);
  const e=prepareEmblem(c);
  assert.equal(e.cut,false);
  assert.deepEqual(pixel(e.image,80,80),[238,238,238,255]);
});
