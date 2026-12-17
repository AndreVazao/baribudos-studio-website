-- Distinguish application-created guest checkout identities from registered customer accounts.
-- Existing users remain non-guest unless they carry the exact legacy placeholder written
-- by the previous checkout route. No credentials or payment state are modified.
ALTER TABLE "User"
  ADD COLUMN "isGuestAccount" BOOLEAN NOT NULL DEFAULT false;

UPDATE "User"
SET "isGuestAccount" = true
WHERE "passwordHash" = 'TEMP_EXTERNAL_CHECKOUT_ONLY';
