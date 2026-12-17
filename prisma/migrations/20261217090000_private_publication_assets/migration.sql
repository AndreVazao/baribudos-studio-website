ALTER TABLE "PublicationAsset"
  ALTER COLUMN "fileUrl" DROP NOT NULL,
  ADD COLUMN "storageKey" TEXT,
  ADD COLUMN "assetId" TEXT,
  ADD COLUMN "visibility" TEXT NOT NULL DEFAULT 'public';
ALTER TABLE "PublicationAsset" ADD CONSTRAINT "PublicationAsset_visibility_storage_check"
  CHECK (
    ("visibility"='public' AND "fileUrl" IS NOT NULL AND ("storageKey" IS NULL OR "assetId" IS NOT NULL))
    OR ("visibility"='private' AND "fileUrl" IS NULL AND "storageKey" IS NOT NULL AND "assetId" IS NOT NULL)
  );
CREATE UNIQUE INDEX "PublicationAsset_assetId_key" ON "PublicationAsset" ("assetId");
CREATE UNIQUE INDEX "PublicationAsset_variant_role_storage_unique"
  ON "PublicationAsset" ("variantIdRef","role","storageKey") WHERE "storageKey" IS NOT NULL;
