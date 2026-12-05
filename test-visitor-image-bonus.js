"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { injectRequest } = require("./test-support/inject-request");
const { createTesterBonusStore } = require("./src/tester-bonus/tester-bonus.store");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omascote-visitor-test-"));
process.env.OMASCOTE_DATA_DIR = dir;
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "local-visitor-integration-test-only";
process.env.VISITOR_IMAGE_BONUS_DAILY_LIMIT = "4";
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

function open(key, token) {
  return injectRequest(app, { method: "POST", path: "/auth/visitor-art-bonus",
    json: { browser_key: key }, headers: bearer(token) });
}

function submit(token, id, mode = "image") {
  return injectRequest(app, { method: "POST", path: "/pedidos", headers: bearer(token), multipart: {
    fields: { flyer_tipo: "escudo3d", rodada: "Escudo 3D", data: "Escudo 3D", client_request_id: id,
      fields_json: JSON.stringify({ delivery_mode: mode, sport: "Futebol" }),
      delivery_mode: mode, image_bonus_required: "1" },
    files: [{ field: "escudo1", filename: "escudo.png", contentType: "image/png", data: pixel }]
  } });
}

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

  const saved = await injectRequest(app, { method: "POST", path: "/auth/finalizar-conta-auto", headers: bearer(token),
    json: { login: "visitor-saved-account", senha: "saved-account-fixture" } });
  assert.equal(saved.status, 200, saved.text);
  const account = await injectRequest(app, { path: "/me", headers: bearer(saved.json.token) });
  assert.equal(account.json.tester_image_bonus.remaining, 2);
  const orders = await injectRequest(app, { path: "/meus-pedidos", headers: bearer(saved.json.token) });
  assert.equal(orders.json.pedidos.some(order => order.id === result.json.pedido_id), true);
  assert.equal((await open(key)).status, 409);
  for (const id of ["visitor-second-image", "visitor-third-image"]) {
    assert.equal((await submit(saved.json.token, id)).json.coberto_pelo_bonus_testador, true);
  }
  assert.equal((await submit(saved.json.token, "visitor-fourth-image")).json.code, "IMAGE_BONUS_UNAVAILABLE");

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
    await store.grantVisitor("a-browser");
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
