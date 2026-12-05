/**
 * 变体本地文件完整性、源文件查找与并发/分块共享工具
 *
 * 供变体引擎、变体管理、变体统计与媒体维护共享，保证判定口径与源文件回退顺序一致。
 */

import fs from 'node:fs/promises'
import type { PrismaClient } from '@prisma/client'
import { extractStorageKeyFromUploadUrl, resolveUploadPathByStorageKey } from '../uploadPath'
import { uploadsDir as defaultUploadsDir } from '../utils'

export type VariantModelType = 'imageMap' | 'songCover' | 'albumCover'

export interface VariantFileRecord {
  id: string
  thumbnailUrl: string | null
}

export interface ImageMapSourceRecord {
  localUrl: string | null
  mediaAssets?: Array<{
    storageKey: string | null
    publicUrl: string | null
  }>
  fallbackStorageKeys?: string[]
  extraUrls?: Array<string | null>
}

export const COMPLETED_LOCAL_VARIANT_WHERE = {
  variantStatus: 'completed' as const,
  thumbnailUrl: { startsWith: '/uploads/' },
}

export const MAINTENANCE_LOCAL_VARIANT_WHERE = {
  variantStatus: { in: ['completed', 'failed'] as Array<'completed' | 'failed'> },
  thumbnailUrl: { startsWith: '/uploads/' },
}

export const IMAGE_MAP_ACTIVE_MEDIA_ASSETS_SELECT = {
  where: { status: { in: ['uploaded', 'ready'] as Array<'uploaded' | 'ready'> } },
  select: { storageKey: true, publicUrl: true },
  orderBy: { id: 'asc' as const },
}

const DEFAULT_MISSING_SCAN_CACHE_TTL_MS = 15_000
const missingScanCache = new Map<string, { ids: Set<string>; expiresAt: number }>()

/**
 * 将数组按指定大小分块（用于控制数据库 IN 查询参数上限）
 */
export function chunkArray<T>(items: readonly T[], chunkSize = 500): T[][] {
  if (items.length === 0) return []
  const size = Math.max(1, chunkSize)
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

/**
 * 以有限并发对数组执行异步映射，保持结果与入参顺序一致
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return []
  const results = new Array<R>(items.length)
  const workerCount = Math.max(1, Math.min(concurrency, items.length))
  let nextIndex = 0

  const worker = async () => {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex++
      results[currentIndex] = await mapper(items[currentIndex])
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()))
  return results
}

/**
 * 失效本地缺失变体扫描缓存（重建入队或任务完成/失败后调用）
 */
export function invalidateMissingLocalVariantCache(model?: VariantModelType): void {
  if (!model) {
    missingScanCache.clear()
    return
  }
  const prefix = `${model}:`
  for (const key of missingScanCache.keys()) {
    if (key.startsWith(prefix)) {
      missingScanCache.delete(key)
    }
  }
}

/**
 * 判断 URL 是否为本站本地上传相对路径（排除 S3 / 外部图床 URL）
 */
export function isLocalUploadRelativeUrl(url: string | null | undefined): url is string {
  return typeof url === 'string' && url.startsWith('/uploads/')
}

/**
 * 校验磁盘路径是否为可读常规文件
 */
export async function isReadableFile(filePath: string | null | undefined): Promise<boolean> {
  if (!filePath) return false
  try {
    const stat = await fs.stat(filePath)
    return stat.isFile()
  } catch {
    return false
  }
}

/**
 * 将本站本地变体 URL 解析为磁盘绝对路径（带目录边界校验）
 */
export function resolveLocalVariantFilePath(
  thumbnailUrl: string | null | undefined,
  uploadRoot: string = defaultUploadsDir
): string | null {
  if (!isLocalUploadRelativeUrl(thumbnailUrl)) return null
  const storageKey = extractStorageKeyFromUploadUrl(thumbnailUrl)
  if (!storageKey) return null
  return resolveUploadPathByStorageKey(storageKey, uploadRoot)
}

/**
 * 判断一条记录的本地变体文件是否缺失：
 * - thumbnailUrl 为空：视为缺失
 * - 非本地上传 URL（如 S3 / 外部图床）：不判定为本地文件缺失，返回 false
 * - 本地上传 URL：检查磁盘上是否存在可读常规文件
 */
export async function isLocalVariantFileMissing(
  thumbnailUrl: string | null | undefined,
  uploadRoot: string = defaultUploadsDir
): Promise<boolean> {
  if (!thumbnailUrl) return true
  if (!isLocalUploadRelativeUrl(thumbnailUrl)) return false
  return !(await isReadableFile(resolveLocalVariantFilePath(thumbnailUrl, uploadRoot)))
}

/**
 * 以有限并发批量检查一组记录中“本地变体文件缺失”的 ID 集合。
 * 仅对 thumbnailUrl 为本站 `/uploads/...` 的记录做磁盘检查；外部/S3 URL 直接跳过。
 */
export async function findMissingLocalVariantIds<T extends VariantFileRecord>(
  records: T[],
  uploadRoot: string = defaultUploadsDir,
  concurrency = 24
): Promise<Set<string>> {
  const localRecords = records.filter((record) => isLocalUploadRelativeUrl(record.thumbnailUrl))
  if (localRecords.length === 0) return new Set<string>()

  const missingFlags = await mapWithConcurrency(localRecords, concurrency, async (record) => {
    const readable = await isReadableFile(
      resolveLocalVariantFilePath(record.thumbnailUrl, uploadRoot)
    )
    return readable ? null : record.id
  })

  const missingIds = new Set<string>()
  for (const id of missingFlags) {
    if (id) missingIds.add(id)
  }
  return missingIds
}

/**
 * 按模型查询数据库中已标为 completed 且指向本地 `/uploads/`、但磁盘文件缺失的记录 ID。
 * 默认附带短 TTL 缓存以避免高频轮询反复全盘 stat；重建操作可传 bypassCache 读取实时状态。
 */
export async function findMissingLocalVariantIdsForModel(
  model: VariantModelType,
  client: PrismaClient,
  uploadRoot: string = defaultUploadsDir,
  options: { bypassCache?: boolean; cacheTtlMs?: number } = {}
): Promise<Set<string>> {
  const ttlMs =
    options.cacheTtlMs ?? (process.env.NODE_ENV === 'test' ? 0 : DEFAULT_MISSING_SCAN_CACHE_TTL_MS)
  const cacheKey = `${model}:${uploadRoot}`

  if (!options.bypassCache && ttlMs > 0) {
    const cached = missingScanCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return new Set(cached.ids)
    }
  }

  const rows =
    model === 'imageMap'
      ? await client.imageMap.findMany({
          where: { deletedAt: null, ...COMPLETED_LOCAL_VARIANT_WHERE },
          select: { id: true, thumbnailUrl: true },
          orderBy: { id: 'asc' },
        })
      : model === 'songCover'
        ? await client.songCover.findMany({
            where: COMPLETED_LOCAL_VARIANT_WHERE,
            select: { id: true, thumbnailUrl: true },
            orderBy: { id: 'asc' },
          })
        : await client.albumCover.findMany({
            where: COMPLETED_LOCAL_VARIANT_WHERE,
            select: { id: true, thumbnailUrl: true },
            orderBy: { id: 'asc' },
          })

  const missingIds = await findMissingLocalVariantIds(rows, uploadRoot)
  if (ttlMs > 0) {
    missingScanCache.set(cacheKey, {
      ids: new Set(missingIds),
      expiresAt: Date.now() + ttlMs,
    })
  }
  return missingIds
}

function resolveCandidateByUrl(url: string | null | undefined, uploadRoot: string) {
  if (!url) return null
  const storageKey = extractStorageKeyFromUploadUrl(url)
  return storageKey ? resolveUploadPathByStorageKey(storageKey, uploadRoot) : null
}

function resolveCandidateByKey(storageKey: string | null | undefined, uploadRoot: string) {
  return storageKey ? resolveUploadPathByStorageKey(storageKey, uploadRoot) : null
}

/**
 * 查找 ImageMap 可读的本地原图路径（优先 localUrl，其次回退 storageKey / 已绑定 MediaAsset）
 */
export async function resolveReadableImageMapSource(
  record: ImageMapSourceRecord,
  uploadRoot: string = defaultUploadsDir
): Promise<string | null> {
  const candidates = [
    resolveCandidateByUrl(record.localUrl, uploadRoot),
    ...(record.fallbackStorageKeys || []).map((key) => resolveCandidateByKey(key, uploadRoot)),
    ...(record.mediaAssets || []).flatMap((asset) => [
      resolveCandidateByKey(asset.storageKey, uploadRoot),
      resolveCandidateByUrl(asset.publicUrl, uploadRoot),
    ]),
    ...(record.extraUrls || []).map((url) => resolveCandidateByUrl(url, uploadRoot)),
  ]

  const seen = new Set<string>()
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue
    seen.add(candidate)
    if (await isReadableFile(candidate)) return candidate
  }

  return null
}
