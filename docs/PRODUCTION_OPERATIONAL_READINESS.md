# Production operational readiness — store

Status: **BLOCKED — no production activation authorized or performed**

This document records what must be selected, configured and proven before the Website can accept real orders. It deliberately does not choose vendors, create accounts, estimate vendor pricing or configure any production service. Those decisions belong to André.

## Verified implementation state

- Private/public publication asset ingestion, SHA-256/MIME/size validation and the private delivery routes exist.
- `src/lib/studio-asset-storage.ts` defines the replaceable `StudioAssetStorage` contract (`put/read/remove/has`).
- `src/lib/studio-asset-storage-provider.ts` only exposes `configureStudioAssetStorage()` and fails with HTTP 503 when no implementation has been registered.
- A repository-wide search found no production object-storage adapter and no runtime registration call. Therefore durable private storage is **not configured or implemented**. Do not mistake the test storage doubles for production storage.
- Stripe webhook handling requires `STRIPE_WEBHOOK_SECRET`; PayPal webhook handling requires `PAYPAL_WEBHOOK_ID` plus PayPal API credentials for provider-side signature verification. Missing or invalid webhook authentication is rejected before payment state is mutated.
- `NEXT_PUBLIC_SITE_URL` is used to construct payment return/success URLs. The checked-in template names `https://baribudos.com`, but this is not evidence that DNS, domain ownership, TLS or hosting domain assignment is complete.
- The production template lists the application/database/payment/auth variables, but PayPal webhook ID was missing before this change. This change adds the name only, never a value.

## Required decisions and configuration

### 1. Durable object storage — blocking

André must select the provider and approve its cost, region, retention, access model and backup policy. Implementation work then remains necessary:

1. Build an adapter implementing `StudioAssetStorage`.
2. Use private buckets/containers by default; no public ACL and no permanent public object URL for paid EPUB/audio/video.
3. Register the adapter in the server runtime through `configureStudioAssetStorage()` before any ingest or delivery route can run.
4. Define server-only credentials and bucket/container identifiers in the hosting environment; never put credentials in `NEXT_PUBLIC_*`.
5. Prove put/read/has/remove, restart persistence, checksum and size verification, denied anonymous object access, and recovery after transient provider failure.
6. Verify that publication remains unpublished when storage is missing or any object fails validation/staging.

No provider has been selected, no account/bucket has been created and no credentials have been added.

### 2. Payment provider secrets and webhook registrations — blocking

Configure these as server-side production environment variables only:

- Stripe: `STRIPE_SECRET_KEY` (live secret) and `STRIPE_WEBHOOK_SECRET` (signing secret for the exact production webhook endpoint).
- PayPal: `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, and `PAYPAL_MODE=live`.
- Both webhook endpoints must be registered at the provider with the exact deployed HTTPS URL:
  - `/api/webhook/stripe`
  - `/api/webhook/paypal`

The Website verifies Stripe signatures locally and PayPal signatures through PayPal's verification API. Do not copy test webhook secrets into production. No provider account, webhook registration or live credential has been accessed or changed.

### 3. Domain, DNS and TLS — blocking

- André must confirm the canonical domain. The checked-in example currently says `https://baribudos.com`; treat it as a proposed value, not verified ownership.
- Set `NEXT_PUBLIC_SITE_URL` to the final canonical HTTPS origin in the hosting environment.
- Add the domain to the chosen host, complete its DNS challenge/records, and wait for provider-confirmed TLS issuance.
- Verify apex/www redirect policy, canonical URL, payment return URLs and webhook reachability.
- Prove HTTPS responses and certificate validity from outside the hosting network before enabling checkout.

The readiness script validates HTTPS syntax only. It does not claim to verify DNS, ownership, TLS issuance or reachability.

### 4. Hosting environment and runtime secrets — blocking

Set the following in the production environment of the chosen host, using its secret manager (not repository files):

- Database: `DATABASE_URL`, `DIRECT_URL`.
- Public origin: `NEXT_PUBLIC_SITE_URL`.
- Studio/admin bridge: `STUDIO_PUBLISH_API_KEY`, `ADMIN_PANEL_KEY`.
- Stripe: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.
- PayPal: `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, `PAYPAL_MODE`.
- Sessions and library: `AUTH_COOKIE_NAME`, `AUTH_JWT_SECRET`, `LIBRARY_TOKEN_SECRET`.

Use independent high-entropy secrets for each application secret; never reuse CI placeholders. Ensure production and preview environments are separated. Restrict access to secret values, keep logs redacted, and document a coordinated rotation/revocation procedure. No hosting provider account or secret settings have been accessed.

## Local fail-closed check

Run:

```bash
npm run check:production-readiness
```

Exit code 0 means the supplied environment variables pass the implemented syntactic/configuration checks **and** a durable adapter has been explicitly declared available by the application code. Exit code 1 means blocked and prints only missing/invalid variable names or stable issue codes; it never prints values.

The S3 adapter implementation is now present. The readiness check reports missing S3 settings by variable name and, even when all five required settings are syntactically present, emits `s3_compatible_storage_provider_verification_required`. Therefore configuration alone can never declare production ready. Do not set fake environment values to bypass this gate. The check cannot authenticate with a provider or prove bucket privacy, durability, backups, DNS, TLS or payment configuration.

The check cannot prove vendor account ownership, secret validity with providers, webhook delivery, database connectivity, DNS, TLS, backups or storage durability. Those require separately approved provider-side and end-to-end verification.

## Release gate

Do not enable real checkout or publish paid assets until all blockers above are resolved, the full Website CI and isolated PostgreSQL integration suite pass on the final PR SHA, external domain/provider checks are documented, and the Muse has independently verified that exact SHA. Production migration, credential entry, provider account changes and deployment require separate explicit authorization.
