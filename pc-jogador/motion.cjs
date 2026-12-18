"use strict";
const {createCanvas:layer}=require("@napi-rs/canvas");
const {titleLines}=require("./intro.cjs");
const W=720,H=1280;
const clamp=(x,l=0,r=1)=>Math.max(l,Math.min(r,x));
const smooth=(a,b,t)=>{const p=clamp((t-a)/(b-a));return p*p*(3-2*p)};
const bump=(x,m,s)=>Math.exp(-(((x-m)/s)**2));
function grad(ctx,x,y,u,v,stops){
 const z=ctx.createLinearGradient(x,y,u,v);
 for(const [n,c] of stops)z.addColorStop(n,c);
 return z;
}

// Score the occupied pixels of the badge on either side of the athlete.
// Prefer the approved upper-right position if both alternatives are clear.
function placement(mask,mark){
 const ratio=mark.width/mark.height;
 const texture=mark.getContext('2d').getImageData(0,0,mark.width,mark.height).data;
 const samples=[];
 for(let j=1;j<38;j++)for(let i=1;i<31;i++){
   const x=i/32,y=j/39;
   const n=Math.floor(y*mark.height)*mark.width+Math.floor(x*mark.width);
   if(texture[4*n+3]>64)samples.push([x-.5,y-.5,(y<.4||Math.abs(x-.5)<.24)?2.6:1]);
 }
 let choice,score=Infinity;
 const width=Math.min(444,608*ratio);
 for(const left of [false,true])for(const f of [1,.89,.78,.65]){
   const bw=width*f,bh=bw/ratio;
   const cx=left?25+bw/2:W-25-bw/2;
   for(const cy of [Math.max(317,bh/2+88),bh/2+56,Math.max(453,bh/2+158)]){
     let sum=0,overlap=0;
     for(const [x,y,weight] of samples){
       const a=mask[4*(Math.round(cy+y*bh)*W+Math.round(cx+x*bw))]/255;
       overlap+=weight*a;sum+=weight;
     }
     const cost=overlap/Math.max(1,sum)+.34*(1-f)+(left ? .036 : 0)+Math.abs(cy-397)*.00025;
     if(cost<score){choice={cx,cy,bw,bh};score=cost;}
   }
 }
 return choice;
}
function typography(title,position,colors,mask){
 const lines=titleLines(title||"EM DESTAQUE",colors);
 const plate=layer(W,264),p=plate.getContext("2d");
 const two=lines.length===2;
 let bottom=0;
 for(let y=H-1;y>=0;y-=4){
   let count=0;
   for(let x=0;x<W;x+=4)if(mask[(y*W+x)*4]>190)count++;
   if(count>6){bottom=y;break;}
 }
 const base=clamp(bottom-16,874,position?931:971);
 const factor=two ? .805 : .872;
 const topOffset=two?1:32;
 for(const [strip,y] of lines){
   p.drawImage(strip,(W-864*factor)/2,topOffset+(y-lines[0][1])*factor,864*factor,strip.height*factor);
 }
 const src=p.getImageData(0,0,W,264).data;
 const hi=[],lo=[];
 for(let x=22;x<W-22;x+=5){
   let max=-1,min=264;
   for(let y=0;y<264;y++){
     if(src[(y*W+x)*4+3]>185){max=y;min=Math.min(y,min);}
   }
   if(max>=0){
     hi.push([x,min]);lo.unshift([x,max]);
   }
 }
 if(hi.length<2){hi.push([75,15],[650,15]);lo.push([650,194],[75,194]);}
 const yBottom=Math.max(...lo.map(p=>p[1]));
 const yTop=Math.min(...hi.map(p=>p[1]));
 const rail=yBottom+12;
 p.fillStyle=grad(p,44,0,W-44,0,[[0,colors.main+"00"],[.44,colors.light],[.52,"#ffffff"],[1,colors.main+"00"]]);
 p.fillRect(44,rail,W-88,2);p.fillRect(44,yTop-8,W-88,1);
 const label=String(position||'').trim().toLocaleUpperCase("pt-BR");
 if(label){
   p.font="bold 29px Arial";p.fillStyle="#ffffff";p.textAlign="center";
   p.fillText(label,W/2,Math.min(260,rail+32),566);
 }
 return {plate,base,hi,lo,yTop,rail};
}
function prepareLayers(image,matte,emblem,title,position){
 const bg=layer(W,H),b=bg.getContext("2d");
 const front=layer(W,H),g=front.getContext('2d');
 g.drawImage(matte,0,0,W,H);
 const mask=g.getImageData(0,0,W,H);
 for(let i=0;i<mask.data.length;i+=4)mask.data[i+3]=mask.data[i];
 g.putImageData(mask,0,0);
 g.globalCompositeOperation="source-in";g.drawImage(image,0,0,W,H);
 b.drawImage(image,0,0,W,H);
 const layout=placement(mask.data,emblem.image);
 const text=typography(title,position,emblem.colors,mask.data);
 const shade=layer(W,H),s=shade.getContext('2d');
 s.fillStyle=grad(s,0,text.base-124,0,H,[[0,'#03060c00'],[.36,'#020611a8'],[.67,'#03050ab6'],[1,'#02050a40']]);
 s.fillRect(0,0,W,H);
 s.drawImage(text.plate,0,text.base);
 return {bg,front,layout,text,shade};
}
function solid(emblem,displayWidth){
  const scale=1.16, F=1670*scale, size=displayWidth*scale, half=Math.min(12,displayWidth*.045)*scale;
  const tw=emblem.width,th=emblem.height,unit=size/tw;
  const width=2*Math.ceil((size*.59+7)),height=2*Math.ceil((th*unit*.61+8));
  const panel=layer(width,height),ctx=panel.getContext("2d");
  const box=ctx.createImageData(width,height),pixels=box.data,ink=new Uint32Array(pixels.buffer);
  const tex=emblem.getContext("2d").getImageData(0,0,tw,th).data;
  const runs=[];
  for(let u=0;u<tw;u++){
    const spans=[];let start=-1;
    for(let v=0;v<=th;v++){
      const valid=v<th && tex[(u+tw*v)*4+3]>=120;
      if(valid&&start===-1)start=v;
      if(!valid && start!==-1){
        spans.push((start-th/2)*unit,(v-th/2)*unit);start=-1;
      }
    }
    runs.push(spans);
  }
  const col=new Uint32Array(height);
  const metal = new Float32Array(height);
  const ao=new Float32Array(height);
  const byte=x=>Math.max(0,Math.min(x,255))|0;
  const pack=(r,g,b)=>(255<<24)|(byte(b)<<16)|(byte(g)<<8)|byte(r);
  const shine=layer(width,height),sc=shine.getContext("2d"),sh=sc.createImageData(width,height);
  const border=new Uint32Array(sh.data.buffer);
  const bloom=layer(Math.floor(width/3),Math.floor(height/3)),bc=bloom.getContext('2d');
  function goldTrace(g,t) {
    const p=(t-1.38)/1.95;
    if(p<=0 || p>=1)return;
    const fade=smooth(0,.12,p)*(1-smooth(.86,1,p));
    const phi=2.42-6.65*p,dx=Math.cos(phi),dy=Math.sin(phi);
    border.fill(0);
    for(let i=width+2;i<ink.length-width-2;i++){
      if(!ink[i] || (ink[i+1]&&ink[i-1]&&ink[i-width]&&ink[i+width]))continue;
      const x=i%width-width/2,y=(Math.floor(i/width)-height/2)*.745;
      const len=Math.sqrt(x*x+y*y);
      if(len<Math.min(width,height)*.17)continue;
      const c=(x*dx+y*dy)/len; if(c<.32)continue;
      const a=smooth(.32,.91,c)*fade;
      if(a<.01)continue;
      const tint=((a*206)<<24)|0x0071d0ff;
      for(let k=-1;k<=1;k++){
        const off=i+k*width;
        border[off-1]=border[off]=border[off+1]=tint;
        if(Math.abs(k)<1){border[off-2]=tint;border[off+2]=tint;}
      }
    }
    sc.putImageData(sh,0,0);
    bc.clearRect(0,0,bloom.width,bloom.height);
    bc.filter="blur(3px)";bc.drawImage(shine,0,0,bloom.width,bloom.height);bc.filter='none';
    g.save();g.globalCompositeOperation="lighter";
    const x=-width/(2*scale),y=-height/(2*scale);
    g.drawImage(bloom,x,y,width/scale,height/scale);
    g.drawImage(shine,x,y,width/scale,height/scale);
    g.restore();
  }
  return (g,angle,t)=>{
    const cos=Math.cos(angle),sin=Math.sin(angle),faceLight=.94-.275*(1-Math.abs(cos));
    const lambda=Math.abs(sin),sxMax=Math.ceil((Math.abs(cos)*size*.5+half*lambda)*F/(F-size*.5*lambda-half))+1;
    ink.fill(0);
    for(let i=0;i<height;i++){
      const k=(i-height/2)/scale;
      metal[i]=.56+.12*Math.cos(k*.046+.4)+.18*Math.cos(k*.017-1.3)+.52*bump(k,-185-44*Math.sin(t*1.4),39)+.52*bump(k,109+75*Math.sin(t*1.3),24)+.26*bump(k,286,37)+.36*bump(k,6,7);
      ao[i]=1.0-.2*smooth(90,336,k);
    }
    for(let ix=Math.max(0,width/2-sxMax);ix<Math.min(width,width/2+sxMax);ix++){
      const X=ix+.5-width/2;
      const A=cos-X/F*sin, B=sin+X/F*cos;
      const zFace=A>=0?half:-half;
      let xNear=(X-zFace*B)/(A||1e-8),xFar=(X+zFace*B)/(A||1e-8);
      const left=Math.max(-size/2,Math.min(xNear,xFar)),right=Math.min(size/2,Math.max(xNear,xFar));
      if(right<left)continue;
      col.fill(0);
      let ylo=height,yhi=0;
      const u0=Math.max(0,Math.floor(left/unit+tw/2)),u1=Math.min(tw-1,Math.floor(right/unit+tw/2));
      for(let u=sin>=0?u1:u0;sin>=0?u>=u0:u<=u1;u+=sin>=0?-1:1){
        const x=Math.min(right,Math.max(left,(u+.5-tw/2)*unit));
        const z=Math.abs(B)>1e-6?(X-A*x)/B:0;
        const f=F/(F+sin*x-cos*z);
        const depth=z/half;
        const reflect=.77+.14*Math.cos(depth*4+.65)+.22*bump(Math.abs(depth),.86,.15);
        const spans=runs[A<0?tw-1-u:u];
        for(let n=0;n<spans.length;n+=2){
          const y0=Math.round(height/2+f*spans[n]),y1=Math.round(height/2+f*spans[n+1]);
          if(y0<ylo)ylo=y0;if(y1>yhi)yhi=y1;
          col.fill((1+Math.floor(reflect*300))>>>0,y0,y1);
        }
      }
      const gate=Math.abs(xNear)<size/2;
      const fInv=(F+sin*xNear-cos*zFace)/F;
      const uf=(A<0?-xNear:xNear)/unit+tw/2-.5;
      const xlo=Math.floor(uf),xx=uf-xlo;
      const useFace=gate && xlo>=0 && xlo<tw-1;
      const accent=65*Math.sin(angle*2.6-.6)+175*Math.sin(t*1.8-.75);
      for(let i=ylo;i<yhi;i++){
        let color=0;
        const k=(i-height/2)/scale;
        if(useFace){
          const vf=(i+.5-height/2)*fInv/unit+th/2-.5;
          const v=Math.floor(vf),yy=vf-v;
          if(v>=0 && v<th-1) {
            const a=(v*tw+xlo)*4,b=a+tw*4;
            const p=(1-xx)*(1-yy),q=xx*(1-yy),r=(1-xx)*yy,s=xx*yy;
            const alpha=tex[a+3]*p+tex[a+7]*q+tex[b+3]*r+tex[b+7]*s;
            if(alpha>=112){
              const spec=(uf-tw*.5)+k*.29-accent;
              const lobe=1/(1+spec*spec*.00143);
              const l=faceLight+.20*lobe+.07*Math.sin(.012*k+angle*3);
              const bright=31*lobe;
              color=pack((tex[a]*p+tex[a+4]*q+tex[b]*r+tex[b+4]*s)*l+bright,
                (tex[a+1]*p+tex[a+5]*q+tex[b+1]*r+tex[b+5]*s)*l+bright*.96,
                (tex[a+2]*p+tex[a+6]*q+tex[b+2]*r+tex[b+6]*s)*l+bright*.81);
            }
          }
        }
        if(!color && col[i]){
          const lit=col[i]/300*metal[i]*ao[i];
          color=pack(262*lit+15,157*lit+7+110*Math.max(0,lit-.82),36*lit+168*Math.max(0,lit-1.06));
        }
        ink[i*width+ix]=color;
      }
    }
    ctx.putImageData(box,0,0);
    g.drawImage(panel,-width/(2*scale),-height/(2*scale),width/scale,height/scale);
    goldTrace(g,t);
  };
}

function energy(g,t,top,under,flare) {
 const bolt=(pts,phase,opacity,seed,power=1)=>{
    if(opacity<.015)return;
    g.save();g.globalCompositeOperation="lighter";
    const path=new (require('@napi-rs/canvas').Path2D)();
    const wave=j=>Math.sin(j*76.375+Math.floor(t*22)*14.3+seed)*Math.cos(31.9*j+seed);
    let total=0;
    for(let i=1;i<pts.length;i++)total+=Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]);
    let length=0,key=0,pen=false,bx,by;
    for(let i=1;i<pts.length;i++){
      const [x0,y0]=pts[i-1],vx=pts[i][0]-x0,vy=pts[i][1]-y0,l=Math.hypot(vx,vy),count=Math.ceil(l/3);
      for(let j=0;j<=count;j++){
        const u=j/count,dist=length+u*l,lead=phase*(total+150)-dist;
        if(lead<0||lead>150)continue;
        const offset=wave(++key)*3.8+wave(key*.35)*2;
        bx=x0+u*vx+offset*vy/l;by=y0+u*vy-offset*vx/l;
        if(!pen){path.moveTo(bx,by);pen=true;}else path.lineTo(bx,by);
        if(key%20===4){path.lineTo(bx+wave(key+76)*10,by+wave(key+29)*15);path.lineTo(bx+wave(key+7)*14,by+wave(key+6)*18);path.moveTo(bx,by);}
      }
      length+=l;
    }
    if(pen){
      g.lineCap="round";g.lineJoin="round";
      for(const [width,color,amp] of [[26,'#038bfe',.09],[13,'#008aff',.20],[6,'#19b2ff',.47],[2.2,'#bbf6ff',.9],[1.05,'#ffffff',1]]){
        g.globalAlpha=clamp(opacity*amp*power);
        g.lineWidth=width;g.strokeStyle=color;g.stroke(path);
      }
      atmosphere(g,bx,by,69,47,'#169fff',opacity*.50);
      atmosphere(g,bx,by,22,19,'#b9ecff',opacity*.94);
    }
    g.restore();
 };
 const phase=t%4.0;
 for(const [start,stop,path,seed] of [[1.54,2.46,top,7],[2.26,3.56,under,11],[3.55,3.96,top.slice(0,6),15]]){
   const f=(phase-start)/(stop-start);
   if(f<=0||f>=1)continue;
   bolt(path,f,smooth(0,.08,f)*(1-smooth(.88,1,f)),seed);
 }
 for(const [when,x,y] of [[2.42,...under[0]],[2.99,...under[Math.floor(under.length*.54)]],[3.34,...under[under.length-1]]]){
   const dt=phase-when;
   if(dt<0||dt>.54)continue;
   g.save();g.globalCompositeOperation="lighter";
   flare(g,x,y,.74*bump(dt,.046,.062),94);
   for(let n=0;n<23;n++){
     const dir=n*4.908,vel=44+235*Math.sin(n*57.97+when)**2,life=.21+.28*Math.cos(n*4)**2;
     const age=dt-.061*Math.sin(4*n)**2;
     if(age<0||age>life)continue;
     const vx=vel*Math.cos(dir),vy=vel*Math.sin(dir)*.7;
     const sx=x+vx*age,sy=y+vy*age+186*age*age;
     g.globalAlpha=.96*(1-age/life)**1.4;g.strokeStyle=n%4===0?'#fff':'#ffce87';g.lineWidth=n%3===0?1.9:1;
     g.beginPath();g.moveTo(sx,sy);g.lineTo(sx-.033*vx,sy-.033*(vy+372*age));g.stroke();
   }
   g.restore();
 }
}

function atmosphere(g,x,y,rx,ry,color,a){
 g.save();g.translate(x,y);g.scale(rx,ry);g.globalAlpha=a;
 const z=g.createRadialGradient(0,0,0,0,0,1);z.addColorStop(0,color);z.addColorStop(.45,color+"65");z.addColorStop(1,color+"00");
 g.fillStyle=z;g.fillRect(-1,-1,2,2);g.restore();
}

function motion({image,matte,emblem,title,position,gfx,beam,fog,sparks,glow,flare,ember}) {
 const {bg,front,layout,text,shade}=prepareLayers(image,matte,emblem,title,position);
 const {base,hi,lo,yTop,rail,plate:letters}=text;
 const {cx,cy,bw,bh}=layout;
 const badge=solid(emblem.image,bw);
 const gleam=layer(W,264),gl=gleam.getContext('2d');
 return t=>{
   const g=gfx;
   g.setTransform(1,0,0,1,0,0);g.globalCompositeOperation='source-over';g.globalAlpha=1;
   g.drawImage(bg,0,0);
   const cycle=t%4;
   const angle=(cycle<2.46 ? Math.sin(Math.PI*Math.pow(cycle/2.46,.81))**2 : 0);
   const theta=-(4+(t<4?27:21)*angle+2.4*Math.sin(2*Math.PI*t/4))*Math.PI/180;
   g.save();g.globalCompositeOperation='lighter';
   const r=108+180*Math.abs(Math.cos(theta));
   atmosphere(g,cx,cy,r+75,403,emblem.colors.main,.23+.04*Math.cos(t*1.6));
   for(let i=0;i<6;i++){
     const ph=(i*.26+t*.14)%1;
     glow(g,fog,240+(i%3)*198+75*Math.sin(t*1.06+i),637-197*ph,285,150,.31*Math.sin(ph*Math.PI)**2);
   }
   for(const side of [-1,1]){
     const x=360+side*348;
     g.save();g.translate(x,51);
     g.rotate(side*(.49+.30*Math.sin(t*.80+side*.75)));g.globalAlpha=.24;
     g.drawImage(beam,-139,0,278,893);g.rotate(.28*side);g.globalAlpha=.18;
     g.drawImage(beam,-81,0,162,747);g.restore();
     flare(g,x,54,.44+.19*Math.sin(2*t+side),220);
   }
   for(let i=0;i<8;i++){
     const x=305+59*i;
     const a=Math.sin(t*2.4+i*8)**20;
     flare(g,x,419-109*((x-392)/431)**2,.47*a,88);
   }
   g.restore();
   g.save();g.translate(cx,cy);
   badge(g,theta,t);
   g.restore();
   g.save();g.globalCompositeOperation="lighter";
   const a=(t+.3)%3.8;
   const x=cx+bw*.40*Math.cos(theta),y=cy-.25*bh+46*Math.sin(theta);
   flare(g,x,y,.67*bump(t,1.8,.29)+.62*bump(t,6.8,.36),154);
   for(let i=0;i<4;i++){
     const k=(t*.11+i*.26)%1;
     glow(g,fog,441+116*(i%3)+91*Math.sin(i*2+t*.49),796-k*182,232,102,.33*Math.sin(k*Math.PI)**2);
   }
   g.restore();
   g.save();g.globalCompositeOperation='screen';
   const smoke=smooth(1.9,3.1,t)*(1-smooth(4,6.3,t));
   for(let i=0;i<7;i++){
     const k=(i*.247+t*.077)%1;
     glow(g,fog,328+i*61+26*Math.sin(t+i*3),570-k*509,164,149,smoke*.48*(Math.sin(k*Math.PI)**.6));
   }
   g.restore();
   g.drawImage(front,0,0);
   g.drawImage(shade,0,0);
   g.save();g.translate(0,base);energy(g,t,hi,lo,flare);g.restore();
   g.save();g.globalCompositeOperation='lighter';
   for(const p of sparks){
     const ph=(p.progress+t*(.067+.047*p.z))%1;
     const x=p.x*.84+ph*p.dx+18*Math.sin(p.glint+2.1*ph);
     const y=1320-ph*1330;
     if((y<808 && x>56 && x<659)||(y>base&&y<base+rail&&x>52&&x<667))continue;
     const st=Math.sin(Math.PI*ph)**1.2*(.26+.14*Math.cos(p.glint+t*2.4));
     const radius=1+2*p.z;
     if(p.close)glow(g,ember,x,y,18,21,st*.43);
     else{
       glow(g,ember,x,y,radius*3.4,radius*3.4,st*.68);
       g.globalAlpha=clamp(st);g.fillStyle=emblem.colors.light;
       g.beginPath();g.ellipse(x,y,radius*.43,radius*1.36,.24,0,2*Math.PI);g.fill();
     }
   }
   const lightX= -155+1120*smooth(0,1,a/1.7);
   if(a<1.7){
     gl.globalCompositeOperation='source-over';gl.clearRect(0,0,W,264);gl.drawImage(letters,0,0);
     gl.globalCompositeOperation='source-in';
     gl.fillStyle=grad(gl,lightX-82,0,lightX+72,67,[[0,'#ffd16200'],[.48,'#ffe9ba88'],[.57,'#ffffffbc'],[1,'#ffd16200']]);
     gl.fillRect(0,0,W,264);g.globalAlpha=.37;g.drawImage(gleam,0,base);
   }
   flare(g,286+111*Math.sin(.96*t),base+yTop-8,.78*bump(a,1.04,.19),182);
   flare(g,248+211*Math.sin(1.4*t),base+rail,.64*bump(a,1.35,.2),175);
   g.restore();
 };
}

module.exports={motion,placement,typography};