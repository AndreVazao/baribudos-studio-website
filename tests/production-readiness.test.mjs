import assert from "node:assert/strict";
import test from "node:test";
import { evaluateProductionReadiness } from "../src/lib/production-readiness.mjs";

const completeEnv = {
  DATABASE_URL: "postgresql://db-user:long-placeholder-password@db.example.invalid:5432/store",
  DIRECT_URL: "postgresql://db-user:long-placeholder-password@db.example.invalid:5432/store",
  NEXT_PUBLIC_SITE_URL: "https://baribudos.com",
  STUDIO_PUBLISH_API_KEY: "studio-key-with-at-least-32-characters",
  ADMIN_PANEL_KEY: "admin-key-with-at-least-32-characters",
  STRIPE_SECRET_KEY: "sk_live_" + "s".repeat(32),
  STRIPE_WEBHOOK_SECRET: "whsec_" + "w".repeat(32),
  PAYPAL_CLIENT_ID: "paypal-client-id-production",
  PAYPAL_CLIENT_SECRET: "paypal-secret-with-at-least-32-characters",
  PAYPAL_WEBHOOK_ID: "paypal-webhook-id-production",
  PAYPAL_MODE: "live",
  LIBRARY_TOKEN_SECRET: "library-secret-with-at-least-32-characters",
  AUTH_COOKIE_NAME: "baribudos_session",
  AUTH_JWT_SECRET: "auth-secret-with-at-least-32-characters",
};

test("reports every missing production variable by name without exposing values", () => {
  const result = evaluateProductionReadiness({}, { storageAdapterAvailable: true });
  assert.equal(result.ready, false);
  const names = result.issues.flatMap((issue) => issue.missing);
  for (const key of [
    "DATABASE_URL", "DIRECT_URL", "NEXT_PUBLIC_SITE_URL",
    "STRIPE_WEBHOOK_SECRET", "PAYPAL_WEBHOOK_ID", "AUTH_JWT_SECRET",
  ]) assert.ok(names.includes(key), key);
  assert.equal(JSON.stringify(result).includes(completeEnv.AUTH_JWT_SECRET), false);
});

test("valid provider settings remain blocked until a durable storage adapter is implemented", () => {
  const result = evaluateProductionReadiness(completeEnv);
  assert.equal(result.ready, false);
  assert.deepEqual(result.issues, [{
    code: "durable_storage_adapter_not_implemented",
    missing: ["StudioAssetStorage implementation and runtime registration"],
  }]);
});

test("complete configuration plus a registered durable adapter passes", () => {
  const result = evaluateProductionReadiness(completeEnv, { storageAdapterAvailable: true });
  assert.equal(result.ready, true);
  assert.deepEqual(result.issues, []);
});

test("rejects placeholder secrets and reports only variable names", () => {
  const env = { ...completeEnv, PAYPAL_WEBHOOK_ID: "replace_with_paypal_webhook_id" };
  const result = evaluateProductionReadiness(env, { storageAdapterAvailable: true });
  assert.equal(result.ready, false);
  assert.ok(result.issues.some((issue) => issue.missing.includes("PAYPAL_WEBHOOK_ID")));
  assert.equal(JSON.stringify(result).includes("replace_with"), false);
});

test("rejects non-HTTPS domain and non-live payment configuration", () => {
  const env = {
    ...completeEnv,
    NEXT_PUBLIC_SITE_URL: "http://baribudos.com",
    STRIPE_SECRET_KEY: "sk_test_" + "x".repeat(32),
    PAYPAL_MODE: "sandbox",
  };
  const result = evaluateProductionReadiness(env, { storageAdapterAvailable: true });
  const codes = result.issues.map((issue) => issue.code);
  assert.ok(codes.includes("public_domain_must_be_https"));
  assert.ok(codes.includes("stripe_live_secret_required"));
  assert.ok(codes.includes("paypal_live_mode_required"));
});

test("rejects short secrets and malformed database URLs", () => {
  const env = {
    ...completeEnv,
    DATABASE_URL: "mysql://not-postgres",
    AUTH_JWT_SECRET: "short",
  };
  const result = evaluateProductionReadiness(env, { storageAdapterAvailable: true });
  const codes = result.issues.map((issue) => issue.code);
  assert.ok(codes.includes("database_url_must_use_postgresql"));
  assert.ok(codes.includes("secret_too_short"));
});
