-- Add composite indexes for public MediaAsset lookup by imageMapId/publicUrl and status.

DROP INDEX IF EXISTS "MediaAsset_imageMapId_idx";

CREATE INDEX IF NOT EXISTS "MediaAsset_imageMapId_status_createdAt_idx"
  ON "MediaAsset"("imageMapId", "status", "createdAt");

CREATE INDEX IF NOT EXISTS "MediaAsset_publicUrl_status_createdAt_idx"
  ON "MediaAsset"("publicUrl", "status", "createdAt");
