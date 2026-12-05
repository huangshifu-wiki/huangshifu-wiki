/**
 * 管理后台 API - 变体管理
 *
 * 功能：
 * 1. 批量变体重建（支持 DB 缺失 + 本地磁盘文件缺失检测、失败重试、强制全部覆盖重建）
 * 2. 变体统计与孤儿目录检测
 */

import { Router } from 'express'
import fs from 'fs'
import path from 'path'
import { prisma } from '../prisma'
import { requireAuth, requireAdmin, AuthenticatedRequest } from '../middleware/auth'
import { adminVariantRebuildSchema, type AdminVariantRebuildInput } from '../schemas'
import { variantGenerator } from '../services/variantGenerator'
import {
  chunkArray,
  findMissingLocalVariantIdsForModel,
  IMAGE_MAP_ACTIVE_MEDIA_ASSETS_SELECT,
  invalidateMissingLocalVariantCache,
  isReadableFile,
  mapWithConcurrency,
  resolveReadableImageMapSource,
  type ImageMapSourceRecord,
  type VariantModelType,
} from '../services/variantIntegrity'
import { resolveUploadPathByStorageKey } from '../uploadPath'
import { logger, uploadsDir } from '../utils'

const router = Router()

type RebuildScope = AdminVariantRebuildInput['scope']

interface RebuildBreakdown {
  dbMissing: number
  missingFile: number
  failed: number
  forceOverwrite: number
}

interface RebuildSummary {
  totalScanned: number
  queuedForRebuild: number
  skipped: number
  errors: number
  breakdown: RebuildBreakdown
}

type BreakdownReason = keyof RebuildBreakdown

interface RebuildCandidate {
  id: string
  overwrite: boolean
  reason: BreakdownReason
  resolveSource: () => Promise<string | null>
}

const REBUILD_TYPES: readonly VariantModelType[] = ['imageMap', 'songCover', 'albumCover']
const IN_QUERY_CHUNK_SIZE = 500
const SOURCE_RESOLVE_CONCURRENCY = 16

function createEmptyBreakdown(): RebuildBreakdown {
  return { dbMissing: 0, missingFile: 0, failed: 0, forceOverwrite: 0 }
}

function mergeBreakdown(target: RebuildBreakdown, source: RebuildBreakdown) {
  target.dbMissing += source.dbMissing
  target.missingFile += source.missingFile
  target.failed += source.failed
  target.forceOverwrite += source.forceOverwrite
}

function buildVariantWhereClause(scope: RebuildScope, force: boolean): Record<string, unknown> {
  switch (scope) {
    case 'all':
      return { variantStatus: force ? { not: 'processing' } : { in: ['pending', 'failed'] } }
    case 'failed':
      return { variantStatus: 'failed' }
    case 'missing':
      return {
        AND: [
          { NOT: { variantStatus: 'processing' } },
          { OR: [{ thumbnailUrl: null }, { variantStatus: 'pending' }] },
        ],
      }
    case 'outdated':
      return { variantStatus: 'completed' }
  }
}

function resolveCandidateStrategy(
  scope: RebuildScope,
  force: boolean,
  variantStatus: string,
  thumbnailUrl: string | null
): { overwrite: boolean; reason: BreakdownReason } {
  if (scope === 'outdated' || (scope === 'all' && force)) {
    return { overwrite: true, reason: 'forceOverwrite' }
  }
  if (scope === 'failed' || variantStatus === 'failed') {
    return { overwrite: Boolean(thumbnailUrl), reason: 'failed' }
  }
  return { overwrite: Boolean(thumbnailUrl), reason: 'dbMissing' }
}

async function findCoverRows(
  type: 'songCover' | 'albumCover',
  where: Record<string, unknown>,
  options: { take?: number; includeStorageKey: boolean }
): Promise<
  Array<{
    id: string
    storageKey?: string | null
    thumbnailUrl?: string | null
    variantStatus?: string
  }>
> {
  const select = options.includeStorageKey
    ? { id: true, storageKey: true, thumbnailUrl: true, variantStatus: true }
    : { id: true, thumbnailUrl: true, variantStatus: true }
  const args = {
    where,
    orderBy: { id: 'asc' as const },
    ...(options.take !== undefined ? { take: options.take } : {}),
    select,
  }
  return type === 'songCover' ? prisma.songCover.findMany(args) : prisma.albumCover.findMany(args)
}

async function resolveCoverSource(storageKey: string | null): Promise<string | null> {
  const localFilePath = storageKey ? resolveUploadPathByStorageKey(storageKey, uploadsDir) : null
  return (await isReadableFile(localFilePath)) ? localFilePath : null
}

async function collectImageMapCandidates(
  scope: RebuildScope,
  batchSize: number,
  dryRun: boolean,
  force: boolean
): Promise<RebuildCandidate[]> {
  const baseWhere = { deletedAt: null, ...buildVariantWhereClause(scope, force) }
  const seenIds = new Set<string>()
  const candidates: RebuildCandidate[] = []

  // 使用 id > lastId 游标分批读取快照，避免并发状态变更时 skip/offset 漏页；dryRun 跳过 mediaAssets 关联
  let lastId: string | undefined
  while (true) {
    const batch = await prisma.imageMap.findMany({
      where: lastId ? { ...baseWhere, id: { gt: lastId } } : baseWhere,
      orderBy: { id: 'asc' },
      take: batchSize,
      select: dryRun
        ? { id: true, thumbnailUrl: true, variantStatus: true }
        : {
            id: true,
            localUrl: true,
            thumbnailUrl: true,
            variantStatus: true,
            mediaAssets: IMAGE_MAP_ACTIVE_MEDIA_ASSETS_SELECT,
          },
    })
    if (batch.length === 0) break
    lastId = batch[batch.length - 1].id

    for (const record of batch) {
      if (seenIds.has(record.id)) continue
      seenIds.add(record.id)
      const strategy = resolveCandidateStrategy(
        scope,
        force,
        record.variantStatus,
        record.thumbnailUrl
      )
      candidates.push({
        id: record.id,
        ...strategy,
        resolveSource: () =>
          resolveReadableImageMapSource(record as ImageMapSourceRecord, uploadsDir),
      })
    }
    if (batch.length < batchSize) break
  }

  // scope=missing 先实时扫描磁盘缺失 ID，再分块按需回表取原图与 mediaAssets
  if (scope === 'missing') {
    const missingIds = [
      ...(await findMissingLocalVariantIdsForModel('imageMap', prisma, uploadsDir, {
        bypassCache: true,
      })),
    ].filter((id) => !seenIds.has(id))

    if (dryRun) {
      for (const id of missingIds) {
        seenIds.add(id)
        candidates.push({
          id,
          overwrite: true,
          reason: 'missingFile',
          resolveSource: async () => null,
        })
      }
    } else {
      for (const idChunk of chunkArray(missingIds, IN_QUERY_CHUNK_SIZE)) {
        const missingRows = await prisma.imageMap.findMany({
          where: { id: { in: idChunk }, deletedAt: null },
          orderBy: { id: 'asc' },
          select: {
            id: true,
            localUrl: true,
            mediaAssets: IMAGE_MAP_ACTIVE_MEDIA_ASSETS_SELECT,
          },
        })
        for (const record of missingRows) {
          if (seenIds.has(record.id)) continue
          seenIds.add(record.id)
          candidates.push({
            id: record.id,
            overwrite: true,
            reason: 'missingFile',
            resolveSource: () => resolveReadableImageMapSource(record, uploadsDir),
          })
        }
      }
    }
  }

  return candidates
}

async function collectCoverCandidates(
  type: 'songCover' | 'albumCover',
  scope: RebuildScope,
  batchSize: number,
  dryRun: boolean,
  force: boolean
): Promise<RebuildCandidate[]> {
  const baseWhere = buildVariantWhereClause(scope, force)
  const seenIds = new Set<string>()
  const candidates: RebuildCandidate[] = []

  let lastId: string | undefined
  while (true) {
    const batch = await findCoverRows(
      type,
      lastId ? { ...baseWhere, id: { gt: lastId } } : baseWhere,
      { take: batchSize, includeStorageKey: !dryRun }
    )
    if (batch.length === 0) break
    lastId = batch[batch.length - 1].id

    for (const record of batch) {
      if (seenIds.has(record.id)) continue
      seenIds.add(record.id)
      const strategy = resolveCandidateStrategy(
        scope,
        force,
        record.variantStatus ?? 'pending',
        record.thumbnailUrl ?? null
      )
      const storageKey = record.storageKey ?? null
      candidates.push({
        id: record.id,
        ...strategy,
        resolveSource: () => resolveCoverSource(storageKey),
      })
    }
    if (batch.length < batchSize) break
  }

  if (scope === 'missing') {
    const missingIds = [
      ...(await findMissingLocalVariantIdsForModel(type, prisma, uploadsDir, {
        bypassCache: true,
      })),
    ].filter((id) => !seenIds.has(id))

    if (dryRun) {
      for (const id of missingIds) {
        seenIds.add(id)
        candidates.push({
          id,
          overwrite: true,
          reason: 'missingFile',
          resolveSource: async () => null,
        })
      }
    } else {
      for (const idChunk of chunkArray(missingIds, IN_QUERY_CHUNK_SIZE)) {
        const missingRows = await findCoverRows(
          type,
          { id: { in: idChunk } },
          { includeStorageKey: true }
        )
        for (const record of missingRows) {
          if (seenIds.has(record.id)) continue
          seenIds.add(record.id)
          candidates.push({
            id: record.id,
            overwrite: true,
            reason: 'missingFile',
            resolveSource: () => resolveCoverSource(record.storageKey ?? null),
          })
        }
      }
    }
  }

  return candidates
}

async function queueRebuildForType(
  type: VariantModelType,
  scope: RebuildScope,
  batchSize: number,
  dryRun: boolean,
  force: boolean
): Promise<RebuildSummary> {
  const candidates =
    type === 'imageMap'
      ? await collectImageMapCandidates(scope, batchSize, dryRun, force)
      : await collectCoverCandidates(type, scope, batchSize, dryRun, force)

  const breakdown = createEmptyBreakdown()
  for (const candidate of candidates) {
    breakdown[candidate.reason]++
  }

  if (dryRun) {
    return {
      totalScanned: candidates.length,
      queuedForRebuild: candidates.length,
      skipped: 0,
      errors: 0,
      breakdown,
    }
  }

  // 有限并发校验源文件可读性并入队，避免大库重建请求串行 I/O 超时
  const outcomes = await mapWithConcurrency(
    candidates,
    SOURCE_RESOLVE_CONCURRENCY,
    async (candidate): Promise<'queued' | 'skipped' | 'error'> => {
      try {
        const localFilePath = await candidate.resolveSource()
        if (!localFilePath) {
          logger.warn({ targetType: type, targetId: candidate.id }, '跳过变体重建：原图文件不存在')
          return 'skipped'
        }

        const accepted = await variantGenerator.enqueue({
          targetType: type,
          targetId: candidate.id,
          localFilePath,
          priority: 'low',
          skipQueueWaitTimeout: true,
          ...(candidate.overwrite ? { overwrite: true } : {}),
        })

        return accepted ? 'queued' : 'skipped'
      } catch (error) {
        logger.error({ err: error, targetType: type, targetId: candidate.id }, '变体重建入队失败')
        return 'error'
      }
    }
  )

  let queuedForRebuild = 0
  let skipped = 0
  let errors = 0
  for (const outcome of outcomes) {
    if (outcome === 'queued') queuedForRebuild++
    else if (outcome === 'skipped') skipped++
    else errors++
  }

  if (queuedForRebuild > 0) {
    invalidateMissingLocalVariantCache(type)
  }

  return {
    totalScanned: candidates.length,
    queuedForRebuild,
    skipped,
    errors,
    breakdown,
  }
}

async function logVariantRebuild(
  req: AuthenticatedRequest,
  input: AdminVariantRebuildInput,
  summary: RebuildSummary
) {
  try {
    await prisma.moderationLog.create({
      data: {
        targetType: 'imageMap',
        targetId: 'variant-rebuild',
        action: 'update',
        operatorUid: req.authUser!.uid,
        note: JSON.stringify({
          type: input.type,
          scope: input.scope,
          force: input.force,
          batchSize: input.batchSize,
          summary,
        }),
      },
    })
  } catch (error) {
    logger.warn({ err: error, type: input.type, scope: input.scope }, '变体重建审计日志写入失败')
  }
}

/**
 * POST /api/admin/rebuild-all-variants - 批量重建变体
 */
router.post(
  '/rebuild-all-variants',
  requireAuth,
  requireAdmin,
  async (req: AuthenticatedRequest, res) => {
    try {
      // 此处手动 safeParse 而非 validateBody，以保持既有 `{ success: false }` 错误响应契约
      const parsed = adminVariantRebuildSchema.safeParse(req.body ?? {})
      if (!parsed.success) {
        const fields: Record<string, string> = {}
        for (const issue of parsed.error.issues) {
          fields[issue.path.join('.')] = issue.message
        }
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || 'Invalid rebuild request parameters',
          fields,
        })
      }

      const input = parsed.data
      const { type, scope, batchSize, dryRun, force } = input
      const targetTypes: readonly VariantModelType[] = type === 'all' ? REBUILD_TYPES : [type]

      let totalScanned = 0
      let queuedForRebuild = 0
      let skipped = 0
      let errors = 0
      const breakdown = createEmptyBreakdown()

      for (const targetType of targetTypes) {
        const result = await queueRebuildForType(targetType, scope, batchSize, dryRun, force)
        totalScanned += result.totalScanned
        queuedForRebuild += result.queuedForRebuild
        skipped += result.skipped
        errors += result.errors
        mergeBreakdown(breakdown, result.breakdown)
      }

      const summary: RebuildSummary = {
        totalScanned,
        queuedForRebuild,
        skipped,
        errors,
        breakdown,
      }
      const isIdleResult = dryRun || totalScanned === 0

      if (!dryRun && totalScanned > 0) {
        await logVariantRebuild(req, input, summary)
      }

      res.status(200).json({
        success: true,
        jobId: `${dryRun ? 'dry-run' : 'rebuild'}-${Date.now()}`,
        status: isIdleResult ? ('completed' as const) : ('queued' as const),
        summary,
        ...(totalScanned === 0 ? { message: 'No records need to be rebuilt' } : {}),
        ...(!dryRun && queuedForRebuild > 0
          ? {
              estimatedTimeSeconds: Math.ceil(
                (queuedForRebuild * 2) / variantGenerator.getMaxConcurrent()
              ),
            }
          : {}),
        timestamp: new Date().toISOString(),
      })
    } catch (error) {
      logger.error({ err: error }, '批量变体重建接口执行失败')
      res.status(500).json({
        success: false,
        error: 'Failed to initiate variant rebuild',
      })
    }
  }
)

/**
 * GET /api/admin/rebuild-status/:jobId - 查询重建状态（简化版）
 */
router.get('/rebuild-status/:jobId', requireAuth, requireAdmin, (req, res) => {
  const { jobId } = req.params
  const stats = variantGenerator.getQueueStats()

  res.json({
    success: true,
    jobId,
    status:
      stats.processingCount > 0 ? 'processing' : stats.queueLength > 0 ? 'queued' : 'completed',
    queueLength: stats.queueLength,
    processingCount: stats.processingCount,
    completedToday: stats.completedToday,
    failedToday: stats.failedToday,
    timestamp: new Date().toISOString(),
  })
})

/**
 * GET /api/admin/cleanup/stats - 获取清理与本地缺失统计信息
 */
router.get('/cleanup/stats', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const [totalImages, failedImages, completedImages, missingVariantIds] = await Promise.all([
      prisma.imageMap.count({ where: { deletedAt: null } }),
      prisma.imageMap.count({ where: { deletedAt: null, variantStatus: 'failed' } }),
      prisma.imageMap.count({
        where: { deletedAt: null, variantStatus: 'completed', thumbnailUrl: { not: null } },
      }),
      findMissingLocalVariantIdsForModel('imageMap', prisma, uploadsDir),
    ])

    let orphanedCount = 0
    try {
      const variantsBaseDir = path.join(uploadsDir, 'variants')
      const entries = await fs.promises.readdir(variantsBaseDir, { withFileTypes: true })
      const subDirs = entries.filter((d) => d.isDirectory()).map((d) => d.name)

      if (subDirs.length > 0) {
        const existingIdSet = new Set<string>()
        for (const dirChunk of chunkArray(subDirs, IN_QUERY_CHUNK_SIZE)) {
          const existingRows = await prisma.imageMap.findMany({
            where: { id: { in: dirChunk } },
            select: { id: true },
          })
          for (const row of existingRows) existingIdSet.add(row.id)
        }
        orphanedCount = subDirs.filter((dir) => !existingIdSet.has(dir)).length
      }
    } catch {
      // variants 目录不存在
    }

    res.json({
      success: true,
      data: {
        totalImages,
        completedVariants: completedImages,
        failedVariants: failedImages,
        pendingOrProcessing: totalImages - completedImages - failedImages,
        missingVariantFiles: missingVariantIds.size,
        estimatedOrphanedDirectories: orphanedCount,
      },
      timestamp: new Date().toISOString(),
    })
  } catch (error) {
    logger.error({ err: error }, '获取变体清理统计失败')
    res.status(500).json({
      success: false,
      error: 'Failed to get variant statistics',
    })
  }
})

export { registerAdminVariantsRoutes }

function registerAdminVariantsRoutes(app: Router) {
  app.use('/api/admin', router)
}
