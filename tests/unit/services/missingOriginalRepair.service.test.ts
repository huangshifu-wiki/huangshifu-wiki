import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mockCollectReferences = vi.hoisted(() => vi.fn())
const mockEnqueueMissingImageMapThumbnail = vi.hoisted(() => vi.fn())
const mockGetPublicConfig = vi.hoisted(() => vi.fn(() => ({ enabled: false })))

vi.mock('../../../src/server/services/mediaHealth.service', () => ({
  collectReferences: mockCollectReferences,
  refsForImageMap: vi.fn((_im, idx) => idx.imageMapIds.get(_im.id) || []),
  refsForAsset: vi.fn((_asset, idx) => idx.mediaAssetIds.get(_asset.id) || []),
}))

vi.mock('../../../src/server/services/galleryImageSyncService', () => ({
  enqueueMissingImageMapThumbnail: mockEnqueueMissingImageMapThumbnail,
}))

vi.mock('../../../src/server/s3/s3Service', () => ({
  getPublicConfig: mockGetPublicConfig,
  downloadS3Object: vi.fn(),
  resolveS3ObjectKey: vi.fn(),
}))

import {
  assertSafeRemoteRestoreUrl,
  diagnoseMissingOriginals,
  repairMissingOriginals,
} from '../../../src/server/services/missingOriginalRepair.service'

const tempDirs: string[] = []

afterEach(async () => {
  vi.clearAllMocks()
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

function emptyRefIndex() {
  return {
    storageKeys: new Map(),
    mediaAssetIds: new Map(),
    imageMapIds: new Map(),
    urls: new Map(),
  }
}

function createMockClient() {
  const client: Record<string, any> = {
    imageMap: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      findFirst: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({}),
    },
    mediaAsset: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    eventPoster: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    galleryImage: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    event: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    video: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    songCover: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    albumCover: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    user: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    wikiPage: { findMany: vi.fn().mockResolvedValue([]) },
    wikiRevision: { findMany: vi.fn().mockResolvedValue([]) },
    wikiPullRequest: { findMany: vi.fn().mockResolvedValue([]) },
    wikiPullRequestComment: { findMany: vi.fn().mockResolvedValue([]) },
    post: { findMany: vi.fn().mockResolvedValue([]) },
    postComment: { findMany: vi.fn().mockResolvedValue([]) },
    announcement: { findMany: vi.fn().mockResolvedValue([]) },
    wikiImageEmbedding: { findMany: vi.fn().mockResolvedValue([]) },
    postImageEmbedding: { findMany: vi.fn().mockResolvedValue([]) },
    $executeRaw: vi.fn().mockResolvedValue(1),
    $transaction: vi.fn(async (fn: (tx: any) => Promise<any>) => fn(client)),
  }
  return client
}

describe('missingOriginalRepair.service', () => {
  it('detects same-MD5 local candidate from business reference and relinks safely in apply mode', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'missing-orig-relink-'))
    tempDirs.push(dir)

    const realBuffer = await sharp({
      create: { width: 32, height: 32, channels: 3, background: { r: 20, g: 80, b: 140 } },
    })
      .webp()
      .toBuffer()
    const realMd5 = crypto.createHash('md5').update(realBuffer).digest('hex')
    await fs.writeFile(path.join(dir, 'real-file.webp'), realBuffer)

    // 同时放置残留缩略图
    const thumbDir = path.join(dir, 'variants', 'map-1')
    await fs.mkdir(thumbDir, { recursive: true })
    await fs.writeFile(path.join(thumbDir, '1080h.webp'), realBuffer)

    const refIndex = emptyRefIndex()
    refIndex.mediaAssetIds.set('asset-1', [
      { source: 'EventPoster', id: 'poster-1', field: 'assetId', value: 'asset-1' },
    ])
    mockCollectReferences.mockResolvedValue(refIndex)
    mockEnqueueMissingImageMapThumbnail.mockResolvedValue({ status: 'already-complete' })

    const client = createMockClient()
    const missingRecord = {
      id: 'map-1',
      md5: realMd5,
      localUrl: '/uploads/lost-file.webp',
      s3Url: null,
      s3Key: null,
      externalUrl: null,
      thumbnailUrl: '/uploads/variants/map-1/1080h.webp',
      deletedAt: null,
      mediaAssets: [
        {
          id: 'asset-1',
          imageMapId: 'map-1',
          storageKey: 'lost-file.webp',
          publicUrl: '/uploads/lost-file.webp',
          sizeBytes: realBuffer.length,
          session: null,
        },
      ],
    }
    client.imageMap.findMany.mockResolvedValue([missingRecord])
    client.imageMap.findUnique.mockResolvedValue(missingRecord)
    client.eventPoster.findMany.mockResolvedValue([
      {
        id: 'poster-1',
        url: '/uploads/real-file.webp',
        sortOrder: 3,
        name: 'poster.webp',
        event: { id: 'ev-1', title: '锦风绣韵·夏歌行国风音乐会', slug: '2' },
      },
    ])

    const diagnosis = await diagnoseMissingOriginals(client as never, dir)
    expect(diagnosis.summary).toMatchObject({
      total: 1,
      repairableByMd5: 1,
      recoverableFromRemote: 0,
      unrecoverable: 0,
      withResidualThumbnail: 1,
    })
    expect(diagnosis.items[0]).toMatchObject({
      id: 'map-1',
      repairStrategy: 'md5_relink',
      matchedLocalCandidate: {
        storageKey: 'real-file.webp',
        publicUrl: '/uploads/real-file.webp',
        fromReference: true,
      },
      residualThumbnail: {
        url: '/uploads/variants/map-1/1080h.webp',
      },
    })
    expect(diagnosis.items[0].references[0]).toMatchObject({
      displayLabel: '活动海报 · 锦风绣韵·夏歌行国风音乐会（第 4 张）',
      linkPath: '/events/2',
    })

    // dry-run 不写库
    const preview = await repairMissingOriginals(
      { mode: 'dry-run', strategy: 'auto' },
      client as never,
      dir
    )
    expect(preview).toMatchObject({ processed: 1, skipped: 0, failed: 0 })
    expect(client.imageMap.update).not.toHaveBeenCalled()

    // apply 更新 ImageMap 和关联 MediaAsset
    const applied = await repairMissingOriginals(
      { mode: 'apply', strategy: 'md5-relink', targetIds: ['map-1'] },
      client as never,
      dir
    )
    expect(applied).toMatchObject({ processed: 1, skipped: 0, failed: 0 })
    expect(client.imageMap.update).toHaveBeenCalledWith({
      where: { id: 'map-1' },
      data: { localUrl: '/uploads/real-file.webp' },
    })
    expect(client.mediaAsset.updateMany).toHaveBeenCalledWith({
      where: { imageMapId: 'map-1', status: { not: 'deleted' } },
      data: { storageKey: 'real-file.webp', publicUrl: '/uploads/real-file.webp' },
    })
  })

  it('rejects remote-restore when downloaded MD5 does not match and restores when MD5 matches', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'missing-orig-remote-'))
    tempDirs.push(dir)

    const validBuffer = await sharp({
      create: { width: 24, height: 24, channels: 3, background: { r: 100, g: 50, b: 20 } },
    })
      .png()
      .toBuffer()
    const expectedMd5 = crypto.createHash('md5').update(validBuffer).digest('hex')

    mockCollectReferences.mockResolvedValue(emptyRefIndex())
    mockEnqueueMissingImageMapThumbnail.mockResolvedValue({ status: 'queued' })

    const client = createMockClient()
    const record = {
      id: 'map-remote',
      md5: expectedMd5,
      localUrl: '/uploads/restored-target.png',
      s3Url: null,
      s3Key: null,
      externalUrl: 'https://cdn.example.com/pic.png',
      thumbnailUrl: null,
      deletedAt: null,
      mediaAssets: [],
    }
    client.imageMap.findMany.mockResolvedValue([record])
    client.imageMap.findUnique.mockResolvedValue(record)

    // 1. MD5 不一致时拒绝写入
    const mismatched = await repairMissingOriginals(
      {
        mode: 'apply',
        strategy: 'remote-restore',
        downloadRemote: async () => Buffer.from('tampered-bytes'),
      },
      client as never,
      dir
    )
    expect(mismatched.failed).toBe(1)
    expect(mismatched.details[0].reason).toContain('MD5')
    await expect(fs.access(path.join(dir, 'restored-target.png'))).rejects.toThrow()

    // 2. MD5 一致时原地恢复文件
    const restored = await repairMissingOriginals(
      {
        mode: 'apply',
        strategy: 'remote-restore',
        downloadRemote: async () => validBuffer,
      },
      client as never,
      dir
    )
    expect(restored).toMatchObject({ processed: 1, failed: 0 })
    const saved = await fs.readFile(path.join(dir, 'restored-target.png'))
    expect(crypto.createHash('md5').update(saved).digest('hex')).toBe(expectedMd5)
  })

  it('blocks private/loopback/non-http URLs in assertSafeRemoteRestoreUrl', async () => {
    await expect(assertSafeRemoteRestoreUrl('file:///etc/passwd')).rejects.toThrow('HTTP/HTTPS')
    await expect(assertSafeRemoteRestoreUrl('http://localhost/test.png')).rejects.toThrow('内网')
    await expect(assertSafeRemoteRestoreUrl('http://127.0.0.1/test.png')).rejects.toThrow('私网')
    await expect(assertSafeRemoteRestoreUrl('http://169.254.169.254/latest')).rejects.toThrow(
      '私网'
    )
    await expect(assertSafeRemoteRestoreUrl('http://192.168.1.1/a.jpg')).rejects.toThrow('私网')
  })
})
