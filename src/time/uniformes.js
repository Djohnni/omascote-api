"use strict";

const sharp = require("sharp");
const L = 256;

// A camiseta do time usa um envio próprio, independente dos recortes individuais.
function camisetaValida(file, logo, photos, sponsors) {
  return typeof file === "string" && /^[0-9a-f]{32}$/.test(file) && file !== logo.file &&
    !photos.some(f => f.file === file) && !sponsors.some(s => s.file === file);
}

// A ficha contém um retângulo normalizado na foto já orientada e uma
// máscara de um bit por célula, linha a linha, bit menos significativo primeiro.
function prepararUniforme(p, outros, foto) {
  const u = p.uniform;
  if (!u || typeof u.mask !== "string" || u.mask.length !== 10924) return null;
  const bytes = Buffer.from(u.mask,"base64");
  if (bytes.length !== L*L/8 || ![u.x,u.y,u.w,u.h].every(Number.isFinite) ||
      u.x < 0 || u.y < 0 || u.w <= 0 || u.h <= 0 || u.x+u.w > 1.000001 || u.y+u.h > 1.000001) return null;
  const escalaX = L/u.w, escalaY = L/u.h;
  const cx = (p.x+p.w/2-u.x)*escalaX, cy = (p.y+p.h/2-u.y)*escalaY;
  const fw = p.w*escalaX, fh = p.h*escalaY;
  const bin = Buffer.alloc(L*L);
  for (let i=0; i<bin.length; i++) bin[i] = (bytes[i>>3] >> (i&7)) & 1;
  let review = u.review === true;
  // Impedir que o rosto de um colega entre em qualquer das duas referências.
  for (const q of outros) {
    if (q === p) continue;
    const x0 = (q.x+q.w/2-u.x)*escalaX, y0 = (q.y+q.h/2-u.y)*escalaY;
    const misturou = x0>=0 && y0>=0 && x0<L && y0<L && bin[Math.floor(y0)*L+Math.floor(x0)];
    const rx = q.w*escalaX*(misturou ? .58 : .38), ry = q.h*escalaY*(misturou ? .72 : .50);
    if (misturou) review=true;
    for (let y=Math.max(0,Math.floor(y0-ry)); y<Math.min(L,y0+ry); y++) {
      for (let x=Math.max(0,Math.floor(x0-rx)); x<Math.min(L,x0+rx); x++) {
        if (((x+.5-x0)/rx)**2+((y+.5-y0)/ry)**2 <= 1) bin[y*L+x]=0;
      }
    }
  }
  if (cx<0 || cy<0 || cx>=L || cy>=L || !bin[Math.floor(cy)*L+Math.floor(cx)]) return null;
  let left=L, right=0, top=L, bottom=0, total=0, rosto=0, peito=0;
  for (let y=0; y<L; y++) {
    for (let x=0; x<L; x++) {
      if (!bin[y*L+x]) continue;
      left=Math.min(left,x); right=Math.max(right,x+1);
      top=Math.min(top,y); bottom=Math.max(bottom,y+1);
      total++;
      if (Math.abs(x+.5-cx)<fw*.36 && Math.abs(y+.5-cy)<fh*.36) rosto++;
      if (y>cy+fh*.9 && Math.abs(x+.5-cx)<fw*1.8) peito++;
    }
  }
  // Ausência do modelo, máscara vazia ou quase a foto inteira: é preferível
  // entregar o retrato e solicitar conferência a repassar a foto do grupo.
  if (total > L*L*.94 || rosto < fw*fh*.31 || peito < fw*fh*.08) return null;
  if (peito < fw*fh*.48 || total > L*L*.82 || bottom < cy+1.48*fh) review=true;
  const px = foto.width/escalaX, py = foto.height/escalaY;
  const ox = u.x*foto.width, oy = u.y*foto.height;
  const x0 = Math.max(0,Math.floor(ox+(left-3)*px));
  const y0 = Math.max(0,Math.floor(oy+(top-3)*py));
  const x1 = Math.min(foto.width,Math.ceil(ox+(right+3)*px));
  const y1 = Math.min(foto.height,Math.ceil(oy+(bottom+3)*py));
  return { bin, px, py, ox, oy, review, crop:{left:x0,top:y0,width:x1-x0,height:y1-y0} };
}

// O cinza substitui os pixels fora da seleção no JPEG final. Nenhuma camada
// oculta, metadado de localização ou foto do grupo é embutida na referência.
async function referencia(img, crop, mascara) {
  const jpeg = {quality:96,chromaSubsampling:"4:4:4"};
  img.extract(crop);
  if (!mascara) return img.jpeg(jpeg).toBuffer();
  const {data,info} = await img.resize(2048,2048,{fit:"inside",withoutEnlargement:true})
    .toColourspace("srgb").removeAlpha().raw().toBuffer({resolveWithObject:true});
  const {width,height,channels} = info;
  const {bin,px,py,ox,oy} = mascara;
  const cols = new Int32Array(width);
  for (let x=0; x<width; x++) cols[x]=Math.floor((crop.left+(x+.5)*crop.width/width-ox)/px);
  for (let y=0; y<height; y++) {
    const row=Math.floor((crop.top+(y+.5)*crop.height/height-oy)/py);
    for (let x=0; x<width; x++) {
      if (row>=0 && row<L && cols[x]>=0 && cols[x]<L && bin[row*L+cols[x]]) continue;
      const k=(y*width+x)*channels;
      data[k]=220; data[k+1]=223; data[k+2]=223;
    }
  }
  return sharp(data,{raw:{width,height,channels}}).jpeg(jpeg).toBuffer();
}

module.exports = {prepararUniforme, referencia, camisetaValida};
