import crypto from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import fs from 'node:fs/promises'
import path from 'node:path'

import { prisma } from '../prisma'
import { getImageMimeTypeByExtension } from '../../lib/uploadLimits'
import { isS3Configured, resolveS3ObjectKey } from '../s3/s3Service'
import { invalidateMediaDeliveryCaches } from '../utils/cache'
import { cloudSyncService } from './cloudSyncService'
import { getImagePreferenceCached } from './imagePreference.service'
import { queueS3CleanupObjects } from './mediaLifecycle.persistence'
import {
  buildUploadPublicUrl,
  extractStorageKeyFromUploadUrl,
  resolveUploadPathByStorageKey,
  resolveUploadPathByUrl,
  uploadFileToS3,
  uploadToSuperbed,
} from '../utils/upload'
import { uploadsDir } from '../utils/config'
import { getStorageKeyFromFilePath } from '../uploadPath'
import { secretsConfigService } from './secretsConfig.service'
import { logger } from '../utils/logger'
import { calculateFileMD5 } from '../utils/hash'
import { collectReferences } from './mediaHealth.service'
import type { MediaReferenceIndex } from './mediaHealth.service'
import { normalizeStorageKey } from './mediaRestoreReport.service'
import { MEDIA_RETIRE_GRACE_MS, getMediaRetiredAt } from './mediaConstants'
export { MEDIA_RETIRE_GRACE_MS, getMediaRetiredAt } from './mediaConstants'

export type MediaStorageStrategy = 'local' | 's3' | 'external'

type TransactionClient = Prisma.TransactionClient

type ImageMapStorageSnapshot = {
  id: string
  md5: string
  localUrl: string
  externalUrl: string | null
  s3Url: string | null
  s3Key: string | null
  storageType: MediaStorageStrategy
  thumbnailUrl: string | null
  thumbnailS3Url: string | null
  thumbnailS3Key: string | null
  blurhash: string | null
  thumbhash: string | null
  variantStatus: string
  cloudSyncStatus: string
  deletedAt: Date | null
  retiredAt: Date | null
}

export type MediaAssetResult = {
  assetId: string
  imageMapId: string
  publicUrl: string | null
  storageKey: string | null
  fileName: string
  mimeType: string
  sizeBytes: number
  md5: string
  status: 'uploaded' | 'ready' | 'deleted'
  reused: boolean
  localUrl: string
  s3Url: string | null
  externalUrl: string | null
  storageType: MediaStorageStrategy
  storageErrors: string[]
  localFilePath: string | null
  asset: {
    id: string
    imageMapId: string
    publicUrl: string | null
    storageKey: string | null
    fileName: string
    mimeType: string
    sizeBytes: number
    md5: string
    status: 'uploaded' | 'ready' | 'deleted'
    reused: boolean
  }
  imageMap: ImageMapStorageSnapshot
}

export type CreateOrReuseUploadedAssetInput = {
  sessionOwnerUid?: string
  tempFilePath: string
  originalFileName: string
  mimeType: string
  sizeBytes: number
  sessionId?: string
  storageStrategy?: MediaStorageStrategy
}

export type EnsureMediaAssetForImageMapInput = {
  imageMapId: string
  fileName: string
  mimeType: string
  sizeBytes: number
}

export type MediaReferenceCollection = MediaReferenceIndex

export async function collectMediaReferences(
  client: PrismaClient | TransactionClient = prisma
): Promise<MediaReferenceCollection> {
  return collectReferences(client, 'strict')
}
export function isMediaReferenced(
  references: MediaReferenceCollection,
  target: MediaReferenceTarget
): boolean {
  if (target.imageMapId && references.imageMapIds.has(target.imageMapId)) return true
  if (target.urls?.some((url) => Boolean(url && references.urls.has(url.trim())))) {
    return true
  }
  return Boolean(
    target.storageKeys?.some((key) =>
      Boolean(key && references.storageKeys.has(normalizeStorageKey(key)))
    )
  )
}

export type MediaReferenceTarget = {
  assetId?: string | null
  imageMapId?: string | null
  urls?: Array<string | null | undefined>
  storageKeys?: Array<string | null | undefined>
}

const IMAGE_MAP_SELECT = {
  id: true,
  md5: true,
  localUrl: true,
  externalUrl: true,
  s3Url: true,
  s3Key: true,
  storageType: true,
  thumbnailUrl: true,
  thumbnailS3Url: true,
  thumbnailS3Key: true,
  blurhash: true,
  thumbhash: true,
  variantStatus: true,
  cloudSyncStatus: true,
  deletedAt: true,
  deletedBy: true,
  retiredAt: true,
} as const
export type LocalImageMap = Prisma.ImageMapGetPayload<{ select: typeof IMAGE_MAP_SELECT }>

export async function ensureImageMapForLocalFile(
  filePath: string,
  localUrl: string,
  client: PrismaClient = prisma
): Promise<LocalImageMap> {
  const md5 = await calculateFileMD5(filePath)
  return client.$transaction(async (tx) => {
    await lockImageContent(tx, md5)
    return tx.imageMap.upsert({
      where: { md5 },
      update: { deletedAt: null, deletedBy: null, retiredAt: null },
      create: { id: crypto.randomUUID(), md5, localUrl, storageType: 'local' },
      select: IMAGE_MAP_SELECT,
    })
  })
}

export async function lockImageMap(tx: TransactionClient, imageMapId: string) {
  await tx.$executeRaw(Prisma.sql`
    SELECT id FROM "ImageMap" WHERE id = ${imageMapId} FOR UPDATE
  `)
}
const ASSET_SUMMARY_SELECT = {
  id: true,
  imageMapId: true,
  publicUrl: true,
  storageKey: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  status: true,
} as const

const ASSET_SELECT = {
  ...ASSET_SUMMARY_SELECT,
  sessionId: true,
  createdAt: true,
  updatedAt: true,
  imageMap: { select: IMAGE_MAP_SELECT },
} as const
export type ReadyMediaAsset = Prisma.MediaAssetGetPayload<{ select: typeof ASSET_SELECT }>
export type VerifiedMediaAsset = ReadyMediaAsset & { imageMap: LocalImageMap }

export function getMediaStorageSnapshot(asset: ReadyMediaAsset) {
  const publicUrl = getCanonicalMediaUrl(asset)
  const storageKey = asset.storageKey || getSnapshotStorageKey(asset.imageMap?.localUrl)
  if (!publicUrl) throw new MediaAssetRequestError(409, '媒体资源缺少可用存储位置')
  return { publicUrl, storageKey: storageKey || null }
}

export async function lockImageContent(tx: TransactionClient, md5: string) {
  await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${md5}, 0))
  `)
}

function hasAvailableStorage(
  imageMap: Pick<ImageMapStorageSnapshot, 'localUrl' | 's3Url' | 'externalUrl'>
) {
  return Boolean(imageMap.localUrl || imageMap.s3Url || imageMap.externalUrl)
}

function inferStorageType(
  imageMap: Pick<ImageMapStorageSnapshot, 'localUrl' | 's3Url' | 'externalUrl'>,
  preferred: MediaStorageStrategy
): MediaStorageStrategy {
  if (preferred === 'local' && imageMap.localUrl) return 'local'
  if (preferred === 's3' && imageMap.s3Url) return 's3'
  if (preferred === 'external' && imageMap.externalUrl) return 'external'
  if (imageMap.s3Url) return 's3'
  if (imageMap.externalUrl) return 'external'
  return 'local'
}
export function getCanonicalMediaUrl(asset: {
  publicUrl: string | null
  imageMap: { localUrl: string; externalUrl: string | null; s3Url: string | null } | null
}) {
  return (
    asset.imageMap?.localUrl ||
    asset.publicUrl ||
    asset.imageMap?.externalUrl ||
    asset.imageMap?.s3Url ||
    ''
  )
}

function getLocalFilePath(
  localUrl: string | null | undefined,
  storageKey: string | null | undefined
): string | null {
  if (localUrl) {
    const fromUrl = resolveUploadPathByUrl(localUrl)
    if (fromUrl) return fromUrl
  }
  if (storageKey) return resolveUploadPathByStorageKey(storageKey)
  return null
}

function getSnapshotStorageKey(localUrl: string | null | undefined) {
  return localUrl ? extractStorageKeyFromUploadUrl(localUrl) : null
}

function makeS3ObjectKey(imageMapId: string, originalFileName: string) {
  const ext = path
    .extname(originalFileName)
    .toLowerCase()
    .replace(/[^a-z0-9.]/g, '')
  return `image-maps/${imageMapId}${ext || '.bin'}`
}

function buildMediaAssetResult(
  asset: {
    id: string
    imageMapId: string | null
    publicUrl: string | null
    storageKey: string | null
    fileName: string
    mimeType: string
    sizeBytes: number
    status: 'uploaded' | 'ready' | 'deleted'
  },
  imageMap: ImageMapStorageSnapshot,
  md5: string,
  reused: boolean,
  storageErrors: string[],
  localFilePath: string | null
): MediaAssetResult {
  const imageMapId = asset.imageMapId || imageMap.id
  const publicUrl = imageMap.localUrl || asset.publicUrl
  const storageKey = getSnapshotStorageKey(imageMap.localUrl) || asset.storageKey
  const storageType = inferStorageType(imageMap, imageMap.storageType)
  return {
    assetId: asset.id,
    imageMapId,
    publicUrl,
    storageKey,
    fileName: asset.fileName,
    mimeType: asset.mimeType,
    sizeBytes: asset.sizeBytes,
    md5,
    status: asset.status,
    reused,
    localUrl: imageMap.localUrl,
    s3Url: imageMap.s3Url,
    externalUrl: imageMap.externalUrl,
    storageType,
    storageErrors,
    localFilePath,
    asset: {
      id: asset.id,
      imageMapId,
      publicUrl,
      storageKey,
      fileName: asset.fileName,
      mimeType: asset.mimeType,
      sizeBytes: asset.sizeBytes,
      md5,
      status: asset.status,
      reused,
    },
    imageMap,
  }
}

async function ensureSessionSlot(
  tx: TransactionClient,
  sessionId: string,
  ownerUid: string
): Promise<{ id: string; maxFiles: number; uploadedFiles: number }> {
  const session = await tx.uploadSession.findUnique({
    where: { id: sessionId },
    select: {
      id: true,
      ownerUid: true,
      status: true,
      expiresAt: true,
      maxFiles: true,
      uploadedFiles: true,
    },
  })

  if (!session) throw new MediaAssetRequestError(404, '上传会话不存在')
  if (session.ownerUid !== ownerUid) throw new MediaAssetRequestError(403, '无权访问该会话')
  if (session.status === 'expired' || session.expiresAt <= new Date()) {
    if (session.status !== 'expired') {
      await tx.uploadSession.updateMany({
        where: { id: session.id, status: 'open' },
        data: { status: 'expired' },
      })
    }
    throw new MediaAssetRequestError(410, '上传会话已过期，请重新创建会话')
  }
  if (session.status !== 'open') throw new MediaAssetRequestError(409, '会话状态不正确')

  const reserved = await tx.uploadSession.updateMany({
    where: {
      id: session.id,
      ownerUid,
      status: 'open',
      expiresAt: { gt: new Date() },
      uploadedFiles: { lt: session.maxFiles },
    },
    data: { uploadedFiles: { increment: 1 } },
  })
  if (reserved.count !== 1) throw new MediaAssetRequestError(409, '已达到最大上传数量限制')

  return {
    id: session.id,
    maxFiles: session.maxFiles,
    uploadedFiles: session.uploadedFiles + 1,
  }
}

export class MediaAssetRequestError extends Error {
  constructor(
    public readonly statusCode: 400 | 403 | 404 | 409 | 410 | 413,
    message: string
  ) {
    super(message)
    this.name = 'MediaAssetRequestError'
  }
}

function scheduleImageMapStorage(
  imageMap: ImageMapStorageSnapshot,
  strategy: MediaStorageStrategy,
  mimeType: string
) {
  if (strategy === 'local') return
  const s3Configured = isS3Configured()
  const needsS3Original = (strategy === 's3' || s3Configured) && !imageMap.s3Url
  const id = imageMap.id
  if (needsS3Original || (strategy === 'external' && !imageMap.externalUrl)) {
    cloudSyncService.enqueue({
      target: 'original',
      id,
      strategy,
      run: async () => {
        const { errors } = await ensureImageMapStorage(id, strategy, {
          sourceMimeType: mimeType,
          deferFailure: true,
        })
        if (errors.length > 0) throw new Error(errors.join('; '))
      },
    })
  }
  if (s3Configured && imageMap.thumbnailUrl && !imageMap.thumbnailS3Url) {
    cloudSyncService.enqueue({ target: 'imageMap', id })
  }
}

export async function createOrReuseUploadedAsset(
  input: CreateOrReuseUploadedAssetInput
): Promise<MediaAssetResult> {
  const strategy = input.storageStrategy || (await getImagePreferenceCached()).strategy
  const md5 = await calculateFileMD5(input.tempFilePath)
  const temporaryStorageKey = getStorageKeyFromFilePath(input.tempFilePath, uploadsDir)
  if (!temporaryStorageKey) {
    throw new MediaAssetRequestError(400, '上传文件路径无效')
  }
  const temporaryUrl = buildUploadPublicUrl(temporaryStorageKey)
  let imageMapWasReused = false
  let discardTemporaryFile = false
  let createdAssetId: string | null = null

  try {
    const created = await prisma.$transaction(async (tx) => {
      if (input.sessionId) {
        if (!input.sessionOwnerUid) {
          throw new MediaAssetRequestError(403, '无权访问该会话')
        }
        await ensureSessionSlot(tx, input.sessionId, input.sessionOwnerUid)
      }

      await lockImageContent(tx, md5)
      const existing = await tx.imageMap.findUnique({ where: { md5 }, select: IMAGE_MAP_SELECT })
      imageMapWasReused = Boolean(existing)
      const imageMap = await tx.imageMap.upsert({
        where: { md5 },
        update: {
          ...(existing && !existing.localUrl ? { localUrl: temporaryUrl } : {}),
          deletedAt: null,
          deletedBy: null,
          retiredAt: null,
          ...(strategy === 'local' && !existing?.s3Url && !existing?.externalUrl
            ? { cloudSyncStatus: 'skipped' as const }
            : {}),
        },
        create: {
          id: crypto.randomUUID(),
          md5,
          localUrl: temporaryUrl,
          storageType: 'local',
          cloudSyncStatus: strategy === 'local' ? 'skipped' : 'pending',
        },
        select: IMAGE_MAP_SELECT,
      })

      const asset = await tx.mediaAsset.create({
        data: {
          sessionId: input.sessionId,
          imageMapId: imageMap.id,
          storageKey: getSnapshotStorageKey(imageMap.localUrl),
          publicUrl: imageMap.localUrl,
          fileName: input.originalFileName,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          status: input.sessionId ? 'uploaded' : 'ready',
        },
        select: ASSET_SUMMARY_SELECT,
      })

      return { asset, imageMap }
    })
    createdAssetId = created.asset.id

    const { imageMap, asset } = created
    discardTemporaryFile = imageMap.localUrl !== temporaryUrl
    const localPath = getLocalFilePath(imageMap.localUrl, asset.storageKey)
    if (discardTemporaryFile && localPath) await ensureLocalSource(localPath, input.tempFilePath)

    scheduleImageMapStorage(imageMap, strategy, asset.mimeType)
    return buildMediaAssetResult(asset, imageMap, md5, imageMapWasReused, [], localPath)
  } catch (error) {
    if (createdAssetId) {
      await releaseMediaAsset(createdAssetId).catch((cleanupError) =>
        logger.error({ err: cleanupError, assetId: createdAssetId }, '上传失败后的媒体资源释放失败')
      )
      if (input.sessionId) {
        await rollbackUploadSessionSlot(input.sessionId).catch((cleanupError) =>
          logger.error(
            { err: cleanupError, sessionId: input.sessionId },
            '上传失败后的会话槽位回滚失败'
          )
        )
      }
    }
    if (!imageMapWasReused) await fs.unlink(input.tempFilePath).catch(() => undefined)
    throw error
  } finally {
    if (discardTemporaryFile) await fs.unlink(input.tempFilePath).catch(() => undefined)
  }
}

export async function ensureMediaAssetForImageMap(
  input: EnsureMediaAssetForImageMapInput,
  client: PrismaClient = prisma
): Promise<MediaAssetResult> {
  const { strategy } = await getImagePreferenceCached()
  const result = await client.$transaction(async (tx) => {
    const initial = await tx.imageMap.findUnique({
      where: { id: input.imageMapId },
      select: { md5: true },
    })
    if (!initial) {
      throw new MediaAssetRequestError(410, '图片映射不存在或没有可用存储位置')
    }

    await lockImageContent(tx, initial.md5)
    const imageMap = await tx.imageMap.findUnique({
      where: { id: input.imageMapId },
      select: IMAGE_MAP_SELECT,
    })
    if (!imageMap || imageMap.deletedAt || !hasAvailableStorage(imageMap)) {
      throw new MediaAssetRequestError(410, '图片映射不存在或没有可用存储位置')
    }
    if (imageMap.retiredAt !== null) {
      await tx.imageMap.update({ where: { id: imageMap.id }, data: { retiredAt: null } })
    }
    // 媒体资源全站公开共享，直接复用该 ImageMap 下已有的就绪资产
    const existing = await tx.mediaAsset.findFirst({
      where: {
        imageMapId: imageMap.id,
        status: 'ready',
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: ASSET_SUMMARY_SELECT,
    })
    if (existing) {
      return { asset: existing, imageMap, reused: true }
    }

    const asset = await tx.mediaAsset.create({
      data: {
        imageMapId: imageMap.id,
        storageKey: getSnapshotStorageKey(imageMap.localUrl),
        publicUrl: imageMap.localUrl,
        fileName: input.fileName,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        status: 'ready',
      },
      select: ASSET_SUMMARY_SELECT,
    })
    return { asset, imageMap, reused: false }
  })

  scheduleImageMapStorage(result.imageMap, strategy, result.asset.mimeType)
  return buildMediaAssetResult(
    result.asset,
    result.imageMap,
    result.imageMap.md5,
    result.reused,
    [],
    getLocalFilePath(result.imageMap.localUrl, result.asset.storageKey)
  )
}

function assertReadyMediaAsset(
  asset: ReadyMediaAsset,
  message = '媒体资源尚未完成或已失效'
): VerifiedMediaAsset {
  if (asset.status !== 'ready' || !asset.imageMap || asset.imageMap.deletedAt) {
    throw new MediaAssetRequestError(409, message)
  }
  if (!hasAvailableStorage(asset.imageMap)) {
    throw new MediaAssetRequestError(409, '媒体资源没有可用存储位置')
  }
  return asset as VerifiedMediaAsset
}

/** 锁定并读取单个已就绪的公开媒体资源。 */
export async function getReadyMediaAsset(tx: TransactionClient, assetId: string) {
  await tx.$executeRaw(Prisma.sql`SELECT id FROM "MediaAsset" WHERE id = ${assetId} FOR UPDATE`)
  const asset = await tx.mediaAsset.findUnique({ where: { id: assetId }, select: ASSET_SELECT })
  if (!asset) {
    throw new MediaAssetRequestError(404, '媒体资源不存在')
  }
  return assertReadyMediaAsset(asset)
}

/** 按固定主键顺序锁定并按传入去重顺序批量读取已就绪的公开媒体资源。 */
export async function getReadyMediaAssets(tx: TransactionClient, assetIds: string[]) {
  const uniqueAssetIds = [...new Set(assetIds)]
  if (!uniqueAssetIds.length) return []
  const sortedAssetIds = [...uniqueAssetIds].sort()
  await tx.$executeRaw(
    Prisma.sql`SELECT id FROM "MediaAsset" WHERE id IN (${Prisma.join(sortedAssetIds)}) ORDER BY id ASC FOR UPDATE`
  )
  const assets = await tx.mediaAsset.findMany({
    where: { id: { in: uniqueAssetIds } },
    select: ASSET_SELECT,
  })
  if (assets.length !== uniqueAssetIds.length) {
    throw new MediaAssetRequestError(404, '一个或多个媒体资源不存在')
  }
  const assetById = new Map(
    assets.map((asset) => [
      asset.id,
      assertReadyMediaAsset(asset, '一个或多个媒体资源尚未完成或已失效'),
    ])
  )
  return uniqueAssetIds.map((assetId) => assetById.get(assetId)!)
}

/** 合并解析 assetId 与 publicUrl 列表，并一次性按序加锁读取，避免同事务分批加锁死锁。 */
export async function resolveReadyMediaAssets(
  tx: TransactionClient,
  input: { assetIds?: string[]; publicUrls?: string[] }
) {
  const uniqueAssetIds = [...new Set(input.assetIds || [])]
  const uniqueUrls = [...new Set(input.publicUrls || [])]
  const firstIdByUrl = new Map<string, string>()

  if (uniqueUrls.length) {
    const rows = await tx.mediaAsset.findMany({
      where: {
        status: 'ready',
        publicUrl: { in: uniqueUrls },
        imageMapId: { not: null },
        imageMap: { is: { deletedAt: null } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, publicUrl: true },
    })
    for (const row of rows) {
      if (row.publicUrl && !firstIdByUrl.has(row.publicUrl)) {
        firstIdByUrl.set(row.publicUrl, row.id)
      }
    }
  }

  const combinedIds = [...new Set([...uniqueAssetIds, ...firstIdByUrl.values()])]
  const readyAssets = await getReadyMediaAssets(tx, combinedIds)
  const assetById = new Map<string, VerifiedMediaAsset>(
    readyAssets.map((asset) => [asset.id, asset])
  )
  const assetByUrl = new Map<string, VerifiedMediaAsset>()
  for (const [url, assetId] of firstIdByUrl) {
    const asset = assetById.get(assetId)
    if (asset) assetByUrl.set(url, asset)
  }
  return { assetById, assetByUrl }
}

/** 按本站公开 URL 查找单个已就绪的公开媒体资源。 */
export async function findReadyMediaAssetByPublicUrl(
  publicUrl: string,
  client: PrismaClient = prisma
): Promise<VerifiedMediaAsset | null> {
  const direct = await client.mediaAsset.findFirst({
    where: {
      status: 'ready',
      publicUrl,
      imageMapId: { not: null },
      imageMap: { is: { deletedAt: null } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: ASSET_SELECT,
  })
  const candidate =
    direct ??
    (await client.mediaAsset.findFirst({
      where: {
        status: 'ready',
        imageMap: { is: { localUrl: publicUrl, deletedAt: null } },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: ASSET_SELECT,
    }))
  if (!candidate || !candidate.imageMap || !hasAvailableStorage(candidate.imageMap)) return null
  return candidate as VerifiedMediaAsset
}

/** 从已校验的媒体资源构造封面字段三元组。 */
export function toCoverMediaData(asset: VerifiedMediaAsset | null | undefined) {
  return {
    coverAssetId: asset?.id ?? null,
    coverUrl: asset ? getCanonicalMediaUrl(asset) : null,
    coverName: asset?.fileName ?? null,
  }
}

/** 统一解析活动/视频等单封面的资产快照。 */
export async function resolveCoverMediaData(
  tx: TransactionClient,
  coverAssetId: string | null | undefined
) {
  const asset = coverAssetId ? await getReadyMediaAsset(tx, coverAssetId) : null
  return toCoverMediaData(asset)
}

export async function syncAssetToImageMap(
  assetId: string,
  client: PrismaClient = prisma
): Promise<string | null> {
  const asset = await client.mediaAsset.findUnique({
    where: { id: assetId },
    select: {
      id: true,
      imageMapId: true,
      storageKey: true,
      publicUrl: true,
      status: true,
    },
  })
  if (!asset || asset.status === 'deleted') return null
  if (asset.imageMapId) return asset.imageMapId

  const filePath = getLocalFilePath(asset.publicUrl, asset.storageKey)
  if (!filePath) return null
  const md5 = await calculateFileMD5(filePath)
  const localUrl =
    (asset.publicUrl && resolveUploadPathByUrl(asset.publicUrl) ? asset.publicUrl : null) ||
    (asset.storageKey ? buildUploadPublicUrl(asset.storageKey) : asset.publicUrl)

  return client.$transaction(async (tx) => {
    await lockImageContent(tx, md5)
    const currentAsset = await tx.mediaAsset.findUnique({
      where: { id: asset.id },
      select: { imageMapId: true, status: true },
    })
    if (!currentAsset || currentAsset.status === 'deleted') return null
    if (currentAsset.imageMapId) return currentAsset.imageMapId

    const imageMap = await tx.imageMap.upsert({
      where: { md5 },
      update: { deletedAt: null, deletedBy: null, retiredAt: null },
      create: { id: crypto.randomUUID(), md5, localUrl, storageType: 'local' },
      select: IMAGE_MAP_SELECT,
    })
    const updated = await tx.mediaAsset.updateMany({
      where: { id: asset.id, imageMapId: null, status: { not: 'deleted' } },
      data: {
        imageMapId: imageMap.id,
        storageKey: getSnapshotStorageKey(imageMap.localUrl),
        publicUrl: imageMap.localUrl,
      },
    })
    if (updated.count === 1) return imageMap.id

    const concurrentAsset = await tx.mediaAsset.findUnique({
      where: { id: asset.id },
      select: { imageMapId: true },
    })
    return concurrentAsset?.imageMapId || null
  })
}

type EnsureImageMapStorageResult = {
  imageMap: ImageMapStorageSnapshot
  errors: string[]
}

const storageEnsureFlights = new Map<string, Promise<EnsureImageMapStorageResult>>()

type StorageSource = {
  sourceFilePath?: string
  sourceFileName?: string
  sourceMimeType?: string
  deferFailure?: boolean
}

async function ensureLocalSource(canonicalPath: string, sourceFilePath: string) {
  if (path.resolve(sourceFilePath) === path.resolve(canonicalPath)) return
  if (await fileExists(canonicalPath)) return
  await fs.mkdir(path.dirname(canonicalPath), { recursive: true })
  try {
    await fs.copyFile(sourceFilePath, canonicalPath, fs.constants.COPYFILE_EXCL)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
}

export function ensureImageMapStorage(
  imageMapId: string,
  strategy: MediaStorageStrategy,
  options: StorageSource = {}
): Promise<EnsureImageMapStorageResult> {
  const flightKey = `${imageMapId}:${strategy}`
  const pending = storageEnsureFlights.get(flightKey)
  if (pending) return pending

  const promise = ensureImageMapStorageInternal(imageMapId, strategy, options)
  storageEnsureFlights.set(flightKey, promise)
  void promise
    .finally(() => {
      if (storageEnsureFlights.get(flightKey) === promise) storageEnsureFlights.delete(flightKey)
    })
    .catch(() => undefined)
  return promise
}

async function ensureImageMapStorageInternal(
  imageMapId: string,
  strategy: MediaStorageStrategy,
  options: StorageSource
): Promise<EnsureImageMapStorageResult> {
  const errors: string[] = []
  const initial = await prisma.imageMap.findUnique({
    where: { id: imageMapId },
    select: IMAGE_MAP_SELECT,
  })
  if (!initial) throw new MediaAssetRequestError(404, '图片映射不存在')
  if (initial.deletedAt || initial.retiredAt) return { imageMap: initial, errors }

  const needsS3 =
    (strategy === 's3' || (strategy === 'external' && isS3Configured())) && !initial.s3Url
  const needsExternal = strategy === 'external' && !initial.externalUrl
  const canonicalPath = getLocalFilePath(initial.localUrl, getSnapshotStorageKey(initial.localUrl))
  const providedPath = options.sourceFilePath
  if (canonicalPath && providedPath) await ensureLocalSource(canonicalPath, providedPath)
  const sourcePath = canonicalPath || providedPath
  const canUpload = (needsS3 || needsExternal) && sourcePath && (await fileExists(sourcePath))
  const sourceFileName = options.sourceFileName || path.basename(sourcePath || initial.md5)
  const sourceMimeType =
    options.sourceMimeType ||
    getImageMimeTypeByExtension(sourceFileName) ||
    'application/octet-stream'
  let externalUrl = initial.externalUrl
  let uploaded: { key: string; url: string } | undefined

  if (needsS3) {
    if (!canUpload || !sourcePath) {
      errors.push('S3 上传失败：没有可用本地源文件')
    } else {
      const storedKey = resolveS3ObjectKey(initial.s3Key, initial.s3Url)
      const result = await uploadFileToS3(
        sourcePath,
        storedKey || makeS3ObjectKey(initial.id, path.basename(sourcePath)),
        sourceMimeType,
        storedKey ? { fullKey: true } : undefined
      )
      if (result.success === true) uploaded = result
      else errors.push(`S3 上传失败：${result.error}`)
    }
  }

  if (needsExternal) {
    const token = secretsConfigService.getSecrets().superbedApiToken
    if (!token) {
      errors.push('外部图床上传失败：未配置凭证')
    } else if (!canUpload || !sourcePath) {
      errors.push('外部图床上传失败：没有可用本地源文件')
    } else {
      const result = await uploadToSuperbed(sourcePath, sourceFileName, sourceMimeType, token)
      if (result.success && result.url) externalUrl = result.url
      else errors.push(`外部图床上传失败：${result.error || '未知错误'}`)
    }
  }

  const imageMap = await prisma.$transaction(async (tx) => {
    await lockImageContent(tx, initial.md5)
    await lockImageMap(tx, imageMapId)
    const current = await tx.imageMap.findUnique({
      where: { id: imageMapId },
      select: IMAGE_MAP_SELECT,
    })
    if (!current) {
      if (uploaded)
        await queueS3CleanupObjects(
          tx,
          [{ objectKey: uploaded.key, url: uploaded.url }],
          imageMapId
        )
      return initial
    }

    if (
      uploaded &&
      current.s3Url &&
      resolveS3ObjectKey(current.s3Key, current.s3Url) !== uploaded.key
    ) {
      await queueS3CleanupObjects(tx, [{ objectKey: uploaded.key, url: uploaded.url }], imageMapId)
    }
    const mergedS3Url = current.s3Url || uploaded?.url || null
    const mergedExternalUrl = current.externalUrl || externalUrl
    const mergedS3Key = current.s3Url ? current.s3Key : uploaded?.key || current.s3Key
    const nextStorageType = inferStorageType(
      { localUrl: current.localUrl, s3Url: mergedS3Url, externalUrl: mergedExternalUrl },
      strategy
    )
    const nextCloudSyncStatus =
      strategy === 'local'
        ? 'skipped'
        : errors.length === 0
          ? 'completed'
          : options.deferFailure
            ? 'syncing'
            : 'failed'
    if (
      mergedS3Url === current.s3Url &&
      mergedExternalUrl === current.externalUrl &&
      mergedS3Key === current.s3Key &&
      nextStorageType === current.storageType &&
      nextCloudSyncStatus === current.cloudSyncStatus
    ) {
      return current
    }
    return tx.imageMap.update({
      where: { id: imageMapId },
      data: {
        s3Url: mergedS3Url,
        externalUrl: mergedExternalUrl,
        s3Key: mergedS3Key,
        storageType: nextStorageType,
        cloudSyncStatus: nextCloudSyncStatus,
      },
      select: IMAGE_MAP_SELECT,
    })
  })
  if (imageMap.s3Url !== initial.s3Url || imageMap.externalUrl !== initial.externalUrl) {
    invalidateMediaDeliveryCaches()
  }
  return { imageMap, errors }
}
async function hasDirectMediaAssetReference(tx: TransactionClient, assetId: string) {
  const [row] = await tx.$queryRaw<Array<{ referenced: boolean }>>(Prisma.sql`
    SELECT (
      EXISTS (SELECT 1 FROM "User" WHERE "photoAssetId" = ${assetId} AND "deletedAt" IS NULL)
      OR EXISTS (
        SELECT 1 FROM "GalleryImage" gi
        JOIN "Gallery" g ON g.id = gi."galleryId"
        WHERE gi."assetId" = ${assetId} AND g."deletedAt" IS NULL
      )
      OR EXISTS (SELECT 1 FROM "Event" WHERE "coverAssetId" = ${assetId} AND "deletedAt" IS NULL)
      OR EXISTS (
        SELECT 1 FROM "EventPoster" ep
        JOIN "Event" e ON e.id = ep."eventId"
        WHERE ep."assetId" = ${assetId} AND e."deletedAt" IS NULL
      )
      OR EXISTS (SELECT 1 FROM "Video" WHERE "coverAssetId" = ${assetId})
      OR EXISTS (
        SELECT 1 FROM "SongCover" sc
        JOIN "MusicTrack" m ON m."docId" = sc."songDocId"
        WHERE sc."assetId" = ${assetId} AND m."deletedAt" IS NULL
      )
      OR EXISTS (
        SELECT 1 FROM "AlbumCover" ac
        JOIN "Album" a ON a."docId" = ac."albumDocId"
        WHERE ac."assetId" = ${assetId} AND a."deletedAt" IS NULL
      )
    ) AS referenced
  `)
  return Boolean(row?.referenced)
}

export async function releaseMediaAsset(
  assetId: string,
  options?: { requireSessionOwnerUid?: string }
) {
  const now = new Date()
  const retiredAt = getMediaRetiredAt(now)
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`SELECT id FROM "MediaAsset" WHERE id = ${assetId} FOR UPDATE`)
    const asset = await tx.mediaAsset.findUnique({
      where: { id: assetId },
      select: {
        id: true,
        imageMapId: true,
        publicUrl: true,
        storageKey: true,
        status: true,
        session: {
          select: {
            ownerUid: true,
          },
        },
        imageMap: {
          select: {
            md5: true,
            localUrl: true,
            externalUrl: true,
            s3Url: true,
            thumbnailUrl: true,
            deletedAt: true,
            retiredAt: true,
          },
        },
      },
    })
    if (!asset) return { released: false, reason: 'asset_not_found' as const, localUrls: [] }
    // 非管理员经 HTTP 释放时，仅允许释放自己上传会话内的资产，防止破坏他人上传或共享资源
    if (
      options?.requireSessionOwnerUid &&
      asset.session?.ownerUid !== options.requireSessionOwnerUid
    ) {
      throw new MediaAssetRequestError(403, '无权释放该媒体资源')
    }
    const localUrls = [asset.publicUrl, asset.imageMap?.localUrl].filter((value): value is string =>
      Boolean(value)
    )
    const markedAssetDeleted = asset.status !== 'deleted'
    if (!asset.imageMapId || !asset.imageMap) {
      if (asset.status !== 'deleted') {
        await tx.mediaAsset.update({ where: { id: asset.id }, data: { status: 'deleted' } })
      }
      return {
        released: true,
        imageMapId: asset.imageMapId,
        retiredAt: null,
        localUrls,
        markedAssetDeleted,
      }
    }

    // 已释放且对应 ImageMap 已删除或已进入退役宽限期时直接幂等短路，避免重复锁、全库扫描与延后 retiredAt
    if (
      asset.status === 'deleted' &&
      (asset.imageMap.deletedAt !== null || asset.imageMap.retiredAt !== null)
    ) {
      return {
        released: true,
        imageMapId: asset.imageMapId,
        retiredAt: asset.imageMap.deletedAt ? null : asset.imageMap.retiredAt,
        localUrls,
        markedAssetDeleted: false,
      }
    }

    await lockImageContent(tx, asset.imageMap.md5)
    await lockImageMap(tx, asset.imageMapId)
    const imageMap = await tx.imageMap.findUnique({
      where: { id: asset.imageMapId },
      select: {
        id: true,
        deletedAt: true,
        retiredAt: true,
        localUrl: true,
        externalUrl: true,
        s3Url: true,
        thumbnailUrl: true,
      },
    })
    if (!imageMap) {
      if (asset.status !== 'deleted') {
        await tx.mediaAsset.update({ where: { id: asset.id }, data: { status: 'deleted' } })
      }
      return {
        released: true,
        imageMapId: asset.imageMapId,
        retiredAt: null,
        localUrls,
        markedAssetDeleted,
      }
    }
    if (
      asset.status === 'deleted' &&
      (imageMap.deletedAt !== null || imageMap.retiredAt !== null)
    ) {
      return {
        released: true,
        imageMapId: asset.imageMapId,
        retiredAt: imageMap.deletedAt ? null : imageMap.retiredAt,
        localUrls,
        markedAssetDeleted: false,
      }
    }

    // 先用带索引外键做轻量检查，仍有直接引用时短路，避免全库扫描
    const directlyReferenced = await hasDirectMediaAssetReference(tx, asset.id)
    const remainingClaims = directlyReferenced
      ? 1
      : await tx.mediaAsset.count({
          where: {
            imageMapId: asset.imageMapId,
            status: { in: ['uploaded', 'ready'] },
            id: { not: asset.id },
          },
        })
    let externallyReferenced = false
    if (!directlyReferenced && remainingClaims === 0) {
      const references = await collectMediaReferences(tx)
      externallyReferenced = isMediaReferenced(references, {
        imageMapId: asset.imageMapId,
        urls: [
          asset.publicUrl,
          imageMap.localUrl,
          imageMap.s3Url,
          imageMap.externalUrl,
          imageMap.thumbnailUrl,
        ],
        storageKeys: [asset.storageKey],
      })
    }
    // 仍有直接引用或最后一个句柄被 URL/正文引用时不可释放
    if (directlyReferenced || (externallyReferenced && remainingClaims === 0)) {
      if (asset.status === 'deleted') {
        await tx.mediaAsset.update({ where: { id: asset.id }, data: { status: 'ready' } })
      }
      return {
        released: false,
        reason: 'still_referenced' as const,
        imageMapId: asset.imageMapId,
        retiredAt: null,
        localUrls,
        markedAssetDeleted: false,
      }
    }

    if (asset.status !== 'deleted') {
      await tx.mediaAsset.update({ where: { id: asset.id }, data: { status: 'deleted' } })
    }
    let nextRetiredAt: Date | null = null
    if (remainingClaims === 0 && !imageMap.deletedAt) {
      if (imageMap.retiredAt) {
        nextRetiredAt = imageMap.retiredAt
      } else {
        await tx.imageMap.updateMany({
          where: { id: asset.imageMapId, deletedAt: null, retiredAt: null },
          data: { retiredAt },
        })
        nextRetiredAt = retiredAt
      }
    }
    return {
      released: true,
      imageMapId: asset.imageMapId,
      retiredAt: nextRetiredAt,
      localUrls,
      markedAssetDeleted,
    }
  })
}

export async function rollbackUploadSessionSlot(sessionId: string) {
  await prisma.uploadSession.updateMany({
    where: { id: sessionId, status: 'open', uploadedFiles: { gt: 0 } },
    data: { uploadedFiles: { decrement: 1 } },
  })
}

async function fileExists(filePath: string) {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}
