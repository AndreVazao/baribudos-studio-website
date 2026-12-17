import type { StudioAssetStorage } from "./studio-asset-storage";

let configuredStorage: StudioAssetStorage | null = null;

/** Storage is installed by the hosting runtime; no implicit public or local fallback exists. */
export function configureStudioAssetStorage(storage: StudioAssetStorage): void {
  configuredStorage = storage;
}

export function getStudioAssetStorage(): StudioAssetStorage {
  if (!configuredStorage) {
    throw Object.assign(new Error("studio_asset_storage_not_configured"), { status: 503 });
  }
  return configuredStorage;
}
