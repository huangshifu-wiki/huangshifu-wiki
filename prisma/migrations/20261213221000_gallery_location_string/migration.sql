-- 将图集地点改为普通字符串字段（与游记 Event.location 一致），并回填原有地点信息
ALTER TABLE "Gallery"
ADD COLUMN IF NOT EXISTS "location" TEXT NOT NULL DEFAULT '';

UPDATE "Gallery" AS g
SET "location" = COALESCE(
  NULLIF(BTRIM(g."locationDetail"), ''),
  (SELECT NULLIF(BTRIM(r."fullName"), '') FROM "Region" AS r WHERE r."code" = g."locationCode"),
  ''
)
WHERE g."location" = ''
  AND (g."locationDetail" IS NOT NULL OR g."locationCode" IS NOT NULL);

ALTER TABLE "Gallery" DROP CONSTRAINT IF EXISTS "Gallery_locationCode_fkey";
DROP INDEX IF EXISTS "Gallery_locationCode_idx";
ALTER TABLE "Gallery"
DROP COLUMN IF EXISTS "locationCode",
DROP COLUMN IF EXISTS "locationDetail";
