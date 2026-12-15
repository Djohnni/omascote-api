"use strict";

const MAX_PATROCINADORES = 100;
const HEX = /^[0-9a-f]{32}$/;

class PatrocinadoresInvalidos extends Error {}

// Usa a mesma validação na entrada e ao reconstruir o ZIP a partir do pedido salvo.
// Cada logo aponta para um upload próprio. A ordem é sempre a da lista do cliente.
function validarPatrocinadores({ sponsors = [], logo, photos }) {
  if (!Array.isArray(sponsors) || sponsors.length > MAX_PATROCINADORES) {
    throw new PatrocinadoresInvalidos("Confira a quantidade de patrocinadores.");
  }
  const usados = new Set([logo.file, ...photos.map(p => p.file)]);
  return sponsors.map((item, i) => {
    const name = typeof item?.name === "string" ? item.name.normalize("NFC").trim() : "";
    if (!name || name.length > 80 || /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(name)) {
      throw new PatrocinadoresInvalidos("Confira o nome do patrocinador " + (i + 1) + ".");
    }
    const file = item.file === undefined ? "" : item.file;
    if (file !== "") {
      if (typeof file !== "string" || !HEX.test(file) || usados.has(file)) {
        throw new PatrocinadoresInvalidos("Confira o logo do patrocinador " + (i + 1) + ".");
      }
      usados.add(file);
    }
    return { name, file };
  });
}

module.exports = { MAX_PATROCINADORES, PatrocinadoresInvalidos, validarPatrocinadores };
