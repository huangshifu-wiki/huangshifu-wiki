import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { queueS3ThumbnailCleanup } from '../../src/server/services/mediaLifecycle.persistence'
import {
  garbageCollectRetiredMedia,
  getMediaLifecycleOverview,
} from '../../src/server/services/mediaLifecycle.service'
import {
  runtimeConfigService,
  type RuntimeConfig,
} from '../../src/server/services/runtimeConfig.service'
import {
  secretsConfigService,
  type SecretsConfig,
} from '../../src/server/services/secretsConfig.service'
import { uploadsDir } from '../../src/server/utils/config'
import { prisma } from './setup'

const now = new Date('1970-01-02T00:00:00Z')
const retiredAt = new Date('1970-01-01T00:00:00Z')
const bucket = 'lifecycle-integration'

const md5 = (value: string) => createHash('md5').update(value).digest('hex')

describe('退役媒体 S3 回收', () => {
  let id: string
  let endpoint: string
  let provider: Server
  let restoreConfig: RuntimeConfig
  let restoreSecrets: SecretsConfig
  let respondedStatus: 204 | 403 | 404
  let retiredAtRequest: Array<{ key: string; mapCommitted: boolean }>

  beforeEach(async () => {
    id = randomUUID()
    retiredAtRequest = []
    respondedStatus = 204
    restoreConfig = runtimeConfigService.getConfig()
    restoreSecrets = secretsConfigService.getSecrets()
    provider = createServer(async (req, res) => {
      try {
        if (req.method !== 'DELETE') {
          res.writeHead(405).end()
          return
        }
        const key = decodeURIComponent(new URL(req.url!, endpoint).pathname)
        const mapped = await prisma.imageMap.findUnique({ where: { id }, select: { id: true } })
        retiredAtRequest.push({ key, mapCommitted: !mapped })
        if (respondedStatus === 204) {
          res.writeHead(204).end()
        } else {
          const code = respondedStatus === 404 ? 'NoSuchKey' : 'AccessDenied'
          res
            .writeHead(respondedStatus, { 'content-type': 'application/xml' })
            .end(`<Error><Code>${code}</Code><Message>${code}</Message></Error>`)
        }
      } catch (error) {
        res.destroy(error as Error)
      }
    })
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    endpoint = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`
    await runtimeConfigService.updateConfig({
      s3Enabled: false,
      s3EndpointUrl: endpoint,
      s3PublicBucketName: bucket,
      s3PublicBucketRegion: 'us-east-1',
      s3PublicBucketPrefix: 'staging',
      s3ForcePathStyle: true,
      s3PublicDomain: '',
    })
    await secretsConfigService.updateSecrets({
      s3WriteAccessKeyId: 'lifecycle-test-key',
      s3WriteSecretAccessKey: 'lifecycle-test-secret',
    })
  })

  afterEach(async () => {
    provider.close()
    await Promise.all([
      prisma.imageMap.deleteMany({ where: { id } }),
      prisma.musicTrack.deleteMany({ where: { docId: id } }),
      prisma.album.deleteMany({ where: { docId: id } }),
      prisma.mediaS3Cleanup.deleteMany({
        where: {
          OR: [{ imageMapId: id }, { url: { contains: id } }, { objectKey: { contains: id } }],
        },
      }),
      fs.rm(path.join(uploadsDir, `${id}.webp`), { force: true }),
      fs.rm(path.join(uploadsDir, 'variants', id), { recursive: true, force: true }),
    ])
    const {
      s3Enabled,
      s3EndpointUrl,
      s3PublicBucketName,
      s3PublicBucketRegion,
      s3PublicBucketPrefix,
      s3ForcePathStyle,
      s3PublicDomain,
    } = restoreConfig
    await runtimeConfigService.updateConfig({
      s3Enabled,
      s3EndpointUrl,
      s3PublicBucketName,
      s3PublicBucketRegion,
      s3PublicBucketPrefix,
      s3ForcePathStyle,
      s3PublicDomain,
    })
    await secretsConfigService.updateSecrets({
      s3WriteAccessKeyId: restoreSecrets.s3WriteAccessKeyId,
      s3WriteSecretAccessKey: restoreSecrets.s3WriteSecretAccessKey,
    })
  })

  it('禁用或 403 仍回收本地文件，保留原图与 1080h 补偿；已不存在的对象清除待办', async () => {
    const legacyKey = `image-maps/${md5(id)}.webp`
    const originalKey = `staging${legacyKey}`
    const thumbnailKey = `staging/variants/${id}/1080h.webp`
    const originalUrl = `${endpoint}/${bucket}/${originalKey}`
    const thumbnailUrl = `${endpoint}/${bucket}/${thumbnailKey}`
    const variantDir = path.join(uploadsDir, 'variants', id)
    const originalFile = path.join(uploadsDir, `${id}.webp`)
    const thumbnailFile = path.join(variantDir, '1080h.webp')
    await fs.mkdir(variantDir, { recursive: true })
    await Promise.all([
      fs.writeFile(originalFile, 'fixture'),
      fs.writeFile(thumbnailFile, 'fixture'),
    ])
    await prisma.imageMap.create({
      data: {
        id,
        md5: md5(id),
        retiredAt,
        localUrl: `/uploads/${id}.webp`,
        thumbnailUrl: `/uploads/variants/${id}/1080h.webp`,
        s3Key: legacyKey,
        s3Url: originalUrl,
        thumbnailS3Url: thumbnailUrl,
        variantStatus: 'completed',
        cloudSyncStatus: 'syncing',
      },
    })

    const disabled = await garbageCollectRetiredMedia(100, now)
    expect(disabled).toMatchObject({ succeeded: 1, failed: 0 })
    expect(disabled.s3ObjectsPendingManualCleanup).toEqual(
      expect.arrayContaining([originalUrl, thumbnailUrl])
    )
    expect(await prisma.imageMap.findUnique({ where: { id } })).toBeNull()
    await expect(fs.access(originalFile)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(fs.access(thumbnailFile)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(retiredAtRequest).toEqual([])

    await runtimeConfigService.updateConfig({ s3Enabled: true })
    respondedStatus = 403
    const denied = await garbageCollectRetiredMedia(100, now)
    expect(denied.s3ObjectsPendingManualCleanup).toEqual(
      expect.arrayContaining([originalUrl, thumbnailUrl])
    )
    const overview = await getMediaLifecycleOverview(prisma, now)
    expect(overview.s3ObjectsPendingManualCleanup.map((item) => item.object)).toEqual(
      expect.arrayContaining([originalUrl, thumbnailUrl])
    )
    expect(retiredAtRequest).toEqual(
      expect.arrayContaining([
        { key: `/${bucket}/${originalKey}`, mapCommitted: true },
        { key: `/${bucket}/${thumbnailKey}`, mapCommitted: true },
      ])
    )

    respondedStatus = 404
    const missing = await garbageCollectRetiredMedia(100, now)
    expect(missing.s3ObjectsPendingManualCleanup).not.toContain(originalUrl)
    expect(missing.s3ObjectsPendingManualCleanup).not.toContain(thumbnailUrl)
    expect(await prisma.mediaS3Cleanup.count({ where: { imageMapId: id } })).toBe(0)
  })

  it('远端清理记录写入失败时保留数据库映射及本地文件', async () => {
    id = 'media-gc-rollback-fixture'
    const localUrl = `/uploads/${id}.webp`
    const thumbnailUrl = `/uploads/variants/${id}/1080h.webp`
    const original = path.join(uploadsDir, `${id}.webp`)
    const thumbnail = path.join(uploadsDir, 'variants', id, '1080h.webp')
    await fs.mkdir(path.dirname(thumbnail), { recursive: true })
    await Promise.all([fs.writeFile(original, 'original'), fs.writeFile(thumbnail, 'thumbnail')])
    await prisma.imageMap.create({
      data: {
        id,
        md5: md5(id),
        retiredAt,
        localUrl,
        thumbnailUrl,
        s3Key: `staging/${id}.webp`,
        variantStatus: 'completed',
      },
    })
    await prisma.$executeRaw`ALTER TABLE "MediaS3Cleanup" ADD CONSTRAINT "test_gc_enqueue_rollback" CHECK ("imageMapId" IS DISTINCT FROM 'media-gc-rollback-fixture') NOT VALID`
    try {
      const result = await garbageCollectRetiredMedia(100, now)
      expect(result.failed).toBe(1)
      expect(await prisma.imageMap.findUnique({ where: { id } })).toMatchObject({
        localUrl,
        thumbnailUrl,
      })
      expect(await fs.readFile(original, 'utf8')).toBe('original')
      expect(await fs.readFile(thumbnail, 'utf8')).toBe('thumbnail')
      expect(retiredAtRequest).toEqual([])
    } finally {
      await prisma.$executeRaw`ALTER TABLE "MediaS3Cleanup" DROP CONSTRAINT "test_gc_enqueue_rollback"`
    }
  })

  it('第一次回收时，等退役映射已提交删除才请求 S3', async () => {
    await runtimeConfigService.updateConfig({ s3Enabled: true })
    const key = `staging/${id}/original.webp`
    await prisma.imageMap.create({
      data: {
        id,
        md5: md5(id),
        retiredAt,
        localUrl: `/uploads/${id}.webp`,
        s3Key: key,
      },
    })

    await garbageCollectRetiredMedia(100, now)

    expect(retiredAtRequest).toEqual([{ key: `/${bucket}/${key}`, mapCommitted: true }])
  })

  it('无法解析的 URL 留给人工处理，换桶后也不会向新桶发送旧删除任务', async () => {
    const originalKey = `staging/${id}/original.webp`
    const originalUrl = `${endpoint}/${bucket}/${originalKey}`
    const thumbnailUrl = `https://old-media.example/${id}/1080h.webp`
    await prisma.imageMap.create({
      data: {
        id,
        md5: md5(id),
        retiredAt,
        localUrl: `/uploads/${id}.webp`,
        s3Key: originalKey,
        s3Url: originalUrl,
        thumbnailS3Key: `staging/${id}/1080h.webp`,
        thumbnailS3Url: thumbnailUrl,
      },
    })
    await garbageCollectRetiredMedia(100, now)

    await runtimeConfigService.updateConfig({
      s3Enabled: true,
      s3PublicBucketName: `${bucket}-replacement`,
    })
    const switched = await garbageCollectRetiredMedia(100, now)
    expect(switched.s3ObjectsPendingManualCleanup).toEqual(
      expect.arrayContaining([originalUrl, thumbnailUrl])
    )
    expect(retiredAtRequest).toEqual([])

    await runtimeConfigService.updateConfig({ s3PublicBucketName: bucket })
    const recovered = await garbageCollectRetiredMedia(100, now)
    expect(recovered.s3ObjectsPendingManualCleanup).toContain(thumbnailUrl)
    expect(recovered.s3ObjectsPendingManualCleanup).not.toContain(originalUrl)
    expect(retiredAtRequest).toEqual([{ key: `/${bucket}/${originalKey}`, mapCommitted: true }])
  })

  it('仍被专辑/歌曲封面持有的共享对象不删除，最后一个持有者释放后再回收', async () => {
    await runtimeConfigService.updateConfig({ s3Enabled: true })
    const key = `staging/variants/${id}/320.webp`
    const url = `${endpoint}/${bucket}/${key}`
    const original = { publicUrl: `/uploads/${id}.webp`, storageKey: `${id}.webp` }
    await prisma.musicTrack.create({
      data: {
        docId: id,
        slug: id,
        title: id,
        covers: { create: { id, ...original, thumbnailS3Key: key } },
      },
    })
    await prisma.album.create({
      data: {
        docId: id,
        slug: id,
        title: id,
        artist: id,
        covers: { create: { id, ...original, thumbnailS3Url: `${url}?legacy=1` } },
      },
    })
    await prisma.$transaction(async (tx) => {
      const cover = await tx.songCover.delete({ where: { id } })
      await queueS3ThumbnailCleanup(tx, cover)
    })
    await garbageCollectRetiredMedia(100, now)
    expect(retiredAtRequest).toEqual([])

    await prisma.$transaction(async (tx) => {
      const cover = await tx.albumCover.delete({ where: { id } })
      await queueS3ThumbnailCleanup(tx, cover)
    })
    await garbageCollectRetiredMedia(100, now)
    expect(retiredAtRequest).toEqual([{ key: `/${bucket}/${key}`, mapCommitted: true }])
  })
})
