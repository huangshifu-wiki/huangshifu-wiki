import { prisma } from '../prisma'
import { isS3Configured } from '../s3/s3Service'
import { logger } from '../utils/logger'
import { getImagePreferenceCached } from './imagePreference.service'
import { runtimeConfigService } from './runtimeConfig.service'
import { secretsConfigService } from './secretsConfig.service'
import { syncCloudThumbnail } from './thumbnailCloudSync.service'

type CloudStrategy = 's3' | 'external'
type ThumbnailTarget = Parameters<typeof syncCloudThumbnail>[0]
type CloudSyncWork =
  | { target: 'original'; id: string; strategy: CloudStrategy; run: () => Promise<void> }
  | { target: ThumbnailTarget; id: string }
type CloudSyncTask = CloudSyncWork & { retries: number; maxRetries: number; processingTime: number }

export interface LskyProConfig {
  baseUrl: string
  token: string
  timeout: number
  strategyId?: string
}

export interface CloudSyncStats {
  queueLength: number
  processingCount: number
  completedToday: number
  failedToday: number
  averageProcessingTime: number
}

export class CloudSyncService {
  private queue: CloudSyncTask[] = []
  private processing = new Set<string>()
  private queued = new Set<string>()
  private refresh = new Set<string>()
  private running = false
  private retryTimers = new Set<NodeJS.Timeout>()
  private lskyConfig: LskyProConfig | null = null
  private lskyValidationState: 'unknown' | 'valid' | 'invalid' = 'unknown'
  private stats = { day: '', completed: 0, failed: 0, processingTime: 0 }

  private getTaskKey(task: CloudSyncWork) {
    return task.target === 'original'
      ? `original:${task.id}:${task.strategy}`
      : `${task.target}:${task.id}`
  }

  /**
   * 验证 Lsky Pro+ 配置（惰性：每次可用性判断时重读配置，
   * 面板修改后无需重启即生效；配置来自 DB，晚于本服务构造）
   */
  private validateLskyConfig(): void {
    const baseUrl = runtimeConfigService.getConfig().lskyBaseUrl
    const token = secretsConfigService.getSecrets().lskyToken

    let valid = false
    if (baseUrl && token) {
      try {
        new URL(baseUrl)
        valid = true
      } catch {
        // URL 非法，按无效处理
      }
    }

    if (valid) {
      this.lskyConfig = {
        baseUrl,
        token,
        timeout: runtimeConfigService.getConfig().lskyTimeout,
        strategyId: runtimeConfigService.getConfig().lskyStrategyId || undefined,
      }
      if (this.lskyValidationState !== 'valid') {
        console.log('[CloudSync] ✅ Lsky Pro+ 配置验证通过')
        console.log(`  - Base URL: ${baseUrl}`)
        console.log(`  - Strategy ID: ${this.lskyConfig.strategyId || '(使用默认策略)'}`)
      }
      this.lskyValidationState = 'valid'
      return
    }

    if (this.lskyValidationState !== 'invalid') {
      logger.warn(
        '[CloudSync] Lsky Pro+ not configured\n' +
          `  - LSKY_BASE_URL: ${baseUrl ? 'configured' : 'missing'}\n` +
          `  - LSKY_TOKEN: ${token ? 'configured' : 'missing'}\n` +
          '  Impact: External storage strategy unavailable\n' +
          '  Fix: Configure Lsky settings in the admin panel (站点设置 → 外部图床 / 服务凭证)'
      )
    }
    this.lskyConfig = null
    this.lskyValidationState = 'invalid'
  }

  /**
   * 检查 Lsky Pro+ 是否可用
   */
  public isLskyProAvailable(): boolean {
    this.validateLskyConfig()
    return this.lskyConfig !== null
  }

  /**
   * 获取 Lsky Pro+ 配置
   */
  public getLskyConfig(): LskyProConfig {
    this.validateLskyConfig()
    if (!this.lskyConfig) {
      throw new Error('Lsky Pro+ 未配置或配置无效')
    }
    return this.lskyConfig
  }

  enqueue(work: CloudSyncWork): void {
    if (!this.running) return
    const key = this.getTaskKey(work)
    if (this.queued.has(key)) return
    if (this.processing.has(key)) {
      // A thumbnail rebuild can commit while its previous upload is in flight.
      if (work.target !== 'original') this.refresh.add(key)
      return
    }
    this.queued.add(key)
    this.queue.push({
      ...work,
      retries: 0,
      maxRetries: runtimeConfigService.getConfig().cloudSyncMaxRetries,
      processingTime: 0,
    })
    this.processNext()
  }

  start() {
    this.running = true
    this.processNext()
  }

  stop() {
    this.running = false
    for (const timer of this.retryTimers) clearTimeout(timer)
    this.retryTimers.clear()
    this.queue.length = 0
    this.queued.clear()
    this.refresh.clear()
  }

  private processNext(): void {
    if (!this.running) return
    const maxConcurrent = runtimeConfigService.getConfig().cloudSyncMaxConcurrent
    while (this.processing.size < maxConcurrent && this.queue.length > 0) {
      const task = this.queue.shift()!
      const key = this.getTaskKey(task)
      this.queued.delete(key)
      this.processing.add(key)
      void this.processTask(task, key)
        .catch((err) =>
          logger.error(
            { err, target: task.target, id: task.id },
            '[CloudSync] Failed to persist status'
          )
        )
        .finally(() => {
          this.processing.delete(key)
          if (this.refresh.delete(key) && !this.queued.has(key)) this.enqueue(task)
          this.processNext()
        })
    }
  }

  private async processTask(task: CloudSyncTask, key: string) {
    const started = performance.now()
    try {
      if (task.target === 'original') {
        await task.run()
      } else {
        await syncCloudThumbnail(task.target, task.id)
      }
      this.resetStatsForToday()
      this.stats.completed++
      this.stats.processingTime += task.processingTime + performance.now() - started
    } catch (err) {
      if (!this.running) return
      task.processingTime += performance.now() - started
      if (task.retries < task.maxRetries) {
        const delay = 1000 * 2 ** task.retries
        task.retries++
        this.queued.add(key)
        const timer = setTimeout(() => {
          this.retryTimers.delete(timer)
          this.queue.unshift(task)
          this.processNext()
        }, delay)
        this.retryTimers.add(timer)
        return
      }
      this.resetStatsForToday()
      this.stats.failed++
      this.stats.processingTime += task.processingTime
      logger.error({ err, target: task.target, id: task.id }, '[CloudSync] Retries exhausted')
      if (task.target === 'original') {
        await prisma.imageMap.updateMany({
          where: {
            id: task.id,
            deletedAt: null,
            retiredAt: null,
            OR: [
              ...(task.strategy === 's3' || isS3Configured() ? [{ s3Url: null }] : []),
              ...(task.strategy === 'external' ? [{ externalUrl: null }] : []),
            ],
          },
          data: { cloudSyncStatus: 'failed' },
        })
      }
    }
  }

  private resetStatsForToday() {
    const day = new Date().toISOString().slice(0, 10)
    if (day !== this.stats.day) this.stats = { day, completed: 0, failed: 0, processingTime: 0 }
  }

  getQueueStats(): CloudSyncStats {
    this.resetStatsForToday()
    const { completed, failed, processingTime } = this.stats
    return {
      queueLength: this.queued.size,
      processingCount: this.processing.size,
      completedToday: completed,
      failedToday: failed,
      averageProcessingTime:
        completed + failed ? Math.round(processingTime / (completed + failed)) : 0,
    }
  }
}

export const cloudSyncService = new CloudSyncService()

export async function scheduleCloudThumbnail(target: ThumbnailTarget, id: string) {
  if (!isS3Configured()) return
  if ((await getImagePreferenceCached()).strategy !== 'local') {
    cloudSyncService.enqueue({ target, id })
  }
}
