import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import { Prisma, type PrismaClient } from '@prisma/client'
import sharp from 'sharp'

import { prisma as defaultPrisma } from '../prisma'
import { getPresignedDownloadUrl, getPublicConfig } from '../s3/s3Service'
import { ALLOWED_IMAGE_EXTENSIONS } from '../types'
import {
  IMAGE_EXTENSION_BY_FORMAT,
  assertSafeRemoteRestoreUrl,
  buildUploadPublicUrl,
  calculateFileMD5,
  createUploadStorageInfo,
  downloadRemoteImageBuffer,
  extractStorageKeyFromUploadUrl,
  resolveUploadPathByStorageKey,
  uploadsDir as defaultUploadsDir,
} from '../utils'
import { enqueueMissingImageMapThumbnail } from './galleryImageSyncService'
import {
  collectReferences,
  refsForAsset,
  refsForImageMap,
  type MediaHealthReference,
  type MediaReferenceIndex,
} from './mediaHealth.service'
import { isDerivedVariantStorageKey } from './mediaMaintenance.service'
import {
  enrichMediaReferenceGroups,
  type EnrichedMediaReference,
} from './mediaReferenceResolver.service'
import { normalizeStorageKey, scanUploadFiles } from './mediaRestoreReport.service'
import {
  invalidateMissingLocalVariantCache,
  isLocalUploadRelativeUrl,
  isReadableFile,
  mapWithConcurrency,
  resolveLocalVariantFilePath,
} from './variantIntegrity'

export { assertSafeRemoteRestoreUrl }

export type MissingOriginalRepairStrategy = 'md5_relink' | 'remote_restore' | 'unrecoverable'

export interface MissingOriginalDiagnosisItem {
  recordType: 'imageMap' | 'mediaAsset'
  id: string
  md5: string | null
  expectedLocalUrl: string
  expectedStorageKey: string | null
  repairStrategy: MissingOriginalRepairStrategy
  matchedLocalCandidate?: {
    storageKey: string
    publicUrl: string
    sizeBytes: number
    fromReference: boolean
  }
  remoteFallback?: {
    source: 's3' | 'external'
    url: string
  }
  residualThumbnail?: {
    url: string
    sizeBytes: number
  }
  references: EnrichedMediaReference[]
  canSoftCleanup: boolean
}

export interface MissingOriginalDiagnosisSummary {
  total: number
  repairableByMd5: number
  recoverableFromRemote: number
  unrecoverable: number
  withResidualThumbnail: number
}

export interface MissingOriginalDiagnosisResult {
  generatedAt: string
  summary: MissingOriginalDiagnosisSummary
  items: MissingOriginalDiagnosisItem[]
}

export interface MissingOriginalRepairDetail {
  id: string
  status: 'processed' | 'skipped' | 'failed'
  strategy: 'md5-relink' | 'remote-restore' | 'none'
  reason: string
  repairedUrl?: string
}

export interface MissingOriginalRepairResult {
  mode: 'dry-run' | 'apply'
  strategy: 'auto' | 'md5-relink' | 'remote-restore'
  scanned: number
  processed: number
  skipped: number
  failed: number
  details: MissingOriginalRepairDetail[]
}

export interface MissingOriginalRepairOptions {
  mode: 'dry-run' | 'apply'
  strategy: 'auto' | 'md5-relink' | 'remote-restore'
  targetIds?: string[]
  /** 仅用于测试注入自定义远端下载器 */
  downloadRemote?: (url: string) => Promise<Buffer>
}

async function getReadableFileSize(filePath: string | null): Promise<number | null> {
  if (!filePath) return null
  try {
    const stat = await fs.stat(filePath)
    return stat.isFile() ? stat.size : null
  } catch {
    return null
  }
}

/**
 * 批量收集与缺失记录关联的业务实体上记录的本地 URL，按 source:id 索引以消除循环 N+1 查询
 */
async function buildReferenceLocalUrlMap(
  client: PrismaClient,
  allRefs: MediaHealthReference[]
): Promise<Map<string, string[]>> {
  const eventPosterIds = new Set<string>()
  const galleryImageIds = new Set<string>()
  const eventIds = new Set<string>()
  const videoIds = new Set<string>()
  const songCoverIds = new Set<string>()
  const albumCoverIds = new Set<string>()

  for (const ref of allRefs) {
    if (!ref.id) continue
    if (ref.source === 'EventPoster') eventPosterIds.add(ref.id)
    else if (ref.source === 'GalleryImage') galleryImageIds.add(ref.id)
    else if (ref.source === 'Event') eventIds.add(ref.id)
    else if (ref.source === 'Video') videoIds.add(ref.id)
    else if (ref.source === 'SongCover') songCoverIds.add(ref.id)
    else if (ref.source === 'AlbumCover') albumCoverIds.add(ref.id)
  }

  const [posters, galleryImages, events, videos, songCovers, albumCovers] = await Promise.all([
    eventPosterIds.size
      ? client.eventPoster.findMany({
          where: { id: { in: [...eventPosterIds] } },
          select: { id: true, url: true },
        })
      : [],
    galleryImageIds.size
      ? client.galleryImage.findMany({
          where: { id: { in: [...galleryImageIds] } },
          select: { id: true, url: true },
        })
      : [],
    eventIds.size
      ? client.event.findMany({
          where: { id: { in: [...eventIds] } },
          select: { id: true, coverUrl: true },
        })
      : [],
    videoIds.size
      ? client.video.findMany({
          where: { id: { in: [...videoIds] } },
          select: { id: true, coverUrl: true },
        })
      : [],
    songCoverIds.size
      ? client.songCover.findMany({
          where: { id: { in: [...songCoverIds] } },
          select: { id: true, publicUrl: true, storageKey: true },
        })
      : [],
    albumCoverIds.size
      ? client.albumCover.findMany({
          where: { id: { in: [...albumCoverIds] } },
          select: { id: true, publicUrl: true, storageKey: true },
        })
      : [],
  ])

  const urlMap = new Map<string, string[]>()
  const pushUrl = (source: string, id: string, url: string | null | undefined) => {
    if (!isLocalUploadRelativeUrl(url)) return
    const key = `${source}:${id}`
    const list = urlMap.get(key)
    if (list) list.push(url)
    else urlMap.set(key, [url])
  }

  for (const r of posters) pushUrl('EventPoster', r.id, r.url)
  for (const r of galleryImages) pushUrl('GalleryImage', r.id, r.url)
  for (const r of events) pushUrl('Event', r.id, r.coverUrl)
  for (const r of videos) pushUrl('Video', r.id, r.coverUrl)
  for (const r of songCovers) {
    pushUrl('SongCover', r.id, r.publicUrl)
    if (r.storageKey) pushUrl('SongCover', r.id, buildUploadPublicUrl(r.storageKey))
  }
  for (const r of albumCovers) {
    pushUrl('AlbumCover', r.id, r.publicUrl)
    if (r.storageKey) pushUrl('AlbumCover', r.id, buildUploadPublicUrl(r.storageKey))
  }

  return urlMap
}

function collectCandidateUrlsForRefs(
  refs: MediaHealthReference[],
  entityUrlMap: Map<string, string[]>
): string[] {
  const urls = new Set<string>()
  for (const ref of refs) {
    if (isLocalUploadRelativeUrl(ref.value)) urls.add(ref.value)
    if (ref.id) {
      const entityUrls = entityUrlMap.get(`${ref.source}:${ref.id}`)
      if (entityUrls) {
        for (const u of entityUrls) urls.add(u)
      }
    }
  }
  return [...urls]
}

export interface DiagnoseMissingOriginalsOptions {
  targetIds?: string[]
  precomputedReferences?: MediaReferenceIndex
}

/**
 * 诊断本地缺失原图的规范图片和未绑定上传资源，给出自愈策略、引用出处与残留缩略图信息
 */
export async function diagnoseMissingOriginals(
  client: PrismaClient = defaultPrisma,
  uploadDir = defaultUploadsDir,
  options: DiagnoseMissingOriginalsOptions = {}
): Promise<MissingOriginalDiagnosisResult> {
  const targetIds = options.targetIds?.length ? options.targetIds : undefined

  const [localMaps, unboundAssets] = await Promise.all([
    client.imageMap.findMany({
      where: {
        deletedAt: null,
        localUrl: { startsWith: '/uploads/' },
        ...(targetIds ? { id: { in: targetIds } } : {}),
      },
      select: {
        id: true,
        md5: true,
        localUrl: true,
        s3Url: true,
        s3Key: true,
        externalUrl: true,
        thumbnailUrl: true,
        mediaAssets: {
          where: { status: { not: 'deleted' } },
          select: {
            id: true,
            imageMapId: true,
            storageKey: true,
            publicUrl: true,
            sizeBytes: true,
            session: { select: { status: true, expiresAt: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    }),
    targetIds
      ? Promise.resolve([])
      : client.mediaAsset.findMany({
          where: { status: { not: 'deleted' }, imageMapId: null },
          select: {
            id: true,
            imageMapId: true,
            storageKey: true,
            publicUrl: true,
            fileName: true,
            session: { select: { status: true, expiresAt: true } },
          },
          orderBy: { createdAt: 'desc' },
        }),
  ])

  const missingMaps = (
    await mapWithConcurrency(localMaps, 24, async (item) => {
      const storageKey = extractStorageKeyFromUploadUrl(item.localUrl)
      const expectedPath = storageKey ? resolveUploadPathByStorageKey(storageKey, uploadDir) : null
      const exists = await isReadableFile(expectedPath)
      return exists ? null : { item, storageKey }
    })
  ).filter((entry): entry is NonNullable<typeof entry> => entry !== null)

  const missingUnboundAssets = (
    await mapWithConcurrency(unboundAssets, 24, async (asset) => {
      const candidateUrl =
        asset.publicUrl || (asset.storageKey ? buildUploadPublicUrl(asset.storageKey) : '')
      if (!isLocalUploadRelativeUrl(candidateUrl)) return null
      const storageKey =
        normalizeStorageKey(asset.storageKey) || extractStorageKeyFromUploadUrl(candidateUrl)
      const expectedPath = storageKey ? resolveUploadPathByStorageKey(storageKey, uploadDir) : null
      const exists = await isReadableFile(expectedPath)
      return exists ? null : { asset, candidateUrl, storageKey }
    })
  ).filter((entry): entry is NonNullable<typeof entry> => entry !== null)

  if (missingMaps.length === 0 && missingUnboundAssets.length === 0) {
    return {
      generatedAt: new Date().toISOString(),
      summary: {
        total: 0,
        repairableByMd5: 0,
        recoverableFromRemote: 0,
        unrecoverable: 0,
        withResidualThumbnail: 0,
      },
      items: [],
    }
  }

  const referencesIndex =
    options.precomputedReferences ?? (await collectReferences(client, 'strict'))
  const md5IndexRef: {
    loaded: boolean
    byMd5: Map<string, { storageKey: string; publicUrl: string; sizeBytes: number }>
  } = { loaded: false, byMd5: new Map() }

  // 延迟按需建立磁盘非变体文件 MD5 索引，仅当业务引用路径未直接命中时触发
  const ensureDiskMd5Index = async () => {
    if (md5IndexRef.loaded) return md5IndexRef.byMd5
    md5IndexRef.loaded = true
    const diskFiles = await scanUploadFiles(uploadDir, { includeVariants: false })
    const originalFiles = diskFiles.filter((file) => !isDerivedVariantStorageKey(file.storageKey))
    await mapWithConcurrency(originalFiles, 12, async (file) => {
      try {
        const md5 = (await calculateFileMD5(file.absolutePath)).toLowerCase()
        if (!md5IndexRef.byMd5.has(md5)) {
          md5IndexRef.byMd5.set(md5, {
            storageKey: file.storageKey,
            publicUrl: buildUploadPublicUrl(file.storageKey),
            sizeBytes: file.sizeBytes,
          })
        }
      } catch {
        // 忽略扫描中途无法读取的文件
      }
    })
    return md5IndexRef.byMd5
  }

  // 先收集每条缺失 ImageMap 的业务引用，再一次性批量查询关联业务实体的本地 URL
  const missingMapEntries = missingMaps.map(({ item, storageKey }) => {
    const rawRefs: MediaHealthReference[] = [...refsForImageMap(item, referencesIndex)]
    for (const asset of item.mediaAssets) {
      rawRefs.push(
        ...refsForAsset(
          {
            id: asset.id,
            imageMapId: asset.imageMapId,
            storageKey: asset.storageKey,
            publicUrl: asset.publicUrl,
            session: asset.session,
            imageMap: item,
          },
          referencesIndex
        )
      )
    }
    const businessRefs = rawRefs.filter((ref) => ref.source !== 'MediaAsset')
    return { item, storageKey, businessRefs }
  })

  const entityUrlMap = await buildReferenceLocalUrlMap(
    client,
    missingMapEntries.flatMap((entry) => entry.businessRefs)
  )

  const s3Config = getPublicConfig()
  const rawItems: Array<{
    base: Omit<MissingOriginalDiagnosisItem, 'references'>
    rawRefs: MediaHealthReference[]
  }> = []

  for (const { item, storageKey, businessRefs } of missingMapEntries) {
    // 1. 优先从关联业务实体指向的本地 URL 校验同 MD5 候选
    let matchedLocalCandidate: MissingOriginalDiagnosisItem['matchedLocalCandidate']
    const refLocalUrls = collectCandidateUrlsForRefs(businessRefs, entityUrlMap)
    for (const refUrl of refLocalUrls) {
      const refKey = extractStorageKeyFromUploadUrl(refUrl)
      if (!refKey || isDerivedVariantStorageKey(refKey)) continue
      const refPath = resolveUploadPathByStorageKey(refKey, uploadDir)
      const sizeBytes = await getReadableFileSize(refPath)
      if (sizeBytes === null || !refPath) continue
      const fileMd5 = (await calculateFileMD5(refPath)).toLowerCase()
      if (fileMd5 === item.md5.toLowerCase()) {
        matchedLocalCandidate = {
          storageKey: refKey,
          publicUrl: buildUploadPublicUrl(refKey),
          sizeBytes,
          fromReference: true,
        }
        break
      }
    }

    // 2. 若业务引用未命中，从磁盘非变体目录按 MD5 兜底匹配
    if (!matchedLocalCandidate) {
      const byMd5 = await ensureDiskMd5Index()
      const diskMatch = byMd5.get(item.md5.toLowerCase())
      if (diskMatch) {
        matchedLocalCandidate = { ...diskMatch, fromReference: false }
      }
    }

    // 3. 远端备份回拉可用性
    let remoteFallback: MissingOriginalDiagnosisItem['remoteFallback']
    if (item.s3Url && (s3Config.enabled || /^https?:\/\//i.test(item.s3Url))) {
      remoteFallback = { source: 's3', url: item.s3Url }
    } else if (item.externalUrl && /^https?:\/\//i.test(item.externalUrl)) {
      remoteFallback = { source: 'external', url: item.externalUrl }
    }

    // 4. 检查是否残留本地缩略图可供预览与抢救
    let residualThumbnail: MissingOriginalDiagnosisItem['residualThumbnail']
    if (isLocalUploadRelativeUrl(item.thumbnailUrl)) {
      const thumbPath = resolveLocalVariantFilePath(item.thumbnailUrl, uploadDir)
      const thumbSize = await getReadableFileSize(thumbPath)
      if (thumbSize !== null) {
        residualThumbnail = { url: item.thumbnailUrl, sizeBytes: thumbSize }
      }
    }

    const repairStrategy: MissingOriginalRepairStrategy = matchedLocalCandidate
      ? 'md5_relink'
      : remoteFallback
        ? 'remote_restore'
        : 'unrecoverable'

    const hasActiveSession = item.mediaAssets.some(
      (asset) => asset.session?.status === 'open' && asset.session.expiresAt > new Date()
    )

    rawItems.push({
      base: {
        recordType: 'imageMap',
        id: item.id,
        md5: item.md5,
        expectedLocalUrl: item.localUrl,
        expectedStorageKey: storageKey,
        repairStrategy,
        ...(matchedLocalCandidate ? { matchedLocalCandidate } : {}),
        ...(remoteFallback ? { remoteFallback } : {}),
        ...(residualThumbnail ? { residualThumbnail } : {}),
        canSoftCleanup: businessRefs.length === 0 && !hasActiveSession,
      },
      rawRefs: businessRefs,
    })
  }

  for (const { asset, candidateUrl, storageKey } of missingUnboundAssets) {
    const rawRefs = refsForAsset(
      {
        id: asset.id,
        imageMapId: null,
        storageKey: asset.storageKey,
        publicUrl: asset.publicUrl,
        session: asset.session,
        imageMap: null,
      },
      referencesIndex
    ).filter((ref) => ref.source !== 'MediaAsset')

    const hasActiveSession =
      asset.session?.status === 'open' && asset.session.expiresAt > new Date()

    rawItems.push({
      base: {
        recordType: 'mediaAsset',
        id: asset.id,
        md5: null,
        expectedLocalUrl: candidateUrl,
        expectedStorageKey: storageKey,
        repairStrategy: 'unrecoverable',
        canSoftCleanup: rawRefs.length === 0 && !hasActiveSession,
      },
      rawRefs,
    })
  }

  // 一次性批量解析全部引用的人类可读业务标题，按每条记录独立去重
  const enrichedGroups = await enrichMediaReferenceGroups(
    client,
    rawItems.map((entry) => entry.rawRefs)
  )
  const items: MissingOriginalDiagnosisItem[] = rawItems.map(({ base }, idx) => ({
    ...base,
    references: enrichedGroups[idx] ?? [],
  }))

  const summary: MissingOriginalDiagnosisSummary = {
    total: items.length,
    repairableByMd5: items.filter((item) => item.repairStrategy === 'md5_relink').length,
    recoverableFromRemote: items.filter((item) => item.repairStrategy === 'remote_restore').length,
    unrecoverable: items.filter((item) => item.repairStrategy === 'unrecoverable').length,
    withResidualThumbnail: items.filter((item) => Boolean(item.residualThumbnail)).length,
  }

  return {
    generatedAt: new Date().toISOString(),
    summary,
    items,
  }
}

/**
 * 对缺失原图的 ImageMap 执行预览或自愈修复（同 MD5 本地重连 / 远端安全回拉）
 */
export async function repairMissingOriginals(
  options: MissingOriginalRepairOptions,
  client: PrismaClient = defaultPrisma,
  uploadDir = defaultUploadsDir
): Promise<MissingOriginalRepairResult> {
  const diagnosis = await diagnoseMissingOriginals(client, uploadDir, {
    targetIds: options.targetIds,
  })
  const targetIdSet = options.targetIds?.length ? new Set(options.targetIds) : null

  const candidates = diagnosis.items.filter(
    (item) => item.recordType === 'imageMap' && (!targetIdSet || targetIdSet.has(item.id))
  )

  const details: MissingOriginalRepairDetail[] = []
  let processed = 0
  let skipped = 0
  let failed = 0

  for (const item of candidates) {
    const canRelink =
      Boolean(item.matchedLocalCandidate) &&
      (options.strategy === 'auto' || options.strategy === 'md5-relink')
    const canRemoteRestore =
      !canRelink &&
      Boolean(item.remoteFallback) &&
      (options.strategy === 'auto' || options.strategy === 'remote-restore')

    if (!canRelink && !canRemoteRestore) {
      skipped++
      details.push({
        id: item.id,
        status: 'skipped',
        strategy: 'none',
        reason:
          item.repairStrategy === 'unrecoverable'
            ? '未找到同 MD5 本地文件，也没有可用的远端备份'
            : `当前策略（${options.strategy}）不适用于该记录`,
      })
      continue
    }

    if (canRelink && item.matchedLocalCandidate) {
      const candidate = item.matchedLocalCandidate
      if (options.mode === 'dry-run') {
        processed++
        details.push({
          id: item.id,
          status: 'processed',
          strategy: 'md5-relink',
          reason: `将把原图路径修正为磁盘同 MD5 文件：${candidate.publicUrl}`,
          repairedUrl: candidate.publicUrl,
        })
        continue
      }

      try {
        const outcome = await applyMd5Relink(client, uploadDir, item.id, candidate.storageKey)
        if (outcome.status === 'processed') {
          processed++
          invalidateMissingLocalVariantCache('imageMap')
          // 如果本地缩略图也缺失，自动补入生成队列
          await enqueueMissingImageMapThumbnail(item.id, {
            client,
            mode: 'apply',
            uploadDir,
          }).catch(() => undefined)
        } else {
          skipped++
        }
        details.push(outcome)
      } catch (error) {
        failed++
        details.push({
          id: item.id,
          status: 'failed',
          strategy: 'md5-relink',
          reason: error instanceof Error ? error.message : '同 MD5 路径重连失败',
        })
      }
      continue
    }

    if (canRemoteRestore && item.remoteFallback) {
      const fallback = item.remoteFallback
      if (options.mode === 'dry-run') {
        processed++
        details.push({
          id: item.id,
          status: 'processed',
          strategy: 'remote-restore',
          reason: `将从${fallback.source === 's3' ? ' S3 存储' : '外部图床'}回拉原图并校验 MD5`,
        })
        continue
      }

      try {
        const outcome = await applyRemoteRestore(
          client,
          uploadDir,
          item.id,
          fallback,
          options.downloadRemote
        )
        if (outcome.status === 'processed') {
          processed++
          invalidateMissingLocalVariantCache('imageMap')
          await enqueueMissingImageMapThumbnail(item.id, {
            client,
            mode: 'apply',
            uploadDir,
          }).catch(() => undefined)
        } else {
          skipped++
        }
        details.push(outcome)
      } catch (error) {
        failed++
        details.push({
          id: item.id,
          status: 'failed',
          strategy: 'remote-restore',
          reason: error instanceof Error ? error.message : '远端回拉失败',
        })
      }
    }
  }

  return {
    mode: options.mode,
    strategy: options.strategy,
    scanned: candidates.length,
    processed,
    skipped,
    failed,
    details,
  }
}

async function syncBusinessTableUrls(
  tx: Prisma.TransactionClient,
  oldLocalUrl: string,
  newLocalUrl: string,
  newStorageKey: string
) {
  if (oldLocalUrl === newLocalUrl) return
  await Promise.all([
    tx.galleryImage.updateMany({ where: { url: oldLocalUrl }, data: { url: newLocalUrl } }),
    tx.event.updateMany({ where: { coverUrl: oldLocalUrl }, data: { coverUrl: newLocalUrl } }),
    tx.eventPoster.updateMany({ where: { url: oldLocalUrl }, data: { url: newLocalUrl } }),
    tx.video.updateMany({ where: { coverUrl: oldLocalUrl }, data: { coverUrl: newLocalUrl } }),
    tx.songCover.updateMany({
      where: { publicUrl: oldLocalUrl },
      data: { publicUrl: newLocalUrl, storageKey: newStorageKey },
    }),
    tx.albumCover.updateMany({
      where: { publicUrl: oldLocalUrl },
      data: { publicUrl: newLocalUrl, storageKey: newStorageKey },
    }),
    tx.user.updateMany({ where: { photoURL: oldLocalUrl }, data: { photoURL: newLocalUrl } }),
  ])
}

async function applyMd5Relink(
  client: PrismaClient,
  uploadDir: string,
  imageMapId: string,
  candidateStorageKey: string
): Promise<MissingOriginalRepairDetail> {
  if (isDerivedVariantStorageKey(candidateStorageKey)) {
    throw new Error('禁止将缩略图目录文件作为原图重连')
  }
  const candidatePath = resolveUploadPathByStorageKey(candidateStorageKey, uploadDir)
  if (!candidatePath) {
    return {
      id: imageMapId,
      status: 'skipped',
      strategy: 'md5-relink',
      reason: '候选本地文件已不存在',
    }
  }

  let candidateMd5: string
  try {
    candidateMd5 = (await calculateFileMD5(candidatePath)).toLowerCase()
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return {
        id: imageMapId,
        status: 'skipped',
        strategy: 'md5-relink',
        reason: '候选本地文件已不存在',
      }
    }
    throw error
  }
  const candidatePublicUrl = buildUploadPublicUrl(candidateStorageKey)

  return client.$transaction(async (tx) => {
    const record = await tx.imageMap.findUnique({
      where: { id: imageMapId },
      select: { id: true, md5: true, localUrl: true, deletedAt: true },
    })
    if (!record || record.deletedAt) {
      return {
        id: imageMapId,
        status: 'skipped' as const,
        strategy: 'md5-relink' as const,
        reason: '记录不存在或已删除',
      }
    }

    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${record.md5}, 0))`
    )

    if (record.md5.toLowerCase() !== candidateMd5) {
      throw new Error('候选文件实时 MD5 与记录不一致，已中止重连')
    }

    const currentKey = extractStorageKeyFromUploadUrl(record.localUrl)
    const currentPath = currentKey ? resolveUploadPathByStorageKey(currentKey, uploadDir) : null
    if (await isReadableFile(currentPath)) {
      return {
        id: imageMapId,
        status: 'skipped' as const,
        strategy: 'md5-relink' as const,
        reason: '原图路径已可读，无需重连',
      }
    }

    const occupied = await tx.imageMap.findFirst({
      where: { id: { not: record.id }, deletedAt: null, localUrl: candidatePublicUrl },
      select: { id: true },
    })
    if (occupied) {
      throw new Error(`候选路径已被另一条图片映射（${occupied.id}）占用`)
    }

    const oldLocalUrl = record.localUrl

    await tx.imageMap.update({
      where: { id: record.id },
      data: { localUrl: candidatePublicUrl },
    })
    await tx.mediaAsset.updateMany({
      where: { imageMapId: record.id, status: { not: 'deleted' } },
      data: { storageKey: candidateStorageKey, publicUrl: candidatePublicUrl },
    })
    await syncBusinessTableUrls(tx, oldLocalUrl, candidatePublicUrl, candidateStorageKey)

    return {
      id: imageMapId,
      status: 'processed' as const,
      strategy: 'md5-relink' as const,
      reason: `已重连至同 MD5 原图：${candidatePublicUrl}`,
      repairedUrl: candidatePublicUrl,
    }
  })
}

async function applyRemoteRestore(
  client: PrismaClient,
  uploadDir: string,
  imageMapId: string,
  fallback: { source: 's3' | 'external'; url: string },
  customDownload?: (url: string) => Promise<Buffer>
): Promise<MissingOriginalRepairDetail> {
  const record = await client.imageMap.findUnique({
    where: { id: imageMapId },
    select: { id: true, md5: true, localUrl: true, s3Key: true, deletedAt: true },
  })
  if (!record || record.deletedAt) {
    return {
      id: imageMapId,
      status: 'skipped',
      strategy: 'remote-restore',
      reason: '记录不存在或已删除',
    }
  }

  let downloadUrl = fallback.url
  let isTrustedPresignedS3 = false
  if (fallback.source === 's3' && record.s3Key && getPublicConfig().enabled) {
    downloadUrl = await getPresignedDownloadUrl(record.s3Key, 300)
    isTrustedPresignedS3 = true
  }

  const buffer = customDownload
    ? await customDownload(downloadUrl)
    : (
        await downloadRemoteImageBuffer(downloadUrl, {
          enforceSsrfCheck: !isTrustedPresignedS3,
          redirect: 'error',
        })
      ).buffer

  const actualMd5 = crypto.createHash('md5').update(buffer).digest('hex').toLowerCase()
  if (actualMd5 !== record.md5.toLowerCase()) {
    throw new Error(`远端文件 MD5（${actualMd5.slice(0, 8)}）与原记录不一致，已拒绝恢复`)
  }

  const metadata = await sharp(buffer).metadata()
  const detectedExt = metadata.format ? IMAGE_EXTENSION_BY_FORMAT[metadata.format] : ''
  if (!detectedExt || !ALLOWED_IMAGE_EXTENSIONS.has(detectedExt)) {
    throw new Error(`远端文件不是受支持的图片格式（${metadata.format || 'unknown'}）`)
  }

  // 优先原地恢复到原预期路径；若原路径不合法则生成新的规范上传路径
  const expectedKey = extractStorageKeyFromUploadUrl(record.localUrl)
  const resolvedExpectedPath =
    expectedKey && !isDerivedVariantStorageKey(expectedKey)
      ? resolveUploadPathByStorageKey(expectedKey, uploadDir)
      : null

  let targetKey: string
  let targetPath: string
  let createdNewPath = false

  if (expectedKey && resolvedExpectedPath) {
    targetKey = expectedKey
    targetPath = resolvedExpectedPath
    await fs.mkdir(path.dirname(targetPath), { recursive: true })
  } else {
    const info = createUploadStorageInfo(uploadDir, 'restored', `image${detectedExt}`)
    targetKey = info.storageKey
    targetPath = path.join(info.absoluteDir, info.fileName)
    createdNewPath = true
  }

  const tempPath = `${targetPath}.tmp.${crypto.randomUUID()}`
  await fs.writeFile(tempPath, buffer)
  try {
    await fs.rename(tempPath, targetPath)
  } catch (error) {
    await fs.rm(tempPath, { force: true }).catch(() => undefined)
    throw error
  }

  const restoredPublicUrl = buildUploadPublicUrl(targetKey)
  try {
    await client.$transaction(async (tx) => {
      await tx.$executeRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${record.md5}, 0))`
      )
      await tx.imageMap.update({
        where: { id: record.id },
        data: { localUrl: restoredPublicUrl },
      })
      await tx.mediaAsset.updateMany({
        where: { imageMapId: record.id, status: { not: 'deleted' } },
        data: { storageKey: targetKey, publicUrl: restoredPublicUrl },
      })
      await syncBusinessTableUrls(tx, record.localUrl, restoredPublicUrl, targetKey)
    })
  } catch (error) {
    // 事务回滚时清理本次新生成的落盘文件，避免残留孤儿文件
    if (createdNewPath) {
      await fs.rm(targetPath, { force: true }).catch(() => undefined)
    }
    throw error
  }

  return {
    id: imageMapId,
    status: 'processed',
    strategy: 'remote-restore',
    reason: `已从${fallback.source === 's3' ? ' S3 ' : '外部图床'}回拉并校验 MD5 恢复：${restoredPublicUrl}`,
    repairedUrl: restoredPublicUrl,
  }
}
