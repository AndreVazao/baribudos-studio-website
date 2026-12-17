import { prisma } from "@/lib/prisma";

export async function getPublicVariantBySlug(slug: string) {
  return prisma.publicationVariant.findFirst({
    where: { slug, published: true },
    include: { assets: { where: { visibility: "public" } }, products: true },
  });
}

export async function getPublicVariantByVariantId(variantId: string) {
  return prisma.publicationVariant.findFirst({
    where: { variantId, published: true },
    include: { assets: { where: { visibility: "public" } }, products: true, publication: true },
  });
}
