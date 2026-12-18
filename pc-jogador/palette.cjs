"use strict";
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

module.exports={palette};
