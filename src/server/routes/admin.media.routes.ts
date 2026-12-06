/**
 * 管理后台 API - 统一媒体管理（总览、变体、缺失原图自愈、数据修复、清理与回收）
 */

import { Router, type Response } from 'express'
import { z } from 'zod'
import { asyncHandler } from '../middleware/asyncHandler'
import { requireAdmin, requireAuth, requireSuperAdmin } from '../middleware/auth'
import { prisma } from '../prisma'
import {
  mediaHealthRecordsCleanupSchema,
  mediaHealthRecordsQuerySchema,
  mediaLifecycleRunSchema,
  mediaMissingOriginalRepairSchema,
  mediaOrphanDeleteSchema,
  mediaOrphanPreviewSchema,
  mediaRepairBatchSchema,
  mediaVariantRebuildSchema,
  type MediaRepairBatchInput,
} from '../schemas'
import { diskMonitor } from '../services/diskMonitor.service'
import {
  cleanupMediaHealthRecords,
  collectReferences,
  scanMediaHealth,
} from '../services/mediaHealth.service'
import {
  cleanupExpiredUploadSessions,
  garbageCollectRetiredMedia,
  getMediaLifecycleOverview,
} from '../services/mediaLifecycle.service'
import {
  bindLegacyMediaBatch,
  deleteOrphanMediaBatch,
  getCloudSyncSummaryStats,
  getImageMapSummaryStats,
  getMediaRelationCounts,
  getOrphanDiskSummary,
  localizeMediaAssetsBatch,
  MediaMaintenanceRequestError,
  previewOrphanMediaBatch,
  reconcileMediaAssetsBatch,
  type MaintenanceBatchResult,
  type MaintenanceOperation,
  type MaintenanceResultMode,
} from '../services/mediaMaintenance.service'
import { enrichMediaReferenceGroups } from '../services/mediaReferenceResolver.service'
import {
  diagnoseMissingOriginals,
  repairMissingOriginals,
} from '../services/missingOriginalRepair.service'
import { executeVariantRebuild, getVariantAdminStats } from '../services/variantAdmin.service'
import { variantGenerator } from '../services/variantGenerator'
import type { AuthenticatedRequest } from '../types'
import { logger, parseBoolean, uploadsDir } from '../utils'

const router = Router()
const batchFlights = new Map<string, Promise<MaintenanceBatchResult>>()

type RepairBatchOperation = 'reconcile' | 'bind-legacy' | 'localize'

function sendMediaRouteError(res: Response, error: unknown) {
  if (error instanceof z.ZodError) {
    const isBatchLimitError = error.issues.some(
      (issue) =>
        (issue.path[0] === 'batchSize' || issue.path[0] === 'limit') &&
        (issue.code === 'too_big' || issue.code === 'too_small')
    )
    res.status(isBatchLimitError ? 413 : 400).json({
      success: false,
      error: isBatchLimitError
        ? '批次大小超出允许范围'
        : error.issues[0]?.message || '请求参数不合法',
      fields: error.flatten().fieldErrors,
    })
    return
  }
  if (error instanceof MediaMaintenanceRequestError) {
    res.status(error.statusCode).json({ success: false, error: error.message })
    return
  }
  throw error
}

async function writeMediaAuditLog(
  req: AuthenticatedRequest,
  targetId: string,
  payload: Record<string, unknown>
) {
  try {
    await prisma.moderationLog.create({
      data: {
        targetType: 'imageMap',
        targetId,
        action: 'update',
        operatorUid: req.authUser!.uid,
        note: JSON.stringify(payload),
      },
    })
  } catch (error) {
    logger.warn({ err: error, targetId }, '媒体管理审计日志写入失败')
  }
}

async function logRepairBatch(
  req: AuthenticatedRequest,
  operation: MaintenanceOperation,
  mode: MaintenanceResultMode,
  batchSize: number,
  cursor: string | null,
  result: MaintenanceBatchResult & { deletedBytes?: number }
) {
  await writeMediaAuditLog(req, 'media-maintenance', {
    type: result.type,
    operation,
    mode,
    batchSize,
    cursor,
    nextCursor: result.nextCursor,
    hasMore: result.hasMore,
    scanned: result.scanned,
    processed: result.processed,
    skipped: result.skipped,
    failed: result.failed,
    queued: result.queued || 0,
    alreadyQueued: result.alreadyQueued || 0,
    skippedMissingSource: result.skippedMissingSource || 0,
    conflicts: result.conflicts || 0,
    orphanDeleted: operation === 'orphans/delete' ? result.processed : 0,
    orphanDeletedBytes: operation === 'orphans/delete' ? result.deletedBytes || 0 : 0,
  })
}

const handleRepairBatch = (
  operation: RepairBatchOperation,
  handler: (
    input: MediaRepairBatchInput,
    req: AuthenticatedRequest
  ) => Promise<MaintenanceBatchResult>
) =>
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    try {
      const input = mediaRepairBatchSchema.parse(req.body ?? {})
      if (operation !== 'localize' && input.type !== 'all') {
        throw new MediaMaintenanceRequestError(400, 'type 参数仅对 localize 操作生效')
      }
      const key = [
        operation,
        input.type,
        input.mode,
        input.batchSize,
        input.cursor || '',
        req.authUser!.uid,
      ].join(':')
      let promise = batchFlights.get(key)
      if (!promise) {
        promise = handler(input, req)
        batchFlights.set(key, promise)
        void promise
          .finally(() => {
            if (batchFlights.get(key) === promise) batchFlights.delete(key)
          })
          .catch(() => undefined)
      }
      const result = await promise
      await logRepairBatch(
        req,
        operation,
        input.mode,
        input.batchSize,
        input.cursor ?? null,
        result
      )
      res.json({ success: true, data: result })
    } catch (error) {
      sendMediaRouteError(res, error)
    }
  })

// ============================================================================
// 1. 媒体总览与云同步状态
// ============================================================================

/**
 * GET /api/admin/media/overview - 聚合媒体总览体检快照
 */
router.get(
  '/overview',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    // 仅构建一次全站严格引用索引，共享给孤儿盘扫、缺失原图诊断与健康扫描
    const sharedReferences = await collectReferences(prisma, 'strict')
    const [
      imageStats,
      variantStats,
      orphanDisk,
      missingOriginals,
      relations,
      health,
      lifecycle,
      diskStatus,
    ] = await Promise.all([
      getImageMapSummaryStats(prisma),
      getVariantAdminStats({ includeOrphans: false }),
      getOrphanDiskSummary(prisma, uploadsDir, sharedReferences),
      diagnoseMissingOriginals(prisma, uploadsDir, { precomputedReferences: sharedReferences }),
      getMediaRelationCounts(prisma),
      scanMediaHealth(prisma, {
        uploadDir: uploadsDir,
        mode: 'strict',
        limit: 1,
        precomputedReferences: sharedReferences,
      }),
      getMediaLifecycleOverview(prisma),
      diskMonitor.checkDiskSpace().catch(() => null),
    ])

    const cloudSync = await getCloudSyncSummaryStats(prisma, imageStats.pendingS3Migration)

    res.json({
      success: true,
      data: {
        generatedAt: new Date().toISOString(),
        images: {
          total: imageStats.total,
          local: imageStats.localOnly,
          s3: imageStats.withS3,
          external: imageStats.withExternal,
          missingBlurhash: imageStats.missingBlurhash,
          missingThumbnail: imageStats.missingThumbnail,
          pendingS3Migration: imageStats.pendingS3Migration,
        },
        cloudSync,
        variants: {
          ...variantStats,
          orphanVariantDirectories: orphanDisk.orphanVariantDirectories,
          orphanVariantFiles: orphanDisk.orphanVariantFiles,
          orphanMusicCoverThumbnails: orphanDisk.orphanMusicCoverThumbnails,
        },
        integrity: missingOriginals.summary,
        relations,
        cleanup: {
          unusedMediaAssets: health.summary.unusedMediaAssets,
          unusedImageMaps: health.summary.unusedImageMaps,
          cleanupCandidates: health.summary.cleanupCandidates,
          blockedRecords: health.summary.blockedRecords,
          activeUploadSessions: health.activeUploadSessions.length,
          sharedImageMaps: health.sharedImageMaps.length,
          ...orphanDisk,
          ...lifecycle.summary,
        },
        disk: diskStatus
          ? {
              status: diskStatus.status,
              totalSpaceGB: diskStatus.totalSpaceGB,
              freeSpaceGB: diskStatus.freeSpaceGB,
              usedSpaceGB: diskStatus.usedSpaceGB,
              usagePercent: diskStatus.usagePercent,
              uploadsDir: diskStatus.uploadsDir
                ? {
                    fileCount: diskStatus.uploadsDir.fileCount,
                    totalSizeMB: diskStatus.uploadsDir.totalSizeMB,
                  }
                : null,
              variantsDir: diskStatus.variantsDir
                ? {
                    fileCount: diskStatus.variantsDir.fileCount,
                    totalSizeMB: diskStatus.variantsDir.totalSizeMB,
                  }
                : null,
            }
          : null,
      },
    })
  })
)

/**
 * GET /api/admin/media/cloud-sync/stats - 云同步队列与存储能力状态
 */
router.get(
  '/cloud-sync/stats',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const data = await getCloudSyncSummaryStats(prisma)
    res.json({
      success: true,
      data,
      timestamp: new Date().toISOString(),
    })
  })
)

// ============================================================================
// 2. 变体管理
// ============================================================================

/**
 * GET /api/admin/media/variants/stats - 三类变体队列与健康统计（含孤儿变体数）
 */
router.get(
  '/variants/stats',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const includeOrphans = parseBoolean(req.query.includeOrphans, true)
    const stats = await getVariantAdminStats({ includeOrphans })
    res.json({
      success: true,
      data: stats,
      timestamp: new Date().toISOString(),
    })
  })
)

/**
 * POST /api/admin/media/variants/rebuild - 批量或单条变体预览与重建
 */
router.post(
  '/variants/rebuild',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    try {
      const input = mediaVariantRebuildSchema.parse(req.body ?? {})
      const summary = await executeVariantRebuild(input)
      const isIdleResult = input.dryRun || summary.totalScanned === 0

      if (!input.dryRun && summary.totalScanned > 0) {
        await writeMediaAuditLog(req, 'variant-rebuild', {
          type: input.type,
          scope: input.scope,
          force: input.force,
          batchSize: input.batchSize,
          targetId: input.targetId ?? null,
          summary,
        })
      }

      res.status(200).json({
        success: true,
        jobId: `${input.dryRun ? 'dry-run' : 'rebuild'}-${Date.now()}`,
        status: isIdleResult ? ('completed' as const) : ('queued' as const),
        summary,
        ...(summary.totalScanned === 0 ? { message: '当前没有需要重建的变体记录' } : {}),
        ...(!input.dryRun && summary.queuedForRebuild > 0
          ? {
              estimatedTimeSeconds: Math.ceil(
                (summary.queuedForRebuild * 2) / variantGenerator.getMaxConcurrent()
              ),
            }
          : {}),
        timestamp: new Date().toISOString(),
      })
    } catch (error) {
      sendMediaRouteError(res, error)
    }
  })
)

// ============================================================================
// 3. 缺失原图诊断与自愈 + 数据关系/外链修复
// ============================================================================

/**
 * GET /api/admin/media/missing-originals - 诊断本地缺失原图及自愈途径
 */
router.get(
  '/missing-originals',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const [diagnosis, relationCounts] = await Promise.all([
      diagnoseMissingOriginals(prisma, uploadsDir),
      getMediaRelationCounts(prisma),
    ])
    res.json({ success: true, data: { ...diagnosis, relationCounts } })
  })
)

/**
 * POST /api/admin/media/missing-originals/repair - 预览或执行缺失原图自愈
 */
router.post(
  '/missing-originals/repair',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    try {
      const input = mediaMissingOriginalRepairSchema.parse(req.body ?? {})
      const result = await repairMissingOriginals(input, prisma, uploadsDir)
      if (input.mode === 'apply') {
        await writeMediaAuditLog(req, 'missing-originals-repair', {
          strategy: input.strategy,
          targetIds: input.targetIds ?? null,
          scanned: result.scanned,
          processed: result.processed,
          skipped: result.skipped,
          failed: result.failed,
        })
      }
      res.json({ success: true, data: result })
    } catch (error) {
      sendMediaRouteError(res, error)
    }
  })
)

/**
 * POST /api/admin/media/repair/reconcile - 规范化媒体关系
 */
router.post(
  '/repair/reconcile',
  requireAuth,
  requireAdmin,
  handleRepairBatch('reconcile', (input) => reconcileMediaAssetsBatch(input))
)

/**
 * POST /api/admin/media/repair/bind-legacy - 绑定历史媒体
 */
router.post(
  '/repair/bind-legacy',
  requireAuth,
  requireAdmin,
  handleRepairBatch('bind-legacy', (input) => bindLegacyMediaBatch(input))
)

/**
 * POST /api/admin/media/repair/localize - 本地化远程图片
 */
router.post(
  '/repair/localize',
  requireAuth,
  requireAdmin,
  handleRepairBatch('localize', (input, req) =>
    localizeMediaAssetsBatch({ ...input, operatorUid: req.authUser!.uid })
  )
)

// ============================================================================
// 4. 清理与回收中心（DB 软清理 + 磁盘孤儿原图/变体 + 生命周期 GC）
// ============================================================================

/**
 * GET /api/admin/media/cleanup/records - 扫描缺失/未用的数据库记录（附富业务引用）
 */
router.get(
  '/cleanup/records',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    try {
      const query = mediaHealthRecordsQuerySchema.parse(req.query)
      const result = await scanMediaHealth(prisma, {
        uploadDir: uploadsDir,
        mode: query.mode,
        limit: query.limit,
      })
      const enrichedGroups = await enrichMediaReferenceGroups(
        prisma,
        result.missingLocalFiles.map((item) => item.references)
      )

      res.json({
        success: true,
        data: {
          ...result,
          missingLocalFiles: result.missingLocalFiles.map((item, idx) => ({
            ...item,
            references: enrichedGroups[idx] ?? [],
          })),
        },
      })
    } catch (error) {
      sendMediaRouteError(res, error)
    }
  })
)

/**
 * POST /api/admin/media/cleanup/records - 安全软清理数据库媒体记录
 */
router.post(
  '/cleanup/records',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    try {
      const input = mediaHealthRecordsCleanupSchema.parse(req.body ?? {})
      const results = await cleanupMediaHealthRecords(prisma, {
        mode: input.mode,
        targets: input.targets,
        deletedBy: req.authUser?.uid || null,
      })
      const summary = results.reduce(
        (current, item) => ({
          cleaned: current.cleaned + (item.success ? 1 : 0),
          skipped: current.skipped + (item.skipped ? 1 : 0),
        }),
        { cleaned: 0, skipped: 0 }
      )
      await writeMediaAuditLog(req, 'media-records-cleanup', {
        mode: input.mode,
        requested: input.targets.length,
        ...summary,
      })
      res.json({
        success: true,
        data: {
          total: results.length,
          ...summary,
          results,
        },
      })
    } catch (error) {
      sendMediaRouteError(res, error)
    }
  })
)

/**
 * POST /api/admin/media/cleanup/orphans/preview - 预览磁盘孤儿文件（原图/孤儿变体/封面缩略图）
 */
router.post(
  '/cleanup/orphans/preview',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    try {
      const input = mediaOrphanPreviewSchema.parse(req.body ?? {})
      const result = await previewOrphanMediaBatch(input, prisma, uploadsDir, req.authUser!.uid)
      await logRepairBatch(
        req,
        'orphans/preview',
        'dry-run',
        input.batchSize,
        input.cursor ?? null,
        result
      )
      res.json({ success: true, data: result })
    } catch (error) {
      sendMediaRouteError(res, error)
    }
  })
)

/**
 * POST /api/admin/media/cleanup/orphans/delete - 物理删除当前预览批次中的孤儿文件（仅超管）
 */
router.post(
  '/cleanup/orphans/delete',
  requireAuth,
  requireSuperAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    try {
      const input = mediaOrphanDeleteSchema.parse(req.body ?? {})
      const result = await deleteOrphanMediaBatch(input, prisma, uploadsDir, req.authUser!.uid)
      await logRepairBatch(req, 'orphans/delete', 'apply', input.storageKeys.length, null, result)
      res.json({ success: true, data: result })
    } catch (error) {
      sendMediaRouteError(res, error)
    }
  })
)

/**
 * GET /api/admin/media/cleanup/lifecycle - 查看过期上传会话、退役媒体与外部图床待清理清单
 */
router.get(
  '/cleanup/lifecycle',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const overview = await getMediaLifecycleOverview(prisma)
    res.json({ success: true, data: overview })
  })
)

/**
 * POST /api/admin/media/cleanup/lifecycle/run - 手动触发过期上传会话清理与退役媒体回收（仅超管）
 */
router.post(
  '/cleanup/lifecycle/run',
  requireAuth,
  requireSuperAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    try {
      const input = mediaLifecycleRunSchema.parse(req.body ?? {})
      const expiredSessions =
        input.target === 'expired-sessions' || input.target === 'all'
          ? await cleanupExpiredUploadSessions(100)
          : null
      const retiredMedia =
        input.target === 'retired-media' || input.target === 'all'
          ? await garbageCollectRetiredMedia(100, new Date(), {
              includeGracePeriod: input.includeGracePeriod,
            })
          : null

      await writeMediaAuditLog(req, 'media-lifecycle-gc', {
        target: input.target,
        includeGracePeriod: input.includeGracePeriod,
        expiredSessionsSucceeded: expiredSessions?.succeeded ?? 0,
        retiredMediaSucceeded: retiredMedia?.succeeded ?? 0,
      })

      res.json({
        success: true,
        data: {
          target: input.target,
          includeGracePeriod: input.includeGracePeriod,
          expiredSessions,
          retiredMedia,
        },
      })
    } catch (error) {
      sendMediaRouteError(res, error)
    }
  })
)

export function registerAdminMediaRoutes(app: Router) {
  app.use('/api/admin/media', router)
}
