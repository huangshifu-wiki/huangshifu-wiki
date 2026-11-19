BEGIN;

CREATE TABLE "VideoPlatform" (
    "videoId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "url" TEXT NOT NULL DEFAULT '',
    CONSTRAINT "VideoPlatform_pkey" PRIMARY KEY ("videoId", "position"),
    CONSTRAINT "VideoPlatform_videoId_fkey" FOREIGN KEY ("videoId")
        REFERENCES "Video"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

INSERT INTO "VideoPlatform" ("videoId", "position", "label", "url")
SELECT "id", 0, "platform", COALESCE("videoUrl", '') FROM "Video";

CREATE INDEX "VideoPlatform_label_idx" ON "VideoPlatform"("label");

ALTER TABLE "Video" DROP COLUMN "platform", DROP COLUMN "videoUrl";

COMMIT;
