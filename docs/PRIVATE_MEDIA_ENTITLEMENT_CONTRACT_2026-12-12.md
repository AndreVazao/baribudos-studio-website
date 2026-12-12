# Private Media Delivery — Entitlement and Studio Bridge Contract

Date: 2026-12-12
Status: implementation contract; no production activation
Related containment: Website PR #62

## 1. Non-negotiable boundary

Paid EPUB, full audiobook, full video and paid bundle payloads are private objects. They must never be represented by `PublicationAsset.fileUrl`, public Studio asset URLs, browser-visible storage keys, or permanent signed URLs.

The Website is the entitlement authority because it owns users, checkouts, products and the customer library. The Studio is the media origin and must only serve a private object after verifying a short-lived server-to-server authorization issued by the Website.

The browser receives bytes from the Website endpoint only. It never receives Studio credentials, object keys, Studio URLs, or reusable storage capabilities.

## 2. Data model target

Add a distinct `PrivateMediaAsset` model; do not overload `PublicationAsset`.

Required fields:
- opaque `id` (random, non-sequential identifier)
- `variantIdRef` relation to PublicationVariant
- `assetKey` stable Studio-issued opaque asset identifier (not a path)
- `assetVersion` immutable version
- `sha256` lowercase 64-hex digest
- `byteSize` positive bounded integer
- `mimeType` allowlisted media type
- `downloadName` sanitized filename
- `mediaKind` enum: EPUB, AUDIOBOOK, VIDEO, BUNDLE
- `status` enum: ACTIVE, DISABLED, SUPERSEDED
- timestamps

Never store a local filesystem path or a public URL in this model. The Studio's asset key maps internally to its private storage path. Immutable version + checksum prevents a publication update from silently changing a purchased asset.

Add append-only `MediaDownloadAudit` records with user, private asset, product, outcome, byte range/bytes served, request ID, coarse IP hash, user-agent hash and timestamp. Do not store raw authorization tokens or full IP addresses.

A separate replay/nonce store is required for server-to-server calls if HMAC request signing is used.

## 3. Ingest contract

The Studio publication envelope separates:
- `assets.public`: cover, gallery, sample pages, trailer/preview; absolute HTTPS URLs on the configured public host, immutable and checksummed.
- `assets.private`: opaque `asset_key`, `asset_version`, `sha256`, `byte_size`, `mime_type`, `download_name`, `media_kind`.

Website validates private metadata strictly and creates PrivateMediaAsset rows in the same transaction as Publication, Variant and Product. Reject:
- any private entry containing a URL, filesystem path or traversal string;
- malformed checksum, non-positive/oversized size, unsupported MIME/media kind;
- duplicate asset key/version for unrelated variants;
- a private asset whose Studio publication/variant identifiers do not match the envelope.

The Studio-to-Website ingest API key and checksum remain required. Idempotent replay of the same frozen publication version must not duplicate assets; a changed checksum requires a new immutable version.

## 4. Browser download flow

Route: `GET /api/library/assets/{privateMediaAssetId}/download`

1. Resolve the current Website session with `getCurrentUser()`; reject missing/inactive user (401).
2. Load PrivateMediaAsset by opaque ID, require ACTIVE.
3. Derive product through asset.variant -> Product; require active product and exact variant ownership.
4. Require CustomerLibrary row for current user + product AND a Checkout with status PAID whose CheckoutItem contains that exact product and whose userId is the current user. Do not accept client-supplied userId/productId/variantId/storage key.
5. Reject refunded/revoked entitlements. Until explicit refund state exists, no refund-capable production launch is allowed; add entitlement revocation state tied to checkout/order rather than deleting audit history.
6. Apply per-user and per-asset rate limits and append an authorization audit event.
7. Website creates a server-to-server signed request for exact asset key + immutable version + allowed range. Timestamp window <= 60 seconds; one-time nonce; request method/path/range/body hash signed with HMAC-SHA256. Secrets are server-only and compared in constant time. Reject replay, expired timestamps, unknown key IDs and malformed signatures.
8. Studio authenticates Website, resolves asset key through its private registry, confirms exact version and SHA-256, opens the file with secure open-handle streaming and returns bytes. It never accepts a path from Website or browser.
9. Website streams bytes to browser with allowlisted Content-Type, sanitized Content-Disposition, X-Content-Type-Options: nosniff, Cache-Control: private, no-store, Accept-Ranges and correct 206/416 semantics. Do not redirect browser to Studio.
10. Audit completion/abort and bytes served; close upstream response/handles on disconnect.

Do not mint a long-lived signed URL. Each range request must be independently authorized and signed.

## 5. Studio private endpoint requirements

- Dedicated route namespace distinct from `/api/public/assets`.
- Service-to-service authentication only; no browser cookies and no user-supplied filesystem paths.
- Verify HMAC signature, timestamp, nonce, request target, requested range and key ID.
- Consume nonce atomically before opening the asset; reject duplicate nonce.
- Map opaque asset key + version to a registered private file path internally.
- Verify stored checksum and file size against frozen metadata; fail closed on mismatch.
- Use `secure_storage_file_response` / open-handle stream; never reopen by pathname after authorization.
- Return no storage path in headers, errors, manifests or logs.
- Range requests: single byte range only; return 416 for invalid/unsatisfiable range; stream bounded chunks and close descriptor on normal completion, exception and cancellation.
- Add request correlation ID and bounded audit logs without secrets.

## 6. Entitlement and refund lifecycle

Current schema has CustomerLibrary(userId, productId) and Checkout(status) + CheckoutItem(checkoutId, productId). CustomerLibrary alone is not proof of a paid transaction. Authorization must join the exact user/product to a PAID checkout item.

Introduce an explicit entitlement state or revocation record keyed by checkout + product. Refund processing must:
- verify provider refund event authenticity and idempotency;
- record refund state and provider reference;
- revoke only the affected checkout/product entitlement;
- preserve historical checkout and download audit records;
- deny subsequent requests immediately;
- handle partial refunds and bundles at item level;
- reconcile provider state against Website state.

Do not infer refund support from payment capture success. Do not use manual CustomerLibrary rows as paid entitlement unless separately marked as an audited complimentary grant with explicit policy.

## 7. Required test matrix

- no session, expired session, inactive user -> 401
- active session without library -> 403
- library row without PAID checkout item -> 403
- PAID checkout for another user/product -> 403
- asset from another product/variant -> 404 or 403 without leaking existence
- inactive/superseded asset or inactive product -> denied
- refunded/revoked checkout item -> denied immediately
- valid buyer -> 200 and exact checksum
- valid buyer Range -> 206 and exact bytes; invalid/multi-range -> 416/defined policy
- forged asset ID, asset key, version, path or URL -> denied
- replayed nonce, expired timestamp, wrong HMAC, wrong key ID -> denied
- upstream timeout, stream cancellation, disconnect -> no leaked handle and failed/partial audit
- checksum/size/MIME mismatch -> fail closed
- repeated ingest of same version -> idempotent; changed content requires new version
- simultaneous downloads and rate-limit threshold
- refund webhook replay and reconciliation
- public asset route cannot resolve or stream PrivateMediaAsset objects

## 8. Rollout gates

1. Merge containment PR #62 only after full Website CI is green.
2. Implement private Studio registry + service-auth endpoint and unit/security tests.
3. Implement Website schema, migration, ingest transaction and endpoint; migration only in CI/local isolated DB at this stage.
4. Add end-to-end contract tests using a real frozen Studio package and isolated Website PostgreSQL.
5. Implement refund/revocation/reconciliation before paid media go-live.
6. Audit and migrate any legacy public paid objects to private storage; revoke old public objects at their storage origin. Hiding links in the UI is not revocation.
7. Run Stripe/PayPal Sandbox only after explicit authorization.
8. Production migration, secrets, storage ACL changes and deployment require separate explicit authorization and validated backup/change window.

## 9. Current limitations and known schema facts

- CustomerLibrary has no status/revokedAt field; it links user/product and grantedAt.
- Checkout has PAID status and CheckoutItem links checkout/product, so paid entitlement must be joined to the exact user/product.
- PublicationAsset stores fileUrl for all roles; it remains public catalogue media only after the containment patch.
- The existing Website session is a signed `baribudos_session` cookie resolved by `getCurrentUser()`.
- Studio currently has secure open-handle streaming for project media, but no demonstrated Website-only HMAC private asset bridge.
- Legacy public objects are not made private by hiding their links. Storage-origin revocation remains a separate required operation.

No production data, storage, secrets, payments, migrations or deployment were changed while writing this contract.
