import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth-session";
import { getStudioAssetStorage } from "@/lib/studio-asset-storage-provider";
import {
  findPurchasedPrivateAsset,
  recordPrivateAssetDeliveryAudit,
} from "@/lib/private-asset-delivery";
import { parseSingleByteRange } from "@/lib/private-asset-range.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const allowedMimeByRole: Record<string, string[]> = {
  PAID_EBOOK: ["application/epub+zip"],
  PAID_AUDIOBOOK: ["audio/mpeg", "audio/wav"],
  PAID_VIDEO: ["video/mp4"],
};

const extensionByMime: Record<string, string> = {
  "application/epub+zip": "epub",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "video/mp4": "mp4",
};

type PrivateDownloadDependencies = {
  getCurrentUser: () => Promise<{ id?: string; isActive?: boolean } | null>;
  findPurchasedPrivateAsset: typeof findPurchasedPrivateAsset;
  getStorage: typeof getStudioAssetStorage;
  recordAudit: typeof recordPrivateAssetDeliveryAudit;
};

const productionDependencies: PrivateDownloadDependencies = {
  getCurrentUser,
  findPurchasedPrivateAsset,
  getStorage: getStudioAssetStorage,
  recordAudit: recordPrivateAssetDeliveryAudit,
};

/** Injectable boundary keeps the production route testable without mocking auth globals. */
export async function handlePrivateAssetDownload(
  request: Request,
  assetId: string,
  dependencies: PrivateDownloadDependencies = productionDependencies,
): Promise<Response> {
  const safeAssetId = typeof assetId === "string" && assetId.length <= 128 ? assetId : "invalid";
  const audit = async (event: Parameters<typeof recordPrivateAssetDeliveryAudit>[0]) => {
    // Fail closed: never release paid bytes if the delivery event cannot be recorded.
    await dependencies.recordAudit(event);
  };

  try {
    const user = await dependencies.getCurrentUser();
    if (!user?.id || !user.isActive) {
      await audit({
        assetId: safeAssetId,
        outcome: "DENIED",
        reasonCode: "authentication_required",
        httpStatus: 401,
      });
      return NextResponse.json({ error: "authentication_required" }, { status: 401 });
    }

    const asset = await dependencies.findPurchasedPrivateAsset(user.id, assetId);
    if (!asset) {
      await audit({
        userId: user.id,
        assetId: safeAssetId,
        outcome: "DENIED",
        reasonCode: "valid_variant_purchase_required",
        httpStatus: 404,
      });
      return new NextResponse(null, { status: 404 });
    }

    let bytes: Buffer | null;
    try {
      bytes = await dependencies.getStorage().read(asset.storageKey);
    } catch {
      await audit({
        userId: user.id,
        assetId,
        variantId: asset.variantId,
        outcome: "STORAGE_ERROR",
        reasonCode: "private_storage_unavailable",
        httpStatus: 503,
      });
      return NextResponse.json({ error: "download_temporarily_unavailable" }, { status: 503 });
    }

    if (!bytes) {
      await audit({
        userId: user.id,
        assetId,
        variantId: asset.variantId,
        outcome: "STORAGE_ERROR",
        reasonCode: "private_object_missing",
        httpStatus: 404,
      });
      return new NextResponse(null, { status: 404 });
    }

    const rangeHeader = request.headers.get("range");
    let start = 0;
    let end = bytes.length - 1;
    let status = 200;
    if (rangeHeader !== null) {
      const parsed = parseSingleByteRange(rangeHeader, bytes.length);
      if (parsed.kind !== "valid") {
        await audit({
          userId: user.id,
          assetId,
          variantId: asset.variantId,
          outcome: "RANGE_REJECTED",
          reasonCode: "invalid_or_unsupported_range",
          httpStatus: 416,
          rangeHeader,
        });
        return new NextResponse(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${bytes.length}`, "Accept-Ranges": "bytes" },
        });
      }
      start = parsed.start;
      end = parsed.end;
      status = 206;
    }

    const body = bytes.subarray(start, end + 1);
    const extension = extensionByMime[asset.mimeType];
    if (!extension || !allowedMimeByRole[asset.role]?.includes(asset.mimeType)) {
      await audit({
        userId: user.id,
        assetId,
        variantId: asset.variantId,
        outcome: "DENIED",
        reasonCode: "unsupported_private_asset_mime",
        httpStatus: 415,
      });
      return new NextResponse(null, { status: 415 });
    }

    await audit({
      userId: user.id,
      assetId,
      variantId: asset.variantId,
      outcome: "DELIVERED",
      httpStatus: status,
      bytesServed: body.length,
      rangeHeader,
    });

    const headers = new Headers({
      "Content-Type": asset.mimeType,
      "Content-Length": String(body.length),
      "Content-Disposition": `attachment; filename="baribudos-${asset.assetId}.${extension}"`,
      "Accept-Ranges": "bytes",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store, no-transform",
      "Pragma": "no-cache",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
    if (status === 206) headers.set("Content-Range", `bytes ${start}-${end}/${bytes.length}`);
    return new NextResponse(new Uint8Array(body), { status, headers });
  } catch {
    return NextResponse.json({ error: "download_temporarily_unavailable" }, { status: 503 });
  }
}

export async function GET(
  request: Request,
  context: { params: Promise<{ assetId: string }> },
) {
  const { assetId } = await context.params;
  return handlePrivateAssetDownload(request, assetId);
}
