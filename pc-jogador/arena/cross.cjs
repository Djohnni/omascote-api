'use strict';
const {Path2D,stroke,plus,flare,blue,orange,s,hash,glow,pi,tau,bell,fill,grad}=require('./fx.cjs');
const {cos,sin,max,min,floor}=Math;
// Two leaders travel from opposite top edges. They hit the same point,
// then exit on the opposing lower edges. The centre stays locked.
module.exports=function cross(g,t,p){
 const [x,y,w,h]=p.cross,wide=p.key==='P1';
 const times=[1,4,8,11,14,17].map(n=>n*(p.beat||.625)).filter(t=>t<9.52);
 const phase=times.map(a=>t-a);
 const turn=max(...phase.map(q=>s(-.21,.02,q)*s(1.41,.81,q)));
 const hit=max(...phase.map(q=>bell(q-.013,.094)));
 const span=max(...phase.map(q=>s(-.28,.17,q)*s(1.40,1.22,q)));
 const A=wide?.20+.79*turn:.57+.43*turn;
 const tick=t*11.6,base=floor(tick),v=s(0,1,tick-base);
 const n=k=>(hash(k+base)*(1-v)+hash(k+base+1)*v)*2-1;
 const r=wide?1:p.key==='P2'?.91:p.key==='P3'?.79:.67;
 if(!wide){
   const cover=g.createRadialGradient(x,y,7,x,y,h*1.32);
   cover.addColorStop(0,'#081226');cover.addColorStop(.58,'#050d1bce');cover.addColorStop(1,'#0b203000');
   fill(g,cover,.83*turn,x-h*1.4,y-h*1.4,h*2.8,h*2.8)
 }
 function line(ax,ay,bx,by,k,jitter,fract=1){
   const l=new Path2D(),b=new Path2D(),len=Math.hypot(bx-ax,by-ay),nSteps=max(9,Math.round(len/5.8));
   let pt;
   for(let i=0;i<=nSteps;i++){
     const f=i/nSteps*fract;
     const strength=jitter*(.25+.75*sin(pi*f))*sin(pi*min(1,f*4)*.5)*sin(pi*min(1,(1-f)*4)*.5);
     const xx=ax+f*(bx-ax)+n(k+i*709)*strength;
     const yy=ay+f*(by-ay)+n(k+i*324+113)*strength*.72;
     if(!i)l.moveTo(xx,yy);else l.lineTo(xx,yy);
     if(i%7===4 && f<.85){
       const side=n(k+i*28.2)>0?1:-1;
       b.moveTo(xx,yy);
       for(let a=1;a<=5;a++)b.lineTo(xx+side*(a*3.4+n(i*5+a)*4)*r,yy+a*3.3*r+4*n(i+k+a));
     }
     pt=[xx,yy];
   }
   return [l,b,pt];
 }
 plus(g,()=>{
  for(let j=0;j<2;j++){
   const side=j?1:-1,color=j?blue:orange;
   const p1=[x+side*w,y-h],p2=[x-side*w,y+h];
   if(span>.022){
    for(let z=0;z<2;z++){
     const src=p.link[j*2+z],dst=z?p2:p1;
     const [main,twig]=line(...src,...dst,1435+19*j+z,wide?8:4);
     stroke(g,main,color,.61*turn,(wide?.62:.44)*r);
     stroke(g,twig,color,.32*turn,.24*r);
    }
   }
   const linePower=A*(.92+.08*cos(t*26+j));
   const front=wide?(.28+.72*span):1;
   const end=wide?(.19+.81*s(.38,.98,span)):1;
   const [incoming,branch,a]=line(...p1,x,y,216+j*10,4.6*r,front);
   const [outgoing,twigs,b]=line(x,y,...p2,359+j*10,4.6*r,end);
   for(let arc of [incoming,outgoing])stroke(g,arc,color,linePower,(1.18+.37*turn)*r);
   for(let arc of [branch,twigs])stroke(g,arc,color,linePower*.74,.49*r);
   flare(g,...p1,50*r,color[2],linePower*.89);
   flare(g,...b,48*r,color[2],linePower*.89);
   if(front<1)flare(g,...a,73*r,color[2],linePower*.89)
  }
  flare(g,x,y,r*(66+93*hit),'#e2ebff',.36*turn+.68*hit);
  for(let m=0;m<times.length;m++){
   const q=phase[m];if(q<0||q>.4)continue;
   for(let j=0;j<18;j++){
    const a=tau*hash(m*94+j+19),speed=75+238*hash(j+57);
    const dx=cos(a)*speed,dy=sin(a)*speed;
    const cx=x+r*q*dx,cy=y+r*q*dy+q*q*71;
    g.globalAlpha=(1-q/.4)**1.6;g.strokeStyle=j%2?'#ffd795':'#ccf5ff';g.lineWidth=1.35;
    g.beginPath();g.moveTo(cx,cy);g.lineTo(cx+.026*r*dx,cy+.026*r*dy);g.stroke()
   }
  }
 });
};
