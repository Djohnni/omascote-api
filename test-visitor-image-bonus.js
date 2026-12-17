"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const jwt = require("jsonwebtoken");
const { injectRequest } = require("./test-support/inject-request");
const { createTesterBonusStore } = require("./src/tester-bonus/tester-bonus.store");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omascote-visitor-test-"));
// Legacy campaign and prepayment contracts for rollback. New orders are covered in test-image-preview.js.
process.env.IMAGE_PREVIEW_CHECKOUT = "false";
process.env.OMASCOTE_DATA_DIR = dir;
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "local-visitor-integration-test-only";
process.env.GOOGLE_CLIENT_ID = "local-visitor-google-fixture";
process.env.VISITOR_IMAGE_BONUS_DAILY_LIMIT = "5";
process.env.WEEKLY_PLANS_ENABLED = "false";
process.env.RADAR_ENABLED = "false";
delete process.env.DATABASE_URL;
delete process.env.RADAR_DATABASE_EMBEDDED_PATH;
delete process.env.POSTGRES_URL;
const { app } = require("./server");
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z8HkAAAAASUVORK5CYII=", "base64");
const browserKey = () => randomBytes(32).toString("hex");
const bearer = token => token ? { Authorization: "Bearer " + token } : {};
const testAddresses = new Map();

function addressFor(key) {
  if (!testAddresses.has(key)) testAddresses.set(key, "198.18.0." + (testAddresses.size + 1));
  return testAddresses.get(key);
}

function open(key, token, remoteAddress = addressFor(key)) {
  return injectRequest(app, { method: "POST", path: "/auth/visitor-art-bonus",
    json: { browser_key: key }, headers: bearer(token), remoteAddress });
}

function enter(whatsapp, senha, token, nome_time = "Nome de teste") {
  return injectRequest(app, { method: "POST", path: "/auth/entrar", headers: bearer(token),
    json: { whatsapp, senha, nome_time } });
}

function claim(key, token, remoteAddress = addressFor(key)) {
  return injectRequest(app, { method: "POST", path: "/auth/visitor-art-bonus/claim",
    json: { browser_key: key }, headers: bearer(token), remoteAddress });
}

function availability(key, remoteAddress = addressFor(key)) {
  return injectRequest(app, { method: "POST", path: "/auth/visitor-art-bonus/status",
    json: { browser_key: key }, remoteAddress });
}

test("Entrar creates an account or signs into the existing account after verifying the password", async () => {
  const created = await enter("time-existente", "senha-fixture");
  assert.equal(created.status, 200, created.text);
  assert.equal(created.json.auth_result, "created");
  const signIn = await enter("TIME-EXISTENTE", "senha-fixture", null, "Outro nome");
  assert.equal(signIn.json.auth_result, "signed_in");
  assert.equal(signIn.json.nome_time, created.json.nome_time);
  const denied = await enter("time-existente", "senha-errada");
  assert.equal(denied.status, 401);
  assert.equal(denied.json.token, undefined);
  assert.equal((await enter("email-incompleto@", "senha-fixture")).status, 400);

  const visitor = await open(browserKey());
  const saved = await enter("time-visitante-novo", "senha-fixture", visitor.json.token);
  assert.equal(saved.json.auth_result, "saved");
  const account = await injectRequest(app, { path: "/me", headers: bearer(saved.json.token) });
  assert.equal(account.json.tester_image_bonus.remaining, 3);
  assert.equal(account.json.conta_auto_pendente, false);
});

test("Yahoo addresses work for new signups, repeat sign-in, and legacy usernames", async () => {
  const address = "torcedor-fixture@yahoo.com";
  const password = "senha-do-email-fixture";
  const created = await enter(address, password, null, address);
  assert.equal(created.status, 200, created.text);
  assert.equal(created.json.auth_result, "created");
  assert.equal(created.json.nome_time, "Meu time");
  const owner = jwt.decode(created.json.token).whatsapp;
  const clientes = JSON.parse(fs.readFileSync(path.join(dir, "clientes.json"), "utf8"));
  assert.equal(clientes[owner].email_login, address);
  assert.equal(clientes[owner].email, undefined);
  const again = await enter(" " + address.toUpperCase() + " ", password);
  assert.equal(again.json.auth_result, "signed_in");
  assert.equal(jwt.decode(again.json.token).whatsapp, owner);
  assert.equal((await enter(address, "senha-errada")).status, 401);
  const signIn = await injectRequest(app, { method: "POST", path: "/auth/login", json: { whatsapp: address, senha: password } });
  assert.equal(jwt.decode(signIn.json.token).whatsapp, owner);

  const legacyAddress = "torcedor-antigo@yahoo.com";
  const legacy = await injectRequest(app, { method: "POST", path: "/auth/register",
    json: { whatsapp: legacyAddress, senha: password, nome_time: "Time antigo" } });
  assert.equal(legacy.status, 200, legacy.text);
  assert.equal((await enter(legacyAddress, "senha-errada")).status, 401);
  assert.equal(jwt.decode((await enter(legacyAddress, password)).json.token).whatsapp, jwt.decode(legacy.json.token).whatsapp);

  const visitor = await open(browserKey());
  const saved = await enter("visitante-fixture@yahoo.com", password, visitor.json.token);
  assert.equal(saved.json.auth_result, "saved");
  const account = await injectRequest(app, { path: "/me", headers: bearer(saved.json.token) });
  assert.equal(account.json.tester_image_bonus.remaining, 3);
});

test("a new verified Google identity can save the visitor allowance and sign in again", async () => {
  const key = browserKey();
  const visitor = await open(key);
  const previousFetch = global.fetch;
  global.fetch = async url => {
    assert.match(String(url), /^https:\/\/oauth2\.googleapis\.com\/tokeninfo\?/);
    return new Response(JSON.stringify({ aud: process.env.GOOGLE_CLIENT_ID, sub: "fixture-visitor-google",
      email: "visitor-google@gmail.com", email_verified: true }));
  };
  function enterGoogle(token) {
    return injectRequest(app, { method: "POST", path: "/auth/google", headers: bearer(token),
      json: { id_token: "google-fixture-token", visitor_checkout: true } });
  }
  try {
    const linked = await enterGoogle(visitor.json.token);
    assert.equal(linked.status, 200, linked.text);
    assert.equal((await open(key)).status, 403);
    const again = await enterGoogle();
    assert.equal(again.status, 200, again.text);
    const profile = await injectRequest(app, { path: "/me", headers: bearer(again.json.token) });
    assert.equal(profile.json.tester_image_bonus.grantId, visitor.json.tester_image_bonus.grantId);
    assert.equal(profile.json.conta_auto_pendente, false);
    assert.equal((await enter("visitor-google@gmail.com", "senha-fixture")).status, 401);
  } finally {
    global.fetch = previousFetch;
  }
});

function submit(token, id, mode = "image", requireBonus = true) {
  return injectRequest(app, { method: "POST", path: "/pedidos", headers: bearer(token), multipart: {
    fields: { flyer_tipo: "escudo3d", rodada: "Escudo 3D", data: "Escudo 3D", client_request_id: id,
      fields_json: JSON.stringify({ delivery_mode: mode, sport: "Futebol" }),
      delivery_mode: mode, ...(requireBonus ? { image_bonus_required: "1" } : {}) },
    files: [{ field: "escudo1", filename: "escudo.png", contentType: "image/png", data: pixel }]
  } });
}

test("one IP gets one package across browsers and accounts, and the blocked visitor can pay", async () => {
  const sharedIp = "198.19.0.10";
  const keys = [browserKey(), browserKey()];
  assert.equal((await availability(keys[0], sharedIp)).json.available, true);
  assert.equal((await availability(keys[1], sharedIp)).json.available, true);
  const attempts = await Promise.all(keys.map(key => open(key, null, sharedIp)));
  assert.deepEqual(attempts.map(value => value.status).sort(), [200, 409]);
  const winner = attempts.findIndex(value => value.status === 200);
  const other = keys[1 - winner];
  assert.equal(attempts[winner].json.tester_image_bonus.remaining, 3);
  assert.equal(attempts[1 - winner].json.code, "VISITOR_IP_CLAIMED");
  assert.equal((await availability(keys[winner], sharedIp)).json.available, true);
  assert.deepEqual((await availability(other, sharedIp)).json, { ok: true, available: false, reason: "ip_claimed" });

  const signedIn = await enter("compartilha-ip@yahoo.com", "senha-de-teste");
  assert.equal((await claim(other, signedIn.json.token, sharedIp)).json.code, "VISITOR_IP_CLAIMED");
  const automatic = await injectRequest(app, { method: "POST", path: "/auth/auto-register",
    json: { nome_time: "Pedido pago", produto: "escudo3d" }, remoteAddress: sharedIp });
  const paid = await submit(automatic.json.token, "same-ip-paying", "image", false);
  assert.equal(paid.status, 200, paid.text);
  assert.equal(paid.json.pagamento_pendente, true);
  assert.equal(paid.json.coberto_pelo_bonus_testador, false);
  const distinct = await open(other, null, "198.19.0.11");
  assert.equal(distinct.status, 200, distinct.text);
});

test("an account that signs in first gets its three browser images once", async () => {
  const first = await enter("sign-in-first@yahoo.com", "senha-fixture");
  const second = await enter("other-on-browser@yahoo.com", "senha-fixture");
  const key = browserKey();
  assert.equal((await claim(key)).status, 401);
  const initial = await claim(key, first.json.token);
  assert.equal(initial.status, 200, initial.text);
  assert.equal(initial.json.tester_image_bonus.remaining, 3);
  const [repeat, otherBrowser, otherAccount] = await Promise.all([
    claim(key, first.json.token), claim(browserKey(), first.json.token), claim(key, second.json.token)
  ]);
  for (const response of [repeat, otherBrowser]) {
    assert.equal(response.json.tester_image_bonus.grantId, initial.json.tester_image_bonus.grantId);
  }

  const profile = await injectRequest(app, { path: "/me", headers: bearer(first.json.token) });
  assert.equal(profile.json.tester_image_bonus.grantId, initial.json.tester_image_bonus.grantId);
  assert.equal(otherAccount.json.code, "VISITOR_BROWSER_CLAIMED");
  assert.equal((await open(key)).json.code, "VISITOR_BROWSER_CLAIMED");
});

test("an existing signed-in account can keep the unused part of a guest browser allowance", async () => {
  const key = browserKey();
  const guest = await open(key);
  const requested = await submit(guest.json.token, "guest-before-sign-in");
  assert.equal(requested.status, 200);
  const id = requested.json.pedido_id;
  const guestFolder = path.join(dir, "pedidos", jwt.decode(guest.json.token).whatsapp);
  const month = fs.readdirSync(guestFolder)[0];
  const orderFolder = path.join(guestFolder, month, id);
  fs.writeFileSync(path.join(orderFolder, "resultado_final.png"), pixel);
  fs.writeFileSync(path.join(orderFolder, "preview_ia4tube.jpg"), pixel);
  const info = token => injectRequest(app, { path: `/pedidos/${id}/info`, headers: bearer(token) });
  const before = await info(guest.json.token);
  assert.equal(before.json.cadastro_pendente, false);
  const guestPreview = new URL(before.json.preview_url);
  assert.ok(guestPreview.searchParams.has("chave"));
  assert.equal((await injectRequest(app, { path:guestPreview.pathname + guestPreview.search })).status, 200);
  assert.equal((await injectRequest(app, { path: `/pedidos/${id}/preview` })).status, 403);
  assert.equal((await injectRequest(app, { method:"POST", path: `/pedidos/${id}/aprovar`,
    headers: bearer(guest.json.token) })).status, 200);
  const download = await injectRequest(app, { method:"POST", path:`/pedidos/${id}/download-ticket`,
    headers:bearer(guest.json.token), json:{formato:"resultado",transporte:"https"} });
  assert.equal(download.status, 200, download.text);
  const file = new URL(download.json.download_path,"https://fixture.invalid");
  assert.equal((await injectRequest(app, { path:file.pathname + file.search })).status, 200);
  const account = await enter("guest-regular-claim@yahoo.com", "senha-fixture");
  assert.equal((await info(account.json.token)).status, 404);
  assert.equal((await enter("guest-regular-claim@yahoo.com", "senha-errada", guest.json.token)).status, 401);
  assert.equal((await info(account.json.token)).status, 404);
  const signedIn = await enter("guest-regular-claim@yahoo.com", "senha-fixture", guest.json.token);
  assert.equal(signedIn.status, 200, signedIn.text);
  const result = await injectRequest(app, { path:"/me", headers: bearer(signedIn.json.token) });
  assert.equal(result.json.tester_image_bonus.grantId, guest.json.tester_image_bonus.grantId);
  assert.equal(result.json.tester_image_bonus.remaining, 2);
  const orders = await injectRequest(app, { path:"/meus-pedidos", headers: bearer(signedIn.json.token) });
  assert.ok(orders.json.pedidos.some(item => item.id === id && item.imagem_url));
  assert.equal((await info(guest.json.token)).json.preview_url, null);
  assert.equal((await injectRequest(app, { path:guestPreview.pathname + guestPreview.search })).status, 403);
  assert.equal((await injectRequest(app, { path:file.pathname + file.search })).status, 403);
  const authenticated = await info(signedIn.json.token);
  const preview = new URL(authenticated.json.preview_url);
  assert.ok(preview.searchParams.has("chave"));
  assert.equal((await injectRequest(app, { path:preview.pathname + preview.search })).status, 200);
  assert.equal((await injectRequest(app, { path:"/me", headers: bearer(preview.searchParams.get("chave")) })).status, 404);
  assert.equal((await injectRequest(app, { method:"POST", path:`/pedidos/${id}/aprovar`,
    headers: bearer(signedIn.json.token) })).status, 200);
  assert.equal((await injectRequest(app, { path:`/pedidos/${id}/download-resultado`, headers:bearer(signedIn.json.token) })).status, 200);
  assert.equal((await submit(guest.json.token, "guest-after-sign-in")).status, 409);
  assert.equal((await open(key)).json.code, "VISITOR_BROWSER_CLAIMED");
});

test("same browser gets three free images across concurrent starts, replays and account save", async () => {
  const key = browserKey();
  const starts = await Promise.all([open(key), open(key), open(key)]);
  for (const start of starts) {
    assert.equal(start.status, 200, start.text);
    assert.equal(start.json.tester_image_bonus.remaining, 3);
  }
  assert.equal(new Set(starts.map(start => start.json.tester_image_bonus.grantId)).size, 1);
  const { token } = starts[0].json;
  const result = await submit(token, "visitor-first-image");
  assert.equal(result.status, 200, result.text);
  assert.equal(result.json.coberto_pelo_bonus_testador, true);
  assert.equal(result.json.pagamento_pendente, false);
  assert.equal((await submit(token, "visitor-first-image")).json.pedido_id, result.json.pedido_id);
  assert.equal((await open(key)).json.tester_image_bonus.remaining, 2);
  assert.equal((await open(browserKey(), token)).status, 409);
  assert.equal((await submit(token, "visitor-video", "image_video")).status, 409);

  const free = await Promise.all(["visitor-second-image", "visitor-third-image", "visitor-fourth-image"]
    .map(id => submit(token, id, "image", false)));
  assert.equal(free.filter(order => order.json.coberto_pelo_bonus_testador === true && order.json.pagamento_pendente === false).length, 2);
  const fourth = free.find(order => order.status === 409);
  assert.equal(fourth?.json.code, "VISITOR_LOGIN_REQUIRED");
  assert.equal(fourth?.json.pedido_id, undefined);
  const beforeSave = await injectRequest(app, { path:"/meus-pedidos", headers:bearer(token) });
  assert.equal(beforeSave.json.pedidos.length,3);

  const saved = await injectRequest(app, { method: "POST", path: "/auth/finalizar-conta-auto", headers: bearer(token),
    json: { login: "visitor-saved-account", senha: "saved-account-fixture" } });
  assert.equal(saved.status, 200, saved.text);
  const account = await injectRequest(app, { path: "/me", headers: bearer(saved.json.token) });
  assert.equal(account.json.tester_image_bonus.remaining, 0);
  const orders = await injectRequest(app, { path: "/meus-pedidos", headers: bearer(saved.json.token) });
  assert.equal(orders.json.pedidos.some(order => order.id === result.json.pedido_id), true);
  assert.equal((await open(key)).status, 409);
  assert.equal((await submit(saved.json.token, "visitor-image-after-save")).json.code, "IMAGE_BONUS_UNAVAILABLE");

  const secondBrowser = await open(browserKey());
  assert.equal(secondBrowser.status, 200);
  const attempts = await Promise.all(["visitor-day-last-one", "visitor-day-last-two"]
    .map(id => submit(secondBrowser.json.token, id)));
  assert.deepEqual(attempts.map(value => value.status).sort(), [200, 429]);
  assert.equal(attempts.find(value => value.status === 429).json.code, "VISITOR_ART_DAILY_LIMIT");
  assert.equal((await open(browserKey())).json.code, "VISITOR_ART_DAILY_LIMIT");
});

test("midnight in São Paulo resets the daily cap; a released reservation still counts that day", async () => {
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), "omascote-visitor-clock-"));
  try {
    let time = "2026-12-06T02:59:59.000Z";
    const store = createTesterBonusStore({ dataDir: storeDir, visitorDailyLimit: 1, timestamp: () => time });
    await store.grantVisitor("a-browser", "a".repeat(64));
    const input = { customerKey: "a-browser", orderId: "order-1", requestId: "request-1",
      category: "escudo3d", payloadHash: "a".repeat(64), isVideo: false };
    const first = await store.reserve(input);
    await store.release({ ...input, usageId: first.usageId, reason: "technical_failure" });
    const next = { ...input, orderId: "order-2", requestId: "request-2" };
    assert.equal((await store.reserve(next)).reason, "daily_limit");
    time = "2026-12-06T03:00:00.000Z";
    assert.equal((await store.reserve(next)).used, true);
  } finally {
    fs.rmSync(storeDir, { recursive: true, force: true });
  }
});
