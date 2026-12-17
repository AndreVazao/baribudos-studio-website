import { z } from "zod";
import { hasAtMostTwoDecimalPlaces, MAX_PRICE_MINOR_UNITS } from "@/lib/publication-price";
import { isPublicHttpsAssetUrl } from "@/lib/publication-asset-url.mjs";

const privateAssetSchema = z.object({
  asset_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/),
  role: z.enum(["PUBLIC_COVER", "PAID_EBOOK", "PAID_AUDIOBOOK", "PAID_VIDEO"]),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i),
  content_type: z.enum(["image/jpeg", "image/png", "image/webp", "application/epub+zip", "audio/mpeg", "audio/wav", "video/mp4"]),
  size: z.number().int().positive().max(500 * 1024 * 1024),
}).strict().superRefine((asset, context) => {
  if (!roleMimeAllowlist[asset.role].has(asset.content_type)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["content_type"],
      message: "private_asset_role_content_type_mismatch",
    });
  }
});

const roleMimeAllowlist = {
  PUBLIC_COVER: new Set(["image/jpeg", "image/png", "image/webp"]),
  PAID_EBOOK: new Set(["application/epub+zip"]),
  PAID_AUDIOBOOK: new Set(["audio/mpeg", "audio/wav"]),
  PAID_VIDEO: new Set(["video/mp4"]),
};

const publicAssetUrlSchema = z.string().refine((value) => {
  if (/^\/api\/public\/assets\/[A-Za-z0-9_-]{8,128}$/.test(value)) return true;
  try { return isPublicHttpsAssetUrl(new URL(value).toString()); } catch { return false; }
}, { message: "asset_url_must_be_public_https_or_website_asset_route" });

export const websitePayloadSchema = z.object({
  project_id: z.string(),
  project_slug: z.string(),
  ip_slug: z.string(),
  ip_name: z.string(),
  series_name: z.string().optional().default(""),
  language: z.string(),
  title: z.string(),
  subtitle: z.string().optional().default(""),
  description: z.string(),
  short_description: z.string().optional().default(""),
  formats: z.array(z.string()).default([]),
  // Product.priceCents is a PostgreSQL Int; reject values that cannot be
  // represented safely in minor units before the transaction starts.
  price: z.number().finite().min(0).max(MAX_PRICE_MINOR_UNITS / 100).refine(hasAtMostTwoDecimalPlaces, {
    message: "price_must_have_at_most_two_decimal_places",
  }),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).default("EUR"),
  channel: z.string(),
  assets: z.object({
    // Studio currently sends an empty string when no cover is selected.
    // Normalize that sentinel to an absent asset while still rejecting relative/local paths.
    cover: z.preprocess((value) => value === "" ? undefined : value, publicAssetUrlSchema.optional()),
    logos: z.array(publicAssetUrlSchema).optional().default([]),
    gallery: z.array(publicAssetUrlSchema).optional().default([]),
    sample_pages: z.array(publicAssetUrlSchema).optional().default([]),
    audiobook_preview: publicAssetUrlSchema.optional().nullable(),
    video_trailer: publicAssetUrlSchema.optional().nullable(),
    // Paid files must never enter the public-URL asset channel. Until the private
    // asset reference contract is implemented, reject non-empty download lists.
    downloadable_files: z.array(publicAssetUrlSchema).max(0, "paid_media_requires_private_asset_contract").optional().default([]),
    private_downloads: z.array(privateAssetSchema).optional().default([]),
  }),
  seo: z.object({
    title: z.string(),
    description: z.string(),
    keywords: z.array(z.string()).default([]),
    canonical_url: z.string().url().optional().or(z.literal("")),
    og_image: publicAssetUrlSchema.optional().or(z.literal("")),
  }),
  characters: z.array(z.string()).optional().default([]),
  themes: z.array(z.string()).optional().default([]),
  values: z.array(z.string()).optional().default([]),
  authors: z.array(z.string()).optional().default([]),
  badges: z.array(z.string()).optional().default([]),
  buy_links: z.array(z.any()).optional().default([]),
});

export const publicationIngestSchema = z.object({
  ok: z.boolean().default(true),
  schema_version: z.literal("website_ingest_v1"),
  publication_id: z.string().min(1),
  variant_id: z.string().min(1),
  project_id: z.string().min(1),
  project_version: z.string().datetime({ offset: true }),
  published_at: z.string().datetime({ offset: true }),
  checksum: z.string().regex(/^[a-fA-F0-9]{64}$/),
  payload: websitePayloadSchema,
  related_variants: z.array(z.any()),
  related_projects: z.array(z.any()),
  asset_manifest: z.any().optional().nullable(),
  branding_pack: z.any().optional().nullable(),
  marketplace_visuals: z.any().optional().nullable(),
}).superRefine((input, context) => {
  if (input.project_id !== input.payload.project_id) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["project_id"],
      message: "envelope_project_id_must_match_payload_project_id",
    });
  }
}).superRefine((input, context) => {
  const ids = (input.payload.assets.private_downloads ?? []).map((asset) => asset.asset_id);
  if (new Set(ids).size !== ids.length) context.addIssue({
    code: z.ZodIssueCode.custom,
    path: ["payload", "assets", "private_downloads"],
    message: "private_asset_ids_must_be_unique",
  });
});

export type PublicationIngestInput = z.infer<typeof publicationIngestSchema>;
