/**
 * 变体管理领域服务
 *
 * 汇总三类资源（ImageMap / SongCover / AlbumCover）的变体健康统计、孤儿变体计数，
 * 以及批量/单条安全覆盖重建逻辑，供媒体总览与变体管理接口共享。
 */

import type { PrismaClient } from '@prisma/client'
import { prisma as defaultPrisma } from '../prisma'
import { logger, resolveUploadPathByStorageKey, uploadsDir as defaultUploadsDir } from '../utils'
import { getOrphanDiskSummary } from './mediaMaintenance.service'
import { variantGenerator } from './variantGenerator'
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
} from './variantIntegrity'

export type VariantRebuildScope = 'all' | 'missing' | 'failed' | 'outdated'
export type VariantRebuildTargetType = VariantModelType | 'all'

export interface VariantTypeStats {
  total: number
  completed: number
  failed: number
  pending: number
  missingFile: number
}

export interface VariantAdminStats {
  queueLength: number
  processingCount: number
  completedToday: number
  failedToday: number
  averageProcessingTime: number
  timeoutCount: number
  byType: {
    imageMap: VariantTypeStats
    songCover: VariantTypeStats
    albumCover: VariantTypeStats
  }
  orphanVariantDirectories: number
  orphanVariantFiles: number
  orphanMusicCoverThumbnails: number
}

export interface VariantRebuildBreakdown {
  dbMissing: number
  missingFile: number
  failed: number
  forceOverwrite: number
}

export interface VariantRebuildSummary {
  totalScanned: number
  queuedForRebuild: number
  skipped: number
  errors: number
  breakdown: VariantRebuildBreakdown
}

type BreakdownReason = keyof VariantRebuildBreakdown

interface RebuildCandidate {
  id: string
  overwrite: boolean
  reason: BreakdownReason
  resolveSource: () => Promise<string | null>
}

const REBUILD_TYPES: readonly VariantModelType[] = ['imageMap', 'songCover', 'albumCover']
const IN_QUERY_CHUNK_SIZE = 500
const SOURCE_RESOLVE_CONCURRENCY = 16

function createEmptyBreakdown(): VariantRebuildBreakdown {
  return { dbMissing: 0, missingFile: 0, failed: 0, forceOverwrite: 0 }
}

function mergeBreakdown(target: VariantRebuildBreakdown, source: VariantRebuildBreakdown) {
  target.dbMissing += source.dbMissing
  target.missingFile += source.missingFile
  target.failed += source.failed
  target.forceOverwrite += source.forceOverwrite
}

function buildVariantWhereClause(
  scope: VariantRebuildScope,
  force: boolean
): Record<string, unknown> {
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
  scope: VariantRebuildScope,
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
  client: PrismaClient,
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
  return type === 'songCover' ? client.songCover.findMany(args) : client.albumCover.findMany(args)
}

async function resolveCoverSource(
  storageKey: string | null,
  uploadDir: string
): Promise<string | null> {
  const localFilePath = storageKey ? resolveUploadPathByStorageKey(storageKey, uploadDir) : null
  return (await isReadableFile(localFilePath)) ? localFilePath : null
}

/**
 * 获取全站三类变体统计、队列状态及孤儿变体计数
 */
export async function getVariantAdminStats(
  options: { includeOrphans?: boolean; client?: PrismaClient; uploadDir?: string } = {}
): Promise<VariantAdminStats> {
  const client = options.client ?? defaultPrisma
  const uploadDir = options.uploadDir ?? defaultUploadsDir
  const includeOrphans = options.includeOrphans ?? true
  const queueStats = variantGenerator.getQueueStats()

  const countByStatus = async (model: VariantModelType): Promise<VariantTypeStats> => {
    const whereBase = model === 'imageMap' ? { deletedAt: null } : {}
    const countFor = (where: Record<string, unknown>) => {
      if (model === 'imageMap') return client.imageMap.count({ where })
      if (model === 'songCover') return client.songCover.count({ where })
      return client.albumCover.count({ where })
    }
    const [total, completed, failed, missingIds] = await Promise.all([
      countFor(whereBase),
      countFor({ ...whereBase, variantStatus: 'completed', thumbnailUrl: { not: null } }),
      countFor({ ...whereBase, variantStatus: 'failed' }),
      findMissingLocalVariantIdsForModel(model, client, uploadDir),
    ])

    return {
      total,
      completed,
      failed,
      pending: total - completed - failed,
      missingFile: missingIds.size,
    }
  }

  const [imageMap, songCover, albumCover, orphanSummary] = await Promise.all([
    countByStatus('imageMap'),
    countByStatus('songCover'),
    countByStatus('albumCover'),
    includeOrphans ? getOrphanDiskSummary(client, uploadDir) : Promise.resolve(null),
  ])

  return {
    ...queueStats,
    byType: { imageMap, songCover, albumCover },
    orphanVariantDirectories: orphanSummary?.orphanVariantDirectories ?? 0,
    orphanVariantFiles: orphanSummary?.orphanVariantFiles ?? 0,
    orphanMusicCoverThumbnails: orphanSummary?.orphanMusicCoverThumbnails ?? 0,
  }
}

interface ModelCandidateAdapter<TRow extends { id: string }> {
  fetchBatch: (lastId: string | undefined) => Promise<TRow[]>
  fetchByIds: (ids: string[]) => Promise<TRow[]>
  getStatus: (row: TRow) => { variantStatus: string; thumbnailUrl: string | null }
  resolveSource: (row: TRow) => Promise<string | null>
}

async function collectCandidatesForModel<TRow extends { id: string }>(
  client: PrismaClient,
  uploadDir: string,
  modelType: VariantModelType,
  scope: VariantRebuildScope,
  batchSize: number,
  dryRun: boolean,
  force: boolean,
  adapter: ModelCandidateAdapter<TRow>
): Promise<RebuildCandidate[]> {
  const seenIds = new Set<string>()
  const candidates: RebuildCandidate[] = []

  let lastId: string | undefined
  while (true) {
    const batch = await adapter.fetchBatch(lastId)
    if (batch.length === 0) break
    lastId = batch[batch.length - 1].id

    for (const record of batch) {
      if (seenIds.has(record.id)) continue
      seenIds.add(record.id)
      const { variantStatus, thumbnailUrl } = adapter.getStatus(record)
      const strategy = resolveCandidateStrategy(scope, force, variantStatus, thumbnailUrl)
      candidates.push({
        id: record.id,
        ...strategy,
        resolveSource: () => adapter.resolveSource(record),
      })
    }
    if (batch.length < batchSize) break
  }

  if (scope === 'missing') {
    const missingIds = [
      ...(await findMissingLocalVariantIdsForModel(modelType, client, uploadDir, {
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
        const missingRows = await adapter.fetchByIds(idChunk)
        for (const record of missingRows) {
          if (seenIds.has(record.id)) continue
          seenIds.add(record.id)
          candidates.push({
            id: record.id,
            overwrite: true,
            reason: 'missingFile',
            resolveSource: () => adapter.resolveSource(record),
          })
        }
      }
    }
  }

  return candidates
}

async function collectImageMapCandidates(
  client: PrismaClient,
  uploadDir: string,
  scope: VariantRebuildScope,
  batchSize: number,
  dryRun: boolean,
  force: boolean
): Promise<RebuildCandidate[]> {
  const baseWhere = { deletedAt: null, ...buildVariantWhereClause(scope, force) }
  return collectCandidatesForModel(client, uploadDir, 'imageMap', scope, batchSize, dryRun, force, {
    fetchBatch: (lastId) =>
      client.imageMap.findMany({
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
      }),
    fetchByIds: (idChunk) =>
      client.imageMap.findMany({
        where: { id: { in: idChunk }, deletedAt: null },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          localUrl: true,
          thumbnailUrl: true,
          variantStatus: true,
          mediaAssets: IMAGE_MAP_ACTIVE_MEDIA_ASSETS_SELECT,
        },
      }),
    getStatus: (row) => ({
      variantStatus: row.variantStatus,
      thumbnailUrl: row.thumbnailUrl,
    }),
    resolveSource: (row) => resolveReadableImageMapSource(row as ImageMapSourceRecord, uploadDir),
  })
}

async function collectCoverCandidates(
  client: PrismaClient,
  uploadDir: string,
  type: 'songCover' | 'albumCover',
  scope: VariantRebuildScope,
  batchSize: number,
  dryRun: boolean,
  force: boolean
): Promise<RebuildCandidate[]> {
  const baseWhere = buildVariantWhereClause(scope, force)
  return collectCandidatesForModel(client, uploadDir, type, scope, batchSize, dryRun, force, {
    fetchBatch: (lastId) =>
      findCoverRows(client, type, lastId ? { ...baseWhere, id: { gt: lastId } } : baseWhere, {
        take: batchSize,
        includeStorageKey: !dryRun,
      }),
    fetchByIds: (idChunk) =>
      findCoverRows(client, type, { id: { in: idChunk } }, { includeStorageKey: true }),
    getStatus: (row) => ({
      variantStatus: row.variantStatus ?? 'pending',
      thumbnailUrl: row.thumbnailUrl ?? null,
    }),
    resolveSource: (row) => resolveCoverSource(row.storageKey ?? null, uploadDir),
  })
}

async function queueRebuildForType(
  client: PrismaClient,
  uploadDir: string,
  type: VariantModelType,
  scope: VariantRebuildScope,
  batchSize: number,
  dryRun: boolean,
  force: boolean
): Promise<VariantRebuildSummary> {
  const candidates =
    type === 'imageMap'
      ? await collectImageMapCandidates(client, uploadDir, scope, batchSize, dryRun, force)
      : await collectCoverCandidates(client, uploadDir, type, scope, batchSize, dryRun, force)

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

/**
 * 批量或单条执行变体预览/重建
 */
export async function executeVariantRebuild(
  input: {
    type: VariantRebuildTargetType
    scope: VariantRebuildScope
    batchSize: number
    dryRun: boolean
    force: boolean
    targetId?: string
  },
  options: { client?: PrismaClient; uploadDir?: string } = {}
): Promise<VariantRebuildSummary> {
  const client = options.client ?? defaultPrisma
  const uploadDir = options.uploadDir ?? defaultUploadsDir

  // 单条目标精准重建（供图片资源库单图重建使用）
  if (input.targetId) {
    const modelType: VariantModelType = input.type === 'all' ? 'imageMap' : input.type
    const breakdown = createEmptyBreakdown()
    let localFilePath: string | null = null

    if (modelType === 'imageMap') {
      const record = await client.imageMap.findFirst({
        where: { id: input.targetId, deletedAt: null },
        select: {
          id: true,
          localUrl: true,
          mediaAssets: IMAGE_MAP_ACTIVE_MEDIA_ASSETS_SELECT,
        },
      })
      if (!record) {
        return { totalScanned: 0, queuedForRebuild: 0, skipped: 1, errors: 0, breakdown }
      }
      if (!input.dryRun) {
        localFilePath = await resolveReadableImageMapSource(record, uploadDir)
      }
    } else {
      const rows = await findCoverRows(
        client,
        modelType,
        { id: input.targetId },
        { take: 1, includeStorageKey: true }
      )
      const record = rows[0]
      if (!record) {
        return { totalScanned: 0, queuedForRebuild: 0, skipped: 1, errors: 0, breakdown }
      }
      if (!input.dryRun) {
        localFilePath = await resolveCoverSource(record.storageKey ?? null, uploadDir)
      }
    }

    breakdown.forceOverwrite = 1
    if (input.dryRun) {
      return { totalScanned: 1, queuedForRebuild: 1, skipped: 0, errors: 0, breakdown }
    }
    if (!localFilePath) {
      return { totalScanned: 1, queuedForRebuild: 0, skipped: 1, errors: 0, breakdown }
    }

    const accepted = await variantGenerator.enqueue({
      targetType: modelType,
      targetId: input.targetId,
      localFilePath,
      priority: 'high',
      overwrite: true,
      skipQueueWaitTimeout: true,
    })
    if (accepted) invalidateMissingLocalVariantCache(modelType)
    return {
      totalScanned: 1,
      queuedForRebuild: accepted ? 1 : 0,
      skipped: accepted ? 0 : 1,
      errors: 0,
      breakdown,
    }
  }

  const targetTypes: readonly VariantModelType[] =
    input.type === 'all' ? REBUILD_TYPES : [input.type]

  let totalScanned = 0
  let queuedForRebuild = 0
  let skipped = 0
  let errors = 0
  const breakdown = createEmptyBreakdown()

  const results = await Promise.all(
    targetTypes.map((targetType) =>
      queueRebuildForType(
        client,
        uploadDir,
        targetType,
        input.scope,
        input.batchSize,
        input.dryRun,
        input.force
      )
    )
  )

  for (const result of results) {
    totalScanned += result.totalScanned
    queuedForRebuild += result.queuedForRebuild
    skipped += result.skipped
    errors += result.errors
    mergeBreakdown(breakdown, result.breakdown)
  }

  return { totalScanned, queuedForRebuild, skipped, errors, breakdown }
}
