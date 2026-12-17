import { prisma } from "@/lib/prisma";

const PAID_ROLES = ["PAID_EBOOK", "PAID_AUDIOBOOK", "PAID_VIDEO"] as const;

export type AuthorizedPrivateAsset = {
  assetId: string;
  storageKey: string;
  mimeType: string;
  role: string;
  variantId: string;
  variantSlug: string;
};

export async function findPurchasedPrivateAsset(
  userId: string,
  assetId: string,
  db: typeof prisma = prisma,
): Promise<AuthorizedPrivateAsset | null> {
  if (!userId || !/^[A-Za-z0-9_-]{8,128}$/.test(assetId)) return null;

  const asset = await db.publicationAsset.findFirst({
    where: {
      assetId,
      visibility: "private",
      storageKey: { not: null },
      role: { in: [...PAID_ROLES] },
      variant: {
        is: {
          products: {
            some: {
              libraryEntries: { some: { userId, revokedAt: null } },
              checkoutItems: {
                some: {
                  checkout: { is: { userId, status: "PAID" } },
                },
              },
            },
          },
        },
      },
    },
    select: {
      assetId: true,
      storageKey: true,
      mimeType: true,
      role: true,
      variant: { select: { variantId: true, slug: true } },
    },
  });

  if (!asset?.assetId || !asset.storageKey || !asset.mimeType) return null;
  return {
    assetId: asset.assetId,
    storageKey: asset.storageKey,
    mimeType: asset.mimeType,
    role: asset.role,
    variantId: asset.variant.variantId,
    variantSlug: asset.variant.slug,
  };
}

export async function recordPrivateAssetDeliveryAudit(
  event: {
    userId?: string | null;
    assetId: string;
    variantId?: string | null;
    outcome: "DELIVERED" | "DENIED" | "RANGE_REJECTED" | "STORAGE_ERROR";
    reasonCode?: string | null;
    httpStatus: number;
    bytesServed?: number;
    rangeHeader?: string | null;
  },
  db: typeof prisma = prisma,
): Promise<void> {
  await db.privateAssetDeliveryAudit.create({
    data: {
      userId: event.userId ?? null,
      assetId: event.assetId.slice(0, 128),
      variantId: event.variantId ?? null,
      outcome: event.outcome,
      reasonCode: event.reasonCode ?? null,
      httpStatus: event.httpStatus,
      bytesServed: event.bytesServed ?? 0,
      rangeHeader: event.rangeHeader?.slice(0, 128) ?? null,
    },
  });
}
