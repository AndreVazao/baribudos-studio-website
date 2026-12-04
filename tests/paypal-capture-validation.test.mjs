import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/payment-fulfillment.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const moduleUrl = `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`;
const { isValidPayPalCapture } = await import(moduleUrl);

const expected = {
  orderId: "PAYPAL-ORDER-42",
  checkoutId: "checkout-42",
  amountCents: 2590,
  currency: "EUR",
};

function makeCapture(captures, overrides = {}) {
  return {
    id: expected.orderId,
    status: "COMPLETED",
    purchase_units: [{
      custom_id: expected.checkoutId,
      payments: { captures },
    }],
    ...overrides,
  };
}

function completed(value, currency_code = "EUR") {
  return { status: "COMPLETED", amount: { currency_code, value } };
}

test("accepts one exact completed capture", () => {
  assert.equal(isValidPayPalCapture(makeCapture([completed("25.90")]), expected), true);
});

test("accepts multiple partial captures only when their aggregate equals the checkout", () => {
  assert.equal(isValidPayPalCapture(makeCapture([
    completed("10.00"),
    completed("15.90"),
  ]), expected), true);
});

test("rejects an exact capture when another completed capture overcharges the checkout", () => {
  assert.equal(isValidPayPalCapture(makeCapture([
    completed("25.90"),
    completed("0.01"),
  ]), expected), false);
});

test("rejects partial captures whose aggregate is below the checkout", () => {
  assert.equal(isValidPayPalCapture(makeCapture([
    completed("10.00"),
    completed("15.89"),
  ]), expected), false);
});

test("rejects duplicate purchase units bound to the same checkout", () => {
  const capture = makeCapture([completed("25.90")]);
  capture.purchase_units.push({
    custom_id: expected.checkoutId,
    payments: { captures: [completed("25.90")] },
  });
  assert.equal(isValidPayPalCapture(capture, expected), false);
});

test("rejects missing, pending, or malformed captures", () => {
  assert.equal(isValidPayPalCapture(makeCapture([]), expected), false);
  assert.equal(isValidPayPalCapture(makeCapture([
    { status: "PENDING", amount: { currency_code: "EUR", value: "25.90" } },
  ]), expected), false);
  assert.equal(isValidPayPalCapture(makeCapture([
    completed("25.901"),
  ]), expected), false);
  assert.equal(isValidPayPalCapture(makeCapture([
    completed("2e1"),
  ]), expected), false);
});

test("rejects currency, order, and checkout mismatches", () => {
  assert.equal(isValidPayPalCapture(makeCapture([completed("25.90", "USD")]), expected), false);
  assert.equal(isValidPayPalCapture(makeCapture([completed("25.90")], { id: "OTHER" }), expected), false);
  assert.equal(isValidPayPalCapture(makeCapture([completed("25.90")], {
    purchase_units: [{ custom_id: "other-checkout", payments: { captures: [completed("25.90")] } }],
  }), expected), false);
});

test("rejects invalid expected amounts and currency identifiers", () => {
  assert.equal(isValidPayPalCapture(makeCapture([completed("25.90")]), {
    ...expected, amountCents: 0,
  }), false);
  assert.equal(isValidPayPalCapture(makeCapture([completed("25.90")]), {
    ...expected, amountCents: Number.MAX_SAFE_INTEGER + 1,
  }), false);
  assert.equal(isValidPayPalCapture(makeCapture([completed("25.90")]), {
    ...expected, currency: "EURO",
  }), false);
});
