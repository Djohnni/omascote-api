"use strict";

const {createCanvas} = require("@napi-rs/canvas");
const W=864,H=1536,mid=W/2,cy=609;
const pi=Math.PI;
const ease=t=>1-(1-Math.min(1,Math.max(0,t)))**3;
const pulse=(t,c,w)=>Math.exp(-(((t-c)/w)**2));
function fill(g,x,y,a,b,colors) {
  const z=g.createLinearGradient(x,y,a,b);
  colors.forEach((color,i)=>z.addColorStop(i/(colors.length-1),color));
  return z;
}
function pool(g,x,y,w,h,color,alpha) {
  g.save();
  g.translate(x,y);g.scale(w,h);
  const z=g.createRadialGradient(0,0,0,0,0,1);
  z.addColorStop(0,color);z.addColorStop(.36,color+"70");z.addColorStop(1,color+"00");
  g.globalAlpha=alpha;
  g.fillStyle=z;g.fillRect(-1,-1,2,2);g.restore();
}

function typeStrip(text,width,cap,colors,c) {
  const layer=createCanvas(864,cap+56),g=layer.getContext("2d");
  g.font="200px Impact, Arial Black, sans-serif";
  g.textAlign="center";
  const m=g.measureText(text);
  const fy=cap/(m.actualBoundingBoxAscent||160),fx=Math.min(fy*1.07,width/Math.max(1,m.width));
  g.translate(432+cap*.055,cap+18);g.transform(fx,0,-.11*fy,fy,0,0);
  g.lineJoin="round";g.lineWidth=6;
  g.strokeStyle="#020609";g.strokeText(text,0,3);
  const y=cap/fy;
  g.fillStyle=c.deep;
  for(let i=8;i>0;i-=2)g.fillText(text,-i*.36,i/fy);
  g.lineWidth=2.5;g.strokeStyle=c.light;g.strokeText(text,0,0);
  g.fillStyle=fill(g,0,-y,0,1,colors);g.fillText(text,0,0);
  return layer;
}
function titleLines(title,c) {
  const words=title.trim().split(/\s+/);
  let lines=[title];
  if(words.length>1 && title.length>=9) {
    let k=1,min=Infinity;
    for(let i=1;i<words.length;i++){
      const a=words.slice(0,i).join(" "),b=words.slice(i).join(" ");
      const score=Math.abs(a.length-b.length*.94);
      if(score<min){min=score;k=i;}
    }
    lines=[words.slice(0,k).join(" "),words.slice(k).join(" ")];
  }
  const silver=["#ffffff","#eefaff","#c3d1de","#ffffff","#a0b4c6"];
  const gold=[c.light,c.pale,c.main,c.main,c.deep,c.main];
  return lines.length===2
    ? [[typeStrip(lines[0],667,103,silver,c),1023],[typeStrip(lines[1],722,133,gold,c),1145]]
    : [[typeStrip(lines[0],714,168,silver,c),1051]];
}

// A stadium drawn once per order. The lights, highlights and dust move independently.
function arena(c) {
  const bg=createCanvas(W,H),g=bg.getContext("2d");
  let seed=7;
  const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  g.fillStyle=fill(g,0,0,0,H,["#020608",c.night,c.shade,c.night,"#020407","#010307"]);
  g.fillRect(0,0,W,H);
  pool(g,170,431,741,452,c.accent,.28);
  pool(g,662,701,559,481,c.main,.31);
  pool(g,432,602,494,543,c.light,.24);
  for(const side of [-1,1]) {
    g.save();g.translate(432,0);g.scale(side,1);
    for(let i=0;i<39;i++){
      const x=100+rnd()*480;
      g.strokeStyle=i%6===0?c.main:c.accent;
      g.lineWidth=i%7===0?3.6:.9;g.globalAlpha=rnd()*.18;
      g.beginPath();g.moveTo(x,-20);g.lineTo(x-350,755);g.stroke();
    }
    g.restore();
  }
  // Recessed roof trusses and two tiers of lights in perspective.
  for(let i=0;i<5;i++){
    g.strokeStyle=i===3?c.accent+"85":"#000711ad";g.lineWidth=i===3?2:7;
    g.beginPath();g.moveTo(-8,30+i*21);g.quadraticCurveTo(432,240+i*16,872,30+i*21);g.stroke();
  }
  for(let k=-30;k<=30;k++){
    const p=k/30;
    const x=432+p*458,y=201-112*p*p;
    g.save();g.translate(x,y);g.rotate(-.51*p);
    pool(g,0,0,44,64,c.accent,.27);
    for(let n=0;n<2;n++){
      g.fillStyle=rnd()>.3?"#ffffff":c.cool;
      g.fillRect(-4,11*n-3,8,6);
    }
    g.restore();
  }
  pool(g,432,210,690,33,c.accent,.22);
  for(let i=0;i<3;i++){
    const height=774+i*90;
    g.beginPath();g.moveTo(-5,height-92);g.quadraticCurveTo(mid,height+92,W+5,height-92);
    g.lineTo(W,H);g.lineTo(0,H);g.fillStyle="#010609cc";g.fill();
    for(let j=0;j<4200;j++){
      const x=rnd()*W, y=height+rnd()*100-92*((x-mid)/mid)**2;
      const size=.5+rnd()*3;
      g.fillStyle=j%4===0?c.cool:c.light;g.globalAlpha=rnd()**5*.46;
      g.fillRect(x,y,size,size*.63);
    }
    g.globalAlpha=1;
    g.beginPath();g.moveTo(-5,height-92);g.quadraticCurveTo(mid,height+92,W+5,height-92);
    g.strokeStyle=i===1?c.accent:c.light;g.lineWidth=1.5;g.stroke();
    for(let j=0;j<87;j++){
      const x=j*10,y=height-92*((x-mid)/mid)**2;
      pool(g,x,y,41,15,c.main,.28);
      if(j%10<7){g.fillStyle=c.pale;g.fillRect(x,y-8,6,5);}
    }
  }
  g.fillStyle=fill(g,0,892,0,1456,["#02050a00",c.night+"d9","#03070b","#030509"]);
  g.fillRect(0,890,W,650);
  pool(g,432,967,574,31,c.main,.47);
  pool(g,432,1049,410,385,c.main,.10);
  for(let i=0;i<7200;i++){
    const y=970+Math.pow(rnd(),1.6)*526,x=rnd()*W;
    g.fillStyle=i%3?c.main:c.cool;g.globalAlpha=.21*rnd()**3*(1-(y-970)/540);
    g.fillRect(x,y,rnd()*8,.2+rnd()*2);
  }
  g.globalAlpha=1;
  for(const side of [-1,1]){
    g.save();g.translate(mid,0);g.scale(side,1);
    for(let j=0;j<65;j++){
      const x=325+rnd()**.65*123;
      g.strokeStyle=j%5===0?c.light:c.main;
      g.lineWidth=j%11===0?8:rnd()*2;
      g.globalAlpha=rnd()*.46;
      const y=1186+rnd()*324;
      g.beginPath();g.moveTo(x+(1511-y)*.62,y);g.lineTo(x-50,1600);g.stroke();
    }
    g.restore();
  }
  return bg;
}

function intro({image,colors:c,framed},name,{glow,fog,glitter,flare,beam}) {
  const bg=arena(c),lines=titleLines(name,c);
  const scale=Math.min(563/image.width,629/image.height);
  const w=Math.round(image.width*scale),h=Math.round(image.height*scale);
  const crest=createCanvas(w+80,h+80),a=crest.getContext("2d");
  a.translate(40,40);
  a.imageSmoothingQuality="high";
  if(framed) {
    // Keep an ambiguous full-bleed upload intact inside an inset metal surround.
    a.beginPath();a.roundRect(-7,-7,w+14,h+14,Math.min(w,h)*.07);
    a.fillStyle=fill(a,0,0,w,h,[c.light,c.deep,c.pale,c.main,c.deep]);
    a.fill();
    a.beginPath();a.roundRect(0,0,w,h,Math.min(w,h)*.06);a.clip();
    a.drawImage(image,0,0,w,h);
  } else {
    const rim=createCanvas(w,h),r=rim.getContext("2d");
    r.drawImage(image,0,0,w,h);r.globalCompositeOperation="source-in";
    r.fillStyle=fill(r,0,0,w,h,[c.pale,c.main,c.deep,c.light,c.deep]);
    r.fillRect(0,0,w,h);
    a.shadowBlur=29;a.shadowColor="#010207";a.shadowOffsetY=11;
    a.drawImage(rim,0,5);
    a.shadowBlur=0;a.shadowOffsetY=0;
    for(let k=7;k>0;k-=2)a.drawImage(rim,0,k);
    a.drawImage(rim,-1,-1);a.drawImage(image,0,0,w,h);
  }
  const gloss=createCanvas(crest.width,crest.height),m=gloss.getContext("2d");
  return (g,t)=>{
    g.drawImage(bg,0,0);
    g.save();g.globalCompositeOperation="lighter";
    for(const side of [-1,1]){
      const x=mid+side*343, y=138;
      g.save();g.translate(x,y);
      g.rotate(side*(.43+.26*Math.sin(t*2.6+side*.6)));
      g.globalAlpha=.61;g.drawImage(beam,-174,0,348,948);
      g.rotate(.48*side);g.drawImage(beam,-104,0,208,827);g.restore();
      pool(g,x,y,242,230,c.accent,.51);
      flare(g,x,y,.87+.12*Math.sin(6*t+side),184);
      flare(g,mid+side*365,791,.54*pulse(t,.45+side*.23,.21),143);
    }
    for(let i=0;i<4;i++){
      glow(g,fog,52+i*249+93*Math.sin(4*i+t),882-t*110,410,243,.37);
    }
    g.globalAlpha=1;
    pool(g,mid,cy+173,462,459,c.main,.23+.08*Math.sin(t*6));
    g.restore();
    glitter(g,t,.76);
    g.save();g.translate(mid,cy);
    const dx=-crest.width/2, dy=-crest.height/2;
    g.drawImage(crest,dx,dy);
    // A specular sweep clipped to the crest. No scale change or camera move.
    if(t>.12 && t<1.29){
      const x=-263+(crest.width+526)*(t-.12)/1.17;
      m.globalCompositeOperation="source-over";m.clearRect(0,0,gloss.width,gloss.height);
      m.drawImage(crest,0,0);
      m.globalCompositeOperation="source-in";
      m.fillStyle=fill(m,x-106,0,x+87,61,["#ffffff00","#ffffff08",c.pale+"46","#ffffff82",c.pale+"25","#ffffff00"]);
      m.fillRect(0,0,gloss.width,gloss.height);
      g.globalCompositeOperation="lighter";g.globalAlpha=.60;
      g.drawImage(gloss,dx,dy);
    }
    g.restore();
    g.save();g.globalCompositeOperation="lighter";
    flare(g,mid-w*.30,cy-h*.41,.70*pulse(t,.45,.13),136);
    flare(g,mid+w*.37,cy+h*.22,.72*pulse(t,.82,.15),165);
    flare(g,mid,964,.84*pulse(t,.31,.32),349);
    g.restore();
    for(const [i,[strip,y]] of lines.entries()) {
      g.save();g.translate((i%2?1:-1)*72*(1-ease((t-i*.043)/.38)),y);
      g.drawImage(strip,0,0);g.restore();
    }
    const rail=lines.length>1?1355:1294;
    g.fillStyle=fill(g,84,0,780,0,[c.main+"00",c.main,c.pale,c.main,c.main+"00"]);
    g.fillRect(84,rail,696,2);
    g.save();g.globalCompositeOperation="lighter";
    flare(g,90+656*ease((t-.17)/1.29),rail,.85*pulse(t,.62,.46),188);
    g.restore();
  };
}
module.exports={intro,titleLines};
