const PUBLIC_FIELDS = [
  "project_id", "project_slug", "ip_slug", "ip_name", "series_name", "language",
  "title", "subtitle", "description", "short_description", "formats", "price",
  "currency", "channel", "seo", "characters", "themes", "values", "authors",
  "badges", "buy_links", "variant_id",
];
const PUBLIC_ASSET_FIELDS = [
  "cover", "logos", "gallery", "sample_pages", "audiobook_preview", "video_trailer",
];

export function toPublicCatalogView(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new TypeError("publication_payload_invalid");
  }
  const result = {};
  for (const key of PUBLIC_FIELDS) {
    if (Object.hasOwn(payload, key)) result[key] = payload[key];
  }
  const assets = payload.assets && typeof payload.assets === "object" ? payload.assets : {};
  result.assets = {};
  for (const key of PUBLIC_ASSET_FIELDS) {
    if (Object.hasOwn(assets, key)) result.assets[key] = assets[key];
  }
  return result;
}
