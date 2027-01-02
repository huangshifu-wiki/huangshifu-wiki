import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import request from 'supertest'
import { expect, it, vi } from 'vitest'
import { app } from '../../server'
import { runtimeConfigService } from '../../src/server/services/runtimeConfig.service'
import { secretsConfigService } from '../../src/server/services/secretsConfig.service'
import { uploadsDir } from '../../src/server/utils/config'
import { createTestToken, createTestUser, prisma } from './setup'

it('异步迁移可取消并保留在途结果，重开后可迁移三类缩略图', async () => {
  const id = `!image-sync-${randomUUID()}`
  const original = Buffer.from(id)
  const localUrl = `/uploads/${id}.webp`
  const file = path.join(uploadsDir, `${id}.webp`)
  const { user } = await createTestUser({ role: 'admin' })
  const token = await createTestToken(user.uid, 'admin')
  const csrf = 'image-sync-token'
  const api = request(app)
  const route = '/api/config/image-sync'
  const configBefore = runtimeConfigService.getConfig()
  const { s3WriteAccessKeyId, s3WriteSecretAccessKey } = secretsConfigService.getSecrets()
  let upload: ServerResponse | undefined
  let uploadedPath: string | undefined
  let taskId: string | undefined
  let pauseUpload = true
  const provider = createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      if (req.method !== 'PUT' || !req.url || !decodeURIComponent(req.url).includes(id)) {
        res.writeHead(403).end()
        return
      }
      if (pauseUpload) {
        uploadedPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
        upload = res
      } else {
        res.writeHead(200).end()
      }
    })
  })
  provider.listen(0, '127.0.0.1')
  await once(provider, 'listening')
  const endpoint = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`
  const authorize = (req: request.Test) =>
    req
      .set('Authorization', `Bearer ${token}`)
      .set('Cookie', `XSRF-TOKEN=${csrf}`)
      .set('X-XSRF-TOKEN', csrf)

  try {
    await fs.mkdir(uploadsDir, { recursive: true })
    await fs.writeFile(file, original)
    await prisma.imageMap.create({
      data: { id, md5: createHash('md5').update(original).digest('hex'), localUrl },
    })
    await secretsConfigService.updateSecrets({
      s3WriteAccessKeyId: 'image-sync-test-access',
      s3WriteSecretAccessKey: 'image-sync-test-secret',
    })
    await runtimeConfigService.updateConfig({
      s3Enabled: true,
      s3EndpointUrl: endpoint,
      s3PublicBucketName: 'wiki-media',
      s3PublicBucketPrefix: 'test-prefix',
      s3ForcePathStyle: true,
      s3PublicDomain: '',
      cloudSyncMaxConcurrent: 1,
    })

    const start = await authorize(api.post(route)).send({ strategy: 's3' }).expect(200)
    taskId = start.body.task.id
    await vi.waitFor(() => expect(upload).toBeDefined(), { timeout: 8_000 })
    const running = await authorize(api.get(route).query({ strategy: 's3' })).expect(200)
    expect(running.body.task).toMatchObject({ id: taskId, status: 'running' })
    expect((await prisma.imageMap.findUniqueOrThrow({ where: { id } })).s3Url).toBeNull()

    await authorize(api.delete(`${route}/${taskId}`)).expect(200)
    const cancelled = await authorize(api.get(route).query({ taskId })).expect(200)
    expect(cancelled.body.task).toMatchObject({ id: taskId, status: 'cancelled' })
    expect(cancelled.body.task.completedAt).toBeUndefined()

    upload!.writeHead(200).end()
    await vi.waitFor(
      async () => {
        const latest = await authorize(api.get(route).query({ taskId })).expect(200)
        expect(latest.body.task.status).toBe('cancelled')
        expect(latest.body.task.succeeded).toBe(1)
        expect(latest.body.task.completedAt).toEqual(expect.any(String))
      },
      { timeout: 4_000 }
    )
    const image = await prisma.imageMap.findUniqueOrThrow({ where: { id } })
    expect(image.s3Key).toMatch(/^test-prefix\/image-maps\//)
    expect(decodeURIComponent(new URL(image.s3Url!).pathname)).toBe(uploadedPath)

    const variant = { thumbnailUrl: localUrl, variantStatus: 'completed' } as const
    const cover = { id, publicUrl: localUrl, storageKey: `${id}.webp`, ...variant }
    await Promise.all([
      prisma.imageMap.update({ where: { id }, data: variant }),
      prisma.musicTrack.create({
        data: { docId: id, slug: id, title: id, covers: { create: cover } },
      }),
      prisma.album.create({
        data: { docId: id, slug: id, title: id, artist: '测试', covers: { create: cover } },
      }),
    ])
    pauseUpload = false
    await runtimeConfigService.updateConfig({ cloudSyncMaxConcurrent: 8 })
    const resumed = await authorize(api.post(route)).send({ strategy: 's3' }).expect(200)
    expect(resumed.body.task.id).not.toBe(taskId)
    taskId = resumed.body.task.id
    await vi.waitFor(
      async () => {
        const latest = await authorize(api.get(route).query({ taskId })).expect(200)
        expect(latest.body.task).toMatchObject({ status: 'completed', progress: 100 })
      },
      { timeout: 8_000 }
    )
    const [mapped, song, album] = await Promise.all([
      prisma.imageMap.findUniqueOrThrow({ where: { id } }),
      prisma.songCover.findUniqueOrThrow({ where: { id } }),
      prisma.albumCover.findUniqueOrThrow({ where: { id } }),
    ])
    for (const [type, row] of [
      ['imageMap', mapped],
      ['songCover', song],
      ['albumCover', album],
    ] as const) {
      expect(row.thumbnailS3Key).toMatch(new RegExp(`^test-prefix/thumbnails/${type}/`))
      expect(row.thumbnailS3Url).toContain('/wiki-media/test-prefix/')
    }
  } finally {
    if (taskId) await authorize(api.delete(`${route}/${taskId}`))
    if (upload && !upload.writableEnded) upload.writeHead(403).end()
    const closed = once(provider, 'close')
    provider.close()
    provider.closeAllConnections()
    await closed
    await runtimeConfigService.updateConfig(configBefore)
    await secretsConfigService.updateSecrets({ s3WriteAccessKeyId, s3WriteSecretAccessKey })
    await Promise.all([
      prisma.imageMap.deleteMany({ where: { id } }),
      prisma.musicTrack.deleteMany({ where: { docId: id } }),
      prisma.album.deleteMany({ where: { docId: id } }),
      prisma.user.deleteMany({ where: { uid: user.uid } }),
      fs.rm(file, { force: true }),
    ])
  }
})
