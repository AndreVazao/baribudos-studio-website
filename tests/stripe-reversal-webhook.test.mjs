import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import Stripe from "stripe";
import { handleStripeWebhook } from "../src/lib/stripe-webhook-handler.mjs";

const webhookSecret = "whsec_local_test_only";

function harness({ type = "charge.refunded", valid = true, result = { ok: true, duplicate: false } } = {}) {
  const calls = { reversal: [], retrieve: [] };
  const event = {
    id: "evt_test_reversal_1",
    type,
    data: { object: { id: "ch_test_1", payment_intent: "pi_test_1", amount: 1299, amount_refunded: 1299 } },
  };
  const body = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000);
  const digest = createHmac("sha256", webhookSecret).update(`${timestamp}.${body}`).digest("hex");
  const signature = valid ? `t=${timestamp},v1=${digest}` : `t=${timestamp},v1=invalid`;
  const stripe = new Stripe("sk_test_local_only_not_a_real_credential");
  const args = {
    request: { text: async () => body, headers: { get: () => signature } },
    getStripe: () => ({
      webhooks: {
        constructEvent: (payload, receivedSignature, secret) =>
          stripe.webhooks.constructEvent(payload, receivedSignature, secret),
      },
      paymentIntents: { retrieve: async (id) => {
        calls.retrieve.push(id);
        return { id, metadata: { checkoutId: "checkout_local_test" } };
      } },
    }),
    prisma: {},
    webhookSecret,
    paymentErrorPayload: (code) => ({ error: code }),
    recoverStripeProviderRefIfOrphan: async () => null,
    isValidStripePaidSession: () => false,
    fulfillPaidCheckout: async () => ({ ok: false }),
    processStripeReversal: async (payload) => { calls.reversal.push(payload); return result; },
    json: (responseBody, init = {}) => ({ body: responseBody, status: init.status || 200 }),
  };
  return { args, calls, event };
}

test("invalid Stripe signature is rejected before resolving or mutating payment state", async () => {
  const h = harness({ valid: false });
  const response = await handleStripeWebhook(h.args);
  assert.equal(response.status, 400);
  assert.deepEqual(h.calls.retrieve, []);
  assert.deepEqual(h.calls.reversal, []);
});

test("locally signed Stripe refund resolves checkout through PaymentIntent metadata", async () => {
  const h = harness();
  const response = await handleStripeWebhook(h.args);
  assert.deepEqual(response.body, { ok: true, duplicate: false });
  assert.deepEqual(h.calls.retrieve, ["pi_test_1"]);
  assert.deepEqual(h.calls.reversal, [{
    eventId: "evt_test_reversal_1",
    eventType: "charge.refunded",
    checkoutId: "checkout_local_test",
    kind: "REFUNDED",
  }]);
});

test("locally signed dispute creates a hard revocation and duplicate delivery is reported", async () => {
  const h = harness({ type: "charge.dispute.created", result: { ok: true, duplicate: true } });
  const response = await handleStripeWebhook(h.args);
  assert.deepEqual(response.body, { ok: true, duplicate: true });
  assert.equal(h.calls.reversal[0].kind, "REVOKED");
});

test("refund event without a confirmed refunded amount is rejected", async () => {
  const h = harness();
  h.event.data.object.amount_refunded = 0;
  const timestamp = Math.floor(Date.now() / 1000);
  const body = JSON.stringify(h.event);
  const digest = createHmac("sha256", webhookSecret).update(`${timestamp}.${body}`).digest("hex");
  h.args.request.text = async () => body;
  h.args.request.headers.get = () => `t=${timestamp},v1=${digest}`;
  const response = await handleStripeWebhook(h.args);
  assert.equal(response.status, 409);
  assert.deepEqual(h.calls.reversal, []);
});
