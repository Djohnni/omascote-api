#!/usr/bin/env node
"use strict";

const jwt = require("jsonwebtoken");
const { readJwtSecret } = require("../src/config/auth");

// Run inside the authorized service Shell, using the same loopback scope as the existing courtesy script.
async function main() {
  const [login, images, videos, requestId] = process.argv.slice(2);
  const administrator = String(process.env.BOT_ADMIN_WHATSAPP || "15991120599").trim();
  const port = Number(process.env.PORT || 10000);
  if (login !== administrator || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("O login informado não corresponde ao administrador deste serviço.");
  }
  const session = jwt.sign({ whatsapp: administrator }, readJwtSecret(process.env), { expiresIn: "2m" });
  const origin = "http://127.0.0.1:" + port;
  const headers = { Authorization: "Bearer " + session };
  const response = await fetch(origin + "/admin/creditos-artes/conceder", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({
      propria_conta: true, login, request_id: requestId,
      quantidade: Number(images), quantidade_video: Number(videos)
    })
  });
  const grant = await response.json().catch(() => ({}));
  if (!response.ok || grant.ok !== true) throw new Error(grant.error || "A cortesia não foi confirmada.");
  const me = await fetch(origin + "/me", { headers, redirect: "error", signal: AbortSignal.timeout(15000) });
  const account = await me.json().catch(() => ({}));
  if (!me.ok || !account.saldo_artes) {
    throw new Error("A cortesia foi registrada, mas o saldo ainda não foi confirmado. Use o mesmo identificador para repetir.");
  }
  console.log(JSON.stringify({
    cortesia: { imagens: grant.quantity, videos: grant.videoQuantity },
    saldo_confirmado: account.saldo_artes,
    concessao_ja_registrada: grant.replayed
  }));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
