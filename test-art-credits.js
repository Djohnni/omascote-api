"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { injectRequest } = require("./test-support/inject-request");

const data = fs.mkdtempSync(path.join(os.tmpdir(), "omascote-paid-art-test-"));
Object.assign(process.env, {
  OMASCOTE_DATA_DIR: data, NODE_ENV: "test", JWT_SECRET: "local-paid-art-credits-fixture",
  MP_ACCESS_TOKEN: "fake-mercado-pago-token", MP_WEBHOOK_SECRET: "art-pix-local-webhook-secret",
  BOT_ADMIN_WHATSAPP: "art-credit-admin",
  RADAR_ENABLED: "false", WEEKLY_PLANS_ENABLED: "false"
});
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.RADAR_DATABASE_EMBEDDED_PATH;
const plans = require("./src/plans/weekly-plans.service");
const createPlans = plans.createWeeklyPlansService;
plans.createWeeklyPlansService = options => ({ ...createPlans(options),
  customerOperationalState: async () => ({ hasEntitlement: false, paymentPending: false }) });
const { app } = require("./server");
test.after(() => fs.rmSync(data, { recursive: true, force: true }));

const tokenHeaders = token => token ? { Authorization: "Bearer " + token } : {};
function api(method, path, token, json, headers = {}) {
  return injectRequest(app, { method, path, headers: { ...tokenHeaders(token), ...headers },
    ...(json === undefined ? {} : { json }) });
}
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z8HkAAAAASUVORK5CYII=", "base64");

function order(token, id, video = false, required = false) {
  const delivery = video ? "image_video" : "image";
  return injectRequest(app, { method: "POST", path: "/pedidos", headers: tokenHeaders(token),
    multipart: { fields: { flyer_tipo: "escudo3d", rodada: "Escudo 3D", data: "Escudo 3D",
      delivery_mode: delivery, image_price_version: "gmail2", client_request_id: id,
      art_credit_checkout: "1", ...(required ? { art_credit_required: "1" } : {}),
      fields_json: JSON.stringify({ delivery_mode: delivery, sport: "Futebol", ...(video ? { video_model: "fast" } : {}) }) },
    files: [{ field: "escudo1", filename: "escudo.png", data: png, contentType: "image/png" }] } });
}

function webhook(paymentId) {
  const requestId = crypto.randomUUID();
  const ts = String(Date.now());
  const signature = crypto.createHmac("sha256", process.env.MP_WEBHOOK_SECRET)
    .update(`id:${paymentId};request-id:${requestId};ts:${ts};`).digest("hex");
  return api("POST", `/webhook/mercadopago?data.id=${paymentId}&type=payment`, null,
    { type: "payment", data: { id: paymentId } }, { "x-request-id": requestId, "x-signature": `ts=${ts},v1=${signature}` });
}

test("Pix packages credit their exact quantities, then chat debits one unit of the right kind", async () => {
  const previousFetch = global.fetch;
  const payments = new Map();
  let providerCreations = 0;
  global.fetch = async (url, options) => {
    const p = new URL(url).pathname;
    if (options.method === "POST") {
      assert.equal(p, "/v1/payments");
      const sent = JSON.parse(options.body);
      const payment = { id: String(9000 + ++providerCreations), ...sent, currency_id: "BRL", status: "pending",
        point_of_interaction: { transaction_data: { qr_code: "PIX-FIXTURE" } } };
      assert.equal(options.headers["X-Idempotency-Key"], sent.external_reference.split("|")[1]);
      payments.set(payment.id, payment);
      return new Response(JSON.stringify(payment));
    }
    const payment = payments.get(p.split("/").at(-1));
    assert.ok(payment, "Only the fixture provider's known payment is looked up");
    return new Response(JSON.stringify(payment));
  };
  try {
    const catalog = await api("GET", "/creditos-artes/catalogo");
    assert.deepEqual(catalog.json.pacotes.map(pack => [pack.quantity, pack.cents]),
      [[1,590],[4,1890],[9,3890],[20,6890],[1,1890],[2,3890],[4,5890]]);
    const customer = await api("POST", "/auth/register", null, {whatsapp: "creditos-test", senha: "test-senha"});
    const other = await api("POST", "/auth/register", null, {whatsapp: "outro-creditos-test", senha: "test-senha"});
    const token = customer.json.token;
    const balance = async () => (await api("GET", "/me", token)).json.saldo_artes;
    const packRequest = { pacote:"imagem_4", request_id:crypto.randomUUID() };
    const guest = await api("POST", "/auth/auto-register", null, {nome_time:"Visitante"});
    assert.ok(guest.json.token, guest.text);
    const guestPix = await api("POST", "/creditos-artes/pix", guest.json.token, packRequest);
    assert.equal(guestPix.json.code, "ART_CREDIT_ACCOUNT_REQUIRED");
    assert.equal(providerCreations, 0);
    const pix = await api("POST", "/creditos-artes/pix", token, packRequest);
    assert.equal(pix.status, 200, pix.text);
    assert.equal(pix.json.valor_pago, 18.9);
    const repeat = await api("POST", "/creditos-artes/pix", token, packRequest);
    assert.equal(repeat.json.compra_id, pix.json.compra_id);
    assert.equal(providerCreations, 1);
    assert.deepEqual(await balance(), { image:0, video:0 });
    assert.equal((await api("GET", "/creditos-artes/compras/" + pix.json.compra_id, other.json.token)).status, 404);

    const imagePayment = payments.get("9001");
    Object.assign(imagePayment, {status:"approved", transaction_amount:1});
    assert.equal((await webhook("9001")).status, 409);
    assert.deepEqual(await balance(), { image:0, video:0 });
    imagePayment.transaction_amount = 18.9;
    assert.equal((await webhook("9001")).json.status, "credited");
    await webhook("9001");
    assert.deepEqual(await balance(), { image:4, video:0 });

    const videoPix = await api("POST", "/creditos-artes/pix", token, {pacote:"video_2",request_id:crypto.randomUUID()});
    assert.equal(videoPix.json.valor_pago, 38.9);
    payments.get("9002").status = "approved";
    assert.equal((await api("GET", "/creditos-artes/compras/" + videoPix.json.compra_id, token)).json.status, "credited");
    assert.deepEqual(await balance(), { image:4, video:2 });

    const art = await order(token, "art-credit-order-img", false, true);
    assert.equal(art.status, 200, art.text);
    assert.equal(art.json.pagamento_pendente, false);
    assert.equal((await order(token, "art-credit-order-img", false, true)).json.pedido_id, art.json.pedido_id);
    assert.deepEqual(await balance(), { image:3, video:2 });
    const video = await order(token, "art-credit-order-video", true, true);
    assert.equal(video.status, 200, video.text);
    assert.equal(video.json.pagamento_pendente, false);
    assert.deepEqual(await balance(), { image:3, video:1 });

    const paidImage = await order(other.json.token, "art-credit-single-img");
    assert.equal(paidImage.json.pagamento_pendente, true);
    assert.equal(paidImage.json.valor_pendente, 5.9);
    const paidVideo = await order(other.json.token, "art-credit-single-video", true);
    assert.equal(paidVideo.json.pagamento_pendente, true);
    assert.equal(paidVideo.json.valor_pendente, 18.9);
    const noStock = await order(other.json.token, "art-credit-no-stock", false, true);
    assert.equal(noStock.json.code, "ART_CREDIT_INSUFFICIENT");

    payments.get("9002").status = "refunded";
    assert.equal((await webhook("9002")).json.status, "reversed");
    await webhook("9002");
    assert.deepEqual(await balance(), { image:3, video:0 });
  } finally { global.fetch = previousFetch; }
});

test("Web Shell administrator can grant three images once to one existing account", async () => {
  const email = "courtesy-fixture@example.com";
  const recipient = await api("POST", "/auth/register", null, { whatsapp:"cortesia-test", senha:"test-senha" });
  assert.equal(recipient.status, 200, recipient.text);
  const customers = path.join(data, "clientes.json");
  const accounts = JSON.parse(fs.readFileSync(customers, "utf8"));
  accounts["cortesia-test"].email = email;
  fs.writeFileSync(customers, JSON.stringify(accounts));

  const admin = require("jsonwebtoken").sign({ whatsapp:process.env.BOT_ADMIN_WHATSAPP || "15991120599" },
    process.env.JWT_SECRET, { expiresIn:"2m" });
  const endpoint = "/admin/creditos-artes/conceder";
  const payload = { email, quantidade:3, request_id:crypto.randomUUID() };
  assert.equal((await api("POST", endpoint, recipient.json.token, payload)).status, 403);
  const external = await injectRequest(app, { method:"POST", path:endpoint, remoteAddress:"198.51.100.15",
    headers:tokenHeaders(admin), json:payload });
  assert.equal(external.status, 404);
  const first = await api("POST", endpoint, admin, payload);
  assert.equal(first.status, 200, first.text);
  assert.deepEqual(first.json.before, { image:0, video:0 });
  assert.deepEqual(first.json.after, { image:3, video:0 });
  assert.equal(first.json.replayed, false);
  const replay = await api("POST", endpoint, admin, payload);
  assert.deepEqual(replay.json.after, { image:3, video:0 });
  assert.equal(replay.json.replayed, true);
  assert.equal((await api("POST", endpoint, admin, { ...payload, quantidade:4 })).status, 409);

  const balance = async () => (await api("GET", "/me", recipient.json.token)).json.saldo_artes;
  assert.deepEqual(await balance(), { image:3, video:0 });
  const image = await order(recipient.json.token, "courtesy-credit-order", false, true);
  assert.equal(image.json.pagamento_pendente, false);
  assert.deepEqual(await balance(), { image:2, video:0 });
  const video = await order(recipient.json.token, "courtesy-video-order", true);
  assert.equal(video.json.pagamento_pendente, true);
  assert.deepEqual(await balance(), { image:2, video:0 });
});

test("administrator courtesy credits both formats once and only to the active administrator", async () => {
  const login = process.env.BOT_ADMIN_WHATSAPP;
  const admin = await api("POST", "/auth/register", null, { whatsapp: login, senha: "test-senha" });
  const other = await api("POST", "/auth/register", null, { whatsapp: "art-credit-other", senha: "test-senha" });
  assert.equal(admin.status, 200, admin.text);
  assert.equal(other.status, 200, other.text);

  const endpoint = "/admin/creditos-artes/conceder";
  const token = admin.json.token;
  const payload = { propria_conta: true, login, quantidade: 100, quantidade_video: 20, request_id: crypto.randomUUID() };
  assert.equal((await api("POST", endpoint, other.json.token, payload)).status, 403);
  assert.equal((await api("POST", endpoint, token, { ...payload, login: "art-credit-other" })).status, 403);
  assert.equal((await api("POST", endpoint, token, payload, { "x-forwarded-for": "198.51.100.15" })).status, 404);
  assert.equal((await api("POST", endpoint, token, { ...payload, quantidade_video: 21 })).status, 400);

  const grant = await api("POST", endpoint, token, payload);
  assert.equal(grant.status, 200, grant.text);
  assert.deepEqual(grant.json.before, { image: 0, video: 0 });
  assert.deepEqual(grant.json.after, { image: 100, video: 20 });
  assert.equal(grant.json.replayed, false);
  assert.equal((await api("POST", endpoint, token, { ...payload, quantidade_video: 19 })).status, 409);

  const video = await order(token, "admin-courtesy-video", true, true);
  assert.equal(video.status, 200, video.text);
  assert.equal(video.json.pagamento_pendente, false);
  const replay = await api("POST", endpoint, token, payload);
  assert.equal(replay.json.replayed, true);
  assert.deepEqual(replay.json.after, { image: 100, video: 19 });
  assert.deepEqual((await api("GET", "/me", token)).json.saldo_artes, { image: 100, video: 19 });
  assert.deepEqual((await api("GET", "/me", other.json.token)).json.saldo_artes, { image: 0, video: 0 });
});
