import fs from 'node:fs/promises'

import { Prisma, type PrismaClient } from '@prisma/client'

import { prisma } from '../prisma'
import { resolveUploadPathByUrl } from '../utils/upload'
import { deleteS3Object, resolveS3ObjectKey } from '../s3/s3Service'
import { logger } from '../utils/logger'
import {
  collectMediaReferences,
  isMediaReferenced,
  lockImageMap,
  releaseMediaAsset,
} from './mediaAssetService'
import {
  describeS3CleanupObject,
  getS3CleanupStorageScope,
  LEGACY_ORIGINAL_KEY_SUFFIX,
  queueS3CleanupObjects,
  resolveQueuedS3Object,
} from './mediaLifecycle.persistence'
import { variantCleanup, CleanupTrigger } from './variantCleanup.service'
import { mapWithConcurrency } from './variantIntegrity'

const S3_CLEANUP_CONCURRENCY = 4

export type MediaLifecycleResult = {
  processed: number
  succeeded: number
  skipped: number
  failed: number
  errors: string[]
  externalObjectsPendingManualCleanup: string[]
  s3ObjectsPendingManualCleanup: string[]
}

function emptyResult(): MediaLifecycleResult {
  return {
    processed: 0,
    succeeded: 0,
    skipped: 0,
    failed: 0,
    errors: [],
    externalObjectsPendingManualCleanup: [],
    s3ObjectsPendingManualCleanup: [],
  }
}

export async function cleanupExpiredUploadSessions(limit = 100, now = new Date()) {
  const sessions = await prisma.uploadSession.findMany({
    where: { status: { in: ['open', 'expired'] }, expiresAt: { lt: now } },
    select: { id: true },
    orderBy: { expiresAt: 'asc' },
    take: Math.max(1, Math.min(limit, 500)),
  })
  const result = emptyResult()

  for (const session of sessions) {
    result.processed++
    try {
      const expired = await prisma.uploadSession.updateMany({
        where: { id: session.id, status: { in: ['open', 'expired'] }, expiresAt: { lt: now } },
        data: { status: 'expired' },
      })
      if (expired.count === 0) {
        result.skipped++
        continue
      }

      // 先停止接收新文件，再逐个释放；不可绕过 releaseMediaAsset 的业务引用校验。
      const assets = await prisma.mediaAsset.findMany({
        where: { sessionId: session.id },
        select: { id: true },
      })
      let releaseFailed = false
      for (const asset of assets) {
        try {
          await releaseMediaAsset(asset.id)
        } catch (error) {
          releaseFailed = true
          result.errors.push(
            `${session.id}/${asset.id}: ${error instanceof Error ? error.message : '未知错误'}`
          )
          logger.error(
            { err: error, sessionId: session.id, assetId: asset.id },
            'Expired asset release failed'
          )
        }
      }
      if (releaseFailed) {
        result.failed++
        continue
      }
      const removed = await prisma.uploadSession.deleteMany({
        where: { id: session.id, status: 'expired' },
      })
      if (removed.count === 1) result.succeeded++
      else result.skipped++
    } catch (error) {
      result.failed++
      result.errors.push(`${session.id}: ${error instanceof Error ? error.message : '未知错误'}`)
      logger.error({ err: error, sessionId: session.id }, 'Expired upload session cleanup failed')
    }
  }
  return result
}

export interface MediaLifecycleOverview {
  expiredUploadSessions: Array<{
    id: string
    ownerUid: string
    status: string
    uploadedFiles: number
    expiresAt: string
  }>
  retiredMedia: Array<{
    id: string
    localUrl: string
    s3Url: string | null
    externalUrl: string | null
    retiredAt: string
    readyForGc: boolean
  }>
  externalObjectsPendingManualCleanup: Array<{
    id: string
    url: string
    retiredAt: string
  }>
  s3ObjectsPendingManualCleanup: Array<{ id: string; object: string }>
  summary: {
    expiredUploadSessions: number
    retiredMediaTotal: number
    retiredMediaReady: number
    retiredMediaInGrace: number
    externalObjectsPendingManualCleanup: number
    s3ObjectsPendingManualCleanup: number
  }
}

export async function getMediaLifecycleOverview(
  client: PrismaClient = prisma,
  now = new Date()
): Promise<MediaLifecycleOverview> {
  const [expiredSessions, retiredMaps, s3Cleanup, s3CleanupCount] = await Promise.all([
    client.uploadSession.findMany({
      where: { status: { in: ['open', 'expired'] }, expiresAt: { lt: now } },
      select: { id: true, ownerUid: true, status: true, uploadedFiles: true, expiresAt: true },
      orderBy: { expiresAt: 'asc' },
      take: 200,
    }),
    client.imageMap.findMany({
      where: { retiredAt: { not: null } },
      select: {
        id: true,
        localUrl: true,
        s3Url: true,
        externalUrl: true,
        retiredAt: true,
      },
      orderBy: { retiredAt: 'asc' },
      take: 200,
    }),
    client.mediaS3Cleanup.findMany({
      where: { needsManualCleanup: true },
      select: { id: true, objectKey: true, url: true },
      orderBy: { createdAt: 'asc' },
      take: 200,
    }),
    client.mediaS3Cleanup.count({ where: { needsManualCleanup: true } }),
  ])

  const retiredMedia = retiredMaps.map((item) => {
    const retiredAt = item.retiredAt!
    return {
      id: item.id,
      localUrl: item.localUrl,
      s3Url: item.s3Url,
      externalUrl: item.externalUrl,
      retiredAt: retiredAt.toISOString(),
      readyForGc: retiredAt <= now,
    }
  })

  const externalObjectsPendingManualCleanup = retiredMaps
    .filter((item) => Boolean(item.externalUrl))
    .map((item) => ({
      id: item.id,
      url: item.externalUrl!,
      retiredAt: item.retiredAt!.toISOString(),
    }))

  const retiredMediaReady = retiredMedia.filter((item) => item.readyForGc).length

  return {
    expiredUploadSessions: expiredSessions.map((session) => ({
      id: session.id,
      ownerUid: session.ownerUid,
      status: session.status,
      uploadedFiles: session.uploadedFiles,
      expiresAt: session.expiresAt.toISOString(),
    })),
    retiredMedia,
    externalObjectsPendingManualCleanup,
    s3ObjectsPendingManualCleanup: s3Cleanup.map((object) => ({
      id: object.id,
      object: describeS3CleanupObject(object),
    })),
    summary: {
      expiredUploadSessions: expiredSessions.length,
      retiredMediaTotal: retiredMedia.length,
      retiredMediaReady,
      retiredMediaInGrace: retiredMedia.length - retiredMediaReady,
      externalObjectsPendingManualCleanup: externalObjectsPendingManualCleanup.length,
      s3ObjectsPendingManualCleanup: s3CleanupCount,
    },
  }
}

export async function garbageCollectRetiredMedia(
  limit = 100,
  now = new Date(),
  options: { includeGracePeriod?: boolean } = {}
) {
  const includeGracePeriod = options.includeGracePeriod === true
  const batchSize = Math.max(1, Math.min(limit, 500))
  const maps = await prisma.imageMap.findMany({
    where: includeGracePeriod ? { retiredAt: { not: null } } : { retiredAt: { lte: now } },
    select: { id: true, md5: true },
    orderBy: { retiredAt: 'asc' },
    take: batchSize,
  })
  const result = emptyResult()

  for (const candidate of maps) {
    result.processed++
    try {
      const outcome = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${candidate.md5}, 0))`
        )
        await lockImageMap(tx, candidate.id)
        const imageMap = await tx.imageMap.findUnique({
          where: { id: candidate.id },
          select: {
            id: true,
            s3Key: true,
            s3Url: true,
            externalUrl: true,
            thumbnailUrl: true,
            thumbnailS3Key: true,
            thumbnailS3Url: true,
            localUrl: true,
            variantStatus: true,
            deletedAt: true,
            retiredAt: true,
          },
        })
        if (
          !imageMap?.retiredAt ||
          (!includeGracePeriod && imageMap.retiredAt > now) ||
          imageMap.variantStatus === 'processing'
        ) {
          return { kind: 'skip' as const }
        }
        const activeClaims = await tx.mediaAsset.count({
          where: { imageMapId: imageMap.id, status: { in: ['uploaded', 'ready'] } },
        })
        if (activeClaims > 0) return { kind: 'skip' as const }
        const references = await collectMediaReferences(tx)
        if (
          isMediaReferenced(references, {
            imageMapId: imageMap.id,
            urls: [
              imageMap.localUrl,
              imageMap.s3Url,
              imageMap.externalUrl,
              imageMap.thumbnailUrl,
              imageMap.thumbnailS3Url,
            ],
            storageKeys: [imageMap.localUrl, imageMap.thumbnailUrl],
          })
        ) {
          return { kind: 'skip' as const }
        }

        // 提交后才删除文件，避免回滚后映射仍指向已删除的原图或变体。
        await queueS3CleanupObjects(
          tx,
          [
            { objectKey: imageMap.s3Key, url: imageMap.s3Url },
            { objectKey: imageMap.thumbnailS3Key, url: imageMap.thumbnailS3Url },
          ],
          imageMap.id
        )
        if (imageMap.externalUrl) {
          await tx.imageMap.update({
            where: { id: imageMap.id },
            data: {
              deletedAt: imageMap.deletedAt ?? now,
              storageType: 'external',
              s3Url: null,
              s3Key: null,
              thumbnailUrl: null,
              thumbnailS3Url: null,
              thumbnailS3Key: null,
              variantStatus: 'pending',
            },
          })
          return { kind: 'preserved' as const, imageMap, externalUrl: imageMap.externalUrl }
        }
        await tx.mediaAsset.updateMany({
          where: { imageMapId: imageMap.id, status: 'deleted' },
          data: { imageMapId: null },
        })
        await tx.imageMap.delete({ where: { id: imageMap.id } })
        return { kind: 'deleted' as const, imageMap }
      })
      if (outcome.kind === 'skip') {
        result.skipped++
        continue
      }

      const { imageMap } = outcome
      const urls = imageMap.thumbnailUrl
        ? [imageMap.localUrl, imageMap.thumbnailUrl]
        : [imageMap.localUrl]
      const reused = await prisma.imageMap.findFirst({
        where: {
          deletedAt: null,
          OR: [{ id: imageMap.id }, { localUrl: { in: urls } }, { thumbnailUrl: { in: urls } }],
        },
        select: { id: true },
      })
      if (!reused) {
        const variants = await variantCleanup.cleanupByImageMapId(
          imageMap.id,
          CleanupTrigger.ON_DELETE,
          imageMap
        )
        if (variants.skipped) {
          result.skipped++
          continue
        }
        if (variants.errors.length > 0) {
          throw new Error(variants.errors.map(({ path, error }) => `${path}: ${error}`).join('; '))
        }
        const localPath = resolveUploadPathByUrl(imageMap.localUrl)
        if (localPath) await fs.rm(localPath, { force: true })
      }
      if (outcome.kind === 'preserved') {
        result.externalObjectsPendingManualCleanup.push(outcome.externalUrl)
        result.skipped++
      } else {
        result.succeeded++
      }
    } catch (error) {
      result.failed++
      result.errors.push(`${candidate.id}: ${error instanceof Error ? error.message : '未知错误'}`)
      logger.error(
        { err: error, imageMapId: candidate.id },
        'Retired media garbage collection failed'
      )
    }
  }
  result.s3ObjectsPendingManualCleanup = await drainS3Cleanup(batchSize * 2)
  return result
}

async function drainS3Cleanup(limit: number): Promise<string[]> {
  const entries = await prisma.mediaS3Cleanup.findMany({
    orderBy: [{ lastAttemptAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
    take: limit,
  })
  if (entries.length === 0) return []

  const storageScope = getS3CleanupStorageScope()
  const candidates = entries.map((entry) => ({
    entry,
    key: entry.storageScope === storageScope ? resolveQueuedS3Object(entry) : null,
  }))
  const claimed = candidates.some(({ key }) => key !== null) ? await collectClaimedS3Keys() : null
  const deletions = new Map<string, Promise<boolean>>()
  const pending = await mapWithConcurrency(
    candidates,
    S3_CLEANUP_CONCURRENCY,
    async ({ entry, key }) => {
      const { count } = await prisma.mediaS3Cleanup.updateMany({
        where: { id: entry.id, lastAttemptAt: entry.lastAttemptAt },
        data: { lastAttemptAt: new Date() },
      })
      if (count === 0) return null
      const legacySuffix = key?.match(LEGACY_ORIGINAL_KEY_SUFFIX)?.[0]
      if (
        key &&
        claimed &&
        (claimed.keys.has(key) || (legacySuffix && claimed.legacy.has(legacySuffix)))
      ) {
        if (entry.needsManualCleanup) {
          await prisma.mediaS3Cleanup.updateMany({
            where: { id: entry.id },
            data: { needsManualCleanup: false },
          })
        }
        return null
      }

      let deleted = false
      if (key && storageScope === getS3CleanupStorageScope()) {
        let deletion = deletions.get(key)
        if (!deletion) {
          deletion = deleteS3Object(key).then(
            () => true,
            (error) => {
              logger.warn({ err: error, cleanupId: entry.id }, 'S3 object cleanup deferred')
              return false
            }
          )
          deletions.set(key, deletion)
        }
        deleted = await deletion
      }
      if (!deleted) {
        if (!entry.needsManualCleanup) {
          await prisma.mediaS3Cleanup.updateMany({
            where: { id: entry.id },
            data: { needsManualCleanup: true },
          })
        }
        return describeS3CleanupObject(entry)
      }
      await prisma.mediaS3Cleanup.deleteMany({ where: { id: entry.id } })
      return null
    }
  )
  return [...new Set(pending.filter((object): object is string => object !== null))]
}

// 历史相对键与手工 URL 也可能指向同一对象，统一解析后检查剩余映射及业务引用。
async function collectClaimedS3Keys() {
  const thumbnailSelect = { thumbnailS3Key: true, thumbnailS3Url: true } as const
  const thumbnailFilters = [{ thumbnailS3Key: { not: null } }, { thumbnailS3Url: { not: null } }]
  const [references, imageMaps, songCovers, albumCovers] = await Promise.all([
    collectMediaReferences(),
    prisma.imageMap.findMany({
      where: { OR: [{ s3Key: { not: null } }, { s3Url: { not: null } }, ...thumbnailFilters] },
      select: { s3Key: true, s3Url: true, ...thumbnailSelect },
    }),
    prisma.songCover.findMany({ where: { OR: thumbnailFilters }, select: thumbnailSelect }),
    prisma.albumCover.findMany({ where: { OR: thumbnailFilters }, select: thumbnailSelect }),
  ])

  const keys = new Set<string>()
  const legacy = new Set<string>()
  const addKey = (key: string | null, url: string | null) => {
    const stored = resolveS3ObjectKey(key)
    const urlKey = resolveS3ObjectKey(null, url)
    if (stored) keys.add(stored)
    if (urlKey) keys.add(urlKey)
    if (
      stored &&
      stored.match(LEGACY_ORIGINAL_KEY_SUFFIX)?.index === 0 &&
      !urlKey?.endsWith(stored)
    ) {
      legacy.add(stored)
    }
  }
  for (const url of references.urls.keys()) addKey(null, url)
  for (const map of imageMaps) {
    addKey(map.s3Key, map.s3Url)
    addKey(map.thumbnailS3Key, map.thumbnailS3Url)
  }
  for (const cover of songCovers) addKey(cover.thumbnailS3Key, cover.thumbnailS3Url)
  for (const cover of albumCovers) addKey(cover.thumbnailS3Key, cover.thumbnailS3Url)
  return { keys, legacy }
}
