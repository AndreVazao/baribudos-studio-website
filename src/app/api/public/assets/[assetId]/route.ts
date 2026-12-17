import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getStudioAssetStorage } from "@/lib/studio-asset-storage-provider";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(_request: Request, { params }: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await params;
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(assetId)) return new NextResponse(null, { status: 404 });
  const asset = await prisma.publicationAsset.findFirst({
    where: { assetId, visibility: "public", storageKey: { not: null }, variant: { published: true } },
    select: { storageKey: true, mimeType: true },
  });
  if (!asset?.storageKey) return new NextResponse(null, { status: 404 });
  const bytes = await getStudioAssetStorage().read(asset.storageKey);
  if (!bytes) return new NextResponse(null, { status: 404 });
  return new NextResponse(new Uint8Array(bytes), { headers: {
    "Content-Type": asset.mimeType || "application/octet-stream", "Content-Length": String(bytes.length),
    "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=31536000, immutable",
  }});
}
