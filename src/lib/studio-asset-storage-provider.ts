import type { StudioAssetStorage } from "./studio-asset-storage";
import { createS3CompatibleStudioAssetStorageFromEnv } from "./s3-compatible-studio-asset-storage";

let configuredStorage: StudioAssetStorage | null = null;

/** Explicitly injected storage takes precedence; no local/public fallback exists. */
export function configureStudioAssetStorage(storage: StudioAssetStorage): void {
  configuredStorage = storage;
}

/**
 * Lazily installs the private S3-compatible adapter from server-only environment
 * settings. Missing settings remain unavailable; partial settings throw closed.
 */
export function getStudioAssetStorage(): StudioAssetStorage {
  if (!configuredStorage) {
    const fromEnvironment = createS3CompatibleStudioAssetStorageFromEnv();
    if (fromEnvironment) configuredStorage = fromEnvironment;
  }
  if (!configuredStorage) {
    throw Object.assign(new Error("studio_asset_storage_not_configured"), { status: 503 });
  }
  return configuredStorage;
}
