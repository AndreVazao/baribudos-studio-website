import { createHash, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import type { StudioAssetStorage } from "./studio-asset-storage";

export type StudioAssetReceiveOptions = {
  maxBytes?: number;
  authenticate: () => void;
};

const MIME_SIGNATURES: Record<string, (bytes: Buffer) => boolean> = {
  "image/jpeg": (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/png": (b) => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])),
  "image/webp": (b) => b.length >= 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP",
  "application/pdf": (b) => b.length >= 5 && b.toString("ascii", 0, 5) === "%PDF-",
  "application/epub+zip": (b) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04,
  "application/zip": (b) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04,
  "audio/mpeg": (b) => b.length >= 3 && (b.toString("ascii", 0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)),
  "audio/wav": (b) => b.length >= 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WAVE",
  "video/mp4": (b) => b.length >= 12 && b.toString("ascii", 4, 8) === "ftyp",
};

function fail(status: number, error: string): never {
  throw Object.assign(new Error(error), { status });
}

function safeDigestEqual(expectedHex: string, actualHex: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(expectedHex)) return false;
  const expected = Buffer.from(expectedHex, "hex");
  const actual = Buffer.from(actualHex, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

async function readBoundedBody(request: Request, maxBytes: number): Promise<Buffer> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null) {
    if (!/^\d+$/.test(declaredLength)) fail(400, "invalid_content_length");
    if (Number(declaredLength) > maxBytes) fail(413, "asset_too_large");
  }
  if (!request.body) fail(400, "asset_body_required");
  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        fail(413, "asset_too_large");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) fail(400, "asset_body_required");
  return Buffer.concat(chunks, total);
}

export async function receiveStudioAsset(
  request: Request,
  storage: StudioAssetStorage,
  assetId: string,
  options: StudioAssetReceiveOptions,
): Promise<{ asset_id: string; sha256: string; content_type: string; size: number; storage_key: string }> {
  options.authenticate();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{7,127}$/.test(assetId)) fail(400, "invalid_asset_id");

  const contentType = (request.headers.get("x-asset-content-type") || "").split(";")[0].trim().toLowerCase();
  const signatureCheck = MIME_SIGNATURES[contentType];
  if (!signatureCheck) fail(415, "unsupported_asset_content_type");

  const declaredSize = request.headers.get("x-asset-size");
  if (!declaredSize || !/^\d+$/.test(declaredSize)) fail(400, "invalid_asset_size");
  const maxBytes = Math.max(1, Math.min(options.maxBytes ?? 100 * 1024 * 1024, 500 * 1024 * 1024));
  const size = Number(declaredSize);
  if (!Number.isSafeInteger(size) || size < 1) fail(400, "invalid_asset_size");
  if (size > maxBytes) fail(413, "asset_too_large");

  const expectedDigest = request.headers.get("x-asset-sha256") || "";
  if (!/^[a-f0-9]{64}$/i.test(expectedDigest)) fail(400, "invalid_asset_sha256");

  const bytes = await readBoundedBody(request, maxBytes);
  if (bytes.length !== size) fail(400, "asset_size_mismatch");

  const actualDigest = createHash("sha256").update(bytes).digest("hex");
  if (!safeDigestEqual(expectedDigest, actualDigest)) fail(422, "asset_sha256_mismatch");
  if (!signatureCheck(bytes)) fail(415, "asset_content_type_mismatch");

  const storageKey = `incoming/${assetId}`;
  await storage.put(storageKey, bytes);
  return {
    asset_id: assetId,
    sha256: actualDigest,
    content_type: contentType,
    size: bytes.length,
    storage_key: storageKey,
  };
}

export function studioAssetErrorStatus(error: unknown): number {
  if (error && typeof error === "object" && "status" in error) {
    const status = Number(error.status);
    if (Number.isInteger(status) && status >= 400 && status <= 599) return status;
  }
  return 500;
}
