import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { prisma } from "@/lib/prisma";
import { configureStudioAssetStorage } from "@/lib/studio-asset-storage-provider";
import { syncPublicationToCommerce } from "@/lib/sync-commerce";
import { fulfillPaidCheckout } from "@/lib/payment-fulfillment";
import { processStripeReversal } from "@/lib/payment-reversal";
import { findPurchasedPrivateAsset, recordPrivateAssetDeliveryAudit } from "@/lib/private-asset-delivery";
import { handlePrivateAssetDownload } from "@/app/api/library/download/[assetId]/route";
import { GET as getPublicAsset } from "@/app/api/public/assets/[assetId]/route";
import { PUT as receiveStudioAsset } from "@/app/api/studio/assets/[assetId]/route";

class IsolatedMemoryAssetStorage {
  readonly objects = new Map<string, Buffer>();
  async put(key: string, bytes: Buffer) { this.objects.set(key, Buffer.from(bytes)); }
  async read(key: string) {
    const value = this.objects.get(key);
    return value ? Buffer.from(value) : null;
  }
  async remove(key: string) { this.objects.delete(key); }
  async has(key: string) { return this.objects.has(key); }
}

const storage = new IsolatedMemoryAssetStorage();
configureStudioAssetStorage(storage);
const studioApiKey = process.env.STUDIO_PUBLISH_API_KEY || "local-e2e-studio-key";
process.env.STUDIO_PUBLISH_API_KEY ||= studioApiKey;

const suffix = randomUUID().replace(/-/g, "");
const publicationId = `e2e-publication-${suffix}`;
const variantId = `e2e-variant-${suffix}`;
const projectId = `e2e-project-${suffix}`;
const ipSlug = `e2e-book-${suffix}`;
const buyerEmail = `e2e-buyer-${suffix}@example.test`;
const strangerEmail = `e2e-stranger-${suffix}@example.test`;
const coverId = `coverasset_${suffix}`;
const epubId = `epubasset_${suffix}`;
const refundEventId = `evt-e2e-refund-${suffix}`;
const coverBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x42, 0x41, 0x52, 0x49]);
const epubBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x42, 0x41, 0x52, 0x49, 0x42, 0x55, 0x44, 0x4f, 0x53]);
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const manifest = [
  { asset_id: coverId, role: "PUBLIC_COVER", content_type: "image/jpeg", size: coverBytes.length, sha256: sha256(coverBytes) },
  { asset_id: epubId, role: "PAID_EBOOK", content_type: "application/epub+zip", size: epubBytes.length, sha256: sha256(epubBytes) },
];

let buyerId = "";
let strangerId = "";
let ipId = "";
let checkoutId = "";
let productId = "";

function studioDerivedEnvelope() {
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/studio-package-website-contract-v1.json", import.meta.url), "utf8"));
  const payload = structuredClone(fixture.website_payload);
  // The checked-in Studio fixture records the historical mapper output. The
  // E2E adapter replaces its local filesystem EPUB path with the private-byte
  // manifest contract now consumed by the Website.
  payload.project_id = projectId;
  payload.project_slug = projectId;
  payload.ip_slug = ipSlug;
  payload.ip_name = "E2E local book";
  payload.title = "Baribudos E2E local book";
  payload.seo.title = payload.title;
  payload.assets.cover = `/api/public/assets/${coverId}`;
  payload.assets.downloadable_files = [];
  payload.assets.private_downloads = manifest;
  return {
    ok: true,
    schema_version: "website_ingest_v1",
    publication_id: publicationId,
    variant_id: variantId,
    project_id: projectId,
    project_version: "2026-12-17T00:00:00.000Z",
    published_at: "2026-12-17T00:01:00.000Z",
    checksum: "e".repeat(64),
    payload,
    related_variants: [],
    related_projects: [],
    asset_manifest: null,
    branding_pack: null,
    marketplace_visuals: null,
  };
}

after(async () => {
  if (refundEventId) await prisma.paymentWebhookEvent.deleteMany({ where: { provider: "STRIPE", eventId: refundEventId } });
  if (checkoutId) await prisma.checkout.deleteMany({ where: { id: checkoutId } });
  if (buyerId || strangerId) await prisma.customerLibrary.deleteMany({ where: { userId: { in: [buyerId, strangerId].filter(Boolean) } } });
  if (variantId) await prisma.publicationAsset.deleteMany({ where: { variantIdRef: variantId } });
  if (productId) await prisma.product.deleteMany({ where: { id: productId } });
  if (variantId) await prisma.publicationVariant.deleteMany({ where: { variantId } });
  if (publicationId) await prisma.publication.deleteMany({ where: { publicationId } });
  if (ipId) await prisma.intellectualProperty.deleteMany({ where: { id: ipId } });
  if (buyerId) await prisma.user.deleteMany({ where: { id: buyerId } });
  if (strangerId) await prisma.user.deleteMany({ where: { id: strangerId } });
  await prisma.$disconnect();
});

test("Studio package -> private ingest -> public catalogue/cover -> paid download -> refund revocation", async () => {
  const envelope = studioDerivedEnvelope();
  for (const [asset, bytes] of [[manifest[0], coverBytes], [manifest[1], epubBytes]] as const) {
    const upload = await receiveStudioAsset(
      new Request(`http://localhost/api/studio/assets/${asset.asset_id}`, {
        method: "PUT",
        headers: {
          "x-studio-api-key": studioApiKey,
          "x-asset-content-type": asset.content_type,
          "x-asset-size": String(asset.size),
          "x-asset-sha256": asset.sha256,
          "content-type": "application/octet-stream",
        },
        body: bytes,
      }),
      { params: { assetId: asset.asset_id } },
    );
    assert.equal(upload.status, 201);
  }

  const ingested = await syncPublicationToCommerce(envelope as never);
  productId = ingested.product.id;
  ipId = ingested.ip.id;

  assert.equal(ingested.variant.published, true);
  assert.equal(ingested.product.active, true);
  assert.equal(ingested.product.priceCents, 499);
  assert.equal(await prisma.product.count({ where: { publicationVariantId: variantId, active: true } }), 1);

  const storedAssets = await prisma.publicationAsset.findMany({ where: { variantIdRef: variantId } });
  const cover = storedAssets.find((asset) => asset.assetId === coverId);
  const paid = storedAssets.find((asset) => asset.assetId === epubId);
  assert.ok(cover);
  assert.ok(paid);
  assert.equal(cover.visibility, "public");
  assert.equal(cover.fileUrl, `/api/public/assets/${coverId}`);
  assert.equal(paid.visibility, "private");
  assert.equal(paid.fileUrl, null);
  assert.match(paid.storageKey ?? "", /^private\//);
  assert.equal(JSON.stringify(ingested.variant.payloadJson).includes(epubId), false);
  assert.equal(JSON.stringify(ingested.variant.payloadJson).includes("downloadable_files"), true);

  const publicResponse = await getPublicAsset(new Request("http://localhost/api/public/assets/" + coverId), {
    params: Promise.resolve({ assetId: coverId }),
  });
  assert.equal(publicResponse.status, 200);
  assert.deepEqual(Buffer.from(await publicResponse.arrayBuffer()), coverBytes);

  const buyer = await prisma.user.create({ data: { email: buyerEmail, passwordHash: "local-e2e-only" } });
  const stranger = await prisma.user.create({ data: { email: strangerEmail, passwordHash: "local-e2e-only" } });
  buyerId = buyer.id;
  strangerId = stranger.id;
  const checkout = await prisma.checkout.create({
    data: {
      userId: buyerId,
      provider: "STRIPE",
      providerRef: `cs_local_e2e_${suffix}`,
      amountCents: 499,
      currency: "EUR",
      status: "PENDING",
      items: { create: [{ productId, quantity: 1, unitAmountCents: 499 }] },
    },
  });
  checkoutId = checkout.id;

  const paidResult = await prisma.$transaction((tx) => fulfillPaidCheckout(tx, {
    checkoutId,
    provider: "STRIPE",
    providerRef: checkout.providerRef!,
  }));
  assert.deepEqual(paidResult, { ok: true, alreadyPaid: false });

  const downloadDependencies = (userId: string) => ({
    getCurrentUser: async () => ({ id: userId, isActive: true }),
    findPurchasedPrivateAsset,
    getStorage: () => storage,
    recordAudit: recordPrivateAssetDeliveryAudit,
  });
  const buyerDownload = await handlePrivateAssetDownload(
    new Request("http://localhost/api/library/download/" + epubId),
    epubId,
    downloadDependencies(buyerId),
  );
  assert.equal(buyerDownload.status, 200);
  assert.match(buyerDownload.headers.get("content-disposition") ?? "", /\.epub"/);
  const downloadedBytes = Buffer.from(await buyerDownload.arrayBuffer());
  assert.deepEqual(downloadedBytes, epubBytes);
  assert.equal(downloadedBytes.length, manifest[1].size);
  assert.equal(sha256(downloadedBytes), manifest[1].sha256);

  const strangerDownload = await handlePrivateAssetDownload(
    new Request("http://localhost/api/library/download/" + epubId),
    epubId,
    downloadDependencies(strangerId),
  );
  assert.equal(strangerDownload.status, 404);

  const refund = await processStripeReversal({
    eventId: refundEventId,
    eventType: "charge.refunded",
    checkoutId,
    kind: "REFUNDED",
  });
  assert.deepEqual(refund, { ok: true, duplicate: false });
  assert.equal((await prisma.checkout.findUnique({ where: { id: checkoutId } }))?.status, "REFUNDED");
  assert.equal(await findPurchasedPrivateAsset(buyerId, epubId), null);
  assert.equal(await findPurchasedPrivateAsset(strangerId, epubId), null);
  const refundedDownload = await handlePrivateAssetDownload(
    new Request("http://localhost/api/library/download/" + epubId),
    epubId,
    downloadDependencies(buyerId),
  );
  assert.equal(refundedDownload.status, 404);
});
