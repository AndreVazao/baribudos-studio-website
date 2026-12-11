import test from "node:test";
import assert from "node:assert/strict";
import { handleStripeWebhook } from "../src/lib/stripe-webhook-handler.mjs";

const validSession = (overrides = {}) => ({
  id: "cs_test_123",
  mode: "payment",
  payment_status: "paid",
  amount_total: 4590,
  currency: "eur",
  metadata: { checkoutId: "checkout_123" },
  ...overrides,
});
const validCheckout = (overrides = {}) => ({
  id: "checkout_123",
  provider: "STRIPE",
  status: "PENDING",
  providerRef: "cs_test_123",
  amountCents: 4590,
  currency: "EUR",
  items: [{ productId: "product_1" }],
  ...overrides,
});
const event = (type = "checkout.session.completed", session = validSession()) => ({
  id: "evt_test_123",
  type,
  data: { object: session },
});
const response = (body, init = {}) => ({ body, status: init.status || 200 });

function harness({
  currentCheckout = validCheckout(),
  stripeEvent = event(),
  signatureValid = true,
  signature = "t=1,v1=valid",
  validPaidSession = true,
  recoveredCheckout = null,
  fulfillment = { ok: true, alreadyPaid: false },
} = {}) {
  const calls = { checkoutFind: [], checkoutUpdate: [], transaction: 0, fulfillment: 0, recovery: 0 };
  const state = { checkout: currentCheckout };
  const prisma = {
    checkout: {
      findUnique: async (args) => {
        calls.checkoutFind.push(args);
        return state.checkout;
      },
      updateMany: async (args) => {
        calls.checkoutUpdate.push(args);
        return { count: 1 };
      },
    },
    $transaction: async (callback) => {
      calls.transaction += 1;
      return callback({ marker: "transaction-client" });
    },
  };
  const args = {
    request: {
      text: async () => "signed-raw-body",
      headers: { get: (name) => name === "stripe-signature" ? signature : null },
    },
    getStripe: () => ({
      webhooks: {
        constructEvent: (body, receivedSignature, secret) => {
          assert.equal(body, "signed-raw-body");
          assert.equal(receivedSignature, signature);
          assert.equal(secret, "whsec_test");
          if (!signatureValid) throw new Error("invalid signature");
          return stripeEvent;
        },
      },
    }),
    prisma,
    webhookSecret: "whsec_test",
    paymentErrorPayload: (code) => ({ error: code }),
    recoverStripeProviderRefIfOrphan: async () => {
      calls.recovery += 1;
      return recoveredCheckout;
    },
    isValidStripePaidSession: () => validPaidSession,
    fulfillPaidCheckout: async (tx, payload) => {
      calls.fulfillment += 1;
      assert.equal(tx.marker, "transaction-client");
      assert.deepEqual(payload, {
        checkoutId: "checkout_123",
        provider: "STRIPE",
        providerRef: "cs_test_123",
      });
      return fulfillment;
    },
    json: response,
  };
  return { args, calls, state };
}

test("rejects missing and invalid Stripe signatures before touching checkout state", async () => {
  const missing = harness({ signature: null });
  const missingResponse = await handleStripeWebhook({ ...missing.args, request: {
    ...missing.args.request, headers: { get: () => null },
  } });
  assert.equal(missingResponse.status, 400);
  assert.deepEqual(missing.calls.checkoutFind, []);

  const invalid = harness({ signatureValid: false });
  const invalidResponse = await handleStripeWebhook(invalid.args);
  assert.equal(invalidResponse.status, 400);
  assert.deepEqual(invalid.calls.checkoutFind, []);
});

test("rejects missing webhook configuration before parsing the event", async () => {
  const h = harness();
  const result = await handleStripeWebhook({ ...h.args, webhookSecret: "" });
  assert.equal(result.status, 500);
  assert.equal(h.calls.checkoutFind.length, 0);
});

test("ignores unrelated signed events without querying checkout", async () => {
  const h = harness({ stripeEvent: event("payment_intent.succeeded") });
  const result = await handleStripeWebhook(h.args);
  assert.deepEqual(result.body, { ok: true });
  assert.equal(h.calls.checkoutFind.length, 0);
});

test("rejects missing metadata, missing checkout, wrong provider and wrong session mode", async () => {
  const noMetadata = harness({ stripeEvent: event("checkout.session.completed", validSession({ metadata: {} })) });
  assert.equal((await handleStripeWebhook(noMetadata.args)).status, 400);

  const missingCheckout = harness({ currentCheckout: null });
  assert.equal((await handleStripeWebhook(missingCheckout.args)).status, 404);

  const wrongProvider = harness({ currentCheckout: validCheckout({ provider: "PAYPAL" }) });
  assert.equal((await handleStripeWebhook(wrongProvider.args)).status, 409);

  const wrongMode = harness({ stripeEvent: event("checkout.session.completed", validSession({ mode: "subscription" })) });
  assert.equal((await handleStripeWebhook(wrongMode.args)).status, 409);
});

test("does not fulfill completed sessions while payment is still pending", async () => {
  const h = harness({ stripeEvent: event("checkout.session.completed", validSession({ payment_status: "unpaid" })) });
  const result = await handleStripeWebhook(h.args);
  assert.deepEqual(result.body, { ok: true, pending: true });
  assert.equal(h.calls.transaction, 0);
  assert.equal(h.calls.fulfillment, 0);
});

test("rejects amount/currency validation failures without opening a fulfillment transaction", async () => {
  const h = harness({ validPaidSession: false });
  const result = await handleStripeWebhook(h.args);
  assert.equal(result.status, 409);
  assert.equal(h.calls.transaction, 0);
  assert.equal(h.calls.fulfillment, 0);
});

test("runs fulfillment inside a Prisma transaction for a valid paid session", async () => {
  const h = harness();
  const result = await handleStripeWebhook(h.args);
  assert.deepEqual(result.body, { ok: true });
  assert.equal(h.calls.transaction, 1);
  assert.equal(h.calls.fulfillment, 1);
});

test("returns conflict when transactional fulfillment rejects the checkout", async () => {
  const h = harness({ fulfillment: { ok: false, reason: "checkout_not_payable" } });
  const result = await handleStripeWebhook(h.args);
  assert.equal(result.status, 409);
  assert.deepEqual(result.body, { error: "checkout_not_payable" });
});

test("requires orphan recovery when providerRef differs and rejects a losing race", async () => {
  const h = harness({
    currentCheckout: validCheckout({ providerRef: null }),
    recoveredCheckout: null,
  });
  const result = await handleStripeWebhook(h.args);
  assert.equal(result.status, 409);
  assert.equal(h.calls.recovery, 1);
  assert.equal(h.calls.transaction, 0);
});

test("recovers an orphan session before fulfilling and accepts idempotent fulfillment", async () => {
  const h = harness({
    currentCheckout: validCheckout({ providerRef: null }),
    recoveredCheckout: validCheckout(),
    fulfillment: { ok: true, alreadyPaid: true },
  });
  const result = await handleStripeWebhook(h.args);
  assert.deepEqual(result.body, { ok: true });
  assert.equal(h.calls.recovery, 1);
  assert.equal(h.calls.transaction, 1);
});

test("marks pending checkout failed for async payment failure without fulfillment", async () => {
  const h = harness({ stripeEvent: event("checkout.session.async_payment_failed") });
  const result = await handleStripeWebhook(h.args);
  assert.deepEqual(result.body, { ok: true });
  assert.deepEqual(h.calls.checkoutUpdate[0], {
    where: { id: "checkout_123", status: "PENDING" },
    data: { status: "FAILED" },
  });
  assert.equal(h.calls.transaction, 0);
});
