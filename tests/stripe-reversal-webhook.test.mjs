import assert from "node:assert/strict";
import test from "node:test";
import { handleStripeWebhook } from "../src/lib/stripe-webhook-handler.mjs";

function harness({ type = "charge.refunded", valid = true, result = { ok: true, duplicate: false } } = {}) {
  const calls = { checkout: [], reversal: [], retrieve: [] };
  const event = {
    id: "evt_test_reversal_1",
    type,
    data: { object: { id: "ch_test_1", payment_intent: "pi_test_1", amount: 1299, amount_refunded: 1299 } },
  };
  const args = {
    request: { text: async () => "signed-body", headers: { get: () => "t=1,v1=test" } },
    getStripe: () => ({
      webhooks: { constructEvent: (body, signature, secret) => {
        assert.equal(body, "signed-body");
        assert.equal(signature, "t=1,v1=test");
        assert.equal(secret, "whsec_local_test");
        if (!valid) throw new Error("bad signature");
        return event;
      } },
      paymentIntents: { retrieve: async (id) => {
        calls.retrieve.push(id);
        return { id, metadata: { checkoutId: "checkout_local_test" } };
      } },
    }),
    prisma: {},
    webhookSecret: "whsec_local_test",
    paymentErrorPayload: (code) => ({ error: code }),
    recoverStripeProviderRefIfOrphan: async () => null,
    isValidStripePaidSession: () => false,
    fulfillPaidCheckout: async () => ({ ok: false }),
    processStripeReversal: async (payload) => { calls.reversal.push(payload); return result; },
    json: (body, init = {}) => ({ body, status: init.status || 200 }),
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

test("signed refund resolves checkout through PaymentIntent metadata and revokes idempotently", async () => {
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

test("signed dispute creates a hard revocation and duplicate delivery is reported", async () => {
  const h = harness({ type: "charge.dispute.created", result: { ok: true, duplicate: true } });
  const response = await handleStripeWebhook(h.args);
  assert.deepEqual(response.body, { ok: true, duplicate: true });
  assert.equal(h.calls.reversal[0].kind, "REVOKED");
});

test("refund event without a confirmed refunded amount is rejected", async () => {
  const h = harness();
  h.event.data.object.amount_refunded = 0;
  const response = await handleStripeWebhook(h.args);
  assert.equal(response.status, 409);
  assert.deepEqual(h.calls.reversal, []);
});
