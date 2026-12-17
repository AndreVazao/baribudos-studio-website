import { NextResponse } from "next/server";
import { assertStudioApiKey } from "@/lib/auth";
import { getStudioAssetStorage } from "@/lib/studio-asset-storage-provider";
import { receiveStudioAsset, studioAssetErrorStatus } from "@/lib/studio-asset-receiver";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PUT(
  request: Request,
  context: { params: { assetId: string } },
) {
  try {
    assertStudioApiKey(request);
    const result = await receiveStudioAsset(
      request,
      getStudioAssetStorage(),
      context.params.assetId,
      {
        maxBytes: Number(process.env.STUDIO_ASSET_MAX_BYTES || 100 * 1024 * 1024),
        authenticate: () => assertStudioApiKey(request),
      },
    );
    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  } catch (error) {
    const status = studioAssetErrorStatus(error);
    return NextResponse.json(
      { ok: false, error: status >= 500 ? "asset_receive_failed" : error instanceof Error ? error.message : "asset_receive_failed" },
      { status },
    );
  }
}
