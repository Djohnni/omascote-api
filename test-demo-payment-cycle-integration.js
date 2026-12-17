const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const jwt = require("jsonwebtoken");

const JWT_SECRET = "art-prepayment-integration-secret";
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "omascote-art-prepayment-api-"));
const clientesFile = path.join(dataDir, "clientes.json");
const pedidosDir = path.join(dataDir, "pedidos");
const whatsapp = "5511999990001";
const botWhatsapp = "5511999990002";
const tinyPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z8HkAAAAASUVORK5CYII=",
  "base64"
);

// Legacy campaign and prepayment contracts for rollback. New orders are covered in test-image-preview.js.
process.env.IMAGE_PREVIEW_CHECKOUT = "false";
process.env.OMASCOTE_DATA_DIR = dataDir;
process.env.JWT_SECRET = JWT_SECRET;
process.env.BOT_ADMIN_WHATSAPP = botWhatsapp;
process.env.WEEKLY_PLANS_ENABLED = "false";
process.env.NODE_ENV = "test";

const { app } = require("./server");

function tokenFor(id) {
  return jwt.sign({ whatsapp: id, cliente_id: id }, JWT_SECRET, { expiresIn: "1h" });
}

function writeClientes(saldoCliente = 50) {
  const month = new Date().toISOString().slice(0, 7).replace("-", "");
  fs.writeFileSync(clientesFile, JSON.stringify({
    [whatsapp]: {
      id: whatsapp,
      cliente_id: whatsapp,
      whatsapp,
      nome_time: "Teste pagamento por arte",
      plano: "teste",
      ativo: true,
      saldo_extra: saldoCliente,
      saldo_mensal: 0,
      usados_no_ciclo: 0,
      ciclo_mes: month,
      brinde_mascote_disponivel: false,
      brinde_mascote_ja_liberado: true,
      brinde_escudo3d_app_usado: true
    },
    [botWhatsapp]: {
      id: botWhatsapp,
      cliente_id: botWhatsapp,
      whatsapp: botWhatsapp,
      nome_time: "Bot teste",
      plano: "teste",
      ativo: true,
      saldo_extra: 50,
      saldo_mensal: 0,
      usados_no_ciclo: 0,
      ciclo_mes: month
    }
  }, null, 2), "utf8");
}

function resultForm(requestId) {
  const form = new FormData();
  form.append("client_request_id", requestId);
  form.append("rodada", "Rodada 1");
  form.append("data", "22/09/2026");
  form.append("hora", "20:00");
  form.append("time_principal", "Time A");
  form.append("time_adversario", "Time B");
  form.append("gols_time_principal", "2");
  form.append("gols_adversario", "1");
  form.append("observacao", "Teste de Pix obrigatorio para cada arte");
  form.append("escudo1", new Blob([tinyPng], { type: "image/png" }), "escudo.png");
  return form;
}

async function request(baseUrl, method, endpoint, token, body) {
  const response = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body
  });
  return { response, payload: await response.json() };
}

function findOrderFile(orderId, ownerWhatsapp = whatsapp) {
  const ownerRoot = path.join(pedidosDir, ownerWhatsapp);
  for (const month of fs.readdirSync(ownerRoot)) {
    const candidate = path.join(ownerRoot, month, orderId, "pedido.json");
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`pedido ${orderId} nao encontrado`);
}

async function createOrder(baseUrl, token, requestId) {
  return request(baseUrl, "POST", "/resultado_do_jogo", token, resultForm(requestId));
}

test("API sem saldo cria um Pix por arte e nunca envia pedido nao pago ao worker", async t => {
  writeClientes(0);
  const server = await new Promise(resolve => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const token = tokenFor(whatsapp);

  const first = await createOrder(baseUrl, token, "prepay_every_art_first");
  assert.equal(first.response.status, 200, JSON.stringify(first.payload));
  assert.equal(first.payload.pagamento_pendente, true);
  assert.equal(first.payload.requer_pix_antes_criacao, true);
  assert.equal(first.payload.demonstracao_apos_pagamento, false);
  assert.equal(first.payload.regra_pagamento_versao, "pix_before_every_art_v1");

  const firstFile = findOrderFile(first.payload.pedido_id);
  const firstBase = path.dirname(firstFile);
  assert.equal(fs.readFileSync(path.join(firstBase, "status.txt"), "utf8").trim(), "aguardando_pagamento");

  const balanceAttempt = await request(
    baseUrl,
    "POST",
    `/pedidos/${first.payload.pedido_id}/pagar-com-saldo`,
    token
  );
  assert.equal(balanceAttempt.response.status, 409);
  assert.equal(balanceAttempt.payload.code, "PIX_OBRIGATORIO_PARA_ARTE");

  const second = await createOrder(baseUrl, token, "prepay_every_art_second");
  assert.equal(second.response.status, 200, JSON.stringify(second.payload));
  assert.notEqual(second.payload.pedido_id, first.payload.pedido_id);
  assert.equal(second.payload.pagamento_pendente, true);
  assert.equal(second.payload.requer_pix_antes_criacao, true);
  assert.equal(second.payload.demonstracao_apos_pagamento, false);
  assert.equal(
    fs.readFileSync(path.join(path.dirname(findOrderFile(second.payload.pedido_id)), "status.txt"), "utf8").trim(),
    "aguardando_pagamento"
  );

  const botBeforePayment = await request(
    baseUrl,
    "GET",
    "/bot/pedidos/novos",
    tokenFor(botWhatsapp)
  );
  assert.equal(botBeforePayment.response.status, 200);
  assert.equal(botBeforePayment.payload.pedidos.some(item => item.id === first.payload.pedido_id), false);
  assert.equal(botBeforePayment.payload.pedidos.some(item => item.id === second.payload.pedido_id), false);

  const paid = JSON.parse(fs.readFileSync(firstFile, "utf8"));
  paid.pagamento_pendente = false;
  paid.pagamento_metodo = "pix";
  paid.pagamento_confirmado_em = "2026-09-22T05:00:00.000Z";
  paid.pagamento_info = { tipo: "pedido_pix", status: "approved", valor_pago: 8 };
  fs.writeFileSync(firstFile, JSON.stringify(paid, null, 2), "utf8");
  fs.writeFileSync(path.join(firstBase, "status.txt"), "novo", "utf8");

  const botAfterPayment = await request(
    baseUrl,
    "GET",
    "/bot/pedidos/novos",
    tokenFor(botWhatsapp)
  );
  assert.equal(botAfterPayment.response.status, 200);
  assert.equal(botAfterPayment.payload.pedidos.some(item => item.id === first.payload.pedido_id), true);
  assert.equal(botAfterPayment.payload.pedidos.some(item => item.id === second.payload.pedido_id), false);

  const third = await createOrder(baseUrl, token, "prepay_every_art_after_paid");
  assert.equal(third.response.status, 200, JSON.stringify(third.payload));
  assert.equal(third.payload.pagamento_pendente, true);
  assert.equal(third.payload.requer_pix_antes_criacao, true);
  assert.equal(third.payload.demonstracao_apos_pagamento, false);
  assert.equal(
    fs.readFileSync(path.join(path.dirname(findOrderFile(third.payload.pedido_id)), "status.txt"), "utf8").trim(),
    "aguardando_pagamento"
  );
});

test("API preserva desconto automatico da conta administrativa", async t => {
  writeClientes();
  const server = await new Promise(resolve => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const created = await createOrder(
    baseUrl,
    tokenFor(botWhatsapp),
    "admin_automatic_balance_test"
  );

  assert.equal(created.response.status, 200, JSON.stringify(created.payload));
  assert.equal(created.payload.pagamento_pendente, false);
  assert.equal(created.payload.requer_pix_antes_criacao, false);

  const orderFile = findOrderFile(created.payload.pedido_id, botWhatsapp);
  const order = JSON.parse(fs.readFileSync(orderFile, "utf8"));
  assert.equal(order.pagamento_metodo, "saldo_ia4tube");
  assert.equal(order.pagamento_info?.origem, "desconto_automatico_criacao");
  assert.equal(
    fs.readFileSync(path.join(path.dirname(orderFile), "status.txt"), "utf8").trim(),
    "novo"
  );

  const clientes = JSON.parse(fs.readFileSync(clientesFile, "utf8"));
  assert.equal(clientes[botWhatsapp].saldo_extra, 42);
  assert.equal(clientes[whatsapp].saldo_extra, 50);
});

test("cliente comum usa saldo, repete envio sem novo desconto e nao libera pendencias antigas", async t => {
  writeClientes(36);
  const server = await new Promise(resolve => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const token = tokenFor(whatsapp);
  const pendingBefore = fs.readdirSync(path.join(pedidosDir, whatsapp), { recursive: true })
    .filter(name => name.endsWith("pedido.json"))
    .map(name => path.join(pedidosDir, whatsapp, name))
    .filter(file => JSON.parse(fs.readFileSync(file, "utf8")).pagamento_pendente === true)
    .map(file => ({ file, content: fs.readFileSync(file, "utf8") }));
  assert.ok(pendingBefore.length > 0);

  const created = await createOrder(baseUrl, token, "customer_balance_first_test");
  assert.equal(created.response.status, 200, JSON.stringify(created.payload));
  assert.equal(created.payload.pagamento_pendente, false);
  assert.equal(created.payload.requer_pix_antes_criacao, false);
  const orderFile = findOrderFile(created.payload.pedido_id);
  const order = JSON.parse(fs.readFileSync(orderFile, "utf8"));
  assert.equal(order.pagamento_metodo, "saldo_ia4tube");
  assert.equal(order.pagamento_info.valor_pago, 8);
  assert.equal(fs.readFileSync(path.join(path.dirname(orderFile), "status.txt"), "utf8").trim(), "novo");
  assert.equal(JSON.parse(fs.readFileSync(clientesFile, "utf8"))[whatsapp].saldo_extra, 28);

  const repeated = await createOrder(baseUrl, token, "customer_balance_first_test");
  assert.equal(repeated.response.status, 200);
  assert.equal(repeated.payload.pedido_id, created.payload.pedido_id);
  assert.equal(JSON.parse(fs.readFileSync(clientesFile, "utf8"))[whatsapp].saldo_extra, 28);
  for (const previous of pendingBefore) {
    assert.equal(fs.readFileSync(previous.file, "utf8"), previous.content);
  }
});

test("saldo parcial fica intacto e solicita Pix; saldo exato libera o pedido", async t => {
  writeClientes(7);
  const server = await new Promise(resolve => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const token = tokenFor(whatsapp);
  const partial = await createOrder(baseUrl, token, "customer_partial_balance_test");
  assert.equal(partial.response.status, 200, JSON.stringify(partial.payload));
  assert.equal(partial.payload.pagamento_pendente, true);
  assert.equal(partial.payload.requer_pix_antes_criacao, true);
  assert.equal(JSON.parse(fs.readFileSync(clientesFile, "utf8"))[whatsapp].saldo_extra, 7);
  assert.equal(fs.readFileSync(path.join(path.dirname(findOrderFile(partial.payload.pedido_id)), "status.txt"), "utf8").trim(), "aguardando_pagamento");

  writeClientes(8);
  const exact = await createOrder(baseUrl, token, "customer_exact_balance_test");
  assert.equal(exact.response.status, 200, JSON.stringify(exact.payload));
  assert.equal(exact.payload.pagamento_pendente, false);
  assert.equal(exact.payload.requer_pix_antes_criacao, false);
  assert.equal(JSON.parse(fs.readFileSync(clientesFile, "utf8"))[whatsapp].saldo_extra, 0);
});
