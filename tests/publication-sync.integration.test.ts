import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { prisma } from "@/lib/prisma";
import { syncPublicationToCommerce } from "@/lib/sync-commerce";
import { configureStudioAssetStorage } from "@/lib/studio-asset-storage-provider";

const cases: Array<{ publicationId: string; variantId: string; ipSlug: string }> = [];
class MemoryAssetStorage {
  objects = new Map<string, Buffer>();
  async put(key: string, bytes: Buffer) { this.objects.set(key, Buffer.from(bytes)); }
  async read(key: string) { return this.objects.get(key) ?? null; }
  async remove(key: string) { this.objects.delete(key); }
  async has(key: string) { return this.objects.has(key); }
}
const assetStorage = new MemoryAssetStorage();
configureStudioAssetStorage(assetStorage);
function makePrivateAsset(assetId: string, bytes: Buffer, role = "PAID_EBOOK", contentType = "application/epub+zip") {
  return { asset_id: assetId, role, content_type: contentType, size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex") };
}

function makeInput(options: {
  title?: string;
  projectVersion?: string;
  cover?: string;
  gallery?: string[];
  price?: number;
} = {}) {
  const id = randomUUID();
  const publicationId = `publication:${id}`;
  const variantId = `variant:${id}`;
  const ipSlug = `integration-${id}`;
  cases.push({ publicationId, variantId, ipSlug });

  const title = options.title ?? "Integration test publication";
  return {
    ok: true,
    schema_version: "website_ingest_v1",
    publication_id: publicationId,
    variant_id: variantId,
    project_id: `project:${id}`,
    project_version: options.projectVersion ?? "2026-11-12T20:00:00.000000+00:00",
    published_at: "2026-11-12T20:05:00.000000+00:00",
    checksum: "a".repeat(64),
    payload: {
      project_id: `project:${id}`,
      project_slug: `project-${id}`,
      ip_slug: ipSlug,
      ip_name: "Integration Test IP",
      series_name: "",
      language: "pt-PT",
      title,
      subtitle: "",
      description: "PostgreSQL integration test.",
      short_description: "Integration test",
      formats: ["ebook"],
      price: options.price ?? 9.9,
      currency: "EUR",
      channel: "website",
      assets: {
        cover: options.cover ?? "https://assets.example.com/cover.png",
        logos: [],
        gallery: options.gallery ?? ["https://assets.example.com/gallery-1.png"],
        sample_pages: [],
        audiobook_preview: null,
        video_trailer: null,
        downloadable_files: [],
      },
      seo: {
        title,
        description: "PostgreSQL integration test.",
        keywords: [],
        canonical_url: "",
        og_image: "",
      },
      characters: [],
      themes: [],
      values: [],
      authors: [],
      badges: [],
      buy_links: [],
    },
    related_variants: [],
    related_projects: [],
    asset_manifest: null,
    branding_pack: null,
    marketplace_visuals: null,
  };
}

async function cleanupCase(item: { publicationId: string; variantId: string; ipSlug: string }) {
  await prisma.publicationAsset.deleteMany({ where: { variantIdRef: item.variantId } });
  await prisma.product.deleteMany({ where: { publicationVariantId: item.variantId } });
  await prisma.publicationVariant.deleteMany({ where: { variantId: item.variantId } });
  await prisma.publication.deleteMany({ where: { publicationId: item.publicationId } });
  await prisma.series.deleteMany({ where: { slug: { startsWith: item.ipSlug } } });
  await prisma.intellectualProperty.deleteMany({ where: { slug: item.ipSlug } });
}

test("two variants sharing identical cover and EPUB bytes publish independently", async () => {
  const first = makeInput();
  const secondVariantId = `${first.variant_id}:variant-b`;
  const secondPublicationId = `${first.publication_id}:variant-b`;
  const secondIpSlug = `integration-variant-b-${randomUUID()}`;
  cases.push({
    publicationId: secondPublicationId,
    variantId: secondVariantId,
    ipSlug: secondIpSlug,
  });
  const second = {
    ...first,
    publication_id: secondPublicationId,
    variant_id: secondVariantId,
    payload: {
      ...first.payload,
      language: "en",
      ip_slug: secondIpSlug,
      project_slug: `project-variant-b-${randomUUID()}`,
      title: "Shared assets, second variant",
      seo: { ...first.payload.seo, title: "Shared assets, second variant" },
    },
  };

  const coverBytes = Buffer.from([255, 216, 255, 0, 1, 2]);
  const epubBytes = Buffer.from([80, 75, 3, 4, 98, 111, 111, 107]);
  const makeVariantAssetId = (variantId: string, role: string, language: string, bytes: Buffer) =>
    createHash("sha256")
      .update(`${first.project_id}|${variantId}|${role}|${language}|${createHash("sha256").update(bytes).digest("hex")}`)
      .digest("hex");

  const publishVariant = async (input: typeof first) => {
    const coverId = makeVariantAssetId(input.variant_id, "PUBLIC_COVER", "", coverBytes);
    const epubId = makeVariantAssetId(input.variant_id, "PAID_EBOOK", input.payload.language, epubBytes);
    const manifest = [
      makePrivateAsset(coverId, coverBytes, "PUBLIC_COVER", "image/jpeg"),
      makePrivateAsset(epubId, epubBytes, "PAID_EBOOK", "application/epub+zip"),
    ];
    await assetStorage.put(`incoming/${coverId}`, coverBytes);
    await assetStorage.put(`incoming/${epubId}`, epubBytes);
    const envelope = {
      ...input,
      payload: {
        ...input.payload,
        assets: {
          ...input.payload.assets,
          cover: `/api/public/assets/${coverId}`,
          gallery: [],
          private_downloads: manifest,
        },
      },
    };
    await syncPublicationToCommerce(envelope as never);
    return { coverId, epubId };
  };

  const firstIds = await publishVariant(first);
  const secondIds = await publishVariant(second);

  assert.notEqual(firstIds.coverId, secondIds.coverId);
  assert.notEqual(firstIds.epubId, secondIds.epubId);
  for (const [variantId, ids] of [
    [first.variant_id, firstIds],
    [second.variant_id, secondIds],
  ] as const) {
    const assets = await prisma.publicationAsset.findMany({
      where: { variantIdRef: variantId },
    });
    assert.equal(assets.length, 2);
    const cover = assets.find(asset => asset.assetId === ids.coverId);
    const epub = assets.find(asset => asset.assetId === ids.epubId);
    assert.ok(cover);
    assert.ok(epub);
    assert.equal(cover.visibility, "public");
    assert.equal(cover.fileUrl, `/api/public/assets/${ids.coverId}`);
    assert.equal(epub.visibility, "private");
    assert.equal(epub.fileUrl, null);
  }

  assert.equal(await prisma.product.count({
    where: { publicationVariantId: first.variant_id },
  }), 1);
  assert.equal(await prisma.product.count({
    where: { publicationVariantId: second.variant_id },
  }), 1);
});

after(async () => {
  for (const item of cases) await cleanupCase(item);
  await prisma.$disconnect();
});

test("PostgreSQL ingestion replay replaces assets and keeps one stable product", async () => {
  const firstInput = makeInput();
  const first = await syncPublicationToCommerce(firstInput as never);

  assert.equal(first.product.priceCents, 990);
  assert.equal(await prisma.product.count({
    where: { publicationVariantId: firstInput.variant_id },
  }), 1);
  assert.equal(await prisma.publicationAsset.count({
    where: { variantIdRef: firstInput.variant_id },
  }), 2);

  const replay = {
    ...firstInput,
    published_at: "2026-11-12T20:06:00.000000+00:00",
  };
  await syncPublicationToCommerce(replay as never);

  const nextVersion = makeInput({
    title: "Integration test publication",
    projectVersion: "2026-11-12T20:00:01.000000+00:00",
    gallery: [],
    price: 12.5,
  });
  // Reuse the original identity while advancing the frozen project version.
  const updated = {
    ...nextVersion,
    publication_id: firstInput.publication_id,
    variant_id: firstInput.variant_id,
    project_id: firstInput.project_id,
    payload: {
      ...nextVersion.payload,
      project_id: firstInput.project_id,
      ip_slug: firstInput.payload.ip_slug,
      ip_name: firstInput.payload.ip_name,
      project_slug: firstInput.payload.project_slug,
    },
  };
  await syncPublicationToCommerce(updated as never);

  const products = await prisma.product.findMany({
    where: { publicationVariantId: firstInput.variant_id },
  });
  const assets = await prisma.publicationAsset.findMany({
    where: { variantIdRef: firstInput.variant_id },
  });

  assert.equal(products.length, 1);
  assert.equal(products[0].priceCents, 1250);
  assert.equal(assets.length, 1);
  assert.equal(assets[0].role, "COVER");
});

test("PostgreSQL enforces one commercial product per publication variant", async () => {
  const input = makeInput();
  const first = await syncPublicationToCommerce(input as never);

  await assert.rejects(
    prisma.product.create({
      data: {
        publicationVariantId: input.variant_id,
        slug: `${first.product.slug}-duplicate-${randomUUID()}`,
        title: "Duplicate product must be rejected",
        type: "EBOOK",
        priceCents: 990,
        currency: "EUR",
        active: false,
      },
    }),
    (error: unknown) =>
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: string }).code === "P2002",
  );

  assert.equal(
    await prisma.product.count({ where: { publicationVariantId: input.variant_id } }),
    1,
  );
});

test("PostgreSQL transaction rolls back publication, variant and product after asset failure", async () => {
  const input = makeInput({ cover: "https://assets.example.com/force-failure.png" });

  await prisma.$executeRawUnsafe(`
    CREATE OR REPLACE FUNCTION baribudos_test_reject_asset()
    RETURNS trigger AS $$
    BEGIN
      IF NEW."fileUrl" = 'https://assets.example.com/force-failure.png' THEN
        RAISE EXCEPTION 'forced_asset_write_failure';
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TRIGGER baribudos_test_reject_asset_trigger
    BEFORE INSERT ON "PublicationAsset"
    FOR EACH ROW EXECUTE FUNCTION baribudos_test_reject_asset()
  `);

  try {
    await assert.rejects(
      syncPublicationToCommerce(input as never),
      /forced_asset_write_failure/
    );
  } finally {
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS baribudos_test_reject_asset_trigger ON "PublicationAsset"');
    await prisma.$executeRawUnsafe("DROP FUNCTION IF EXISTS baribudos_test_reject_asset()");
  }

  assert.equal(await prisma.intellectualProperty.count({
    where: { slug: input.payload.ip_slug },
  }), 0);
  assert.equal(await prisma.publication.count({
    where: { publicationId: input.publication_id },
  }), 0);
  assert.equal(await prisma.publicationVariant.count({
    where: { variantId: input.variant_id },
  }), 0);
  assert.equal(await prisma.product.count({
    where: { publicationVariantId: input.variant_id },
  }), 0);
  assert.equal(await prisma.publicationAsset.count({
    where: { variantIdRef: input.variant_id },
  }), 0);
});

test("concurrent PostgreSQL deliveries never leave an older frozen version on top", async () => {
  const older = makeInput({
    title: "Concurrent older snapshot",
    projectVersion: "2026-11-12T20:00:00.000000+00:00",
  });
  const newer = {
    ...older,
    project_version: "2026-11-12T20:00:01.000000+00:00",
    checksum: "b".repeat(64),
    payload: { ...older.payload, title: "Concurrent newer snapshot", seo: { ...older.payload.seo, title: "Concurrent newer snapshot" } },
  };

  await Promise.allSettled([
    syncPublicationToCommerce(older as never),
    syncPublicationToCommerce(newer as never),
  ]);

  // Match the Studio sender behavior: a retryable serialization conflict is
  // retried with the exact same frozen envelope after the concurrent race.
  await syncPublicationToCommerce(newer as never);

  const stored = await prisma.publicationVariant.findUnique({
    where: { variantId: older.variant_id },
  });
  assert.ok(stored);

  const storedPayload = stored.payloadJson as Record<string, unknown>;
  const studioMeta = storedPayload._studio as Record<string, unknown>;
  assert.equal(studioMeta.project_version, newer.project_version);

  assert.equal(await prisma.product.count({
    where: { publicationVariantId: older.variant_id },
  }), 1);
});


test("private paid asset replay remains one row and stores no public URL", async () => {
  const input: any = makeInput();
  const bytes = Buffer.from([80, 75, 3, 4, 98, 111, 111, 107]);
  const assetId = "paid_asset_" + randomUUID().replace(/-/g, "");
  assetStorage.objects.set("incoming/" + assetId, bytes);
  input.payload.assets.private_downloads = [makePrivateAsset(assetId, bytes)];
  const first = await syncPublicationToCommerce(input);
  const replay = await syncPublicationToCommerce(input);
  const rows = await prisma.publicationAsset.findMany({ where: { variantIdRef: input.variant_id } });
  const paid = rows.find((row) => row.visibility === "private");
  assert.ok(paid);
  assert.equal(paid.fileUrl, null);
  assert.match(paid.storageKey || "", /^private\//);
  assert.equal(rows.length, 3);
  assert.equal(first.product.id, replay.product.id);
  assert.equal(await prisma.product.count({ where: { publicationVariantId: input.variant_id } }), 1);
  assert.equal(JSON.stringify(first.variant.payloadJson).includes("private_downloads"), false);
});

test("missing and changed private manifest objects fail before catalogue visibility", async () => {
  const missing: any = makeInput();
  const missingId = "missing_asset_" + randomUUID().replace(/-/g, "");
  const bytes = Buffer.from([80, 75, 3, 4, 1]);
  missing.payload.assets.private_downloads = [makePrivateAsset(missingId, bytes)];
  await assert.rejects(syncPublicationToCommerce(missing), /private_asset_missing/);
  assert.equal(await prisma.publication.count({ where: { publicationId: missing.publication_id } }), 0);
  assert.equal(await prisma.product.count({ where: { publicationVariantId: missing.variant_id } }), 0);

  const altered: any = makeInput();
  const alteredId = "altered_asset_" + randomUUID().replace(/-/g, "");
  assetStorage.objects.set("incoming/" + alteredId, Buffer.from("tampered"));
  altered.payload.assets.private_downloads = [makePrivateAsset(alteredId, bytes)];
  await assert.rejects(syncPublicationToCommerce(altered), /private_asset_integrity_mismatch/);
  assert.equal(await prisma.publication.count({ where: { publicationId: altered.publication_id } }), 0);
  assert.equal(await prisma.publicationVariant.count({ where: { variantId: altered.variant_id } }), 0);
  assert.equal(await prisma.product.count({ where: { publicationVariantId: altered.variant_id } }), 0);
});

test("failed private cover asset insert rolls back every new catalogue row", async () => {
  const assetId = "cover_asset_" + randomUUID().replace(/-/g, "");
  const cover = Buffer.from([255, 216, 255, 0]);
  const seed: any = makeInput();
  assetStorage.objects.set("incoming/" + assetId, cover);
  seed.payload.assets.cover = "/api/public/assets/" + assetId;
  seed.payload.assets.private_downloads = [makePrivateAsset(assetId, cover, "PUBLIC_COVER", "image/jpeg")];
  await syncPublicationToCommerce(seed);

  const input: any = makeInput();
  input.payload.assets.cover = "/api/public/assets/" + assetId;
  input.payload.assets.private_downloads = [makePrivateAsset(assetId, cover, "PUBLIC_COVER", "image/jpeg")];
  await assert.rejects(syncPublicationToCommerce(input), /Unique constraint failed/);

  assert.equal(await prisma.intellectualProperty.count({ where: { slug: input.payload.ip_slug } }), 0);
  assert.equal(await prisma.publication.count({ where: { publicationId: input.publication_id } }), 0);
  assert.equal(await prisma.publicationVariant.count({ where: { variantId: input.variant_id } }), 0);
  assert.equal(await prisma.product.count({ where: { publicationVariantId: input.variant_id } }), 0);
  assert.equal(await prisma.publicationAsset.count({ where: { variantIdRef: input.variant_id } }), 0);
});

test("paid downloads are rejected before they can be stored as public asset URLs", async () => {
  const input = makeInput();
  Object.assign(input.payload.assets, {
    downloadable_files: ["https://assets.example.com/private-paid-ebook.epub"],
  });

  await assert.rejects(
    syncPublicationToCommerce(input as never),
    /paid_media_requires_private_asset_contract/,
  );

  assert.equal(await prisma.publication.count({
    where: { publicationId: input.publication_id },
  }), 0);
  assert.equal(await prisma.publicationVariant.count({
    where: { variantId: input.variant_id },
  }), 0);
  assert.equal(await prisma.publicationAsset.count({
    where: { variantIdRef: input.variant_id },
  }), 0);
});
