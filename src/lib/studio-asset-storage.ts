import type { Buffer } from "node:buffer";

/**
 * Replaceable byte-storage boundary for Studio-originated publication assets.
 *
 * Implementations must not expose public URLs. Callers address objects by an
 * opaque, validated storage key and receive bytes only through trusted server
 * code. Production storage must implement this same interface explicitly.
 */
export interface StudioAssetStorage {
  put(key: string, bytes: Buffer): Promise<void>;
  read(key: string): Promise<Buffer | null>;
  /** Optional inclusive byte-range read for resumable delivery. */
  readRange?(key: string, start: number, end?: number): Promise<Buffer | null>;
  remove(key: string): Promise<void>;
  has(key: string): Promise<boolean>;
}

/** Reject path syntax here as well as in every concrete storage adapter. */
export function assertStudioAssetStorageKey(key: string): void {
  if (
    typeof key !== "string" ||
    key.length < 1 ||
    key.length > 200 ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(key) ||
    key.split("/").some((part) => part === "." || part === ".." || part.length === 0)
  ) {
    throw new Error("invalid_studio_asset_storage_key");
  }
}
