'use strict';
const {W,H,pi,tau,sat,s,bell,beat,hash,rand,layer,loadImage,Path2D,show,plus,fill,glow,flare,grad,polygon,puff,fogbank,stadium,flashes,dust,sparks,blue,orange,gold,stroke,strike,gleam,cut,noise}=require('./fx.cjs');
const {cos,sin,floor,min,max,abs}=Math;

const originalOutline=[[54,307],[98,298,138,279,144,235],[236,240,328,211,375,194],[471,248,547,279,596,290],[607,333,629,350,665,369],[687,494,689,663,644,791],[599,929,486,1002,380,1064],[201,990,100,869,69,705],[44,586,40,440,54,307]];
function bezier(pts){
 let last=pts[0],path=[];
 for(const [a,b,c,d,x,y] of pts.slice(1)){
   for(let i=0;i<32;i++){
    let t=i/32,r=1-t,f=r*r*r,k=t*t*t,l=3*r*r*t,m=3*r*t*t;
    path.push([last[0]*f+a*l+c*m+x*k,last[1]*f+b*l+d*m+y*k]);
   }
   last=[x,y]
 }
 return path;
}
const shape=bezier(originalOutline);
const strikes=[[.23,0],[1.54,1],[2.77,2],[4.01,0],[4.18,2],[5.53,1],[6.73,0],[7.09,1],[8.08,2],[9.36,1]];
const anchors=[[145,236],[375,195],[595,294]];
function pose(t){
 const angle=(-46+90*s(-.84,5.54,t)-44*s(5.11,9.64,t))*pi/180;
 const scale=.83+.022*s(1.24,3.57,t)-.016*s(5,7.71,t);
 const h=626+14*cos(t*2.86)-6*beat(t,.26,1.53,2.76,4.02,5.56,6.77,7.03);
 const ca=cos(angle),sa=sin(angle),focal=1710,mid=360;
 function col(x,depth=0){
   const r=x-369;
   const curvature=20*(1-r*r/(325*325));
   const z=depth+curvature;
   const k=scale*focal/(focal+r*sa-z*ca);
   return [mid+k*(r*ca+z*sa),k];
 }
 const pt=(x,y,z=0)=>{let [u,k]=col(x,z);return [u,h+(y-633)*k]};
 return {angle,scale,h,col,pt};
}
function model(im,shape){
 const texture=layer(W,H,(g)=>{polygon(g,shape);g.clip();g.drawImage(im,0,0,W,H)}).getContext('2d').getImageData(0,0,W,H).data;
 const raster=layer(W,900),ctx=raster.getContext('2d'),pic=ctx.createImageData(W,900),dest=pic.data;
 const bounds=Array.from({length:W},()=>[H,0]);
 for(let x=0;x<W;x++)for(let y=0;y<H;y++)if(texture[4*(x+y*W)+3]){
   const b=bounds[x];if(y<b[0])b[0]=y;b[1]=y;
 }
 return (g,t,proj,impact)=>{
   const {angle,scale,h,col,pt}=proj;
   // Extruded gilded rim, dark inset band and polished front bevel.
   const left=angle<0;
   for(let k=47;k>=0;k--){
     const edge=shape.map(([x,y])=>pt(x,y,-k));
     polygon(g,edge);
     const a=.49+.30*cos(k*.19+2)+.43*bell(k-40,1.76)+.21*sin(k*2.8);
     const off=74*cos(t*1.55);
     g.fillStyle=grad(g,0,180+off,0,1110+off,[[0,'#c3862a'],[.09,'#ffdd7c'],[.18,'#6a3b0a'],[.27,'#ffdc76'],[.31,'#ffffcf'],[.37,'#93591c'],[.57,'#402612'],[.67,'#ffc761'],[.78,'#5a2b06'],[.86,'#e59619'],[1,'#633306']]);
     g.fill();
     if(k>4){g.fillStyle='rgba(8,5,3,'+sat(.94-a*.84)+')';g.fill()}
     if([1,4,40,45].includes(k)){g.lineWidth=1.6;g.strokeStyle=k===40?'#643700':'#efd084';g.stroke()}
   }
   dest.fill(0);
   let prev=col(23),glint=0;
   const sweep=35+760*((t+.16)%2.6)/2.6;
   for(let i=24;i<=701;i++){
    const next=col(i);
    for(let px=max(0,Math.ceil(prev[0]));px<min(W,next[0]);px++){
     const a=(px-prev[0])/(next[0]-prev[0]),b=1-a,km=1/(prev[1]*b+next[1]*a);
     const y0=min(bounds[i][0],bounds[i-1][0])-1,y1=max(bounds[i][1],bounds[i-1][1])+1;
     const start=max(0,floor(h+(y0-633)/km)-167),end=min(900,floor(h+(y1-633)/km)-165);
     const shade=.92-.21*sin(angle)*(i-370)/336+.055*cos(angle*2)+impact*.09;
     const rimlight=.24*bell((i-368)/340-sin(angle)*1.12,.077);
     for(let j=start,p=4*(px+W*start),y=633+(start+166-h)*km;j<end;j++,p+=4*W,y+=km){
       const v=floor(y),m=y-v,yc=1-m;
       const u=4*((i-1)+v*W);
       const w0=yc*b,w1=yc*a,w2=m*b,w3=m*a;
       const alpha=texture[u+3]*w0+texture[u+7]*w1+texture[u+2883]*w2+texture[u+2887]*w3;
       if(alpha<3)continue;
       const d=(i-sweep+(y-533)*.27)/39;
       const e=1/(1+d*d);
       const shine=.33*e+.41*e*e+rimlight;
       const cr=texture[u]*w0+texture[u+4]*w1+texture[u+2880]*w2+texture[u+2884]*w3;
       const cg=texture[u+1]*w0+texture[u+5]*w1+texture[u+2881]*w2+texture[u+2885]*w3;
       const cb=texture[u+2]*w0+texture[u+6]*w1+texture[u+2882]*w2+texture[u+2886]*w3;
       const spec=shine*(.16+.87*max(0,cr-cb)/183);
       dest[p]=cr*shade+spec*172;
       dest[p+1]=cg*shade+spec*159;
       dest[p+2]=cb*shade+spec*117+impact*12;
       dest[p+3]=alpha;
     }
    }
    prev=next;
   }
   ctx.putImageData(pic,0,0);
   show(g,raster,0,166);
   plus(g,()=>{
    const q=1-abs(sin(t*1.9));
    for(let [x,y,phase] of [[54,450,1.8],[590,292,3.1],[659,706,1.1],[374,197,2.5],[208,955,4.1],[443,1027,5.4]]){
      const [a,b]=pt(x,y);
      const illum=sat(cos(2.8*t+phase))**5;
      flare(g,a,b,94+76*illum,'#ffb844',.25+.74*illum)
    }
    const sun=pt(375,383);
    glow(g,...sun,74,78,'#ffb038',.25+q*.36);
    flare(g,...pt(380,1055),136,'#ffb134',.37+.6*q);
    flare(g,...pt(382,971),48,'#ffe376',max(0,cos(t*4.8))**6);
   })
 }
}
function arena(im){
 const bg=layer(W,H,(g)=>{
   fill(g,grad(g,0,0,0,1280,[[0,'#020a16'],[.39,'#08203d'],[.6,'#182846'],[.804,'#943e0a'],[1,'#010816']]));
   g.drawImage(im,0,0,720,232,0,0,720,264);
   fill(g,grad(g,0,124,0,295,[[0,'#08152b00'],[.82,'#041527'],[1,'#09213f']]),1,0,132,720,163);
   g.drawImage(im,0,1050,720,230,0,1034,720,246);
   const rng=rand(762);
   for(let row=0;row<6;row++){
    let y=221+row*99;
    g.beginPath();g.moveTo(-5,y);g.quadraticCurveTo(360,y+187,725,y);
    g.lineWidth=93;g.strokeStyle='#051222';g.stroke();
    for(let k=0;k<900;k++){
      const x=rng()*720,v=y+.000725*x*(720-x)-38+rng()*77;
      const z=rng(),sz=1.2+z*z*2.7;
      fill(g,rng()<.65?'#ffb958':'#79b9ff',rng()**3*.64,x,v,sz,sz*.6)
    }
    g.beginPath();g.moveTo(0,y-24);g.quadraticCurveTo(360,y+163,720,y-24);
    g.lineWidth=4;g.strokeStyle='#1c3355';g.stroke();
    for(let k=0;k<64;k++){
      const x=k*11.42,y0=y+.00072*x*(720-x)-31;
      fill(g,k%7?'#ffe9ba':'#88bbff',.6*rng()+.22,x,y0,6+rng()*5,1+rng()*2.6)
    }
   }
   plus(g,()=>{
    for(let j=0;j<2;j++)for(let k=0;k<6;k++){
      const x=j?713-k*16:7+k*16,y=279+7*k;
      glow(g,x,y,62,56,'#badbff',.56);glow(g,x,y,11,11,'#ffffff',1)
    }
   });
   for(const i of [-1,1]){
    glow(g,360+i*277,952,383,307,'#ce7d32',1);
    glow(g,360+i*224,1017,194,154,'#fff1a0',1)
   }
 });
 return bg;
}
function rain(g,t,count,fore,flash){
 plus(g,()=>{
 for(let k=0;k<count;k++){
   const u=hash(k*117+.67),y=((hash(k+2.38)+t*(.33+u*.38)*(fore?2.2:1.4))%1)*1250-110;
   const x=hash(k*.53)*930-y*.123-54,r=(fore?35:18)*(.7+u);
   if(fore&&x>150&&x<576&&y>247&&y<907)continue;
   g.beginPath();g.strokeStyle=k%6?'#a9cdfa':'#ffe2a6';g.lineWidth=fore?.95:1.31;g.globalAlpha=(.045+u*.18+.19*flash)*(fore?.61:1);
   g.moveTo(x,y);g.lineTo(x-r*.123,y+r);g.stroke()
 }
 })
}
module.exports=async (img,outline)=>{
 const anchorsLive=outline?[.19,.5,.81].map(f=>outline.reduce((a,b)=>score(a,f)<score(b,f)?a:b)):anchors;
 function score([x,y],f){return y+1.7*Math.abs(x-(37+660*f))}
 const bg=layer(W,H,g=>{g.filter='blur(1.5px)';show(g,arena(img))}),render=model(img,outline||shape);
 const spray=[puff(8,[255,230,175],[31,24,38]),puff(4,[248,229,183],[38,37,47]),puff(5,[241,214,192],[11,23,31])];
 const mist=[puff(1),puff(3),puff(4)];
 const scene=layer(),b=scene.getContext('2d');
 return (g,t)=>{
  const proj=pose(t),impact=beat(t,...strikes.map(z=>z[0]+.04));
  show(b,bg);fill(b,'#061426',.18);
  stadium(b,t,[[79,124,-1],[643,111,1]],.71);
  flashes(b,t,275,.91,361,693);
  fogbank(b,mist,t,423,587,459,.44,.15);
  fogbank(b,mist,t,8,550,251,.47,2.03);
  fogbank(b,spray,t,894,606,470,.91,4.4);
  plus(b,()=>{
    glow(b,362,422,610,584,'#75beff',.27+impact*.31);
    for(const dir of [-1,1]){
     const x=360+dir*226;
     glow(b,x,946,340,318,'#ffa952',.45+.23*cos(t*3+dir)**2+.19*impact);
     flare(b,x,1018,225,'#ffbe51',.94)
    }
  });
  rain(b,t,460,false,impact);
  for(let i=0;i<strikes.length;i++){
   const [at,n]=strikes[i],p=proj.pt(...anchorsLive[n]);
   strike(b,t,at,[42,426,682][n],-23,...p,229+i*89,i%3===1?gold:blue,1.23,.52);
   let j=2-n,side=j===2?1:-1;
   if(n!==1&&t-at>=.02)strike(b,t,at+.04,360+side*185,-39,...proj.pt(...anchorsLive[j]),602+i,blue,.57,.34);
  }
  dust(b,t,202,145,372,680,-1,1.2);
  render(b,t,proj,impact);
  for(let i=0;i<strikes.length;i++){
   const [at,n]=strikes[i],p=proj.pt(...anchorsLive[n]),hit=pose(at).pt(...anchorsLive[n]);
   plus(b,()=>{flare(b,...p,167,i%3===1?'#ffcc6f':'#76cbff',bell(t-at-.06,.096))});
   sparks(b,t,at+.022,...hit,53+43*i,i%3===2?'#b9e5ff':'#ffb542',.79,-pi/2+(n-1)*.74);
  }
  for(let i=0;i<12;i++){
    const side=i%2?1:-1;
    sparks(b,t,.37+i*.64,360+side*(208+hash(i+73)*98),1026,93+i,'#ffaf28',.86,-pi/2+side*.48);
  }
  show(g,scene);
  // Wet pitch. Reflect the lit geometry and displace it in horizontal ripples.
  const water=1036;
  for(let j=0;j<244;j+=2){
    const q=j/244,dx=(2+13*q)*sin(j*.28+t*4)+noise(j*1.15,t*82)*29;
    const dy=4*sin(j*.13+t*5)+noise(j*.53,t*28)*39;
    const v=min(1030,water-j*1.18+dy);
    g.globalAlpha=.52+.09*sin(5*j+2*t);
    g.drawImage(scene,47+dx*.7,v,614,3,0,water+j,W,2)
  }
  g.globalAlpha=1;
  fill(g,grad(g,0,1035,0,1280,[[0,'#00122410'],[1,'#030717b9']]),1,0,1036,720,245);
  plus(g,()=>{
   for(let i=0;i<30;i++){
     const age=(t*.91+hash(i))%1;
     const x=hash(i*234+3)*720,y=1044+224*hash(i+19);
     g.lineWidth=1.1;g.strokeStyle=i%3?'#bde3ff':'#ffe98c';
     g.globalAlpha=(1-age)*.49;g.beginPath();g.ellipse(x,y,2+76*age,.5+7*age,0,0,tau);g.stroke()
   }
   for(const side of [-1,1]){
    glow(g,360+238*side,1110,76,209,'#ffb829',.36+.12*impact)
   }
   for(let i=0;i<5;i++){
    let age=(t*.65+i/5)%1;
    g.globalAlpha=.95*bell(age-.36,.27);g.lineWidth=1.9;g.strokeStyle='#ffdd72';
    g.beginPath();g.ellipse(360,1041,235*age,21*age,0,0,tau);g.stroke()
   }
   flare(g,360,1037,183,'#ffa217',.53+.25*impact);
  });
  dust(g,t,923,64,382,729,-1,.8);
  rain(g,t,121,true,impact);
  fill(g,'#00030a',s(9.78,10.05,t)*.89)
 }
}
