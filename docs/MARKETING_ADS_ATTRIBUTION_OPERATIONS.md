# Baribudos Marketing & Advertising Operations

**Status:** implementation specification; no ad account is connected and no campaign or spend is authorized by this document.

## Purpose

Turn every approved Baribudos publication into measurable demand across the owned Website and external discovery channels. The Website remains the canonical conversion destination when a platform supports outbound traffic. Marketplace-native campaigns (for example Amazon Ads for an Amazon KDP listing) are tracked as separate destinations with their own attribution limits.

## Operating principles

1. **Draft first, explicit approval before spend.** The system may research, draft, forecast, generate creatives and validate links without spending. Campaign activation, budget increases and paid publication require an authorized human approval.
2. **Hard budget guardrails.** Store account currency, daily/lifetime budget, campaign cap, total monthly cap, schedule, bid strategy and stop conditions. Enforce caps server-side immediately before every create/update/enable call. Never trust a client-supplied budget.
3. **Least privilege and secret isolation.** OAuth tokens and API credentials live only in a server-side secret store; never in browser payloads, publication manifests, logs, Studio desktop config or client bundles. Support revoke/rotate and account-level scopes.
4. **No silent claims.** Separate platform-reported conversions from reconciled Website orders and from attributed revenue. Show attribution window/model and data freshness.
5. **Privacy by design.** Respect consent choices and applicable GDPR/ePrivacy requirements. No non-essential advertising cookies/pixels or user-level audience sync before valid consent. Minimize data, hash only where the provider requires it, honor deletion/opt-out requests, and keep retention policies.
6. **Creative and rights gate.** Only approved covers, illustrations, video, copy, claims, age labels and destination URLs may enter a campaign. Child-directed content must not use behavioral profiling or inappropriate targeting; audience settings require explicit review.
7. **Idempotent operations and audit trail.** Every external mutation has an idempotency key where supported, actor, approval, request digest, provider response, timestamps and a reversible/pause action. Retries are bounded.
8. **Platform policy is authoritative.** Revalidate current platform API access, app review, account eligibility, creative policy, regional availability and terms before implementing each adapter.

## Campaign lifecycle

`IDEA → DRAFT → CREATIVE_REVIEW → TRACKING_VALIDATION → BUDGET_APPROVAL → SCHEDULED → ACTIVE → PAUSED / COMPLETED`

Intervention states: `REJECTED`, `POLICY_BLOCKED`, `AUTH_REQUIRED`, `BUDGET_BLOCKED`, `FAILED_RETRYABLE`, `FAILED_FINAL`.

A campaign cannot become ACTIVE unless:
- publication and product are live and purchasable (or the approved destination listing is live);
- landing page, checkout path, price/currency, stock/availability and delivery are validated;
- privacy/consent configuration and tracking health are checked;
- approved creative and audience settings are attached;
- budget, schedule, account and platform policies pass;
- an authorized approver has approved the exact immutable campaign snapshot.

## Provider roadmap

| Provider | Intended role | Integration posture |
| --- | --- | --- |
| Meta Ads (Facebook / Instagram) | Awareness, traffic, retargeting only where consent and policy permit, sales campaigns | Marketing API supports campaign/ad-set/creative management and Insights. Conversions API and Pixel are separate measurement components. App review, permissions and business-account authorization required. |
| Google Ads | Search intent, video/YouTube promotion and conversion optimization | Google Ads API provides campaign management and conversion reporting. Requires developer token/access level, OAuth and customer account authorization. |
| Amazon Ads | Promote live KDP books and eligible Amazon product listings within Amazon | Amazon Ads API supports campaign management and reporting, but API access must be requested and approved. Do not confuse Amazon Ads with KDP publishing; advertising does not upload or publish a book. |
| TikTok Ads | Short-form video discovery and conversion campaigns | Marketing API supports campaign management/reporting; API v2 migration guidance changes legacy campaign creation from 1 Jan 2027 for several objectives. Build against current upgraded APIs, not deprecated legacy flows. |
| Organic channels | Schedule/share approved assets and links | Keep organic publishing separate from paid spend and platform-specific approvals. |

Official documentation to re-check during adapter implementation:
- Meta Marketing API: https://developers.facebook.com/docs/marketing-api/
- Meta Ads Insights: https://developers.facebook.com/docs/marketing-api/insights/
- Google Ads API: https://developers.google.com/google-ads/api/docs/start
- Google Ads conversion reporting: https://developers.google.com/google-ads/api/docs/conversions/reporting
- Amazon Ads API: https://advertising.amazon.com/about-api
- TikTok Marketing API v2: https://business-api.tiktok.com/portal/docs/marketing-api/v2.0

## Data model

Introduce normalized entities independent of provider-specific JSON:

- `AdAccountConnection`: provider, external account ID, display name, granted scopes, status, token reference (never token value), connected/revoked timestamps.
- `MarketingCampaign`: internal ID, publication/variant/product IDs, provider/account, objective, destination, status, schedule, currency, daily/lifetime/monthly caps, approved snapshot hash, external campaign ID.
- `MarketingAdGroup`: campaign, targeting configuration, placements, bid strategy, schedule and provider ID.
- `MarketingCreative`: immutable creative asset references and hashes, copy variants, locale, age/audience classification, approval status.
- `MarketingApproval`: approver, role, approved campaign/creative hash, budget ceiling, scope, timestamp and revocation.
- `MarketingMetricSnapshot`: provider, reporting window, spend, impressions, reach, clicks, landing-page views, platform conversions, revenue (when available), currency, attribution window, fetched timestamp.
- `ConversionEvent`: event ID, event type, order/checkout reference, consent state, timestamp, currency/value, deduplication status and provider delivery receipts.

Keep raw provider payloads minimized and access-controlled. Never place email, address, child profile, payment details or raw access tokens in campaign analytics.

## Attribution and commercial measurement

- Add stable UTM parameters for source, medium, campaign, creative and content; never encode personal data.
- Record consent-aware Website events: view_item, view_content, add_to_cart, begin_checkout, purchase and refund.
- Generate a stable event ID so browser and server-side events can be deduplicated.
- Treat the Website order ledger as source of truth for actual revenue, refunds and net sales.
- Reconcile provider spend and attributed conversion reports with Website orders; expose unattributed and cross-device gaps rather than fabricating attribution.
- Report spend, CPC, CPM, CTR, landing-page conversion, purchase conversion, CPA, ROAS, refund rate and contribution margin. ROAS is not profit; include product cost, platform fees, payment fees, taxes and refunds where available.
- For Amazon-native ads, import provider reporting and connect listing identifiers/ASIN; do not claim customer-level attribution when Amazon does not expose it.

## Safety controls

- Default to paused/draft after account reconnect, credential rotation, policy changes or snapshot changes.
- Enforce per-campaign, per-account and global monthly spend caps on the server.
- Automatic pause rules may reduce risk (cap reached, broken landing page, product inactive, high error rate), but must never increase budgets.
- Require fresh approval for budget increases, audience changes, new creative, new destination or schedule extension.
- Provide emergency global pause and provider-specific pause.
- Separate sandbox/test reporting from real spend and label it clearly.
- No live campaign creation, ad enablement, budget changes or spend until explicit owner approval.

## Delivery phases

### ADS-1 — foundations
Consent-aware event taxonomy, UTM rules, order/refund reconciliation, data model, audit log and read-only reporting.

### ADS-2 — marketing workspace
Campaign drafts, creative library, product/publication linking, landing-page validation, budget calculator, approval workflow and manual export packs.

### ADS-3 — first provider adapter
Choose one provider after account eligibility and API access are confirmed. Begin read-only account/report sync, then draft creation. Keep activation disabled until end-to-end checks pass.

### ADS-4 — controlled activation
Server-side budget guard, exact-snapshot approval, idempotent enable/pause, kill switch and low-budget controlled launch.

### ADS-5 — multi-channel optimization
Meta, Google, Amazon and TikTok adapters; normalized reporting, creative experiments, audience exclusions, attribution reconciliation and contribution-margin optimization.

## Definition of done

A campaign is not considered operational merely because a provider API accepted a request. The complete proof includes:
- campaign and creative visible in the correct ad account;
- exact approved budget, schedule, targeting and destination confirmed;
- landing page and purchase flow tested without charging a real customer;
- consent and conversion deduplication verified;
- provider metrics imported and reconciled with Website order/refund ledger;
- pause/kill-switch tested;
- spend and margin reporting reviewed.

This document authorizes no account connection, credential creation, live campaign, budget or advertising spend.
