import test from "node:test";
import assert from "node:assert/strict";
import { recoverStripeProviderRefIfOrphan } from "../src/lib/stripe-orphan-session-recovery.mjs";

const checkout = (overrides = {}) => ({
  id: "checkout_123",
  provider: "STRIPE",
  status: "PENDING",
  providerRef: null,
  amountCents: 4590,
  currency: "EUR",
  ...overrides,
});
const session = (overrides = {}) => ({
  id: "cs_test_123",
  mode: "payment",
  metadata: { checkoutId: "checkout_123" },
  amount_total: 4590,
  currency: "eur",
  ...overrides,
});
const mockPersistence = (ref = "cs_test_123") => {
  const calls = [];
  return {
    calls,
    updateMany: async (args) => { calls.push(args); },
    findCheckout: async (id) => ({ ...checkout(), id, providerRef: ref }),
  };
};

test("binds a signed-session candidate only when checkout is pending and untouched", async () => {
  const persistence = mockPersistence();
  const recovered = await recoverStripeProviderRefIfOrphan({
    checkout: checkout(), session: session(), ...persistence,
  });
  assert.equal(recovered.providerRef, "cs_test_123");
  assert.equal(persistence.calls.length, 1);
  assert.deepEqual(persistence.calls[0].where, {
    id: "checkout_123", provider: "STRIPE", status: "PENDING", providerRef: null,
  });
  assert.deepEqual(persistence.calls[0].data, { providerRef: "cs_test_123" });
});

test("rejects amount or currency mismatch without touching persistence", async () => {
  for (const candidate of [
    session({ amount_total: 4591 }),
    session({ currency: "usd" }),
  ]) {
    const persistence = mockPersistence();
    const result = await recoverStripeProviderRefIfOrphan({
      checkout: checkout(), session: candidate, ...persistence,
    });
    assert.equal(result, null);
    assert.equal(persistence.calls.length, 0);
  }
});

test("rejects failed, paid, foreign provider, non-payment, and metadata-mismatched checkouts", async () => {
  const cases = [
    checkout({ status: "FAILED" }),
    checkout({ status: "PAID" }),
    checkout({ provider: "PAYPAL" }),
    checkout({ providerRef: "cs_other" }),
  ];
  for (const candidateCheckout of cases) {
    const persistence = mockPersistence();
    const result = await recoverStripeProviderRefIfOrphan({
      checkout: candidateCheckout, session: session(), ...persistence,
    });
    assert.equal(result, null);
    assert.equal(persistence.calls.length, 0);
  }
  for (const candidateSession of [
    session({ mode: "subscription" }),
    session({ metadata: { checkoutId: "checkout_other" } }),
  ]) {
    const persistence = mockPersistence();
    const result = await recoverStripeProviderRefIfOrphan({
      checkout: checkout(), session: candidateSession, ...persistence,
    });
    assert.equal(result, null);
    assert.equal(persistence.calls.length, 0);
  }
});

test("rejects concurrent binding when refetch reveals another session or no binding", async () => {
  for (const providerRef of ["cs_other", null]) {
    const persistence = mockPersistence(providerRef);
    const result = await recoverStripeProviderRefIfOrphan({
      checkout: checkout(), session: session(), ...persistence,
    });
    assert.equal(result, null);
    assert.equal(persistence.calls.length, 1);
  }
});

test("is idempotent when checkout already points to the same session", async () => {
  const persistence = mockPersistence();
  const result = await recoverStripeProviderRefIfOrphan({
    checkout: checkout({ providerRef: "cs_test_123" }),
    session: session(),
    ...persistence,
  });
  assert.equal(result.providerRef, "cs_test_123");
  assert.equal(persistence.calls.length, 0);
});
