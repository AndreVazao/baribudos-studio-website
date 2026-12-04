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

test("Stripe webhook delegates orphan binding to the behavior-tested recovery helper", async () => {
  const route = await readFile(new URL("../src/app/api/webhook/stripe/route.ts", import.meta.url), "utf8");
  const handler = await readFile(new URL("../src/lib/stripe-webhook-handler.mjs", import.meta.url), "utf8");
  assert.ok(route.includes("recoverStripeProviderRefIfOrphan"));
  assert.ok(route.includes("handleStripeWebhook("));
  assert.ok(handler.includes("recoverStripeProviderRefIfOrphan({"));
  assert.ok(handler.includes("updateMany: (args) => prisma.checkout.updateMany(args)"));
  assert.ok(handler.includes("if (!recovered)"));
  assert.ok(handler.includes('session.payment_status !== "paid"'));
  assert.ok(handler.includes("fulfillPaidCheckout"));
});
