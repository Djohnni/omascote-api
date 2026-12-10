"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const CATALOG = Object.freeze([
  { id: "imagem_1", kind: "image", quantity: 1, cents: 590 },
  { id: "imagem_4", kind: "image", quantity: 4, cents: 1890 },
  { id: "imagem_9", kind: "image", quantity: 9, cents: 3890 },
  { id: "imagem_20", kind: "image", quantity: 20, cents: 6890 },
  { id: "video_1", kind: "video", quantity: 1, cents: 1890 },
  { id: "video_2", kind: "video", quantity: 2, cents: 3890 },
  { id: "video_4", kind: "video", quantity: 4, cents: 5890 }
].map(Object.freeze));
const UNIT_CENTS = Object.freeze({ image: CATALOG[0].cents, video: CATALOG[4].cents });
const REFERENCE_PREFIX = "artes_pix|";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PAY_ID = /^\d{1,30}$/;
const REVERSED = new Set(["refunded", "charged_back", "partially_refunded"]);
const CLOSED = new Set(["cancelled", "canceled", "rejected", "expired"]);

class ArtCreditError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Render runs this service on one instance with an attached persistent disk.
// Each ledger update is synchronous and published with an atomic rename.
function createArtCreditsStore({ dataDir, writeJsonAtomic }) {
  const file = path.join(dataDir, "paid-art-credits.json");

  function read() {
    let raw;
    try { raw = fs.readFileSync(file, "utf8"); }
    catch (error) {
      if (error.code === "ENOENT") return { version: 1, purchases: {}, charges: {}, grants: {} };
      throw error;
    }
    const data = JSON.parse(raw);
    if (data.version !== 1 || !data.purchases || !data.charges) throw new Error("invalid_art_credit_ledger");
    if (!Object.hasOwn(data, "grants")) data.grants = {};
    if (!data.grants || typeof data.grants !== "object" || Array.isArray(data.grants)) {
      throw new Error("invalid_art_credit_grants");
    }
    return data;
  }

  function totals(state, owner) {
    const count = { image: 0, video: 0 };
    if (!owner) return count;
    for (const payment of Object.values(state.purchases)) {
      if (payment.owner === owner && payment.status === "credited") count[payment.kind] += payment.quantity;
    }
    for (const grant of Object.values(state.grants)) {
      if (grant.owner !== owner) continue;
      count.image += grant.quantity;
      count.video += grant.videoQuantity || 0;
    }
    for (const charge of Object.values(state.charges)) {
      if (charge.owner === owner && !charge.returned) count[charge.kind]--;
    }
    return count;
  }

  function available(state, owner) {
    const count = totals(state, owner);
    return { image: Math.max(0, count.image), video: Math.max(0, count.video) };
  }

  function balance(owner) { return available(read(), owner); }

  function grantCredits({ owner, requestId, quantity, videoQuantity, actor }, imageLimit, videoLimit) {
    if (!owner || typeof requestId !== "string" || !UUID.test(requestId) ||
        !Number.isInteger(quantity) || quantity < 0 || quantity > imageLimit ||
        !Number.isInteger(videoQuantity) || videoQuantity < 0 || videoQuantity > videoLimit ||
        quantity + videoQuantity === 0 || !actor) {
      throw new ArtCreditError(400, "ART_CREDIT_INVALID_GRANT", "Informe a quantidade e o identificador da cortesia.");
    }
    const state = read();
    const before = available(state, owner);
    const id = requestId.toLowerCase();
    const previous = state.grants[id];
    if (previous && (previous.owner !== owner || previous.quantity !== quantity ||
        (previous.videoQuantity || 0) !== videoQuantity)) {
      throw new ArtCreditError(409, "ART_CREDIT_GRANT_CONFLICT", "Este identificador já foi usado em outra cortesia.");
    }
    if (!previous) {
      state.grants[id] = { owner, quantity, ...(videoQuantity ? { videoQuantity } : {}), actor, createdAt: new Date().toISOString() };
      writeJsonAtomic(file, state);
    }
    return { quantity, videoQuantity, replayed: Boolean(previous), before, after: available(state, owner) };
  }

  function grantImages(args) {
    const { quantity, replayed, before, after } = grantCredits({ ...args, videoQuantity: 0 }, 20, 0);
    return { quantity, replayed, before, after };
  }

  function grantOwnCredits(args) {
    return grantCredits(args, 100, 20);
  }

  function prepare(owner, packageId, requestId) {
    const pack = CATALOG.find(item => item.id === packageId);
    if (!owner || !pack || typeof requestId !== "string" || !UUID.test(requestId)) {
      throw new ArtCreditError(400, "ART_CREDIT_INVALID_PURCHASE", "Escolha um pacote para gerar o Pix.");
    }
    const state = read();
    const previous = Object.values(state.purchases).find(item => item.owner === owner && item.requestId === requestId);
    if (previous) {
      if (previous.packageId !== pack.id) {
        throw new ArtCreditError(409, "ART_CREDIT_PURCHASE_CONFLICT", "Selecione o pacote novamente.");
      }
      return previous;
    }
    const id = crypto.randomUUID();
    const purchase = { id, owner, requestId, packageId, kind: pack.kind, quantity: pack.quantity,
      cents: pack.cents, status: "pending", paymentId: "", createdAt: new Date().toISOString() };
    state.purchases[id] = purchase;
    writeJsonAtomic(file, state);
    return purchase;
  }

  function getPurchase(id) {
    return typeof id === "string" && UUID.test(id) ? read().purchases[id] || null : null;
  }

  function paymentKnown(paymentId) {
    return Object.values(read().purchases).some(purchase => purchase.paymentId === String(paymentId));
  }

  function applyPayment(payment) {
    const reference = String(payment?.external_reference || "");
    if (!reference.startsWith(REFERENCE_PREFIX)) return null;
    const id = reference.slice(REFERENCE_PREFIX.length);
    const state = read();
    const record = UUID.test(id) ? state.purchases[id] : null;
    const paymentId = String(payment.id || "");
    if (!record || !PAY_ID.test(paymentId) || (record.paymentId && record.paymentId !== paymentId) ||
        payment.currency_id !== "BRL" || payment.payment_method_id !== "pix" ||
        Math.round(Number(payment.transaction_amount) * 100) !== record.cents) {
      throw new ArtCreditError(409, "ART_CREDIT_PAYMENT_MISMATCH", "Não foi possível validar o pagamento do pacote.");
    }
    const previous = record.status;
    if (previous !== "reversed") {
      if (REVERSED.has(payment.status) || Number(payment.transaction_amount_refunded || 0) > 0) record.status = "reversed";
      else if (payment.status === "approved") record.status = "credited";
      else if (previous === "pending" && CLOSED.has(payment.status)) record.status = "closed";
    }
    if (previous !== record.status || record.paymentId !== paymentId) {
      record.paymentId = paymentId;
      writeJsonAtomic(file, state);
    }
    return record;
  }

  function charge({ owner, orderId, requestId, kind, payloadHash }) {
    if (!owner) return null;
    const state = read();
    const previous = Object.values(state.charges).find(item => item.owner === owner && item.requestId === requestId);
    if (previous) {
      if (previous.kind !== kind || previous.payloadHash !== payloadHash || previous.returned) {
        throw new ArtCreditError(409, "ART_CREDIT_ORDER_CONFLICT", "Confira o saldo e envie um novo pedido.");
      }
      return previous;
    }
    if (totals(state, owner)[kind] <= 0) return null;
    const debit = { owner, orderId, requestId, kind, payloadHash, returned: false };
    state.charges[orderId] = debit;
    writeJsonAtomic(file, state);
    return debit;
  }

  function returnCredit(owner, orderId) {
    const state = read();
    const charge = state.charges[orderId];
    if (!charge || charge.owner !== owner) return false;
    if (!charge.returned) {
      charge.returned = true;
      writeJsonAtomic(file, state);
    }
    return true;
  }

  function charged(owner, orderId) {
    const debit = read().charges[orderId];
    return Boolean(debit && debit.owner === owner && !debit.returned);
  }

  return { balance, grantImages, grantOwnCredits, prepare, getPurchase, paymentKnown, applyPayment, charge, returnCredit, charged };
}

module.exports = { CATALOG, UNIT_CENTS, REFERENCE_PREFIX, ArtCreditError, createArtCreditsStore };
