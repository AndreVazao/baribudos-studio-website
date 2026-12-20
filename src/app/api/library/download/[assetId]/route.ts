import { handlePrivateAssetDownload } from "@/lib/private-asset-download";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ assetId: string }> },
) {
  const { assetId } = await context.params;
  return handlePrivateAssetDownload(request, assetId);
}
