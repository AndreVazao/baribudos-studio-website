-- Distinguish application-created guest checkout identities from registered customer accounts.
-- Existing users remain non-guest; no historical account is reclassified.
ALTER TABLE "User"
  ADD COLUMN "isGuestAccount" BOOLEAN NOT NULL DEFAULT false;
