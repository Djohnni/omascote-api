"use strict";

const PRODUCTION_ORIGINS = Object.freeze([
  "https://omascote.com.br",
  "https://www.omascote.com.br"
]);

function normalizeOrigin(value) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > 300) return null;
  try {
    const parsed = new URL(raw);
    if (!new Set(["http:", "https:"]).has(parsed.protocol)) return null;
    if (parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

function createCorsOriginAllowlist(env = process.env) {
  const includeProduction = !["0", "false", "off", "no"].includes(
    String(env.OMASCOTE_CORS_INCLUDE_PRODUCTION_ORIGINS || "true").trim().toLowerCase()
  );
  const configured = String(env.OMASCOTE_CORS_ORIGINS || "")
    .split(",")
    .map(normalizeOrigin)
    .filter(Boolean);
  return Object.freeze([...new Set([
    ...(includeProduction ? PRODUCTION_ORIGINS : []),
    ...configured
  ])]);
}

function createCorsOptions(env = process.env) {
  const geral = { origin: createCorsOriginAllowlist(env), credentials: false };
  // O formulário e a contagem são públicos. O painel continua exclusivo do administrador.
  const natal = {
    ...geral,
    origin: [...geral.origin, "https://ia4tube.com", "https://www.ia4tube.com"],
    methods: ["POST"]
  };
  return (req, callback) => {
    if (req.path === "/natal/contar" && (req.method === "POST" || req.method === "OPTIONS")) {
      return callback(null, { ...natal, origin: ["https://ia4tube.com"] });
    }
    const envio = req.path === "/natal/pedidos" &&
      (req.method === "POST" || req.method === "OPTIONS");
    callback(null, envio ? natal : geral);
  };
}

module.exports = { PRODUCTION_ORIGINS, normalizeOrigin, createCorsOriginAllowlist, createCorsOptions };
