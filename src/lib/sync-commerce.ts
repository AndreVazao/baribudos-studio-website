import { createHash, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertPublicationVersionCanReplace } from "@/lib/publication-version";
import type { PublicationIngestInput } from "@/lib/publication-schema";
import { inferProductType, makeVariantSlug } from "@/lib/publication-mapper";
import { toPriceCents } from "@/lib/publication-price";
import { getStudioAssetStorage } from "@/lib/studio-asset-storage-provider";

function digestMatches(bytes: Buffer, expected: string): boolean {
  const actual = createHash("sha256").update(bytes).digest();
  const wanted = Buffer.from(expected, "hex");
  return wanted.length === actual.length && timingSafeEqual(wanted, actual);
}

function publicPayload(payload: PublicationIngestInput["payload"]) {
  const { private_downloads: _private, downloadable_files: _legacy, ...assets } = payload.assets;
  return { ...payload, assets: { ...assets, downloadable_files: [] } };
}

export async function syncPublicationToCommerce(input: PublicationIngestInput) {
  const payload = input.payload;
  if (payload.assets.downloadable_files?.length) throw new Error("paid_media_requires_private_asset_contract");
  const privateAssets = payload.assets.private_downloads ?? [];
  const storage = privateAssets.length ? getStudioAssetStorage() : null;
  const staged: Array<{ key: string; incoming: string }> = [];

  // Verify the complete manifest against all already-received bytes before any
  // catalogue row can become visible. Stage immutable private object keys first.
  for (const asset of privateAssets) {
    const incoming = `incoming/${asset.asset_id}`;
    const bytes = await storage!.read(incoming);
    if (!bytes) throw new Error(`private_asset_missing:${asset.asset_id}`);
    if (bytes.length !== asset.size || !digestMatches(bytes, asset.sha256)) {
      throw new Error(`private_asset_integrity_mismatch:${asset.asset_id}`);
    }
    const key = `private/${input.variant_id}/${asset.asset_id}`;
    await storage!.put(key, bytes);
    staged.push({ key, incoming });
  }

  const variantSlug = makeVariantSlug(input);
  const priceCents = toPriceCents(payload.price);
  const productType = inferProductType(payload.formats) as any;
  const seriesSlug = payload.series_name
    ? `${payload.ip_slug}-${payload.series_name.toLowerCase().replace(/\\s+/g, "-")}`
    : null;
  const publicAssets = [
    payload.assets.cover ? { role: "COVER", fileUrl: payload.assets.cover } : null,
    ...(payload.assets.logos || []).map((fileUrl) => ({ role: "LOGO", fileUrl })),
    ...(payload.assets.gallery || []).map((fileUrl) => ({ role: "GALLERY", fileUrl })),
    ...(payload.assets.sample_pages || []).map((fileUrl) => ({ role: "SAMPLE_PAGE", fileUrl })),
    payload.assets.audiobook_preview ? { role: "AUDIOBOOK_PREVIEW", fileUrl: payload.assets.audiobook_preview } : null,
    payload.assets.video_trailer ? { role: "VIDEO_TRAILER", fileUrl: payload.assets.video_trailer } : null,
  ].filter(Boolean) as Array<{ role: string; fileUrl: string }>;
  const safePayload = publicPayload(payload);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const existingVariant = await tx.publicationVariant.findUnique({ where: { variantId: input.variant_id }, select: { payloadJson: true } });
      const stored = existingVariant?.payloadJson;
      const record = stored !== null && typeof stored === "object" && !Array.isArray(stored) ? stored as Record<string, unknown> : undefined;
      const meta = record?._studio as { project_version?: unknown; checksum?: unknown } | undefined;
      const editorial = record ? Object.fromEntries(Object.entries(record).filter(([key]) => key !== "_studio")) : undefined;
      assertPublicationVersionCanReplace(meta, { project_version: input.project_version, checksum: input.checksum }, editorial, safePayload);

      const ip = await tx.intellectualProperty.upsert({
        where: { slug: payload.ip_slug }, update: { name: payload.ip_name },
        create: { slug: payload.ip_slug, name: payload.ip_name },
      });
      const series = seriesSlug ? await tx.series.upsert({
        where: { slug: seriesSlug }, update: { name: payload.series_name },
        create: { ipId: ip.id, slug: seriesSlug, name: payload.series_name },
      }) : null;
      const publication = await tx.publication.upsert({
        where: { publicationId: input.publication_id },
        update: { projectId: payload.project_id, projectSlug: payload.project_slug, channel: payload.channel, language: payload.language, status: "published", payloadJson: { ...input, payload: safePayload }, ipId: ip.id, seriesId: series?.id ?? null,
          warningsJson: { schema_version: input.schema_version, checksum: input.checksum, project_version: input.project_version, published_at: input.published_at } },
        create: { publicationId: input.publication_id, projectId: payload.project_id, projectSlug: payload.project_slug, channel: payload.channel, language: payload.language, sourceSystem: "Baribudos Studio", status: "published", payloadJson: { ...input, payload: safePayload },
          warningsJson: { schema_version: input.schema_version, checksum: input.checksum, project_version: input.project_version, published_at: input.published_at }, ipId: ip.id, seriesId: series?.id ?? null },
      });
      const studioMeta = { schema_version: input.schema_version, checksum: input.checksum, project_version: input.project_version, published_at: input.published_at };
      const variantPayload = { ...safePayload, _studio: studioMeta };
      const variant = await tx.publicationVariant.upsert({
        where: { variantId: input.variant_id },
        update: { projectId: payload.project_id, projectSlug: payload.project_slug, channel: payload.channel, language: payload.language, format: payload.formats[0] || "ebook", slug: variantSlug, title: payload.title, subtitle: payload.subtitle, description: payload.description, shortDescription: payload.short_description, price: payload.price, currency: payload.currency, payloadJson: variantPayload, published: true, publicationIdRef: publication.publicationId },
        create: { publicationIdRef: publication.publicationId, variantId: input.variant_id, projectId: payload.project_id, projectSlug: payload.project_slug, channel: payload.channel, language: payload.language, format: payload.formats[0] || "ebook", slug: variantSlug, title: payload.title, subtitle: payload.subtitle, description: payload.description, shortDescription: payload.short_description, price: payload.price, currency: payload.currency, payloadJson: variantPayload, published: true },
      });
      await tx.publicationAsset.deleteMany({ where: { variantIdRef: variant.variantId } });
      if (publicAssets.length) await tx.publicationAsset.createMany({ data: publicAssets.map((asset) => ({ variantIdRef: variant.variantId, role: asset.role, fileUrl: asset.fileUrl, visibility: "public" })) });
      if (privateAssets.length) await tx.publicationAsset.createMany({ data: privateAssets.map((asset) => ({
        variantIdRef: variant.variantId, role: asset.role, fileUrl: null,
        storageKey: `private/${input.variant_id}/${asset.asset_id}`, mimeType: asset.content_type, visibility: "private",
      })) });
      const existingProducts = await tx.product.findMany({ where: { publicationVariantId: variant.variantId }, orderBy: { createdAt: "asc" } });
      const productBySlug = await tx.product.findUnique({ where: { slug: variant.slug } });
      if (productBySlug && productBySlug.publicationVariantId !== variant.variantId) throw new Error("O slug comercial já pertence a outra variante.");
      const primary = existingProducts.find((item) => item.slug === variant.slug) ?? existingProducts[0] ?? productBySlug;
      const productData = { publicationVariantId: variant.variantId, slug: variant.slug, title: payload.title, type: productType, priceCents, currency: payload.currency, active: true };
      const product = primary ? await tx.product.update({ where: { id: primary.id }, data: productData }) : await tx.product.create({ data: productData });
      const duplicates = existingProducts.filter((item) => item.id !== product.id).map((item) => item.id);
      if (duplicates.length) await tx.product.updateMany({ where: { id: { in: duplicates } }, data: { active: false } });
      return { ip, series, publication, variant, product };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    // Incoming objects are retained for deterministic retry/replay; they are not public.
    return result;
  } catch (error) {
    await Promise.all(staged.map(({ key }) => storage!.remove(key).catch(() => undefined)));
    throw error;
  }
}
