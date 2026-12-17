"use strict";

const {createCanvas} = require("@napi-rs/canvas");
const clamp = x => Math.min(1,Math.max(0,x));
const rgb = c => "#" + c.map(x=>Math.round(255*clamp(x/255)).toString(16).padStart(2,"0")).join("");
const mix = (a,b,q) => a.map((v,i)=>v+(b[i]-v)*q);
const wheel = (h) => [0,4,2].map(i=>255*clamp(Math.abs((h/60+i)%6-3)-1));

// Pick club colours, ignoring paper, greys, near-black and translucent edges.
function palette(data) {
  const bins = new Float64Array(36);
  for(let i=0;i<data.length;i+=4) {
    if(data[i+3]<184)continue;
    const r=data[i],g=data[i+1],b=data[i+2];
    const hi=Math.max(r,g,b),d=hi-Math.min(r,g,b);
    if(hi<45 || d<25 || d/hi<.22)continue;
    const h=(6+(hi===r?(g-b)/d:hi===g?2+(b-r)/d:4+(r-g)/d))%6*6;
    const bin=Math.floor(h);
    const weight=d/255;
    bins[bin%36]+=weight*(1-(h-bin));
    bins[(bin+1)%36]+=weight*(h-bin);
  }
  const strength=Array.from(bins,(v,i)=>v+.58*(bins[(i+1)%36]+bins[(i+35)%36]));
  const winner=Math.max(...strength);
  const primary=winner>1?strength.indexOf(winner)*10:40;
  const distance=i=>Math.min(Math.abs(i*10-primary),360-Math.abs(i*10-primary));
  const other=strength.map((v,i)=>distance(i)<65?0:v);
  const second=Math.max(...other);
  const secondary=second>Math.max(2,.037*winner)?other.indexOf(second)*10:
    (primary<70 || primary>305 ? 207 : (primary>=170 ? 40 : primary+24));
  const main=wheel(primary),accent=wheel(secondary);
  const white=[255,255,255],navy=[2,8,18];
  return {
    main:rgb(mix(main,white,.15)),light:rgb(mix(main,white,.60)),pale:rgb(mix(main,white,.89)),
    deep:rgb(mix(navy,main,.32)),dark:rgb(mix(navy,main,.10)),accent:rgb(mix(accent,white,.29)),
    cool:rgb(mix(accent,white,.78)),shade:rgb(mix(navy,accent,.24)),night:rgb(mix(navy,accent,.055)),
    mist:mix(main,white,.74).map(Math.round),beam:mix(accent,white,.83).map(Math.round)
  };
}

// Small concave channels between a badge and the surrounding wreath can be
// closed by JPEG compression. Protect lettering, stars, stripes and solid panels.
function clearWreathGaps(labels,queue,w,h,d,dist,tol) {
  const edge = Math.ceil(Math.min(w,h)*.09);
  function nearPaper(i){
    const x=i%w,y=Math.floor(i/w);
    for(let j=1;j<=edge;j++){
      if((x>=j && labels[i-j]===1)||(x+j<w && labels[i+j]===1)||
        (y>=j && labels[i-j*w]===1)||(y+j<h && labels[i+j*w]===1))return true;
    }
    return false;
  }
  let wreath=false;
  const sideSlots=[];
  for(let start=0;start<labels.length;start++){
    if(labels[start] || dist(start)>tol)continue;
    let count=1,left=w,top=h,right=-1,bottom=-1,sum=0;
    queue[0]=start;labels[start]=3;
    for(let k=0;k<count;k++){
      const i=queue[k],x=i%w,y=(i-x)/w;
      left=Math.min(left,x);right=Math.max(right,x);
      top=Math.min(top,y);bottom=Math.max(bottom,y);
      sum+=dist(i);
      for(const next of [i-1,i+1,i-w,i+w]){
        if(labels[next]===0 && dist(next)<=tol){
          labels[next]=3;queue[count++]=next;
        }
      }
    }
    const span=right-left+1,rise=bottom-top+1;
    if(count>=25 && sum/count<6 && rise>span*2 && rise>h*.05 && span<w*.065 &&
       top>h*.33 && (right<w*.22 || left>w*.78) && queue.subarray(0,count).some(nearPaper)){
      sideSlots.push(queue.slice(0,count));
    }
    if(sum/count>6 || count<25 || count>span*rise*.225 || span<.24*w ||
       rise<.05*h || span<rise*1.8 || top<h*.45)continue;
    let reachesLeft=false,reachesRight=false,lowMiddle=false;
    for(let k=0;k<count;k++) {
      const i=queue[k],x=i%w,y=(i-x)/w;
      if(y<top+.35*rise && x<left+.12*span && nearPaper(i))reachesLeft=true;
      if(y<top+.35*rise && x>right-.12*span && nearPaper(i))reachesRight=true;
      if(y>bottom-.16*rise && Math.abs(x-(left+right)/2)<span*.16)lowMiddle=true;
    }
    if(reachesLeft && reachesRight && lowMiddle){
      wreath=true;
      for(let k=0;k<count;k++)d[4*queue[k]+3]=0;
    }
  }
  if(wreath)for(const slot of sideSlots)for(const i of slot)d[4*i+3]=0;
}

// Grow a matte from the perimeter only. Never key all whites or replace design colours.
function prepareEmblem(source) {
  const scale=Math.min(1,640/Math.max(source.width,source.height));
  const w=Math.max(1,Math.round(source.width*scale)),h=Math.max(1,Math.round(source.height*scale));
  const canvas=createCanvas(w,h),ctx=canvas.getContext("2d");
  ctx.drawImage(source,0,0,w,h);
  const pixels=ctx.getImageData(0,0,w,h),d=pixels.data;
  const border=[];
  for(let x=0;x<w;x++)border.push(x,(h-1)*w+x);
  for(let y=1;y+1<h;y++)border.push(y*w,y*w+w-1);
  const alpha=border.filter(i=>d[4*i+3]<64).length/border.length;
  let cut=false;
  if(alpha<.10 && Math.min(w,h)>=12) {
    const mid=[0,1,2].map(k=>border.map(i=>d[4*i+k]).sort((a,b)=>a-b)[Math.floor(border.length/2)]);
    const dist=i=>Math.max(Math.abs(d[4*i]-mid[0]),Math.abs(d[4*i+1]-mid[1]),Math.abs(d[4*i+2]-mid[2]));
    const matches=border.filter(i=>dist(i)<=16).length/border.length;
    if(matches>.72) {
      const tol=Math.min(...mid)>230 ? 19 : 14;
      const labels=new Uint8Array(w*h),queue=new Int32Array(w*h);
      let head=0,count=0,solids=0;
      function visit(i) {
        if(labels[i])return;
        if(dist(i)<=tol || d[4*i+3]<24) {labels[i]=1;queue[count++]=i;}
        else labels[i]=2;
      }
      for(const i of border)visit(i);
      while(head<count) {
        const i=queue[head++],x=i%w;
        if(x>0)visit(i-1);
        if(x<w-1)visit(i+1);
        if(i>=w)visit(i-w);
        if(i+w<w*h)visit(i+w);
      }
      for(let i=0;i<labels.length;i++)if(!labels[i] && d[i*4+3]>192)solids++;
      if(count>w*h*.045 && solids>w*h*.027) {
        for(let i=0;i<labels.length;i++){
          const j=4*i;
          if(labels[i]===1)d[j+3]=0;
          else if(labels[i]===2){
            // Decontaminate the single antialiased rim, retaining interior whites.
            const a=clamp((dist(i)-tol+4)/62);
            for(let k=0;k<3;k++)d[j+k]=mid[k]+(d[j+k]-mid[k])/Math.max(.22,a);
            d[j+3]*=a;
          }
        }
        if(Math.min(...mid)>=243)clearWreathGaps(labels,queue,w,h,d,dist,tol);
        cut=true;
      }
    }
  }
  let l=w,t=h,r=-1,b=-1;
  const xs=new Int32Array(w),ys=new Int32Array(h);
  for(let i=0;i<w*h;i++)if(d[i*4+3]>95){xs[i%w]++;ys[Math.floor(i/w)]++;}
  const threshold=Math.max(1,Math.floor(Math.min(w,h)*.004));
  for(let x=0;x<w;x++)if(xs[x]>=threshold){l=Math.min(l,x);r=x;}
  for(let y=0;y<h;y++)if(ys[y]>=threshold){t=Math.min(t,y);b=y;}
  if(r<=l || b<=t)return {image:source,colors:palette(d),cut:false,framed:true};
  ctx.putImageData(pixels,0,0);
  const pad=2;
  const image=createCanvas(r-l+1+pad*2,b-t+1+pad*2);
  image.getContext("2d").drawImage(canvas,l,t,r-l+1,b-t+1,pad,pad,r-l+1,b-t+1);
  return {image,colors:palette(d),cut,framed:!cut && alpha<.10};
}

module.exports={prepareEmblem,palette};
