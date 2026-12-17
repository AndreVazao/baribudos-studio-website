# Studio ↔ Website Media Contract and Paid Download Security Audit

Date: 2026-12-11
Scope: static code audit of the Studio publisher and Website ingest/delivery paths. No production data or storage was accessed.

## Executive finding

The current publication media contract is not end-to-end compatible and paid-download delivery is not yet demonstrated as access-controlled.

### 1. Studio emits relative public-asset paths; Website requires absolute HTTPS URLs

Studio `studio_core/services/publication_package_service.py` builds public media references as:

- `/api/public/assets/{asset_id}/file`

Studio `studio_core/services/website_contract_payload_service.py` copies these values into the Website payload. It also maps EPUB output `file_path` values directly into `assets.downloadable_files`.

Website `src/lib/publication-schema.ts` validates every cover/gallery/sample/downloadable asset with `z.string().url()` and `isPublicHttpsAssetUrl`, which accepts only absolute HTTPS URLs with public DNS hostnames and rejects relative/local paths.

The Studio EPUB generator (`studio_core/services/ebook_service.py`) writes to a local storage path and returns `file_path` as `str(file_path)`. That is not an absolute public HTTPS URL.

**Consequence:** the Studio-to-Website publish envelope can fail schema validation whenever these normal generated asset values are present. This needs a contract-level integration test using a real frozen package, not only isolated schema tests.

### 2. Public media and paid downloads are currently conflated

Website `PublicationAsset` stores a `fileUrl` for all roles. `sync-commerce.ts` copies `downloadable_files` into that table. The authenticated library page renders the stored `DOWNLOADABLE_FILE.fileUrl` directly as a browser link.

The route inventory contains no dedicated Website download endpoint that:
- requires a logged-in user;
- verifies a matching `CustomerLibrary` entitlement for the requested product;
- verifies the publication asset belongs to that product/variant;
- streams from private object storage or returns a short-lived signed URL;
- records download audit metadata and applies rate limits.

The Website library page itself is session-protected, but a direct asset URL may be reusable outside that page if the underlying object is public. A hidden URL is not an entitlement boundary.

**Consequence:** do not publish paid EPUB/audio/video download objects through the public asset URL mechanism. Do not mark the paid-download flow production-ready until the delivery boundary is implemented and tested.

## Required target contract

Separate assets into two explicit classes:

### Public catalogue media
- Cover, gallery, sample pages, trailer thumbnail, logos and approved previews.
- Absolute HTTPS URLs only.
- Publicly retrievable by design.
- Immutable asset version and checksum in the publication manifest.

### Private purchased media
- EPUB, full audiobook, full video and paid bundles.
- Website stores a private storage object key plus immutable asset checksum, not a public download URL.
- Website download endpoint requires a current authenticated session.
- Endpoint checks a `PAID` checkout-derived `CustomerLibrary` entitlement for the requested product and verifies the asset belongs to that product's publication variant.
- Stream from private storage or issue a very short-lived signed URL after authorization.
- Never trust client-supplied storage keys, product IDs, URLs or file paths.
- Include range requests, content disposition, MIME allowlist, size limits, audit events, rate limiting, revocation and tests for cross-user/cross-product access.
- Refund/revocation policy must be explicit and enforced before issuing future download capabilities.

## Required integration tests

1. Build a frozen Studio package containing a published cover, gallery asset, EPUB output and audiobook output.
2. Build the Studio publication envelope and validate it against the exact Website Zod schema.
3. Assert all public media references are absolute HTTPS URLs on the configured public Studio/CDN host.
4. Assert private downloadable media is represented by a private asset reference and is not accepted as a public HTTPS asset URL.
5. Ingest the envelope in isolated PostgreSQL and verify publication, variant, product and asset snapshot commit atomically.
6. Verify an authenticated buyer with a paid entitlement can download the exact asset.
7. Verify unauthenticated users, another customer, a buyer of a different product, inactive products, revoked/refunded entitlements and tampered asset IDs are denied.
8. Verify short-lived download URLs expire and cannot be refreshed without rechecking entitlement.
9. Verify duplicate/replayed webhooks do not duplicate entitlements and failed fulfilment is recoverable.

## Go-live gates

- [ ] Resolve the Studio ↔ Website media URL contract mismatch.
- [ ] Implement private purchased-media delivery and entitlement checks.
- [ ] Implement refund/revocation and order reconciliation.
- [ ] Run isolated integration tests for the full publish → buy → fulfil → download path.
- [ ] Execute Stripe and PayPal Sandbox with success, failure, retry, duplicate webhook and refund cases.
- [ ] Resolve the known production database baseline/migration mismatch only after a validated backup, explicit production approval and maintenance window.
- [ ] Complete privacy/cookie consent and analytics audit before any paid advertising activation.

## Non-actions

This audit did not change product assets, publish a product, expose a private file, alter production storage, execute a payment, run Sandbox, change secrets, run production migrations or deploy code.
