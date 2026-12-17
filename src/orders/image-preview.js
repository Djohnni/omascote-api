"use strict";

const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");

const VERSION = "image_preview_v1";
const isPreview = order => order?.regra_pagamento_versao === VERSION;

function ready(base) {
  return ["resultado_final.png", "preview_ia4tube.jpg"].every(file => {
    const stat = fs.statSync(path.join(base, file), { throwIfNoEntry: false });
    return stat?.isFile() && stat.size > 0;
  });
}

// Vector lettering keeps the watermark identical on hosts without installed fonts.
const glyphs = {
  P: "M0 14V0H6Q10 0 10 4T6 8H0",
  R: "M0 14V0H6Q10 0 10 4T6 8H0M5 8L10 14",
  É: "M10 0H0V14H10M0 7H8M4 -3L7 -6",
  V: "M0 0L5 14L10 0",
  I: "M5 0V14",
  A: "M0 14L5 0L10 14M2 9H8",
  O: "M5 0Q0 0 0 5V9Q0 14 5 14T10 9V5Q10 0 5 0Z",
  M: "M0 14V0L5 8L10 0V14",
  S: "M10 2Q9 0 5 0Q0 0 0 3.5T5 7T10 10.5T5 14Q1 14 0 12",
  C: "M10 2Q9 0 5 0Q0 0 0 5V9Q0 14 5 14Q9 14 10 12",
  T: "M0 0H10M5 0V14",
  E: "M10 0H0V14H10M0 7H8"
};

function label(text, x, y, scale) {
  return `<g transform="translate(${x} ${y}) scale(${scale})">` +
    [...text].map((letter, i) => glyphs[letter] ?
      `<path transform="translate(${i * 15} 0)" d="${glyphs[letter]}"/>` : "").join("") + "</g>";
}

function watermark(width, height) {
  const scale = Math.min(width / 212, height / 134);
  const rows = [];
  for (let i = -Math.ceil(height / scale / 54); i <= Math.ceil(height / scale / 54); i++) {
    const x = (i % 2) * 12 - 43;
    const marks = label("PRÉVIA", x, -10, 1) + label("O MASCOTE", x + 9, 11, 0.50);
    rows.push(`<g transform="translate(0 ${i * 54}) rotate(-17)">
      <g stroke="#fff" stroke-width="5" opacity=".52">${marks}</g>
      <g stroke="#080b12" stroke-width="3.2" opacity=".83">${marks}</g>
    </g>`);
  }
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <g fill="none" stroke-linecap="round" stroke-linejoin="round"
       transform="translate(${width/2} ${height/2}) scale(${scale})">${rows.join("")}</g></svg>`);
}

async function protectedJpeg(bytes) {
  const { data, info } = await sharp(bytes, { limitInputPixels: 36000000 })
    .rotate().flatten({ background: "#e6e8ea" })
    .resize(480, 780, { fit: "inside", withoutEnlargement: true })
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (Math.min(info.width, info.height) < 64 || Math.max(info.width,info.height) > Math.min(info.width,info.height) * 6)
    throw new Error("invalid_preview_dimensions");
  return sharp(data, { raw: info }).composite([{ input: watermark(info.width, info.height) }])
    .jpeg({ quality: 57, mozjpeg: true }).toBuffer();
}

module.exports = { VERSION, isPreview, ready, protectedJpeg };
