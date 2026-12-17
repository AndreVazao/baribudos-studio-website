import { createHash, timingSafeEqual } from "node:crypto";
function digestMatches(bytes, expected) {
  const actual = createHash("sha256").update(bytes).digest();
  const wanted = Buffer.from(expected, "hex");
  return wanted.length === actual.length && timingSafeEqual(wanted, actual);
}
const roleMimeAllowlist = {
  PUBLIC_COVER: new Set(["image/jpeg", "image/png", "image/webp"]),
  PAID_EBOOK: new Set(["application/epub+zip"]),
  PAID_AUDIOBOOK: new Set(["audio/mpeg", "audio/wav"]),
  PAID_VIDEO: new Set(["video/mp4"]),
};
function signatureMatches(bytes, mime) {
  if (mime === "image/jpeg") return bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (mime === "image/png") return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if (mime === "image/webp") return bytes.length >= 12 && bytes.toString("ascii",0,4) === "RIFF" && bytes.toString("ascii",8,12) === "WEBP";
  if (mime === "application/epub+zip") return bytes.length >= 4 && bytes[0] === 80 && bytes[1] === 75;
  if (mime === "audio/mpeg") return bytes.length >= 3 && (bytes.subarray(0,3).toString("ascii") === "ID3" || (bytes[0] === 255 && (bytes[1] & 224) === 224));
  if (mime === "audio/wav") return bytes.length >= 12 && bytes.toString("ascii",0,4) === "RIFF" && bytes.toString("ascii",8,12) === "WAVE";
  if (mime === "video/mp4") return bytes.length >= 12 && bytes.toString("ascii",4,8) === "ftyp";
  return false;
}
export async function verifyAndStagePrivateAssets(manifest, variantId, storage) {
  if (!Array.isArray(manifest)) throw new TypeError("private_asset_manifest_invalid");
  const ids = new Set();
  const verified = [];
  for (const asset of manifest) {
    if (!asset || typeof asset.asset_id !== "string" || ids.has(asset.asset_id)) throw new Error("private_asset_manifest_duplicate_or_invalid_id");
    ids.add(asset.asset_id);
    if (!roleMimeAllowlist[asset.role]?.has(asset.content_type)) throw new Error(`private_asset_role_content_type_mismatch:${asset.asset_id}`);
    const bytes = await storage.read(`incoming/${asset.asset_id}`);
    if (!bytes) throw new Error(`private_asset_missing:${asset.asset_id}`);
    if (bytes.length !== asset.size || !digestMatches(bytes, asset.sha256)) throw new Error(`private_asset_integrity_mismatch:${asset.asset_id}`);
    if (!signatureMatches(bytes, asset.content_type)) throw new Error(`private_asset_type_mismatch:${asset.asset_id}`);
    const prefix = asset.role === "PUBLIC_COVER" ? "public" : "private";
    verified.push({ ...asset, storage_key: `${prefix}/${variantId}/${asset.asset_id}/${asset.sha256.toLowerCase()}`, bytes });
  }
  for (const asset of verified) await storage.put(asset.storage_key, asset.bytes);
  return verified.map(({ bytes, ...asset }) => asset);
}
