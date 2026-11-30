import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Stripe checkout rejects cross-origin requests before parsing JSON", async () => {
  const route = await readFile(new URL("../src/app/api/checkout/stripe/route.ts", import.meta.url), "utf8");
  const originGate = route.indexOf("isSameOriginPayPalCaptureRequest(request.headers.get(\"origin\"), request.url)");
  const parseBody = route.indexOf("body = await request.json()");
  assert.ok(originGate >= 0, "route must enforce same-origin");
  assert.ok(parseBody > originGate, "origin check must happen before JSON parsing");
  assert.ok(route.includes('status: 403'));
});

test("Stripe checkout marks provider failures and malformed sessions as failed orphan checkouts", async () => {
  const route = await readFile(new URL("../src/app/api/checkout/stripe/route.ts", import.meta.url), "utf8");
  assert.ok(route.includes("let createdCheckoutId: string | null = null"));
  assert.ok(route.includes("createdCheckoutId = checkout.id"));
  assert.ok(route.includes('where: { id: checkout.id, status: "PENDING", providerRef: null }'));
  assert.ok(route.includes('where: { id: createdCheckoutId, status: "PENDING", providerRef: null }'));
  assert.ok(route.includes('data: { status: "FAILED" }'));
  assert.ok(route.includes('parsedStripeCheckoutUrl.protocol === "https:"'));
  assert.ok(route.includes('parsedStripeCheckoutUrl.hostname === "checkout.stripe.com"'));
  assert.ok(route.includes("!stripeCheckoutUrlIsTrusted"));
});

test("Stripe checkout expires sessions that cannot be persisted and keeps webhook reconciliation if expiry fails", async () => {
  const route = await readFile(new URL("../src/app/api/checkout/stripe/route.ts", import.meta.url), "utf8");
  assert.ok(route.includes("createdStripeSessionId: string | null = null"));
  assert.ok(route.includes("{ idempotencyKey: checkout.id }"));
  assert.ok(route.includes("stripe.checkout.sessions.expire(createdStripeSessionId)"));
  assert.ok(route.includes("OR: [{ providerRef: null }, { providerRef: createdStripeSessionId }]"));
  assert.ok(route.includes("data: { providerRef: createdStripeSessionId }"));
  assert.ok(route.includes("sessionExpired = true"));
  assert.ok(route.includes("sessionExpired = false"));
});

test("Stripe webhook can safely bind a signed orphan session to its pending checkout", async () => {
  const route = await readFile(new URL("../src/app/api/webhook/stripe/route.ts", import.meta.url), "utf8");
  assert.ok(route.includes("session.metadata?.checkoutId !== checkout.id"));
  assert.ok(route.includes("checkout.status === \"PENDING\""));
  assert.ok(route.includes("checkout.providerRef === null"));
  assert.ok(route.includes("session.amount_total === checkout.amountCents"));
  assert.ok(route.includes("String(session.currency || \"\").toUpperCase() === checkout.currency.toUpperCase()"));
  assert.ok(route.includes('id: checkout.id,'));
  assert.ok(route.includes('provider: "STRIPE",'));
  assert.ok(route.includes('status: "PENDING",'));
  assert.ok(route.includes('providerRef: null,'));
  assert.ok(route.includes("data: { providerRef: session.id }"));
  assert.ok(route.includes("checkout = await prisma.checkout.findUnique"));
  assert.ok(route.includes("checkout.providerRef !== session.id"));
  assert.match(route, /where:\s*\{\s*id: checkout\.id,\s*provider: "STRIPE",\s*status: "PENDING",\s*providerRef: null,\s*\}/);
});
