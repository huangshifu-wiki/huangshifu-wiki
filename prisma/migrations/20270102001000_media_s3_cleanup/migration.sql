CREATE TABLE "MediaS3Cleanup" (
  "id" TEXT NOT NULL,
  "imageMapId" TEXT,
  "storageScope" TEXT NOT NULL,
  "objectKey" TEXT,
  "url" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastAttemptAt" TIMESTAMP(3),
  "needsManualCleanup" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "MediaS3Cleanup_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "MediaS3Cleanup_imageMapId_idx" ON "MediaS3Cleanup"("imageMapId");
CREATE INDEX "MediaS3Cleanup_lastAttemptAt_createdAt_idx"
  ON "MediaS3Cleanup"("lastAttemptAt", "createdAt");
