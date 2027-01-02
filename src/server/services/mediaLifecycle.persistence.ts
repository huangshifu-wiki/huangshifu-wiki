import type { Prisma } from '@prisma/client'

import { normalizePrefix, resolveS3ObjectKey } from '../s3/s3Service'
import { runtimeConfigService } from './runtimeConfig.service'

type S3CleanupObject = { objectKey: string | null; url: string | null }
type S3Thumbnail = { thumbnailS3Key: string | null; thumbnailS3Url: string | null }

// 旧原图只保存以 MD5 命名的相对键，前缀是否带 / 取决于上传时的配置。
export const LEGACY_ORIGINAL_KEY_SUFFIX = /image-maps\/[a-f0-9]{32}\.[a-z0-9]+$/i

export function resolveQueuedS3Object({ objectKey, url }: S3CleanupObject): string | null {
  const key = resolveS3ObjectKey(objectKey)
  const urlKey = resolveS3ObjectKey(null, url)
  // URL 已记录时必须能证明归属当前桶，不能拿旧桶的裸键去删当前桶。
  if (url && (!urlKey || (key && !urlKey.endsWith(key)))) return null
  if (
    key &&
    !urlKey &&
    key.match(LEGACY_ORIGINAL_KEY_SUFFIX)?.index === 0 &&
    normalizePrefix(runtimeConfigService.getConfig().s3PublicBucketPrefix)
  ) {
    return null
  }
  return urlKey ?? key
}

export function describeS3CleanupObject({ objectKey, url }: S3CleanupObject): string {
  return url || objectKey || ''
}

export function getS3CleanupStorageScope(): string {
  const config = runtimeConfigService.getConfig()
  return JSON.stringify([config.s3EndpointUrl.replace(/\/+$/, ''), config.s3PublicBucketName])
}

export async function queueS3CleanupObjects(
  tx: Prisma.TransactionClient,
  objects: S3CleanupObject[],
  imageMapId?: string
): Promise<void> {
  const storageScope = getS3CleanupStorageScope()
  const entries = objects.flatMap(({ objectKey, url }) => {
    if (!objectKey && !url) return []
    return [
      {
        imageMapId,
        storageScope,
        objectKey: resolveQueuedS3Object({ objectKey, url }) ?? objectKey,
        url,
      },
    ]
  })
  if (entries.length > 0) await tx.mediaS3Cleanup.createMany({ data: entries })
}

export async function queueS3ThumbnailCleanup(
  tx: Prisma.TransactionClient,
  { thumbnailS3Key, thumbnailS3Url }: S3Thumbnail
): Promise<void> {
  await queueS3CleanupObjects(tx, [{ objectKey: thumbnailS3Key, url: thumbnailS3Url }])
}
