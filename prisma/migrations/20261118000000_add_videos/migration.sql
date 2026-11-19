ALTER TYPE "ModerationTargetType" ADD VALUE 'video';

CREATE TABLE "Video" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "videoTime" TEXT,
    "videoUrl" TEXT,
    "description" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "tags" JSONB NOT NULL DEFAULT '[]',
    "coverAssetId" TEXT,
    "coverUrl" TEXT,
    "coverName" TEXT,
    "createdByUid" TEXT NOT NULL,
    "updatedByUid" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Video_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Video_deletedAt_idx" ON "Video"("deletedAt");
CREATE INDEX "Video_platform_idx" ON "Video"("platform");
CREATE INDEX "Video_videoTime_idx" ON "Video"("videoTime");
CREATE INDEX "Video_createdAt_idx" ON "Video"("createdAt");
CREATE INDEX "Video_updatedAt_idx" ON "Video"("updatedAt");
CREATE INDEX "Video_coverAssetId_idx" ON "Video"("coverAssetId");
CREATE INDEX "Video_createdByUid_idx" ON "Video"("createdByUid");
CREATE INDEX "Video_tags_gin" ON "Video" USING GIN ("tags");
CREATE INDEX "Video_title_trgm_idx" ON "Video" USING GIN ("title" gin_trgm_ops);

ALTER TABLE "Video" ADD CONSTRAINT "Video_coverAssetId_fkey" FOREIGN KEY ("coverAssetId") REFERENCES "MediaAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Video" ADD CONSTRAINT "Video_createdByUid_fkey" FOREIGN KEY ("createdByUid") REFERENCES "User"("uid") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Video" ADD CONSTRAINT "Video_updatedByUid_fkey" FOREIGN KEY ("updatedByUid") REFERENCES "User"("uid") ON DELETE SET NULL ON UPDATE CASCADE;
