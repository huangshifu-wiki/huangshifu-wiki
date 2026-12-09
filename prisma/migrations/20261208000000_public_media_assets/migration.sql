-- Make MediaAsset a public shared media handle without per-user ownership or cascade deletion.

ALTER TABLE "MediaAsset"
  DROP CONSTRAINT IF EXISTS "MediaAsset_ownerUid_fkey";

DROP INDEX IF EXISTS "MediaAsset_ownerUid_createdAt_idx";

ALTER TABLE "MediaAsset"
  DROP COLUMN IF EXISTS "ownerUid";

CREATE INDEX IF NOT EXISTS "MediaAsset_createdAt_idx"
  ON "MediaAsset"("createdAt");
