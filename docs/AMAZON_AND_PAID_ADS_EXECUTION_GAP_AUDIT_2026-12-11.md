# Amazon Marketplace and Paid Advertising — Execution Gap Audit

Date: 2026-12-11
Scope: repository/code audit only. No external marketplace or advertising account was connected or modified.

## Executive status

The Website has a functioning Studio publication-ingest boundary and a commerce catalog. It does **not** currently implement automated Amazon KDP book upload/publication, nor does it have a connected paid-advertising provider adapter.

| Capability | Current evidence | Status |
| --- | --- | --- |
| Studio → Baribudos Website publication ingest | `POST /api/publications/ingest`, Studio API key, checksum verification, schema validation and commerce sync | Implemented; end-to-end live publication still needs a controlled test |
| Website catalog and product visibility | Prisma product/publication models and Studio admin endpoints | Implemented; requires real catalog/product/asset QA |
| Amazon KDP channel tracking in Studio | Distribution Hub includes an `amazon` channel with manual status/history fields | Tracking only; not a KDP publisher |
| Automated Amazon KDP upload and listing lifecycle | No KDP publishing adapter, upload job, listing reconciliation or marketplace credential flow found in the repository audit | Not implemented |
| Amazon Ads | Documented as a future provider; no account connection, campaign API adapter or reporting sync found | Not implemented |
| Meta Ads / Google Ads / TikTok Ads | Provider roadmap exists in `docs/MARKETING_ADS_ATTRIBUTION_OPERATIONS.md`; no connected account or campaign execution adapter found | Not implemented |
| Website attribution and consent-aware events | Marketing operations specification describes intended event/consent model; implementation requires a separate code audit | Not certified ready |
| Paid spend | No connected account or active campaign evidenced by repository | No spend authorized |

## Important product distinction

Amazon KDP publishing and Amazon Ads are separate systems. A book being available on KDP does not mean it is advertised, and an Amazon Ads campaign cannot upload or publish the book.

The first dependable release should support a verified KDP handoff package and human-controlled listing confirmation. Do not promise unattended KDP publication until an official, supported publishing interface is verified and approved for the account and territory. Marketplace-native advertising should be a separate adapter after the listing is live.

## Required end-to-end publishing workflow

1. Studio creates an approved publication package with immutable version, locale, title/subtitle, author/contributor credits, description, categories/keywords, cover, interior, accessibility/rights metadata and checksums.
2. Validate EPUB structure and rendering, fonts, embedded media, cover dimensions, metadata, language, reading order, links and file integrity. Generate a human-readable QA report.
3. Produce a KDP handoff bundle: validated EPUB/interior, cover file, metadata sheet, price/territory checklist, rights confirmation and checksums. Never fabricate an ASIN or claim an upload occurred.
4. Operator uploads through the authorized KDP account and records the actual marketplace listing URL, ASIN, territory, format, list price, royalty selection and publication status.
5. Website receives a marketplace listing record and can link to the Amazon listing while preserving the Baribudos Website as the owned storefront.
6. Reconcile title/edition/locale/price and availability between the approved Studio manifest, Website product and actual marketplace listing. Drift must be visible and block promotion when material.
7. For updates, create a new immutable publication version and require review of changed interior, cover and metadata before the operator submits it to KDP.

## Required advertising workflow

1. Connect provider accounts through server-side OAuth/credential storage with least-privilege scopes. Never expose refresh/access tokens to browser, Studio desktop config, manifests or logs.
2. Build campaigns in DRAFT only. Support Meta, Google, Amazon and TikTok as separate provider adapters with provider-specific eligibility and policy checks.
3. Attach only approved creative assets and approved copy. Child-directed content must not use behavioral profiling or inappropriate audience targeting.
4. Validate landing page/listing, checkout, price, currency, delivery, availability, consent and tracking before requesting budget approval.
5. Freeze an immutable campaign snapshot: account, objective, destination, audience, placements, creative hashes, schedule, bid strategy, daily/lifetime/monthly caps and stop conditions.
6. Require explicit human approval for the exact snapshot and maximum spend. Enforce all caps server-side immediately before every provider mutation. Default to paused after reconnect, credential rotation or snapshot changes.
7. Pull spend, impressions, clicks, provider-attributed conversions and attribution window. Reconcile purchases/refunds against Website order records. Clearly separate platform-reported conversions from actual reconciled revenue.
8. Automatic controls may pause campaigns for cap exhaustion, broken destinations, inactive products or provider errors; they must never increase budgets.
9. Keep organic social publishing separate from paid campaign activation.

## Website sales readiness gates

The Website must not be declared commercially ready until all gates pass:

- Product and publication: actual approved products, correct variants, private media delivery, cover/interior/audio/video QA and version reconciliation.
- Checkout: authenticated purchase, Stripe and PayPal Sandbox success/failure/retry/idempotency paths, refunds and reconciliation.
- Fulfilment: purchase grants the correct library entitlement; user can access/download the purchased asset; duplicate webhooks do not duplicate grants.
- Operations: support/refund flow, order audit trail, stock/availability policy, legal pages, privacy/cookie consent, taxes/shipping where applicable.
- Growth: consent-aware analytics, UTM/event deduplication, provider account health, campaign approval and spend guardrails.

## Implementation sequence

### P0 — finish the owned Website sales path
- Verify catalog ingest from Studio through to visible product and actual authenticated library delivery.
- Execute Stripe and PayPal Sandbox end-to-end; include refund and duplicate/retry scenarios.
- Resolve production migration baseline only after backup, schema comparison, explicit production approval and maintenance window.

### P1 — marketplace handoff and reconciliation
- Add versioned marketplace listing records and KDP handoff package generation.
- Add manual listing confirmation with actual ASIN/URL and evidence.
- Add drift checks and publication-version reconciliation.
- Do not automate browser login or scrape seller portals as a substitute for an approved integration.

### P2 — measurement and consent
- Audit/implement consent manager and essential vs non-essential tracking.
- Add server-side event IDs and deduplication for view_item, add_to_cart, begin_checkout, purchase and refund.
- Keep order ledger authoritative; avoid personal data in UTMs or campaign payloads.

### P3 — paid advertising adapters
- Begin with draft/read-only account and reporting integrations.
- Add provider-specific campaign creation only after account/API eligibility is verified.
- Enforce approval, immutable snapshots, idempotency, budgets, pause controls and audit logs before enabling any write operation.

## Explicit non-actions

This audit did not connect accounts, request API access, upload books, create listings, publish products, activate ads, spend money, run payment Sandbox, change production secrets, run production migrations or deploy code.
