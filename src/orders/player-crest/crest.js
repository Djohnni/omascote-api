"use strict";
const sharp = require("sharp");
const path = require("node:path");
const { createHash } = require("node:crypto");

const model = "gpt-image-2.6-flare";
const prompt = `Isole somente o escudo do time desta referência, como um recorte profissional para sobrepor a um vídeo.
Remova TODO o fundo externo (estádio, foto, tecido, retângulo, moldura da foto, outras pessoas, sombras e luzes de fora do símbolo). Use transparência real, inclusive nos vãos externos entre enfeites. Não desenhe fundo branco, preto, xadrez ou placa.
Preserve a identidade do escudo original com máxima fidelidade. Mantenha o contorno, proporção, tipografia e grafia exatas, acentos, siglas, números, cores, desenho, bordado, detalhes internos brancos ou pretos, faixas, estrelas e louros que fazem parte dele. Não acrescente estrelas, textos ou detalhes. Não redesenhe nem estilize.
Mostre um único emblema de frente, inteiro, centralizado, ocupando quase toda a tela com uma pequena margem totalmente transparente nos quatro lados. PNG RGBA sem cortes, sem sombra projetada, sem suporte.`;

// Test the silhouette itself, not just the presence of an alpha channel.
// A rectangular photo surrounded by transparent padding is still a photo.
async function usable(bytes) {
  const input = sharp(bytes, { limitInputPixels: 8000000 });
  const meta = await input.metadata();
  if (meta.format !== "png" || !meta.hasAlpha) return false;
  const { data, info: { width, height } } = await input.extractChannel("alpha").raw().toBuffer({ resolveWithObject: true });
  let x0 = width, x1 = -1, y0 = height, y1 = -1, solid = 0, clear = 0;
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      if (data[i] < 24) clear++;
      if (data[i] < 120) continue;
      if (data[i] > 210) solid++;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  const area = width * height;
  if (clear < area * .025 || solid < area * .025 || x1 <= x0 || y1 <= y0) return false;
  // Count only outside space, not holes in the lettering or a transparent centre.
  let outside = 0;
  for (let y = y0; y <= y1; y++) {
    let l = x0, r = x1;
    while (l <= r && data[y * width + l] < 64) l++;
    while (r >= l && data[y * width + r] < 64) r--;
    outside += l - x0 + x1 - r;
  }
  return outside >= (x1 - x0 + 1) * (y1 - y0 + 1) * .025;
}

async function prepare(bytes, orderId) {
  const key = createHash("sha256").update("crest-alpha-v1:").update(bytes).digest("hex");
  const source = await sharp(bytes, { limitInputPixels: 60000000 }).rotate()
    .resize(1024, 1024, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
  if (await usable(source)) return { key, source };
  const form = new FormData();
  form.clipOrder = orderId;
  for (const [field, value] of Object.entries({ model, prompt, n: "1", background: "transparent",
    output_format: "png", quality: "medium", size: "1024x1024" })) form.set(field, value);
  form.append("image[]", new Blob([source], { type: "image/png" }), "escudo.png");
  return { key, form };
}

function assetPath(base, key) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("escudo_invalido");
  return path.join(base, "clip-escudo-" + key + ".png");
}

async function forVideo(bytes) {
  if (!await usable(bytes)) throw new Error("escudo_sem_transparencia");
  // Keep a transparent rim so the legacy PC never keys out uniform colours again.
  return sharp(bytes).resize(636, 636, { fit: "inside", withoutEnlargement: true })
    .extend({ top: 2, bottom: 2, left: 2, right: 2, background: "#00000000" })
    .png().toBuffer();
}

module.exports = { prepare, usable, forVideo, assetPath, model };
