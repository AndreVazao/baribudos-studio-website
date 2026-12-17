ALTER TYPE "CheckoutStatus" ADD VALUE 'REFUNDED';
ALTER TYPE "CheckoutStatus" ADD VALUE 'REVOKED';

ALTER TABLE "CustomerLibrary"
  ADD COLUMN "revokedAt" TIMESTAMP(3),
  ADD COLUMN "revocationReason" TEXT;

CREATE TABLE "PrivateAssetDeliveryAudit" (
  "id" TEXT NOT NULL,
  "userId" TEXT,
  "assetId" TEXT NOT NULL,
  "variantId" TEXT,
  "outcome" TEXT NOT NULL,
  "reasonCode" TEXT,
  "httpStatus" INTEGER NOT NULL,
  "bytesServed" INTEGER NOT NULL DEFAULT 0,
  "rangeHeader" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PrivateAssetDeliveryAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "idx_PrivateAssetDeliveryAudit_user_created"
  ON "PrivateAssetDeliveryAudit"("userId", "createdAt");
CREATE INDEX "idx_PrivateAssetDeliveryAudit_asset_created"
  ON "PrivateAssetDeliveryAudit"("assetId", "createdAt");
