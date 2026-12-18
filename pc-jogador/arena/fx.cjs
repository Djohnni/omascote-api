'use strict';
const {createCanvas:canvas,loadImage,Path2D}=require('@napi-rs/canvas');
const {turbulence}=require('./stadium.cjs');
const W=720,H=1280,pi=Math.PI,tau=2*pi,{sin,cos,abs,floor,min,max,pow,exp,sqrt}=Math;
const sat=(x)=>min(1,max(0,x)),s=(a,b,v)=>{const m=sat((v-a)/(b-a));return m*m*(3-2*m)},bell=(x,w)=>exp(-((x/w)**2)),beat=(t,...hits)=>max(...hits.map(v=>bell(t-v,.098)));
const hash=x=>{let y=sin(x*13.77+.92)*73923.37;return y-floor(y)};
const rand=seed=>()=>(seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296;
function layer(w=W,h=H,proc){let c=canvas(w,h);proc?.(c.getContext('2d'),w,h);return c}
function show(g,c,x=0,y=0,a=1,w=c.width,h=c.height){
 if(a<.002)return;g.globalAlpha=sat(a);g.drawImage(c,x,y,w,h);g.globalAlpha=1;
}
function plus(g,fn){g.save();g.globalCompositeOperation='lighter';fn();g.restore()}
function fill(g,c,a=1,x=0,y=0,w=W,h=H){if(a<=.001)return;g.globalAlpha=sat(a);g.fillStyle=c;g.fillRect(x,y,w,h);g.globalAlpha=1}
const sprites=new Map();
function glow(g,x,y,rx,ry,c,a=1){
 if(a<.004||rx<=0||ry<=0)return;
 if(!sprites.has(c))sprites.set(c,layer(192,192,(u)=>{const p=u.createRadialGradient(96,96,0,96,96,96);
 for(let [at,op] of [[0,'ff'],[.07,'ec'],[.25,'92'],[.5,'47'],[.75,'15'],[1,'00']])p.addColorStop(at,c+op);
 u.fillStyle=p;u.fillRect(0,0,192,192)}));
 show(g,sprites.get(c),x-rx,y-ry,a,rx*2,ry*2)
}
function flare(g,x,y,r,c='#ffd08a',a=1){
 if(a<.008)return;
 glow(g,x,y,r,r,c,a*.54);glow(g,x,y,.25*r,.25*r,'#fff3de',a*.85);
 glow(g,x,y,1.42*r,.028*r,c,a*.88);glow(g,x,y,.056*r,r*.49,c,a*.66);
 glow(g,x,y,.12*r,.12*r,'#ffffff',a);
}
function grad(g,x,y,x2,y2,list){let p=g.createLinearGradient(x,y,x2,y2);for(const [k,c] of list)p.addColorStop(k,c);return p}
function polygon(g,points){g.beginPath();points.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));g.closePath()}
const noise=turbulence();
function puff(seed,color=[177,213,255],shade=[7,24,52]){
 return layer(536,300,(g,w,h)=>{
 const pix=g.createImageData(w,h),d=pix.data;
 for(let j=0,k=0;j<h;j++)for(let i=0;i<w;i++,k+=4){
   const z=i/268-1,q=j/150-1,d2=z*z+q*q;
   if(d2>1.03)continue;
   const u=i*.84+seed*122,v=j+344*seed,fx=noise(u*.67,v*.78),fy=noise(u*.87+250,v*.96);
   const x=u+fx*47+fy*20,y=v+fy*50;
   const n=noise(x,y),fine=noise(x*2.4,y*2.1),finer=noise(x*4.6,y*4.2);
   const b=1-d2+n*.63+fine*.29+finer*.12+fx*.4;
   const a=s(-.08,.88,b)*s(1,.44,d2);
   const contrast=(n-noise(x-6,y-11))*.64+.34*(fine-noise(x*2.4-5,y*2.1-5));
   const bright=sat(.34-.22*q+.34*n+.13*fine+.07*finer+contrast);
   for(let c=0;c<3;c++)d[k+c]=shade[c]+(color[c]-shade[c])*bright;
   d[k+3]=255*a;
 }
 g.putImageData(pix,0,0)
 })
}
function fogbank(g,clouds,t,y,w,h,op,phase=1){
 if(op<.01)return;
 for(let k=0;k<5;k++){
   const x=62+154*k+sin(t*.46+phase+k*4)*88-45*cos(k+phase);
   const v=y+h*.17*sin(k*5.31+phase+t*.68)+h*.18*abs(k-2);
   const size=1+.15*sin(t*.77+k);
   show(g,clouds[k%clouds.length],x-w*size/2,v-h/2,op,w*size,h);
 }
}
function stadium(g,t,points,strong=1){
 plus(g,()=>{
 for(const [x,y,side] of points){
 const p=strong*(.65+.35*cos(t*3+side));
 g.save();g.translate(x,y);g.rotate(side*(.36+.22*cos(t*1.8+side)));
 g.fillStyle=grad(g,0,0,0,730,[[0,'#ccdeff4f'],[.6,'#6294ff09'],[1,'#4778eb00']]);g.globalAlpha=sat(p);
 polygon(g,[[-4,0],[8,0],[133,730],[-93,730]]);g.fill();g.restore();
 flare(g,x,y,163,'#acceff',p);
 }
 })
}
function flashes(g,t,seed=0,amount=1,top=270,bottom=891){
 plus(g,()=>{
 for(let i=0;i<105;i++){
  const age=(t+8-hash(i+seed+51)*8)%8;if(age>.27)continue;
  const side=i%2?1:-1;
  const x=360+side*(269+hash(i+seed+42)*92),y=top+(bottom-top)*hash(i+16.4+seed);
  const r=hash(i+99.7+seed)**2*83+18,a=amount*(bell(age-.05,.042)+.25*bell(age-.14,.042));
  flare(g,x,y,r,i%3?'#b1e1ff':'#fff3c4',a);
 }
 })
}
function dust(g,t,seed,n,y,h,flow,op=1,mode=0){
 if(op<.01)return;
 plus(g,()=>{
 for(let i=0;i<n;i++){
 let d=hash(i*.82+2+seed),q=(hash(i+seed+31)+t*(.056+.125*d))%1;
 let x=hash(i*1.227+seed)*814-47+54*sin(t*.94+seed+i*31.37+q*2),v=y+h*(flow>0?q:1-q);
 let a=s(0,.11,q)*s(1,.72,q)*(.33+.67*sin(i+t*3)**2)*op;
 let c=(mode===1&&x>360||mode===2)?'#7bdfff':(mode===1?'#ff6031':'#ffc069');
 if(x>140&&x<580)a*=.49;
 let r=.5+2*d**3;
 if(i%9===1){glow(g,x,v,10*d+2,10*d+2,c,a*.32);continue}
 g.globalAlpha=sat(a);g.strokeStyle=i%4?c:'#fff6db';g.lineWidth=r;g.beginPath();g.moveTo(x,v);g.lineTo(x+1.4*cos(q*12+i),v+flow*r*2);g.stroke();
 if(d>.79)glow(g,x,v,r*4.4,r*4.4,c,a*.41);
 }
 })
}
function sparks(g,t,at,x,y,seed,clr='#ffae27',mass=1,angle=-pi/2){
 let d=t-at;if(d<0||d>1.23)return;
 plus(g,()=>{
  flare(g,x,y,205*mass,clr,bell(d-.027,.106));
  const random=rand(1782+seed);
  for(let i=0;i<55*mass;i++){
   const life=.24+.88*random(),q=d-random()*.052;
   const a=angle+(random()-.5)*4.6,v=(112+random()*470)*mass,dx=v*cos(a),dy=v*sin(a),r=random()**2*2+.5;
   if(q<0||q>life)continue;
   const px=x+dx*(q-.31*q*q),py=y+dy*q+350*q*q;
   const op=(1-q/life)**1.5;
   g.globalAlpha=op;g.lineWidth=r;g.strokeStyle=i%3?clr:'#fffade';
   g.beginPath();g.moveTo(px,py);g.lineTo(px-.021*dx*(1-.62*q),py-.021*(dy+700*q));g.stroke();
   if(r>1.8)glow(g,px,py,10,10,clr,op*.7)
  }
 })
}
const blue=['#1542ff','#0578ff','#4acaff','#e5feff'],orange=['#ff2305','#ff4404','#ff9e28','#fff5b1'],gold=['#ff7600','#ff9900','#ffcf3f','#fff9c6'];
function stroke(g,path,pal,amp=1,k=1){
 if(amp<.01)return;
 g.lineJoin='round';g.lineCap='round';
 for(const [w,i,a] of [[43,0,.14],[23,0,.29],[12,1,.51],[6.6,2,.71],[3.7,3,.97],[1.9,4,1]]){
   g.strokeStyle=pal[i]||'#ffffff';g.globalAlpha=sat(amp*a);g.lineWidth=w*k;g.stroke(path)
 }
 g.globalAlpha=1;
}
function strike(g,t,at,x0,y0,x1,y1,seed,pal=blue,k=1,duration=.41){
 let z=(t-at)/duration;
 if(z<0||z>1)return;
 const amp=(.7*exp(-3*z)+.69*bell(z-.14,.12)+.5*bell(z-.44,.072)+.27*bell(z-.69,.084))*s(1,.74,z);
 const rnd=rand(seed+Math.floor(z*4)*23);
 function bolt(ax,ay,bx,by,bend,baseN){
   const p=[[ax,ay]];
   function split(x,y,x2,y2,n,o){
    if(n===0){p.push([x2,y2]);return}
    let u=(x+x2)*.5+(rnd()-.5)*o,v=(y+y2)*.5+(rnd()-.5)*o*.64;
    split(x,y,u,v,n-1,o*.62);split(u,v,x2,y2,n-1,o*.62)
   }
   split(ax,ay,bx,by,baseN,bend);return p;
 }
 const main=bolt(x0,y0,x1,y1,Math.hypot(x1-x0,y1-y0)*.28,6);
 const leader=new Path2D(),twigs=new Path2D();
 function lay(p,ps){p.moveTo(...ps[0]);for(let j=1;j<ps.length;j++)p.lineTo(...ps[j])}
 lay(leader,main);
 for(let j=6;j<61;j+=6){
   const [x,y]=main[j],dx=(rnd()-.5)*198,dy=45+98*rnd();
   const sub=bolt(x,y,x+dx,y+dy,53,4);
   lay(twigs,sub);
   if(j%3===0)lay(twigs,bolt(...sub[5],sub[5][0]+(rnd()-.5)*125,sub[5][1]+33,26,3))
 }
 plus(g,()=>{stroke(g,twigs,pal,amp*.87,k*.35);stroke(g,leader,pal,amp,k);
  flare(g,x1,y1,k*184,pal[2],amp);
  glow(g,x0,y0,353,317,pal[2],amp*.48);
 })
}
function gleam(g,mask,x,y,w,h,f,a=1,col='#ffdd88'){
 if(f<=0||f>=1)return;
 const q=(w+.52*h+270)*f-.52*h-130;
 const L=layer(w,h,(b)=>{
 b.drawImage(mask,0,0,w,h);
 b.globalCompositeOperation='source-in';
 b.fillStyle=grad(b,q,0,q+155,68,[[0,col+'00'],[.22,col+'3d'],[.52,'#ffffffc2'],[.58,'#ffffeee6'],[.66,col+'83'],[1,col+'00']]);b.fillRect(0,0,w,h)
 });plus(g,()=>show(g,L,x,y,a));
}
function cut(im,svg,x,y,w,h){
 return layer(w,h,g=>{g.translate(-x,-y);g.clip(new Path2D(svg));g.drawImage(im,0,0,W,H)})
}
module.exports={W,H,pi,tau,sat,s,bell,beat,hash,rand,layer,loadImage,Path2D,show,plus,fill,glow,flare,grad,polygon,puff,fogbank,stadium,flashes,dust,sparks,blue,orange,gold,stroke,strike,gleam,cut,noise};
