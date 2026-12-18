'use strict';
const {W,H,pi,tau,sat,s,bell,beat,hash,rand,layer,loadImage,Path2D,show,plus,fill,glow,flare,grad,polygon,puff,fogbank,stadium,flashes,dust,sparks,blue,orange,gold,stroke,strike,gleam,cut,noise}=require('./fx.cjs');
const {stadiumSmoke,chargeName}=require('./stadium.cjs');
const {cos,sin,min,max,hypot,floor,abs}=Math;
const getLayout=require('./layouts.cjs'),cross=require('./cross.cjs');
function runner(points){
 const list=[...points,points[0]],lens=[0];
 let len=0;
 for(let k=1;k<list.length;k++){
   let a=list[k-1],b=list[k];len+=hypot(a[0]-b[0],a[1]-b[1]);lens.push(len)
 }
 return u=>{
   const x=(u-floor(u))*len;
   let k=0;while(lens[k+1]<x)k++;
   const [ax,ay]=list[k],[bx,by]=list[k+1],v=(x-lens[k])/(lens[k+1]-lens[k]);
   return [ax+(bx-ax)*v,ay+(by-ay)*v]
 }
}

function aura(g,t,j,power,p,edges){
 const color=j?blue:orange;
 const [ctr,cy]=p.centers[j];
 const path=new Path2D(),b=new Path2D(),spine=new Path2D();
 const r=edges[j],tick=t*11,n=floor(tick),u=s(0,1,tick-n);
 const z=k=>hash(k+n)*(1-u)+hash(k+n+1)*u-.5;
 const phase=(j?1:-1)*t*.58+j*.51;
 let pts=[];
 for(let i=0;i<115;i++){
  let [x,y]=r(i/115);
  const dx=x-ctr,dy=y-cy,ds=hypot(dx,dy);
  const ht=8.3+z(i*93.2+j)*13+2*cos(41*i+t*7)+power*3;
  x+=dx/ds*ht;y+=dy/ds*ht;
  pts.push([x,y]);
  if(i===0)path.moveTo(x,y);else path.lineTo(x,y);
  if(i%8===4){
   let a=z(i*77.1)*1.9,l=19+z(139+i*7)*38;
   b.moveTo(x,y);
   for(let m=1;m<=6;m++){
    const f=m*l/6;
    b.lineTo(x+f*(dx-a*dy)/ds+z(m+12*i)*8,y+f*(dy+a*dx)/ds+z(m+i*5.1)*8);
   }
  }
 }
 path.closePath();
 for(let l=0;l<2;l++){
  for(let i=0;i<=29;i++){
   let k=(Math.round(115*(phase+l*.5))+1150+i)%115;
   if(!i)spine.moveTo(...pts[k]);else spine.lineTo(...pts[k]);
  }
 }
 plus(g,()=>{
  stroke(g,path,color,.44+power*.41,.73);
  stroke(g,b,color,.54+.4*power,.43);
  stroke(g,spine,color,.85+.14*power,.91);
  for(let k of [0,.5]){
   let [x,y]=r(phase+.16+k);
   flare(g,x,y,76+38*power,color[2],.89);
  }
 })
}
module.exports=async (im,key='P1',custom={})=>{
 const p=getLayout(key,custom),{shields,smoke:path,header,bottom,glow:lines,effects:times}=p;
 const edges=shields.map(runner),[end,cx,cy,bw,bh]=p.mats;
 const [ty,th,l,r,top,rail]=header,[by,bh2]=bottom;
 const bg=layer(W,H,g=>g.drawImage(im,0,0,W,H));
 const matte=layer(W,H,g=>{g.fillStyle='#fff';g.fill(new Path2D(path))});
 const outline=matte.getContext('2d').getImageData(0,0,W,H).data;
 const smoke=stadiumSmoke(outline,end,{cx,cy,bw,bh},{mist:[245,44,9]});
 const beam=chargeName({base:0,hi:[[l],[r]],yTop:top,rail,positionWidth:0},(g,x,y,a,r)=>flare(g,x,y,r,'#aae4ff',a));
 const whiteBand=(y,h)=>layer(720,h,g=>{
   g.drawImage(bg,0,-y);const a=g.getImageData(0,0,720,h);let d=a.data;
   for(let i=0;i<d.length;i+=4)d[i+3]=255*s(96,192,Math.min(d[i],d[i+1],d[i+2]));
   g.putImageData(a,0,0)
 });
 const date=whiteBand(by,bh2),title=whiteBand(ty,th),bolts=layer(W,182);
 return (g,t)=>{
  const power=beat(t,...times),pulse=.5+.5*cos(t*12.57);
  show(g,bg);
  fill(g,grad(g,0,0,0,1260,[[0,'#00021019'],[.44,'#12051111'],[.68,'#03051527'],[1,'#05081f0a']]));
  const a=bell(t-.77,.31)+bell(t-4.22,.45),b=bell(t-1.48,.37)+bell(t-5.72,.41);
  stadium(g,t,p.lamps,.72);
  flashes(g,t,108,key==='P3'?.41:.92,...p.flashes);
  plus(g,()=>{
   glow(g,80,p.back[0],373,594,'#ff300a',.13+a*.17);
   glow(g,663,p.back[0],365,631,'#0a6aff',.17+b*.21);
   glow(g,67,p.back[1],292,211,'#ff4d0a',.28+.09*pulse);
   glow(g,653,p.back[1],262,221,'#0e83ff',.32+.05*pulse)
  });
  g.save();g.translate(W,0);g.scale(-1,1);smoke(g,t);g.restore();
  // Keep the entire shield faces and the claws visible through backlit mist.
  g.save();
  for(let k=0;k<2;k++){g.save();polygon(g,shields[k]);g.clip();show(g,bg,0,0,.84);g.restore()}
  g.restore();
  g.save();g.beginPath();g.rect(0,p.range[0],720,p.range[1]-p.range[0]);g.clip();
  for(let i=0;i<times.length;i++){
    const at=times[i];
    if(t<at||t>at+1.42)continue;
    for(let side of i===4||i===7?[0,1]:[i%2]){
     const clr=side?blue:orange;
     const [x,y]=p.hits[side];
     strike(g,t,at,side?739:-17,p.entry[0]+hash(i)*(p.entry[1]-p.entry[0]),x,y,996+13*i+side,clr,1.05,.44);
     sparks(g,t,at+.028,x,y,135+i*2+side,clr[2],.71)
    }
  }
  aura(g,t,0,power,p,edges);aura(g,t,1,power,p,edges);
  cross(g,t,p);
  g.restore();
  if(key==='P1')
  for(let j=0;j<2;j++){
   const side=j?1:-1;
   const x=j?384:327,y=j?180:181;
   if(!custom.live)plus(g,()=>{glow(g,x,y,13,6,'#ff5014',.8+.2*pulse);flare(g,x,y,20+13*power,'#ff9953',.49+.4*power)});
   for(let impact of [2.54,4.11,6.53,8.57]){
    const age=t-impact;if(age<0||age>1.1)continue;
    const [sx,sy]=j?[610,527]:[148,535],tx=360+side*7,ty=974;
    const q=s(0,.37,age),x0=sx+(tx-sx)*q+side*124*sin(q*pi),y0=sy+(ty-sy)*q;
    const z=s(.64,.36,age);
    if(z>.001){
      const arc=new Path2D(),br=new Path2D(),c=j?blue:orange;
      let last;
      for(let k=0;k<65;k++){
       let u=q*(k/64),d=sin(u*pi);
       const x=sx+(tx-sx)*u+side*124*d+noise(k*12,315*t)*46*d;
       const y=sy+u*(ty-sy)+noise(k*5.5,444*t)*30*d;
       if(k===0)arc.moveTo(x,y);else arc.lineTo(x,y);
       if(k%8===3){br.moveTo(x,y);for(let v=1;v<10;v++)br.lineTo(x+6*v*side+noise(v*17,t*170)*20,y+7*v+noise(k*12+v*16,t*180)*24)}
       last=[x,y]
      }
      plus(g,()=>{stroke(g,br,c,.72*z,.44);stroke(g,arc,c,.94*z,.96);flare(g,...last,121,c[2],z*(1-.75*q**5))});
    }
    const life=age-.333;
    if(life>0){
      const p=s(0,.62,life),amp=(1-p)**1.15;
      plus(g,()=>{const r=15+p*550;
        for(let h=0;h<5;h++){
          g.lineWidth=1.3+h*6;g.strokeStyle=j?'#76caff':'#ff8639';g.globalAlpha=amp*(h===0?1:.14);
          g.beginPath();g.ellipse(360,974,r,r*.103,0,j?-pi/2:pi/2,j?pi/2:pi*1.5);g.stroke()
        }
        flare(g,360,974,238,'#e0ddff',amp*.46);
      });
      sparks(g,t,impact+.364,360,972,718+j*89,j?'#8ad5ff':'#ff961d',.72,-pi/2+side*.65)
    }
   }
  }
  dust(g,t,42,179,...p.dust,-1,key==='P3'?.64:1.14,1);
  if(power>.015){const b=bolts.getContext('2d');b.clearRect(0,0,W,182);beam(b,t);plus(g,()=>show(g,bolts,0,ty,.83*Math.sqrt(power)))}
  for(let at of [.17,3.61,6.28,8.57])gleam(g,title,0,ty,W,th,(t-at)/1.23,.47);
  for(let at of [1.2,3.05,5.17,6.93,8.74])gleam(g,date,0,by,W,bh2,(t-at)/1.12,.67,'#81d6ff');
  plus(g,()=>{
   const v=(t*.57)%1;flare(g,62+590*v,lines[0],116,'#ffa64d',sin(pi*v)*.98);
   glow(g,361,lines[0],333,4,'#ffd595',.6+.29*pulse);glow(g,358,lines[1],340,4,'#96d8ff',.46+.34*pulse);
  });
  fill(g,'#00030a',s(9.78,10.05,t)*.89)
 }
}
