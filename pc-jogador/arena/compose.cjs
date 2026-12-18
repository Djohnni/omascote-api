'use strict';
const fs=require('node:fs'),path=require('node:path');
const {layer,loadImage,show,glow}=require('./fx.cjs');
const layout=require('./layouts.cjs');
const boxes={P1:[[137,408,204,242],[595,408,201,234]],P2:[[162,814,230,266],[558,814,230,266]],
 P3:[[182,244,241,287],[536,244,241,287]],P4:[[177,582,294,377],[543,582,294,377]]};
module.exports=async(folder,kind,art)=>{
 const shapes=JSON.parse(fs.readFileSync(path.join(folder,'shape.json'),'utf8'));
 const assets=await Promise.all(shapes.map((_,i)=>loadImage(path.join(folder,'layer'+i+'.png'))));
 const placementFile=path.join(folder,'placements.json');
 const detected=fs.existsSync(placementFile)?JSON.parse(fs.readFileSync(placementFile,'utf8')):[];
 const plate=layer(),g=plate.getContext('2d');
 function place(ctx,j,[cx,cy,w,h]){
   const logo=assets[j],scale=Math.min(w/logo.width,h/logo.height);
   const width=logo.width*scale,height=logo.height*scale,x=cx-width/2,y=cy-height/2;
   ctx.save();
   if(kind.startsWith('P')){
     ctx.save();
   ctx.translate(cx,cy);ctx.scale(w,h);
   const shade=ctx.createRadialGradient(0,0,.19,0,0,.79);
   shade.addColorStop(0,'#040d1aff');shade.addColorStop(.56,'#071322e8');shade.addColorStop(1,'#07132200');
   ctx.fillStyle=shade;ctx.fillRect(-.8,-.8,1.6,1.6);
   ctx.restore();
     ctx.shadowColor='#010815';ctx.shadowBlur=14;
   }
   show(ctx,logo,x,y,1,width,height);
   ctx.restore();
   return shapes[j].map(([u,v])=>[x+u*width,y+v*height]);
 }
 if(kind==='M'){
   const badge=layer(496,550,c=>place(c,0,[248,275,468,534]));
   if(detected[0]){
     const [x,y,w,h]=detected[0];
     badge.start=[x+w/2,y+h/2];
   }
   return {badge};
 }
 if(kind==='E'){
   return {plate,outline:place(g,0,[366,633,652,867])};
 }
 show(g,art,0,0,1,720,1280);
 const p=layout(kind);
 const detectedAny=detected.some(Boolean);
 const shields=boxes[kind].map((box,j)=>{
   if(detected[j]){
     const [x,y,w,h]=detected[j];
     return shapes[j].map(([u,v])=>[Math.min(719,x+u*w),Math.min(1279,y+v*h)]);
   }
   if(detected[1-j]){
     const [x,y,w,h]=detected[1-j];
     box=[720-x-w/2,y+h/2,w,h];
   }
   return place(g,j,box);
 });
 let [x,y,w,h]=p.cross;
 let range=p.range;
 if(detectedAny){
   const bounds=shields.map(poly=>{
     const xs=poly.map(q=>q[0]),ys=poly.map(q=>q[1]);
     return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
   });
   const gap=bounds[1][0]-bounds[0][2];
   x=(bounds[1][0]+bounds[0][2])/2;
   y=bounds.reduce((v,b)=>v+(b[1]+b[3])/4,0);
   w=Math.max(15,Math.min(76,gap*.47));
   h=Math.max(36,Math.min(75,w*1.6+12));
   range=[Math.min(range[0],...bounds.map(b=>Math.max(0,b[1]-90))),Math.max(range[1],...bounds.map(b=>Math.min(1279,b[3]+21)))];
 }
 function nearest(j,y0){
   const score=([u,v])=>Math.abs(x-u)+1.84*Math.abs(y0-v);
   return shields[j].reduce((a,b)=>score(a)<score(b)?a:b);
 }
 const link=[nearest(0,y-h),nearest(1,y+h),nearest(1,y-h),nearest(0,y+h)];
 const hits=shields.map(poly=>poly.reduce((a,b)=>a[1]<b[1]?a:b));
 // The title, event details and X have their own safe bands, independent of the logo's aspect ratio.
 return {plate,layout:{shields,link,hits,range,cross:[x,y,w,h],live:true}};
};
