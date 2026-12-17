import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { handlePayPalWebhook } from "../src/lib/paypal-webhook-handler.mjs";

const localSigningKey = "paypal-webhook-local-fixture-key";

function signedEvent(eventType = "PAYMENT.CAPTURE.REFUNDED", signatureValid = true) {
  const event = {
    id: "WH-LOCAL-EVENT-001",
    event_type: eventType,
    resource: eventType === "CUSTOMER.DISPUTE.CREATED"
      ? { disputed_transactions: [{ seller_transaction_id: "CAPTURE-LOCAL-001" }] }
      : { id: "REFUND-LOCAL-001", supplementary_data: { related_ids: { capture_id: "CAPTURE-LOCAL-001" } }, amount: { value: "12.99", currency_code: "EUR" } },
  };
  const rawBody = JSON.stringify(event);
  const digest = createHmac("sha256", localSigningKey).update(rawBody).digest("hex");
  const headers = {
    "paypal-transmission-id": "LOCAL-TRANSMISSION-001",
    "paypal-transmission-time": "2026-12-17T10:00:00Z",
    "paypal-cert-url": "https://localhost.invalid/cert",
    "paypal-auth-algo": "HMAC-SHA256",
    "paypal-transmission-sig": signatureValid ? digest : "bad-signature",
  };
  const calls = { verify: 0, capture: [], order: [], checkout: [], reversal: [] };
  const args = {
    request: {
      text: async () => rawBody,
      headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    },
    webhookId: "LOCAL-WEBHOOK-ID",
    verifySignature: async ({ headers: received, webhookId, rawBody: body }) => {
      calls.verify += 1;
      assert.equal(webhookId, "LOCAL-WEBHOOK-ID");
      const expected = createHmac("sha256", localSigningKey).update(body).digest("hex");
      return received.transmissionId === "LOCAL-TRANSMISSION-001"
        && received.transmissionSig === expected;
    },
    getPayPalCapture: async (id) => {
      calls.capture.push(id);
      return { id, supplementary_data: { related_ids: { order_id: "ORDER-LOCAL-001" } } };
    },
    getPayPalOrder: async (id) => {
      calls.order.push(id);
      return { id, purchase_units: [{ custom_id: "checkout-local-001" }] };
    },
    findCheckoutById: async (id) => {
      calls.checkout.push(id);
      return { id, provider: "PAYPAL", providerRef: "ORDER-LOCAL-001" };
    },
    processPayPalReversal: async (input) => {
      calls.reversal.push(input);
      return { ok: true, duplicate: false };
    },
    json: (body, init = {}) => ({ body, status: init.status || 200 }),
  };
  return { args, calls };
}

test("bad local signature is rejected before capture, order, checkout or reversal lookups", async () => {
  const h = signedEvent("PAYMENT.CAPTURE.REFUNDED", false);
  const response = await handlePayPalWebhook(h.args);
  assert.equal(response.status, 400);
  assert.deepEqual(h.calls.capture, []);
  assert.deepEqual(h.calls.order, []);
  assert.deepEqual(h.calls.checkout, []);
  assert.deepEqual(h.calls.reversal, []);
});

test("locally signed PayPal refund resolves exact checkout and revokes access", async () => {
  const h = signedEvent();
  const response = await handlePayPalWebhook(h.args);
  assert.deepEqual(response.body, { ok: true, duplicate: false });
  assert.deepEqual(h.calls.capture, ["CAPTURE-LOCAL-001"]);
  assert.deepEqual(h.calls.order, ["ORDER-LOCAL-001"]);
  assert.deepEqual(h.calls.checkout, ["checkout-local-001"]);
  assert.deepEqual(h.calls.reversal, [{
    eventId: "WH-LOCAL-EVENT-001",
    eventType: "PAYMENT.CAPTURE.REFUNDED",
    checkoutId: "checkout-local-001",
    kind: "REFUNDED",
  }]);
});

test("locally signed dispute creates a hard revocation", async () => {
  const h = signedEvent("CUSTOMER.DISPUTE.CREATED");
  const response = await handlePayPalWebhook(h.args);
  assert.equal(response.status, 200);
  assert.equal(h.calls.reversal[0].kind, "REVOKED");
});

test("ambiguous dispute capture references fail closed", async () => {
  const h = signedEvent("CUSTOMER.DISPUTE.CREATED");
  const body = JSON.parse(await h.args.request.text());
  body.resource.disputed_transactions.push({ seller_transaction_id: "CAPTURE-LOCAL-002" });
  const rawBody = JSON.stringify(body);
  const digest = createHmac("sha256", localSigningKey).update(rawBody).digest("hex");
  h.args.request.text = async () => rawBody;
  const originalGet = h.args.request.headers.get;
  h.args.request.headers.get = (name) =>
    name.toLowerCase() === "paypal-transmission-sig" ? digest : originalGet(name);
  const response = await handlePayPalWebhook(h.args);
  assert.equal(response.status, 409);
  assert.deepEqual(h.calls.reversal, []);
});
