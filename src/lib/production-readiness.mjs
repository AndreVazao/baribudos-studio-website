export const DURABLE_STORAGE_ADAPTER_IMPLEMENTED = true;

const REQUIRED_ENV = [
  "DATABASE_URL",
  "DIRECT_URL",
  "NEXT_PUBLIC_SITE_URL",
  "STUDIO_PUBLISH_API_KEY",
  "ADMIN_PANEL_KEY",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "PAYPAL_CLIENT_ID",
  "PAYPAL_CLIENT_SECRET",
  "PAYPAL_WEBHOOK_ID",
  "PAYPAL_MODE",
  "LIBRARY_TOKEN_SECRET",
  "AUTH_COOKIE_NAME",
  "AUTH_JWT_SECRET",
];

const DATABASE_ENV = ["DATABASE_URL", "DIRECT_URL"];

const SECRET_ENV = [
  "STUDIO_PUBLISH_API_KEY",
  "ADMIN_PANEL_KEY",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "PAYPAL_CLIENT_SECRET",
  "LIBRARY_TOKEN_SECRET",
  "AUTH_JWT_SECRET",
];

function isPlaceholder(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return !normalized
    || /(?:replace[-_]with|trocar|placeholder|example|changeme|your[_ -]?|^x{3,}$|^<.*>$)/i.test(normalized);
}

function isDatabaseUrlPlaceholder(value) {
  const raw = String(value || "").trim();
  if (!raw) return true;

  try {
    const parsed = new URL(raw);
    return parsed.username.toLowerCase() === "user"
      || parsed.password.toLowerCase() === "password"
      || parsed.hostname.toLowerCase() === "host";
  } catch {
    return false;
  }
}

function add(issues, code, missing = []) {
  issues.push({ code, missing });
}

export function evaluateProductionReadiness(env = process.env, options = {}) {
  const issues = [];
  const missing = REQUIRED_ENV.filter((key) => (
    isPlaceholder(env[key])
    || (DATABASE_ENV.includes(key) && isDatabaseUrlPlaceholder(env[key]))
  ));
  if (missing.length) add(issues, "hosting_environment_variables_missing_or_placeholder", missing);

  for (const key of SECRET_ENV) {
    const value = String(env[key] || "").trim();
    if (value && !isPlaceholder(value) && value.length < 24) {
      add(issues, "secret_too_short", [key]);
    }
  }

  for (const key of DATABASE_ENV) {
    const value = String(env[key] || "").trim();
    if (value && !isPlaceholder(value) && !/^postgres(?:ql)?:\/\//i.test(value)) {
      add(issues, "database_url_must_use_postgresql", [key]);
    }
  }

  const siteUrl = String(env.NEXT_PUBLIC_SITE_URL || "").trim();
  if (siteUrl && !isPlaceholder(siteUrl)) {
    try {
      const parsed = new URL(siteUrl);
      if (parsed.protocol !== "https:" || !parsed.hostname || parsed.hostname === "localhost") {
        add(issues, "public_domain_must_be_https", ["NEXT_PUBLIC_SITE_URL"]);
      }
    } catch {
      add(issues, "public_domain_invalid", ["NEXT_PUBLIC_SITE_URL"]);
    }
  }

  const stripeKey = String(env.STRIPE_SECRET_KEY || "").trim();
  if (stripeKey && !isPlaceholder(stripeKey) && !stripeKey.startsWith("sk_live_")) {
    add(issues, "stripe_live_secret_required", ["STRIPE_SECRET_KEY"]);
  }

  const stripeWebhook = String(env.STRIPE_WEBHOOK_SECRET || "").trim();
  if (stripeWebhook && !isPlaceholder(stripeWebhook) && !stripeWebhook.startsWith("whsec_")) {
    add(issues, "stripe_webhook_secret_format_invalid", ["STRIPE_WEBHOOK_SECRET"]);
  }

  const paypalMode = String(env.PAYPAL_MODE || "").trim().toLowerCase();
  if (paypalMode && !isPlaceholder(paypalMode) && paypalMode !== "live") {
    add(issues, "paypal_live_mode_required", ["PAYPAL_MODE"]);
  }

  if ((options.storageAdapterAvailable ?? DURABLE_STORAGE_ADAPTER_IMPLEMENTED) !== true) {
    add(issues, "durable_storage_adapter_not_implemented", [
      "StudioAssetStorage implementation and runtime registration",
    ]);
  }

  const s3StorageEnv = [
    "STUDIO_ASSET_S3_ENDPOINT",
    "STUDIO_ASSET_S3_BUCKET",
    "STUDIO_ASSET_S3_REGION",
    "STUDIO_ASSET_S3_ACCESS_KEY_ID",
    "STUDIO_ASSET_S3_SECRET_ACCESS_KEY",
  ];
  const missingS3Storage = s3StorageEnv.filter((key) => isPlaceholder(env[key]));
  if (missingS3Storage.length) {
    add(issues, "s3_compatible_storage_configuration_missing", missingS3Storage);
  } else {
    try {
      const endpoint = new URL(String(env.STUDIO_ASSET_S3_ENDPOINT));
      if (endpoint.protocol !== "https:" || !endpoint.hostname || endpoint.username || endpoint.password) {
        add(issues, "s3_compatible_storage_endpoint_invalid", ["STUDIO_ASSET_S3_ENDPOINT"]);
      }
    } catch {
      add(issues, "s3_compatible_storage_endpoint_invalid", ["STUDIO_ASSET_S3_ENDPOINT"]);
    }
    const bucket = String(env.STUDIO_ASSET_S3_BUCKET || "");
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
      add(issues, "s3_compatible_storage_bucket_invalid", ["STUDIO_ASSET_S3_BUCKET"]);
    }
    const region = String(env.STUDIO_ASSET_S3_REGION || "");
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(region)) {
      add(issues, "s3_compatible_storage_region_invalid", ["STUDIO_ASSET_S3_REGION"]);
    }
    // Configuration is not proof of provider compatibility, credentials, durability or privacy.
    // Keep this explicit blocker until a separately approved live verification is recorded.
    add(issues, "s3_compatible_storage_provider_verification_required", []);
  }

  return {
    ready: issues.length === 0,
    status: issues.length === 0 ? "READY" : "BLOCKED",
    issues,
    checkedEnvironmentNames: REQUIRED_ENV,
  };
}
