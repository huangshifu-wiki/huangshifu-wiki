/**
 * 图片同步服务
 * 当切换存储策略时，自动将本地图片同步到目标存储（S3/外部图床）
 */

import { setTimeout as delay } from 'node:timers/promises'
import type { Prisma } from '@prisma/client'
import { prisma } from '../prisma'
import { isS3Configured } from '../s3/s3Service'
import { ensureImageMapStorage } from './mediaAssetService'
import { runtimeConfigService } from './runtimeConfig.service'
import { secretsConfigService } from './secretsConfig.service'
import { missingCloudThumbnail, syncCloudThumbnail } from './thumbnailCloudSync.service'

export interface SyncProgress {
  id: string
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled'
  strategy: 's3' | 'external'
  total: number
  processed: number
  succeeded: number
  failed: number
  errors: string[]
  startedAt: Date
  completedAt?: Date
}

// 内存中存储同步任务进度（生产环境可使用 Redis）
const syncTasks = new Map<string, SyncProgress>()
const executingTasks = new Set<string>()

function recordTaskError(task: SyncProgress, error: string) {
  task.errors.push(error)
  if (task.errors.length > 20) task.errors.shift()
}

/**
 * 获取或创建同步任务
 */
function getOrCreateSyncTask(strategy: 's3' | 'external'): SyncProgress {
  for (const task of syncTasks.values()) {
    if (task.strategy === strategy && (isSyncActive(task) || executingTasks.has(task.id))) {
      return task
    }
  }

  const task: SyncProgress = {
    id: crypto.randomUUID(),
    status: 'pending',
    strategy,
    total: 0,
    processed: 0,
    succeeded: 0,
    failed: 0,
    errors: [],
    startedAt: new Date(),
  }

  syncTasks.set(task.id, task)
  return task
}

/**
 * 获取同步任务状态
 */
export function getSyncTask(taskId: string): SyncProgress | undefined {
  return syncTasks.get(taskId)
}

/**
 * 获取最新的同步任务
 */
export function getLatestSyncTask(strategy?: SyncProgress['strategy']): SyncProgress | undefined {
  let latest: SyncProgress | undefined
  for (const task of syncTasks.values()) {
    if (!strategy || task.strategy === strategy) latest = task
  }
  return latest
}

/**
 * 清理旧的任务记录（保留最近10个）
 */
export function cleanupOldSyncTasks(): void {
  const tasks = Array.from(syncTasks.entries())
  if (tasks.length <= 10) return

  const active = tasks.filter(([id, task]) => isSyncActive(task) || executingTasks.has(id))
  const finished = tasks
    .filter(([id, task]) => !isSyncActive(task) && !executingTasks.has(id))
    .reverse()
  const retained = new Set([
    ...active.map(([id]) => id),
    ...finished.slice(0, Math.max(0, 10 - active.length)).map(([id]) => id),
  ])
  for (const [id] of tasks) {
    if (!retained.has(id)) syncTasks.delete(id)
  }
}

function isSyncActive(task: SyncProgress) {
  return task.status === 'pending' || task.status === 'running'
}

type MigrationStage = {
  count(): Promise<number>
  list(cursor: string | undefined, take: number): Promise<{ id: string }[]>
  sync(id: string): Promise<void>
}

function migrationStages(strategy: SyncProgress['strategy']): MigrationStage[] {
  const s3 = strategy === 's3' || isS3Configured()
  const activeImageMap = { deletedAt: null, retiredAt: null }
  const originals: Prisma.ImageMapWhereInput = {
    ...activeImageMap,
    OR: [
      ...(s3 ? [{ s3Url: null }] : []),
      ...(strategy === 'external' ? [{ externalUrl: null }] : []),
    ],
  }
  const imageMapThumbnails = { ...activeImageMap, ...missingCloudThumbnail }
  const songThumbnails = { song: { deletedAt: null }, ...missingCloudThumbnail }
  const albumThumbnails = { album: { deletedAt: null }, ...missingCloudThumbnail }
  const page = <T extends object>(where: T, cursor: string | undefined, take: number) => ({
    take,
    select: { id: true } as const,
    orderBy: { id: 'asc' } as const,
    where: cursor ? { ...where, id: { gt: cursor } } : where,
  })

  const stages: MigrationStage[] = [
    {
      count: () => prisma.imageMap.count({ where: originals }),
      list: (cursor, take) => prisma.imageMap.findMany(page(originals, cursor, take)),
      sync: async (id) => {
        const { errors } = await ensureImageMapStorage(id, strategy)
        if (errors.length > 0) throw new Error(errors.join('; '))
      },
    },
  ]
  if (s3)
    stages.push(
      {
        count: () => prisma.imageMap.count({ where: imageMapThumbnails }),
        list: (cursor, take) => prisma.imageMap.findMany(page(imageMapThumbnails, cursor, take)),
        sync: (id) => syncCloudThumbnail('imageMap', id),
      },
      {
        count: () => prisma.songCover.count({ where: songThumbnails }),
        list: (cursor, take) => prisma.songCover.findMany(page(songThumbnails, cursor, take)),
        sync: (id) => syncCloudThumbnail('songCover', id),
      },
      {
        count: () => prisma.albumCover.count({ where: albumThumbnails }),
        list: (cursor, take) => prisma.albumCover.findMany(page(albumThumbnails, cursor, take)),
        sync: (id) => syncCloudThumbnail('albumCover', id),
      }
    )
  return stages
}

async function executeSyncTask(task: SyncProgress): Promise<void> {
  task.status = 'running'
  executingTasks.add(task.id)
  try {
    const stages = migrationStages(task.strategy)
    const counts = await Promise.all(stages.map((stage) => stage.count()))
    if (!isSyncActive(task)) return
    task.total = counts.reduce((total, count) => total + count, 0)
    for (let index = 0; index < stages.length; index++) {
      if (!counts[index]) continue
      const stage = stages[index]
      let cursor: string | undefined
      while (isSyncActive(task)) {
        const batchSize = Math.max(1, runtimeConfigService.getConfig().cloudSyncMaxConcurrent)
        const batch = await stage.list(cursor, batchSize)
        if (!isSyncActive(task) || batch.length === 0) break
        cursor = batch[batch.length - 1].id
        const results = await Promise.allSettled(batch.map(({ id }) => stage.sync(id)))
        for (const [i, result] of results.entries()) {
          if (result.status === 'fulfilled') task.succeeded++
          else {
            task.failed++
            const reason =
              result.reason instanceof Error ? result.reason.message : String(result.reason)
            recordTaskError(task, `[${batch[i].id}] ${reason}`)
          }
        }
        task.processed += batch.length
        task.total = Math.max(task.total, task.processed)
        if (!isSyncActive(task)) return
        if (batch.length < batchSize) break
        await delay(100)
      }
    }
    if (!isSyncActive(task)) return
    task.total = task.processed
    task.status = 'completed'
    task.completedAt = new Date()
  } catch (error) {
    if (!isSyncActive(task)) return
    task.status = 'failed'
    task.completedAt = new Date()
    recordTaskError(
      task,
      `[任务执行失败] ${error instanceof Error ? error.message : String(error)}`
    )
  } finally {
    if (syncTasks.get(task.id)?.status === 'cancelled') task.completedAt = new Date()
    executingTasks.delete(task.id)
    cleanupOldSyncTasks()
  }
}

/**
 * 启动同步任务（异步执行）
 */
export function startSyncTask(strategy: 's3' | 'external'): SyncProgress {
  if (strategy === 's3' && !isS3Configured()) {
    throw new Error('S3 存储未启用，请先配置 S3')
  }

  // 检查Superbed是否配置
  if (strategy === 'external') {
    const superbedToken = secretsConfigService.getSecrets().superbedApiToken
    if (!superbedToken) {
      throw new Error('Superbed API Token 未配置')
    }
  }

  const task = getOrCreateSyncTask(strategy)

  if (task.status === 'pending') void executeSyncTask(task)

  return task
}

/**
 * 取消同步任务
 */
export function cancelSyncTask(taskId: string): boolean {
  const task = syncTasks.get(taskId)
  if (!task || !isSyncActive(task)) return false
  task.status = 'cancelled'
  recordTaskError(task, '[手动取消] 任务已被管理员取消')

  return true
}
