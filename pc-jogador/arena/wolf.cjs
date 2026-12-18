'use strict';
const {W,H,pi,tau,sat,s,bell,beat,hash,rand,layer,loadImage,Path2D,show,plus,fill,glow,flare,grad,polygon,puff,fogbank,stadium,flashes,dust,sparks,blue,orange,gold,stroke,strike,gleam,cut,noise}=require('./fx.cjs');
const {sin,cos,min,max,sqrt,atan2,asin,floor}=Math;
async function moon(){
 const map=await loadImage(require('node:path').join(__dirname,'lroc_color_2k.jpg'));
 const tex=layer(2048,1024,g=>g.drawImage(map,0,0)).getContext('2d').getImageData(0,0,2048,1024).data;
 return layer(720,720,g=>{
  const img=g.createImageData(720,720),d=img.data;
  for(let y=0;y<720;y++)for(let x=0;x<720;x++){
   const xx=(x-360)/353,yy=(y-360)/353,rs=xx*xx+yy*yy;
   if(rs>1)continue;
   const u=xx*.985-yy*.173,v=yy*.985+xx*.173,z=sqrt(1-rs);
   const tx=1024+atan2(u,z)/tau*2048,ty=512+asin(v)/pi*1024;
   const a=floor(tx),b=floor(ty),f=tx-a,k=ty-b;
   const at=(a,b)=>tex[4*(a+b*2048)+1]||175;
   const c=(at(a,b)*(1-f)+at(a+1,b)*f)*(1-k)+(at(a,b+1)*(1-f)+at(a+1,b+1)*f)*k;
   const v1=(175+(c-158)*1.52)*(1.07-.09*yy-.054*xx-.23*(1-z)**3)+23*rs**13;
   const j=4*(y*720+x);
   d[j]=v1*.93;d[j+1]=v1*1.04;d[j+2]=v1*1.15+11;d[j+3]=255*sat((1-rs)*200);
  }
  g.putImageData(img,0,0);
 })
}
async function wolf(im,live){
 const path='M166 809 Q218 776 276 750 L276 740 281 734 294 742 Q334 727 374 715 L382 699 415 729 Q497 751 578 798 L583 932 579 987 611 996 597 1081 565 1087 Q506 1173 365 1236 Q234 1190 169 1097 L147 1091 136 1000 152 990 151 891 Z';
 const badge=live || cut(im,path,125,695,496,550);
 const lunar=await moon();
 const clouds=[puff(6),puff(3),puff(12),puff(8)];
 const near=[puff(9,[153,204,255],[2,8,23]),puff(1,[227,238,251],[3,9,28]),puff(7,[199,210,255],[2,10,32])];
 const sky=layer(W,H,(g,w,h)=>{
   fill(g,grad(g,0,0,0,1280,[[0,'#010614'],[.29,'#123666'],[.62,'#2e63a1'],[1,'#060f22']]));
   const r=rand(134);
   for(let i=0;i<1350;i++){
     let x=r()*W,y=r()*H,z=r();
     fill(g,z>.75?'#78a6ff':'#ffffff',r()*.85,x,y,.48+z*1.12,.48+z*1.12)
   }
   plus(g,()=>{glow(g,360,560,793,870,'#327bdf',.64);glow(g,360,560,511,509,'#b3e0ff',.56)})
 });
 const base=layer(W,H,g=>g.drawImage(im,0,0,W,H));
 const stripped=layer(W,H,g=>{
   g.drawImage(im,0,0,W,H);g.globalCompositeOperation='destination-in';
   g.fillStyle=grad(g,0,0,0,H,[[0,'#ffffff00'],[.13,'#ffffff'],[.43,'#ffffff'],[.544,'#ffffff00'],[1,'#ffffff00']]);g.fillRect(0,0,W,H)
 });
 const wake=layer(600,810,(g,w,h)=>{
  for(let i=0;i<140;i++){
    let x=300+(hash(207+i)-.5)*415;
    const clr=i%3?'#ffac49':'#fff1cf';
    g.fillStyle=grad(g,0,0,0,h,[[0,clr+'00'],[.22,clr+'45'],[.54,clr+'16'],[1,clr+'00']]);
    polygon(g,[[x,0],[x+(hash(i)*9+1),0],[300+(x-300)*.25+8,810],[300+(x-300)*.25-2,810]]);g.fill()
  }
 });
 const dawn=layer(W,H,(g)=>{
  const rnd=rand(425);
  g.translate(360,560);
  for(let j=0;j<85;j++){
   g.rotate(rnd()*tau);const q=590+rnd()*320;
   g.fillStyle=grad(g,0,0,q,0,[[0,'#95d9ff00'],[.27,'#98e7ff4b'],[1,'#9adbff00']]);
   polygon(g,[[120,0],[q,-10-rnd()*41],[q,9+rnd()*13]]);g.fill();
  }
 });
 return(g,t)=>{
   const climb=s(2.24,5.19,t),lift=s(2.4,3.75,t),trans=s(2.17,2.64,t),bloom=bell(t-2.54,.165);
   const power=beat(t,.15,.87,1.59,2.47,4.96,6.98);
   const settle=1-s(4.68,5.36,t),zoom=s(5.96,9.91,t);
   const my=557-895*(1-s(2.24,4.62,t))+9*sin((t-4.35)*1.55)*settle;
   const y=561+((live?.start?.[1]??970)-561)*(1-climb)+(-20*bell(t-4.85,.45)+10*sin((t-4.35)*1.55)*climb)*settle;
   const x=360+((live?.start?.[0]??(live?360:373))-360)*(1-climb);
   const scale=1-.111*climb+(.028*bell(t-3.8,.54)+.01*climb*sin(t*2.42))*settle;
   // Hold the landed crest before a slow camera push. Keep the full silhouette in frame.
   g.translate(360,561);g.scale(1+zoom*.43,1+zoom*.43);g.translate(-360,-561);
   if(trans>0){
    show(g,sky,0,0);
    for(let n=0;n<41;n++){
     const px=hash(n+62)*720,py=(hash(n+711)*1280+my*.32+t*4+1280)%1280;
     plus(g,()=>flare(g,px,py,10+17*hash(n),'#8ad4ff',.54*sat(sin(n*23.5+t*3.9))**6));
    }
    plus(g,()=>{glow(g,360,my,639,600,'#78c9ff',.89);show(g,dawn,0,my-560,.29+.11*sin(t*1.91))});
    show(g,lunar,25,my-335,1,670,670);
    plus(g,()=>{glow(g,360,my,459,459,'#b4eeff',.18);flare(g,174,my-275,160,'#a5d6ff',.62)});
    fogbank(g,clouds,t,my+330,664,388,.96,.12);
    fogbank(g,near,t,my+618,802,590,.73,3.1);
    fogbank(g,clouds,t,my-499,701,318,.54,4.2);
    show(g,clouds[0],-518+t*21,my-285,.62,625,400);
    show(g,clouds[1],489+t*4,my-305,.78,716,405);
    show(g,near[2],-170+38*t,my+117,.55,985,199);
    show(g,base,0,0,1-trans);
    if(lift<.92)show(g,stripped,0,965*lift,trans*(1-s(2.51,3.38,t)));
   }else show(g,base);
   if(t<3.29){
    const p=1-s(2.3,2.82,t);
    stadium(g,t,[[98,132,-1],[612,110,1]],p);
    flashes(g,t,15,p*1.28,256,918);
    plus(g,()=>{
      for(let i of [-1,1]){
       let a=bell(t-(i===1?.52:1.44),.125)+bell(t-2.37,.22);
       flare(g,360+310*i,133,310,'#cae4ff',p*(.43+.68*a));glow(g,360+310*i,160,470,533,'#d5dfff',p*a*.42);
       const awake=live?0:s(.39,.94,t)*p;
       glow(g,i===1?395:322,132,23,13,'#ffa318',awake*(.65+.27*sin(t*6)));
       flare(g,i===1?395:322,132,26,'#ffc841',awake*(.74+power*.16))
      }
    });
    fogbank(g,clouds,t,1365-550*s(1.7,2.55,t)+230*lift,652,423,.82*s(1.5,2.43,t),1.23);
   }
   const energy=s(1.75,2.72,t)*s(5.5,4.04,t);
   plus(g,()=>{
    glow(g,x,y,420,431,'#85ccff',.34*climb+.46*energy);
    glow(g,x,y+160,380,312,'#f59729',energy*.74);
    show(g,wake,x-300,y+31,energy*.8);
    for(let i=0;i<39;i++){
      let q=(hash(i+33)+t*.93)%1,v=y+149+q*512,u=x+(hash(i*3+1)-.5)*(353-q*180);
      glow(g,u,v,2,91,'#f8bc51',energy*bell(q-.38,.26)*.95);
    }
   });
   if(!live?.start || t>2.17){
   g.save();g.translate(x,y);g.scale(scale,scale);
   if(live){g.shadowColor="#010925";g.shadowBlur=28}show(g,badge,-248,-275,live?.start?trans:1);g.shadowBlur=0;
   for(const st of [.07,2.45,4.67,6.53,8.76])gleam(g,badge,-248,-275,496,550,(t-st)/1.38,.51);
   plus(g,()=>{
    const b=.34+.37*sin(t*2.75)**2+.2*power;
    flare(g,-203,-161,91,'#ffcf6d',b);flare(g,187,-168,90,'#ffdba1',1.13-b);
    const q=(t*1.26)%2;
    if(q<1)flare(g,-214+430*q,18-18*sin(pi*q),101,'#ffca6a',sin(pi*q)*.82);
    glow(g,-42,-107,16,10,'#ffb22a',.41+.52*power);
   });
   g.restore();
   }
   if(t>2.39){
    const a=s(2.39,2.77,t);
    fogbank(g,near,t,1207+72*sin(t),658,459,a*.61,1.22);
    fogbank(g,clouds,t,972+53*cos(t*1.83),709,240,.42*climb,4.3);
    show(g,near[0],-537+25*t-zoom*95,494,climb*.74,607,438);
    show(g,near[1],355+22*t,270,climb*.81,727,506);
   }
   dust(g,t,109,122,176,1124,-1,.93);
   sparks(g,t,2.36,153,1002,155,'#ffbc4e',.83);
   sparks(g,t,2.42,586,997,441,'#ffbc4e',.81);
   plus(g,()=>{
     glow(g,360,702,877,1027,'#b5dcff',bloom*.97);
     glow(g,360,874,795,739,'#ffbf56',bloom*.61);
     flare(g,360,810,664,'#ecfaff',bloom*.85);
     flare(g,360,868,304,'#87caff',climb*(.34+.31*power));
   });
   fill(g,'#00030a',s(9.78,10.05,t)*.89)
 };
}
module.exports=wolf;
