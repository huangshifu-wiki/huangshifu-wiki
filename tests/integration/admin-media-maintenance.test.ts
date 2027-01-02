import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import sharp from 'sharp'
import request from 'supertest'
import { app } from '../../server'
import { prisma, createTestUser } from './setup'
import { uploadsDir } from '../../src/server/utils/config'

function findCookieValue(setCookieHeader: string | string[] | undefined, cookieName: string) {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : []
  return cookies
    .find((cookie) => cookie?.startsWith(`${cookieName}=`))
    ?.split(';')[0]
    .split('=')[1]
}

async function authenticate(email: string, password: string) {
  const agent = request.agent(app)
  const response = await agent.post('/api/auth/login').send({ email, password })
  expect(response.status).toBe(200)
  const xsrfToken = findCookieValue(response.headers['set-cookie'], 'XSRF-TOKEN')
  expect(xsrfToken).toBeTruthy()
  return { agent, xsrfToken: xsrfToken! }
}

describe('Admin unified media API (/api/admin/media)', () => {
  let adminUser: Awaited<ReturnType<typeof createTestUser>>
  let regularUser: Awaited<ReturnType<typeof createTestUser>>
  const imageMapIds: string[] = []
  const assetIds: string[] = []
  const eventIds: string[] = []
  const storageKeys: string[] = []

  beforeEach(async () => {
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    adminUser = await createTestUser({
      role: 'admin',
      email: `media_admin_${suffix}@example.com`,
      displayName: `MediaAdmin_${suffix}`,
    })
    regularUser = await createTestUser({
      role: 'user',
      email: `media_user_${suffix}@example.com`,
      displayName: `MediaUser_${suffix}`,
    })
  })

  afterEach(async () => {
    const eventsToDelete = eventIds.splice(0)
    const assetsToDelete = assetIds.splice(0)
    const mapsToDelete = imageMapIds.splice(0)
    if (eventsToDelete.length) {
      await prisma.eventPoster.deleteMany({ where: { eventId: { in: eventsToDelete } } })
      await prisma.event.deleteMany({ where: { id: { in: eventsToDelete } } })
    }
    if (assetsToDelete.length) {
      await prisma.mediaAsset.deleteMany({ where: { id: { in: assetsToDelete } } })
    }
    if (mapsToDelete.length) {
      await prisma.imageMap.deleteMany({ where: { id: { in: mapsToDelete } } })
    }
    await prisma.user.deleteMany({
      where: { uid: { in: [adminUser.user.uid, regularUser.user.uid] } },
    })
    await Promise.all([
      ...storageKeys
        .splice(0)
        .map((storageKey) => fs.rm(path.join(uploadsDir, storageKey), { force: true })),
      ...mapsToDelete.map((id) =>
        fs.rm(path.join(uploadsDir, 'variants', id), { recursive: true, force: true })
      ),
    ])
  })

  it('imports and edits complete S3 object keys without exposing them to anonymous readers', async () => {
    const admin = await authenticate(adminUser.user.email, adminUser.plainPassword)
    const id = crypto.randomUUID()
    const md5 = crypto.randomBytes(16).toString('hex')
    const localUrl = `/uploads/${id}.webp`
    const s3Url = `https://cdn.example.test/archive/${id}.webp`
    const originalKey = `archive/${id}.webp`
    imageMapIds.push(id)

    const imported = await admin.agent
      .post('/api/image-maps/import')
      .set('X-XSRF-TOKEN', admin.xsrfToken)
      .send({ mode: 'create', items: [{ id, md5, localUrl, s3Url, s3Key: originalKey }] })
    expect(imported.status).toBe(200)
    expect(imported.body).toMatchObject({ success: 1, failed: 0 })

    const invalid = await admin.agent
      .patch(`/api/image-maps/${id}`)
      .set('X-XSRF-TOKEN', admin.xsrfToken)
      .send({ s3Key: '../unsafe.webp' })
    expect(invalid.status).toBe(400)

    const nextKey = `other/${id}.webp`
    const updated = await admin.agent
      .patch(`/api/image-maps/${id}`)
      .set('X-XSRF-TOKEN', admin.xsrfToken)
      .send({ s3Key: nextKey })
    expect(updated.status).toBe(200)
    expect(updated.body.item).toMatchObject({ s3Url, s3Key: nextKey })
    const publicRead = await request(app).get(`/api/image-maps/${id}`)
    expect(publicRead.body.item).toMatchObject({ s3Url })
    expect(publicRead.body.item).not.toHaveProperty('s3Key')
  })

  it('rejects regular users and returns aggregated media overview for admins', async () => {
    const regular = await authenticate(regularUser.user.email, regularUser.plainPassword)
    const denied = await regular.agent.get('/api/admin/media/overview')
    expect(denied.status).toBe(403)

    const admin = await authenticate(adminUser.user.email, adminUser.plainPassword)
    const allowed = await admin.agent.get('/api/admin/media/overview')
    expect(allowed.status).toBe(200)
    expect(allowed.body.data).toMatchObject({
      images: { total: expect.any(Number), local: expect.any(Number) },
      variants: { byType: { imageMap: expect.any(Object) } },
      integrity: { total: expect.any(Number) },
      relations: { unboundMediaAssets: expect.any(Number) },
      cleanup: { totalOrphanFiles: expect.any(Number) },
    })
  })

  it('diagnoses and relinks a missing original by MD5, and resolves image references', async () => {
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const realKey = `media-relink-test/${suffix}-real.webp`
    const lostKey = `media-relink-test/${suffix}-lost.webp`
    const realPath = path.join(uploadsDir, realKey)
    storageKeys.push(realKey)
    await fs.mkdir(path.dirname(realPath), { recursive: true })
    const imgBuf = await sharp({
      create: { width: 40, height: 40, channels: 3, background: { r: 80, g: 120, b: 200 } },
    })
      .webp()
      .toBuffer()
    await fs.writeFile(realPath, imgBuf)
    const md5 = crypto.createHash('md5').update(imgBuf).digest('hex')

    const imageMapId = `media-relink-map-${suffix}`
    const assetId = `media-relink-asset-${suffix}`
    imageMapIds.push(imageMapId)
    assetIds.push(assetId)

    await prisma.imageMap.create({
      data: {
        id: imageMapId,
        md5,
        localUrl: `/uploads/${lostKey}`,
        variantStatus: 'completed',
        thumbnailUrl: null,
      },
    })
    await prisma.mediaAsset.create({
      data: {
        id: assetId,
        imageMapId,
        storageKey: lostKey,
        publicUrl: `/uploads/${lostKey}`,
        fileName: 'poster.webp',
        mimeType: 'image/webp',
        sizeBytes: imgBuf.length,
        status: 'ready',
      },
    })

    const event = await prisma.event.create({
      data: {
        slug: `relink-event-${suffix}`,
        title: '集成测试活动海报',
        location: '测试剧场',
        content: '测试正文',
        timeStatus: 'pending',
        createdByUid: adminUser.user.uid,
      },
    })
    eventIds.push(event.id)
    await prisma.eventPoster.create({
      data: {
        eventId: event.id,
        assetId,
        url: `/uploads/${realKey}`,
        name: 'poster.webp',
        sortOrder: 0,
      },
    })

    const { agent, xsrfToken } = await authenticate(adminUser.user.email, adminUser.plainPassword)

    // 1. 单图引用溯源应返回可读活动名称
    const refRes = await agent.get(`/api/image-maps/${imageMapId}/references`)
    expect(refRes.status).toBe(200)
    expect(refRes.body.data.references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: 'EventPoster',
          entityTitle: '集成测试活动海报',
          linkPath: `/events/${event.slug}`,
        }),
      ])
    )

    // 2. 诊断接口应定位到同 MD5 本地文件
    const diagRes = await agent.get('/api/admin/media/missing-originals')
    expect(diagRes.status).toBe(200)
    const found = diagRes.body.data.items.find((item: { id: string }) => item.id === imageMapId)
    expect(found).toMatchObject({
      repairStrategy: 'md5_relink',
      matchedLocalCandidate: {
        storageKey: realKey,
        publicUrl: `/uploads/${realKey}`,
      },
    })

    // 3. apply 修复后数据库路径恢复一致
    const repairRes = await agent
      .post('/api/admin/media/missing-originals/repair')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ mode: 'apply', strategy: 'md5-relink', targetIds: [imageMapId] })
    expect(repairRes.status).toBe(200)
    expect(repairRes.body.data).toMatchObject({ processed: 1, failed: 0 })

    const updatedMap = await prisma.imageMap.findUnique({ where: { id: imageMapId } })
    const updatedAsset = await prisma.mediaAsset.findUnique({ where: { id: assetId } })
    expect(updatedMap?.localUrl).toBe(`/uploads/${realKey}`)
    expect(updatedAsset?.storageKey).toBe(realKey)
  })

  it('requires super admin for orphan delete and lifecycle GC, and rejects unsafe keys', async () => {
    const admin = await authenticate(adminUser.user.email, adminUser.plainPassword)
    const deniedOrphan = await admin.agent
      .post('/api/admin/media/cleanup/orphans/delete')
      .set('X-XSRF-TOKEN', admin.xsrfToken)
      .send({ previewToken: 'invalid', storageKeys: ['../secret'] })
    expect(deniedOrphan.status).toBe(403)

    const deniedLifecycle = await admin.agent
      .post('/api/admin/media/cleanup/lifecycle/run')
      .set('X-XSRF-TOKEN', admin.xsrfToken)
      .send({ target: 'expired-sessions' })
    expect(deniedLifecycle.status).toBe(403)

    const lifecycleList = await admin.agent.get('/api/admin/media/cleanup/lifecycle')
    expect(lifecycleList.status).toBe(200)
    expect(lifecycleList.body.data.summary).toMatchObject({
      expiredUploadSessions: expect.any(Number),
      retiredMediaTotal: expect.any(Number),
    })

    const superAdmin = await createTestUser({
      role: 'super_admin',
      email: `media_super_${Date.now()}@example.com`,
      displayName: `MediaSuper_${Date.now()}`,
    })
    try {
      const authenticated = await authenticate(superAdmin.user.email, superAdmin.plainPassword)
      const preview = await authenticated.agent
        .post('/api/admin/media/cleanup/orphans/preview')
        .set('X-XSRF-TOKEN', authenticated.xsrfToken)
        .send({ batchSize: 10, olderThanHours: 0, scope: 'variants' })
      expect(preview.status).toBe(200)
      expect(preview.body.data.scope).toBe('variants')

      const unsafe = await authenticated.agent
        .post('/api/admin/media/cleanup/orphans/delete')
        .set('X-XSRF-TOKEN', authenticated.xsrfToken)
        .send({
          previewToken: preview.body.data.previewToken,
          storageKeys: ['../secret'],
        })
      expect(unsafe.status).toBe(400)
    } finally {
      await prisma.user.delete({ where: { uid: superAdmin.user.uid } })
    }
  })
})
