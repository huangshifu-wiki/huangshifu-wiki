ALTER TABLE "ImageMap"
  ADD COLUMN "thumbnailS3Url" TEXT,
  ADD COLUMN "thumbnailS3Key" TEXT;

ALTER TABLE "SongCover"
  ADD COLUMN "thumbnailS3Url" TEXT,
  ADD COLUMN "thumbnailS3Key" TEXT;

ALTER TABLE "AlbumCover"
  ADD COLUMN "thumbnailS3Url" TEXT,
  ADD COLUMN "thumbnailS3Key" TEXT;
