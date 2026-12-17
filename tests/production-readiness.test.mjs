import assert from "node:assert/strict";
import test from "node:test";
import { evaluateProductionReadiness } from "../src/lib/production-readiness.mjs";

const completeEnv = {
  DATABASE_URL: "postgresql://db-user:long-dummy-password@db.invalid.test:5432/store",
  DIRECT_URL: "postgresql://db-user:long-dummy-password@db.invalid.test:5432/store",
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
  STUDIO_ASSET_S3_ENDPOINT: "https://objects.invalid.test",
  STUDIO_ASSET_S3_BUCKET: "private-assets",
  STUDIO_ASSET_S3_REGION: "test-region-1",
  STUDIO_ASSET_S3_ACCESS_KEY_ID: "test-access-key-not-real",
  STUDIO_ASSET_S3_SECRET_ACCESS_KEY: "test-secret-key-not-real",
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
    code: "s3_compatible_storage_provider_verification_required",
    missing: [],
  }]);
});

test("complete syntactic configuration remains blocked pending provider verification", () => {
  const result = evaluateProductionReadiness(completeEnv, { storageAdapterAvailable: true });
  assert.equal(result.ready, false);
  assert.deepEqual(result.issues, [{
    code: "s3_compatible_storage_provider_verification_required",
    missing: [],
  }]);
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
    STRIPE_SECRET_KEY: "sk_test_" + "t".repeat(32),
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

test("rejects the literal PostgreSQL template in both database URL fields", () => {
  const template = "postgresql://USER:PASSWORD@HOST:5432/baribudos";
  const result = evaluateProductionReadiness({
    ...completeEnv,
    DATABASE_URL: template,
    DIRECT_URL: template,
  }, { storageAdapterAvailable: true });

  assert.equal(result.ready, false);
  assert.deepEqual(result.issues, [
    {
      code: "hosting_environment_variables_missing_or_placeholder",
      missing: ["DATABASE_URL", "DIRECT_URL"],
    },
    {
      code: "s3_compatible_storage_provider_verification_required",
      missing: [],
    },
  ]);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes("USER"), false);
  assert.equal(serialized.includes("PASSWORD"), false);
  assert.equal(serialized.includes("HOST"), false);
});

test("rejects template markers in either database URL independently", () => {
  for (const [key, value] of [
    ["DATABASE_URL", "postgresql://USER:real-looking-password@db.example.test:5432/store"],
    ["DIRECT_URL", "postgresql://real-looking-user:PASSWORD@db.example.test:5432/store"],
    ["DATABASE_URL", "postgresql://real-looking-user:real-looking-password@HOST:5432/store"],
  ]) {
    const result = evaluateProductionReadiness({
      ...completeEnv,
      [key]: value,
    }, { storageAdapterAvailable: true });
    assert.ok(
      result.issues.some((issue) => issue.missing.includes(key)),
      key,
    );
  }
});

test("requires complete S3-compatible storage configuration without exposing values", () => {
  const result = evaluateProductionReadiness(completeEnv, {
    storageAdapterAvailable: true,
  });
  assert.equal(result.ready, false);
  assert.ok(result.issues.some((issue) =>
    issue.code === "s3_compatible_storage_provider_verification_required"));
  assert.equal(JSON.stringify(result).includes(completeEnv.STUDIO_ASSET_S3_SECRET_ACCESS_KEY), false);
});

test("reports missing S3 settings and rejects insecure storage endpoints", () => {
  const placeholders = evaluateProductionReadiness({
    ...completeEnv,
    STUDIO_ASSET_S3_ENDPOINT: "https://replace-with-endpoint.example",
    STUDIO_ASSET_S3_BUCKET: "replace-with-private-bucket",
  });
  assert.ok(placeholders.issues.some((issue) =>
    issue.code === "s3_compatible_storage_configuration_missing"
    && issue.missing.includes("STUDIO_ASSET_S3_ENDPOINT")
    && issue.missing.includes("STUDIO_ASSET_S3_BUCKET")));

  const missing = evaluateProductionReadiness({
    ...completeEnv,
    STUDIO_ASSET_S3_SECRET_ACCESS_KEY: undefined,
  });
  assert.ok(missing.issues.some((issue) =>
    issue.code === "s3_compatible_storage_configuration_missing"
    && issue.missing.includes("STUDIO_ASSET_S3_SECRET_ACCESS_KEY")));

  const insecure = evaluateProductionReadiness({
    ...completeEnv,
    STUDIO_ASSET_S3_ENDPOINT: "http://objects.invalid.test",
  });
  assert.ok(insecure.issues.some((issue) =>
    issue.code === "s3_compatible_storage_endpoint_invalid"));
  assert.ok(insecure.issues.some((issue) =>
    issue.code === "s3_compatible_storage_provider_verification_required"));
});
