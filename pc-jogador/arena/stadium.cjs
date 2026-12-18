"use strict";

const {createCanvas,Path2D}=require("@napi-rs/canvas");
const clamp=v=>Math.max(0,Math.min(1,v));
const smooth=(a,b,x)=>{const v=clamp((x-a)/(b-a));return v*v*(3-2*v)};
const bell=(x,r)=>Math.exp(-(x*x)/(r*r));
const W=720,H=1280;

// Tile a seeded, multi-scale turbulence field once per render. Each frame
// advects it upwards at different velocities for the core and the wisps.
function turbulence(){
  const n=512, texture=new Float32Array(n*n);
  let seed=16923;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2147483648-1);
  function sample(a,size,x,y){
    const i=Math.floor(x),j=Math.floor(y);
    const u=x-i,v=y-j,mask=size-1;
    const l=i&mask,r=(i+1)&mask,t=(j&mask)*size,b=((j+1)&mask)*size;
    return (a[t+l]*(1-u)+a[t+r]*u)*(1-v)+(a[b+l]*(1-u)+a[b+r]*u)*v;
  }
  for(let grid=4,amp=.65;grid<=256;grid*=2,amp*=.64){
    const nodes=Float32Array.from({length:grid*grid},random);
    const scale=grid/n;
    const uv=Float32Array.from({length:n},(_,j)=>{
      const p=j*scale,k=Math.floor(p);
      return k+smooth(0,1,p-k);
    });
    for(let y=0,i=0;y<n;y++)for(let x=0;x<n;x++,i++)
      texture[i]+=amp*sample(nodes,grid,uv[x],uv[y]);
  }
  return (x,y)=>sample(texture,n,x,y);
}

// Use the segmented silhouette, including off-centre and cropped athletes.
// Smoothing the flanks prevents smoke from following individual fingers.
function smokeProfile(mask,base){
  const left=new Int16Array(H).fill(W),right=new Int16Array(H).fill(-1);
  let top=H,bottom=0;
  for(let y=0,i=0;y<H;y++){
    for(let x=0;x<W;x++,i+=4)if(mask[i]>144){
      left[y]=Math.min(left[y],x);right[y]=x;
    }
    if(right[y]-left[y]>10){top=Math.min(top,y);bottom=y;}
  }
  bottom=Math.min(bottom,base+26);
  const height=bottom-top;
  if(height<90)return;
  const sides=[];
  for(let y=0;y<=base+55;y++){
    let l=0,r=0,sum=0;
    const mid=Math.min(y,bottom);
    for(let k=Math.max(top,mid-72);k<=Math.min(mid+72,bottom);k+=3){
      if(right[k]<=left[k])continue;
      const weight=73-Math.abs(mid-k);
      l+=weight*left[k];r+=weight*right[k];sum+=weight;
    }
    if(sum)sides[y]={l:l/sum,r:r/sum,z:(y-top)/height};
  }
  return sides;
}

function stadiumSmoke(mask,base,layout,colors){
  const sides=smokeProfile(mask,base);
  if(!sides)return ()=>{};
  const w=288, h=Math.ceil((base+55)*w/W), step=W/w;
  const surface=createCanvas(w,h),ctx=surface.getContext("2d");
  const pixels=ctx.createImageData(w,h),rgba=pixels.data;
  const noise=turbulence();
  const mix=new Float32Array(w*h),strength=new Float32Array(w*h);
  const active=[],rim=new Float32Array(w*h);
  const tint=colors.mist;
  for(let j=0;j<h;j++){
    const y=Math.round(j*step),profile=sides[y];
    if(!profile)continue;
    const {l,r,z}=profile,mid=(l+r)/2;
    const rise=smooth(.115,.33,z)*(1-smooth(.86,1.035,z));
    if(!rise)continue;
    for(let i=0;i<w;i++){
      const x=i*step,index=j*w+i;
      const distance=Math.max(l-x,x-r);
      const inside=smooth(2,-94,distance);
      const flank=bell(Math.max(0,distance-22),121+118*bell(z-.72,.155));
      const banks=(.72+.33*bell(z-.59,.24)+.15*bell(z-.8,.13))*flank;
      const front=bell(distance+12,64)*(.44+.20*bell(z-.56,.15))+bell(z-.81,.09)*.23;
      const depth=clamp(mask[4*(y*W+Math.floor(x))]/235);
      const logoX=(x-layout.cx)/(layout.bw*.54),logoY=(y-layout.cy)/(layout.bh*.54);
      const logo=smooth(1.12,.68,logoX*logoX+logoY*logoY);
      const amount=rise*(1-.24*bell(z-.91,.11))*((1-depth)*banks*(1-.78*logo)*(1-.32*inside)+depth*front);
      if(amount<.012)continue;
      strength[index]=amount;
      // Backlight scatters onto the outermost strip of the jersey under the same cloud.
      const across=x<mid?-1:1;
      const outer=Math.round(x)+across*8;
      if(depth>.4 && outer>=0 && outer<W && y<base)
        rim[index]=rise*depth*(1-mask[4*(y*W+outer)]/255)*.29;
      mix[index]=smooth(mid-82,mid+82,x);
      active.push(index);
    }
  }
  const cells=Int32Array.from(active);
  return (g,t)=>{
    const uv=t*44, billow=t*18;
    const pulse=1+.07*Math.cos(t*Math.PI);
    for(let m=0;m<cells.length;m++){
      const k=cells[m],i=k%w,j=(k-i)/w,side=mix[k];
      const u=i*1.33+17*side+t*6,v=j*1.15+uv;
      const twist=noise(u*.78+billow,v*.88);
      const bend=noise(u*.76+197,v*.86-billow*.74);
      const x=u+twist*37+11*bend, y=v+bend*32;
      const p=noise(x,y), veil=noise(x*1.77-billow,y*1.65+51);
      const curl=noise(i*.66-uv*.82+142,j*2.4+uv*.38);
      const value=.52+.64*p+.31*veil+.12*twist+.16*curl;
      const edge=p-noise(x-4.5,y-6.5);
      const light=clamp(.42+.29*value+.85*edge+.18*veil+rim[k]*.7);
      const l=light*light, hot=l*l;
      const a=clamp(.11+.74*smooth(-.07,1.13,value));
      const q=4*k;
      rgba[q]=8+light*(64+side*(tint[0]*.92-20))+l*52+hot*84;
      rgba[q+1]=20+light*(134+side*(tint[1]*.77-118))+l*54+hot*40;
      rgba[q+2]=46-27*side+light*(196+side*(tint[2]*.47-188))+l*47+hot*60;
      rgba[q+3]=255*clamp(a*strength[k]*pulse+rim[k]*(.30+a*.84));
    }
    ctx.putImageData(pixels,0,0);
    g.drawImage(surface,0,0,W,h*step);
  };
}

// A white core, blue corona and finer branching leaders. Keep arcs outside
// the glyphs and let the travelling heads follow the percussion in the track.
function chargeName(text,flare){
  const {hi,yTop,rail,positionWidth=0}=text;
  const left=Math.max(15,hi[0][0]-6),right=Math.min(W-16,hi[hi.length-1][0]+6);
  const span=right-left;
  const hash=x=>{const v=Math.sin(x*34.75+54.13)*43518.368;return 2*(v-Math.floor(v))-1;};
  const impacts=[.05,1.5,2.5,3.5,4.05,5.5,6.5,7];
  const strokes=[[46,"#004dff",.115],[24,"#005aff",.235],[12,"#007aff",.54],
    [6.2,"#039eff",.88],[3.4,"#92ecff",1],[1.8,"#ffffff",1]];
  function arc(g,t,low,center,width,amp,seed){
    const x0=Math.max(left-6,center-width/2),x1=Math.min(right+6,center+width/2);
    if(amp<.025||x1-x0<12)return;
    const dir=low?1:-1,base=low?rail-2:yTop-7;
    const path=new Path2D(),branches=new Path2D();
    const time=t*8.5,step=Math.floor(time),f=smooth(0,1,time-step);
    function noise(n){
      const j=seed+n*31.47;
      return hash(j+step)*(1-f)+hash(j+step+1)*f;
    }
    const wave=x=>dir*(low?8:15)*(.54*Math.sin(.038*x+seed+t*5)+.31*Math.cos(.084*x-t*6)+.27);
    let lastY;
    const segments=Math.ceil((x1-x0)/7.7);
    for(let i=0;i<=segments;i++){
      const x=x0+(x1-x0)*i/segments+(i&&i<segments?3.1*hash(i*719+seed):0);
      const aboveLabel=low && positionWidth && Math.abs(x-W/2)<positionWidth/2+55;
      const y=base+(wave(x)+(low?6.6:9.5)*noise(i+10))*(aboveLabel ? .52 : 1);
      if(i===0)path.moveTo(x,y);
      else path.lineTo(x,y);
      if(i%7===3 && !aboveLabel){
        const sign=noise(i-3)<0?-1:1;
        const reach=(low?19:25)*(1.05+.53*noise(i*.69));
        branches.moveTo(x,y);
        for(let j=1;j<=6;j++){
          const bx=x+sign*j*6.5+noise(i+j)*7;
          const by=y+dir*(reach*j/6+noise(j+4*i)*5);
          branches.lineTo(bx,by);
          if(j===3 && !low){
            branches.lineTo(bx+sign*18,by-dir*7);
            branches.lineTo(bx+sign*27,by-dir*4);
            branches.moveTo(bx,by);
          }
        }
      }
      lastY=y;
    }
    g.lineJoin="round";g.lineCap="round";
    for(const [px,color,opacity] of strokes){
      g.strokeStyle=color;g.globalAlpha=clamp(amp*opacity);g.lineWidth=px;
      g.stroke(path);
      if(px<=24){
        g.lineWidth=px*.48;g.globalAlpha=clamp(amp*opacity*.68);g.stroke(branches);
      }
    }
    const x=low?x0:x1;
    g.globalAlpha=1;
    flare(g,x,low?base+wave(x):lastY,amp,96);
  }
  return (g,t)=>{
    const phase=t%4;
    const power=Math.max(...impacts.map(at=>bell(t-at,.13)));
    g.save();g.translate(0,text.base);g.globalCompositeOperation="lighter";
    for(const low of [false,true]){
      const travel=(phase+(low ? .12 : .65))%2/2;
      const head=low?1-travel:travel;
      const center=left+span*head;
      const intensity=(low ? .74 : .92)*(.58+.42*Math.cos((travel-.43)*Math.PI*2)**2);
      arc(g,t,low,center,span*(.59+.36*power)+69,intensity+.35*power,low?57:12);
      if(power>.04)arc(g,t,low,left+right-center,span*.61+52,power*.67,low?82:49);
    }
    // Brief gold sparks are confined to the two ends, away from the position line.
    for(let k=0;k<impacts.length;k++){
      const age=t-impacts[k];
      if(age<0||age>.56)continue;
      const side=k%2?1:-1,x=side<0?left:right;
      const y=k%3===1?rail:yTop;
      flare(g,x,y,.96*bell(age-.048,.092),150);
      for(let n=0;n<27;n++){
        const life=.22+.27*Math.abs(hash(n+155)),s=age-.035*(n%3);
        if(s<0||s>=life)continue;
        const vx=side*(115+hash(n+22)*228),vy=-131+hash(n-9)*210;
        const a=x+vx*s,b=y+vy*s+310*s*s;
        g.globalAlpha=(1-s/life)**1.6;g.strokeStyle=n%3?"#ffce68":"#ffffff";
        g.lineWidth=n%4===0?2.4:1.4;g.beginPath();g.moveTo(a,b);
        g.lineTo(a-.029*vx,b-.029*(vy+620*s));g.stroke();
      }
    }
    g.restore();
  };
}

module.exports={stadiumSmoke,chargeName};

module.exports.turbulence=turbulence;
