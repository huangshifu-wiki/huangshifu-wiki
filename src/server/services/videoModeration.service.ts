import { Prisma } from '@prisma/client'
import { prisma } from '../prisma'
import { enhancedCache, logger, restoreDeleteData, softDeleteData } from '../utils'
import {
  cleanupUntrackedUploadImageByUrl,
  cleanupUnusedMediaAssetById,
} from './mediaAssetCleanupService'

export const videoInclude = {
  platforms: { select: { label: true, url: true }, orderBy: { position: 'asc' } },
  coverAsset: { include: { imageMap: true } },
  createdBy: { select: { displayName: true } },
  updatedBy: { select: { displayName: true } },
} satisfies Prisma.VideoInclude

let videoCacheGeneration = 0

export const getVideoCacheGeneration = () => videoCacheGeneration

export function invalidateVideoCaches() {
  videoCacheGeneration += 1
  enhancedCache.invalidateByPrefix('search:')
  enhancedCache.delete('seo:sitemap')
}

export async function cleanupVideoCover(
  videoId: string,
  { coverAssetId, coverUrl }: { coverAssetId: string | null; coverUrl: string | null }
) {
  try {
    if (coverAssetId) await cleanupUnusedMediaAssetById(coverAssetId)
    else if (coverUrl) await cleanupUntrackedUploadImageByUrl(coverUrl)
  } catch (error) {
    logger.error({ err: error, videoId }, 'Cleanup removed video cover error')
  }
}

function logModeration(
  tx: Prisma.TransactionClient,
  targetId: string,
  operatorUid: string,
  action: 'delete' | 'restore' | 'permanentDelete'
) {
  return tx.moderationLog.create({ data: { targetType: 'video', targetId, action, operatorUid } })
}

export async function softDeleteVideo(id: string, operatorUid: string) {
  const deleted = await prisma.$transaction(async (tx) => {
    const { count } = await tx.video.updateMany({
      where: { id, deletedAt: null },
      data: softDeleteData(operatorUid),
    })
    if (!count) return false
    await logModeration(tx, id, operatorUid, 'delete')
    return true
  })
  if (deleted) invalidateVideoCaches()
  return deleted
}

export async function restoreVideo(id: string, operatorUid: string) {
  const video = await prisma
    .$transaction(async (tx) => {
      const restored = await tx.video.update({
        where: { id, deletedAt: { not: null } },
        data: { ...restoreDeleteData, updatedByUid: operatorUid },
        include: videoInclude,
      })
      await logModeration(tx, id, operatorUid, 'restore')
      return restored
    })
    .catch((error: unknown) => {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2025') {
        throw error
      }
      return null
    })
  if (!video) {
    const existing = await prisma.video.findUnique({ where: { id }, select: { id: true } })
    return existing ? 'active' : null
  }
  invalidateVideoCaches()
  return video
}

export async function permanentlyDeleteVideo(id: string, operatorUid: string) {
  const video = await prisma
    .$transaction(async (tx) => {
      const deleted = await tx.video.delete({
        where: { id },
        select: { coverAssetId: true, coverUrl: true },
      })
      await logModeration(tx, id, operatorUid, 'permanentDelete')
      return deleted
    })
    .catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025')
        return null
      throw error
    })
  if (!video) return false
  invalidateVideoCaches()
  await cleanupVideoCover(id, video)
  return true
}
