# Studio package → Website contract probe (2026-12-17)

## Scope

This is a local, synthetic contract fixture derived from a read-only source inspection of:

- Studio: `studio_core/services/website_contract_payload_service.py`
- Website: `src/lib/publication-schema.ts`

It does not execute the Studio package builder, call the Website API, connect to a database, publish a product, or access production.

## Observed incompatibility

The Studio mapper currently copies:

1. public asset references such as `/api/public/assets/{id}/file` into `assets.cover` / gallery fields;
2. each `outputs.epub[*].file_path` directly into `assets.downloadable_files`.

The Website contract currently requires absolute public HTTPS URLs for catalogue media and rejects every non-empty `downloadable_files` list with `paid_media_requires_private_asset_contract`.

The fixture preserves that source-derived shape. The test proves the Website schema rejects both boundaries. It also proves a catalogue-only projection with an absolute HTTPS public cover and no paid download URL passes the Website payload schema.

## What this proves — and does not prove

Proved by this test:

- relative Studio public-asset paths do not pass the Website public URL schema;
- local EPUB filesystem paths do not pass the paid-media gate;
- a minimal catalogue-only payload shape can pass the Website schema.

Not proved:

- execution of a real frozen Studio package through the Studio mapper;
- the authenticated HTTP publish route or a PostgreSQL write;
- byte transfer, Website-owned durable storage, offline Studio autonomy;
- private purchased-media delivery or paid downloads;
- payment capture, refunds, deployment, or production behaviour.

## Correct next architectural step

Do not weaken the Website schema or turn local EPUB paths into public URLs. Resolve the storage decision first, then implement an authenticated Studio-to-Website asset transfer with byte length, MIME, SHA-256, immutable identity, idempotent retry and a fail-closed publication activation gate. Keep paid EPUB/audio/video out of the public URL channel until the private-media entitlement bridge exists.

No credentials, provider configuration, production data, payments, storage, deployment or infrastructure were changed.
