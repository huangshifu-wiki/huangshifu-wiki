import type { PrismaClient } from '@prisma/client'

import { prisma } from '../prisma'
import { uploadsDir } from '../utils'
import { lockImageContent, lockImageMap } from './mediaAssetService'
import { variantGenerator } from './variantGenerator'
import {
  IMAGE_MAP_ACTIVE_MEDIA_ASSETS_SELECT,
  isLocalVariantFileMissing,
  resolveReadableImageMapSource,
} from './variantIntegrity'

export type ImageMapThumbnailRepairResult = {
  imageMapId: string
  status:
    | 'queued'
    | 'already-queued'
    | 'already-complete'
    | 'missing-source'
    | 'not-found'
    | 'deleted'
    | 'failed'
  sourcePath?: string
  reason?: string
}

type ThumbnailRepairOptions = {
  fallbackStorageKeys?: string[]
  mode?: 'dry-run' | 'apply'
  client?: PrismaClient
  uploadDir?: string
}

type ThumbnailSnapshot =
  | { status: 'not-found' | 'deleted'; imageMapId: string; reason: string }
  | {
      status: 'candidate'
      imageMapId: string
      md5: string
      localUrl: string
      thumbnailUrl: string | null
      variantStatus: string
      claimAssets: Array<{ storageKey: string | null; publicUrl: string | null }>
    }

type ClaimedVariantTask = {
  targetType: 'imageMap'
  targetId: string
  localFilePath: string
  priority: 'high' | 'normal' | 'low'
  overwrite?: boolean
}

async function enqueueClaimedImageMapTask(task: ClaimedVariantTask) {
  const generator = variantGenerator as typeof variantGenerator & {
    enqueueClaimed?: (value: ClaimedVariantTask) => Promise<boolean>
  }
  // Older test doubles and embedders only expose enqueue. Production uses the
  // database-claimed entry point so a second process cannot claim the row.
  return generator.enqueueClaimed ? generator.enqueueClaimed(task) : generator.enqueue(task)
}

const thumbnailRepairFlights = new Map<string, Promise<ImageMapThumbnailRepairResult>>()

async function readThumbnailSnapshot(
  imageMapId: string,
  client: PrismaClient
): Promise<ThumbnailSnapshot> {
  return client.$transaction(async (tx) => {
    let imageMap = await tx.imageMap.findUnique({
      where: { id: imageMapId },
      select: {
        id: true,
        md5: true,
        localUrl: true,
        thumbnailUrl: true,
        variantStatus: true,
        deletedAt: true,
      },
    })
    if (!imageMap) {
      return { status: 'not-found', imageMapId, reason: 'ImageMap 不存在' }
    }
    if (imageMap.deletedAt) {
      return { status: 'deleted', imageMapId, reason: 'ImageMap 已删除' }
    }

    await lockImageContent(tx, imageMap.md5)
    await lockImageMap(tx, imageMap.id)
    imageMap = await tx.imageMap.findUnique({
      where: { id: imageMapId },
      select: {
        id: true,
        md5: true,
        localUrl: true,
        thumbnailUrl: true,
        variantStatus: true,
        deletedAt: true,
      },
    })
    if (!imageMap) {
      return { status: 'not-found', imageMapId, reason: 'ImageMap 不存在' }
    }
    if (imageMap.deletedAt) {
      return { status: 'deleted', imageMapId, reason: 'ImageMap 已删除' }
    }

    const claims = await tx.mediaAsset.findMany({
      ...IMAGE_MAP_ACTIVE_MEDIA_ASSETS_SELECT,
      where: {
        imageMapId,
        ...IMAGE_MAP_ACTIVE_MEDIA_ASSETS_SELECT.where,
      },
    })
    return {
      status: 'candidate',
      imageMapId: imageMap.id,
      md5: imageMap.md5,
      localUrl: imageMap.localUrl,
      thumbnailUrl: imageMap.thumbnailUrl,
      variantStatus: imageMap.variantStatus,
      claimAssets: claims,
    }
  })
}

async function repairMissingImageMapThumbnail(
  imageMapId: string,
  options: Required<Pick<ThumbnailRepairOptions, 'mode'>> & Omit<ThumbnailRepairOptions, 'mode'>
): Promise<ImageMapThumbnailRepairResult> {
  const client = options.client || prisma
  const uploadRoot = options.uploadDir || uploadsDir
  const snapshot = await readThumbnailSnapshot(imageMapId, client)
  if (snapshot.status !== 'candidate') return snapshot

  const missingLocalVariant = snapshot.thumbnailUrl
    ? await isLocalVariantFileMissing(snapshot.thumbnailUrl, uploadRoot)
    : false
  if (snapshot.thumbnailUrl && !missingLocalVariant) {
    return { imageMapId, status: 'already-complete', reason: '已有缩略图' }
  }
  if (snapshot.variantStatus === 'processing' || variantGenerator.hasTask('imageMap', imageMapId)) {
    return { imageMapId, status: 'already-queued', reason: '任务已入队或正在处理' }
  }

  const sourcePath = await resolveReadableImageMapSource(
    {
      localUrl: snapshot.localUrl,
      fallbackStorageKeys: options.fallbackStorageKeys,
      mediaAssets: snapshot.claimAssets,
    },
    uploadRoot
  )
  if (!sourcePath) {
    return { imageMapId, status: 'missing-source', reason: '没有可读的本地原图' }
  }
  if (options.mode === 'dry-run') {
    return {
      imageMapId,
      status: 'queued',
      sourcePath,
      reason: missingLocalVariant ? 'dry-run 候选（本地缩略图文件缺失）' : 'dry-run 候选',
    }
  }

  const expectedThumbnailUrl = missingLocalVariant ? snapshot.thumbnailUrl : null

  // The processing state is the cross-process claim. Keep the row lock only
  // for this short transition; file I/O and queue processing happen after it.
  const claimed = await client.$transaction(async (tx) => {
    await lockImageContent(tx, snapshot.md5)
    await lockImageMap(tx, imageMapId)
    const updated = await tx.imageMap.updateMany({
      where: {
        id: imageMapId,
        deletedAt: null,
        thumbnailUrl: expectedThumbnailUrl,
        variantStatus: { in: ['pending', 'failed', 'completed'] },
      },
      data: { variantStatus: 'processing' },
    })
    return updated.count === 1
  })
  if (!claimed) {
    const current = await client.imageMap.findUnique({
      where: { id: imageMapId },
      select: { thumbnailUrl: true, variantStatus: true, deletedAt: true },
    })
    if (!current || current.deletedAt) {
      return { imageMapId, status: 'deleted', reason: 'ImageMap 已被删除' }
    }
    if (
      current.thumbnailUrl &&
      !(await isLocalVariantFileMissing(current.thumbnailUrl, uploadRoot))
    ) {
      return { imageMapId, status: 'already-complete', reason: '已有缩略图' }
    }
    if (
      current.variantStatus === 'processing' ||
      variantGenerator.hasTask('imageMap', imageMapId)
    ) {
      return { imageMapId, status: 'already-queued', reason: '任务已入队或正在处理' }
    }
    return { imageMapId, status: 'failed', reason: '状态已被并发操作修改' }
  }

  try {
    const accepted = await enqueueClaimedImageMapTask({
      targetType: 'imageMap',
      targetId: imageMapId,
      localFilePath: sourcePath,
      priority: 'low',
      ...(missingLocalVariant ? { overwrite: true } : {}),
    })
    if (!accepted) {
      return { imageMapId, status: 'already-queued', sourcePath, reason: '任务已入队' }
    }
    return {
      imageMapId,
      status: 'queued',
      sourcePath,
      ...(missingLocalVariant ? { reason: '本地缩略图文件缺失，已重新入队' } : {}),
    }
  } catch (error) {
    await client.imageMap
      .updateMany({
        where: {
          id: imageMapId,
          deletedAt: null,
          thumbnailUrl: expectedThumbnailUrl,
          variantStatus: 'processing',
        },
        data: { variantStatus: 'failed' },
      })
      .catch(() => undefined)
    return {
      imageMapId,
      status: 'failed',
      sourcePath,
      reason: error instanceof Error ? error.message : '缩略图任务入队失败',
    }
  }
}

export function enqueueMissingImageMapThumbnail(
  imageMapId: string,
  options: ThumbnailRepairOptions = {}
): Promise<ImageMapThumbnailRepairResult> {
  const mode = options.mode || 'apply'
  const fallbackStorageKeys = [...(options.fallbackStorageKeys || [])].sort()
  const flightKey = `${mode}:${imageMapId}:${options.uploadDir || uploadsDir}:${fallbackStorageKeys.join('|')}`
  const existing = thumbnailRepairFlights.get(flightKey)
  if (existing) return existing

  const promise = repairMissingImageMapThumbnail(imageMapId, {
    ...options,
    mode,
    fallbackStorageKeys,
  })
  thumbnailRepairFlights.set(flightKey, promise)
  void promise
    .finally(() => {
      if (thumbnailRepairFlights.get(flightKey) === promise) {
        thumbnailRepairFlights.delete(flightKey)
      }
    })
    .catch(() => undefined)
  return promise
}
