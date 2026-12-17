import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { prisma } from "@/lib/prisma";
import { findPurchasedPrivateAsset, recordPrivateAssetDeliveryAudit } from "@/lib/private-asset-delivery";
import { fulfillPaidCheckout } from "@/lib/payment-fulfillment";

const suffix = randomUUID().replace(/-/g, "");
const userAEmail = `private-delivery-a-${suffix}@example.test`;
const userBEmail = `private-delivery-b-${suffix}@example.test`;
let userAId = "";
let userBId = "";
let ipSlug = "";
let publicationId = "";
const variants: Array<{ variantId: string; slug: string; productId: string; assetId: string }> = [];
const checkouts: string[] = [];
const libraryIds: string[] = [];

before(async () => {
  const userA = await prisma.user.create({ data: { email: userAEmail, passwordHash: "local-test-only" } });
  const userB = await prisma.user.create({ data: { email: userBEmail, passwordHash: "local-test-only" } });
  userAId = userA.id;
  userBId = userB.id;
  ipSlug = `private-delivery-${suffix}`;
  await prisma.intellectualProperty.create({ data: { slug: ipSlug, name: "Private delivery test" } });
  publicationId = `private-delivery-publication-${suffix}`;
  await prisma.publication.create({
    data: {
      publicationId, projectId: `project-${suffix}`, projectSlug: `project-${suffix}`,
      channel: "website", language: "pt-PT", status: "published", payloadJson: {}, ipId: (await prisma.intellectualProperty.findUniqueOrThrow({ where: { slug: ipSlug } })).id,
    },
  });

  const definitions = [
    { key: "a", owner: userAId, checkoutStatus: "PAID" as const, libraryRevoked: false },
    { key: "b", owner: userBId, checkoutStatus: "PAID" as const, libraryRevoked: false },
    { key: "refunded", owner: userAId, checkoutStatus: "REFUNDED" as const, libraryRevoked: false },
    { key: "revoked", owner: userAId, checkoutStatus: "REVOKED" as const, libraryRevoked: false },
    { key: "entitlement-revoked", owner: userAId, checkoutStatus: "PAID" as const, libraryRevoked: true },
    { key: "never-purchased", owner: userAId, checkoutStatus: null, libraryRevoked: false },
  ];

  for (const definition of definitions) {
    const variantId = `private-delivery-variant-${definition.key}-${suffix}`;
    const slug = `private-delivery-${definition.key}-${suffix}`;
    const variant = await prisma.publicationVariant.create({
      data: {
        publicationIdRef: publicationId, variantId, projectId: `project-${suffix}`, projectSlug: `project-${suffix}`,
        channel: "website", language: "pt-PT", format: "ebook", slug, title: `Private test ${definition.key}`,
        description: "Local integration test", price: 100, currency: "EUR", payloadJson: {}, published: true,
      },
    });
    const product = await prisma.product.create({
      data: { publicationVariantId: variant.variantId, slug, title: variant.title, type: "EBOOK", priceCents: 100, currency: "EUR", active: true },
    });
    const assetId = `private_asset_${definition.key.replace(/[^a-z-]/g, "")}_${suffix}`;
    await prisma.publicationAsset.create({
      data: {
        variantIdRef: variant.variantId, role: "PAID_EBOOK", assetId,
        storageKey: `private/${variant.variantId}/${assetId}/testdigest`,
        visibility: "private", mimeType: "application/epub+zip", fileUrl: null,
      },
    });
    variants.push({ variantId: variant.variantId, slug, productId: product.id, assetId });

    if (definition.checkoutStatus) {
      const checkout = await prisma.checkout.create({
        data: {
          userId: definition.owner, provider: "STRIPE", providerRef: `local-${definition.key}-${suffix}`,
          amountCents: 100, currency: "EUR", status: definition.checkoutStatus,
          items: { create: [{ productId: product.id, quantity: 1, unitAmountCents: 100 }] },
        },
      });
      checkouts.push(checkout.id);
      const entry = await prisma.customerLibrary.create({
        data: {
          userId: definition.owner, productId: product.id,
          ...(definition.libraryRevoked ? { revokedAt: new Date(), revocationReason: "local_test_revocation" } : {}),
        },
      });
      libraryIds.push(entry.id);
    }
  }
});

after(async () => {
  await prisma.privateAssetDeliveryAudit.deleteMany({ where: { assetId: { startsWith: "private_asset_" } } });
  if (userAId || userBId) await prisma.checkout.deleteMany({ where: { userId: { in: [userAId, userBId] } } });
  if (userAId || userBId) await prisma.customerLibrary.deleteMany({ where: { userId: { in: [userAId, userBId] } } });
  for (const item of variants) {
    await prisma.publicationAsset.deleteMany({ where: { assetId: item.assetId } });
    await prisma.product.deleteMany({ where: { id: item.productId } });
    await prisma.publicationVariant.deleteMany({ where: { variantId: item.variantId } });
  }
  if (publicationId) await prisma.publication.deleteMany({ where: { publicationId } });
  if (ipSlug) await prisma.intellectualProperty.deleteMany({ where: { slug: ipSlug } });
  if (userAId) await prisma.user.deleteMany({ where: { id: userAId } });
  if (userBId) await prisma.user.deleteMany({ where: { id: userBId } });
  await prisma.$disconnect();
});

test("only the buyer of the exact variant can resolve its private EPUB", async () => {
  const assetA = variants.find((item) => item.slug.includes("-a-"))!;
  const assetB = variants.find((item) => item.slug.includes("-b-"))!;
  assert.ok(await findPurchasedPrivateAsset(userAId, assetA.assetId));
  assert.ok(await findPurchasedPrivateAsset(userBId, assetB.assetId));
  assert.equal(await findPurchasedPrivateAsset(userBId, assetA.assetId), null);
  assert.equal(await findPurchasedPrivateAsset(userAId, assetB.assetId), null);
  assert.equal(await findPurchasedPrivateAsset("unknown-user", assetA.assetId), null);
});

test("refunded, revoked checkout, revoked library entitlement and no-purchase are denied", async () => {
  for (const key of ["refunded", "revoked", "entitlement-revoked", "never-purchased"]) {
    const item = variants.find((variant) => variant.slug.includes(`-${key}-`))!;
    assert.equal(await findPurchasedPrivateAsset(userAId, item.assetId), null, key);
  }
});

test("a fresh validated purchase restores a previously revoked library entitlement", async () => {
  const item = variants.find((variant) => variant.slug.includes("-entitlement-revoked-"))!;
  const checkout = await prisma.checkout.create({
    data: {
      userId: userAId,
      provider: "STRIPE",
      providerRef: `local-repurchase-${suffix}`,
      amountCents: 100,
      currency: "EUR",
      status: "PENDING",
      items: { create: [{ productId: item.productId, quantity: 1, unitAmountCents: 100 }] },
    },
  });
  const result = await prisma.$transaction((tx) => fulfillPaidCheckout(tx, {
    checkoutId: checkout.id,
    provider: "STRIPE",
    providerRef: checkout.providerRef!,
  }));
  assert.deepEqual(result, { ok: true, alreadyPaid: false });
  assert.ok(await findPurchasedPrivateAsset(userAId, item.assetId));
  const entitlement = await prisma.customerLibrary.findUnique({
    where: { userId_productId: { userId: userAId, productId: item.productId } },
  });
  assert.equal(entitlement?.revokedAt, null);
  assert.equal(entitlement?.revocationReason, null);
});

test("each delivery and denial can be audited without recording storage keys", async () => {
  const assetA = variants.find((item) => item.slug.includes("-a-"))!;
  await recordPrivateAssetDeliveryAudit({
    userId: userAId, assetId: assetA.assetId, variantId: assetA.variantId,
    outcome: "DELIVERED", httpStatus: 206, bytesServed: 32, rangeHeader: "bytes=0-31",
  });
  await recordPrivateAssetDeliveryAudit({
    userId: userBId, assetId: assetA.assetId,
    outcome: "DENIED", reasonCode: "valid_variant_purchase_required", httpStatus: 404,
  });
  const events = await prisma.privateAssetDeliveryAudit.findMany({ where: { assetId: assetA.assetId }, orderBy: { createdAt: "asc" } });
  assert.equal(events.length, 2);
  assert.equal(events[0].outcome, "DELIVERED");
  assert.equal(events[0].httpStatus, 206);
  assert.equal(events[0].bytesServed, 32);
  assert.equal(events[0].rangeHeader, "bytes=0-31");
  assert.equal(events[1].outcome, "DENIED");
  assert.equal(JSON.stringify(events).includes("storageKey"), false);
});
