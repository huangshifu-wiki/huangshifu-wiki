import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, beforeEach, afterEach, it, expect } from 'vitest'
import request from 'supertest'
import { app } from '../../server'
import { uploadsDir } from '../../src/server/utils'
import { prisma, createTestUser, nextTestNumericSlug } from './setup'

function findCookieValue(setCookieHeader: string | string[] | undefined, cookieName: string) {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : []
  const targetCookie = cookies.find((cookie) => cookie?.startsWith(`${cookieName}=`))
  return targetCookie?.split(';')[0].split('=')[1]
}

async function createAuthenticatedAgent(email: string, password: string) {
  const agent = request.agent(app)
  const loginResponse = await agent.post('/api/auth/login').send({ email, password })

  expect(loginResponse.status).toBe(200)
  const xsrfToken = findCookieValue(loginResponse.headers['set-cookie'], 'XSRF-TOKEN')
  expect(xsrfToken).toBeTruthy()

  return {
    agent,
    xsrfToken: xsrfToken!,
  }
}

describe('Admin variant engine API', () => {
  let adminUser: Awaited<ReturnType<typeof createTestUser>>

  beforeEach(async () => {
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    adminUser = await createTestUser({
      role: 'admin',
      email: `test_variant_admin_${suffix}@example.com`,
      displayName: `TestVariantAdmin_${suffix}`,
    })
  })

  const createdTestFiles: string[] = []

  afterEach(async () => {
    await Promise.all(
      createdTestFiles
        .splice(0)
        .map((targetPath) => fs.rm(targetPath, { recursive: true, force: true }))
    )
    await prisma.songCover.deleteMany({
      where: { storageKey: { startsWith: 'test-variants/' } },
    })
    await prisma.albumCover.deleteMany({
      where: { storageKey: { startsWith: 'test-variants/' } },
    })
    await prisma.musicTrack.deleteMany({
      where: { title: { startsWith: 'Variant Engine' } },
    })
    await prisma.album.deleteMany({
      where: { title: { startsWith: 'Variant Engine' } },
    })
    await prisma.imageMap.deleteMany({
      where: { md5: { startsWith: 'test-variants-' } },
    })
    await prisma.user.deleteMany({
      where: { email: { startsWith: 'test_variant_admin_' } },
    })
  })

  it('rebuilds missing song covers via type=songCover and reports byType stats', async () => {
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const song = await prisma.musicTrack.create({
      data: {
        slug: nextTestNumericSlug(),
        title: 'Variant Engine Song',
        artists: ['Variant Artist'],
        album: 'Variant Album',
      },
    })
    await prisma.songCover.create({
      data: {
        songDocId: song.docId,
        storageKey: `test-variants/song-cover-${suffix}.jpg`,
        publicUrl: `/uploads/test-variants-song-cover-${suffix}.jpg`,
        variantStatus: 'pending',
        sortOrder: 0,
      },
    })

    const { agent, xsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )

    const beforeQueueLength = (await agent.get('/api/admin/media/variants/stats')).body.data
      .queueLength

    const rebuildResponse = await agent
      .post('/api/admin/media/variants/rebuild')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ type: 'songCover', scope: 'missing', dryRun: true })

    expect(rebuildResponse.status).toBe(200)
    expect(rebuildResponse.body.success).toBe(true)
    expect(rebuildResponse.body.summary.totalScanned).toBeGreaterThanOrEqual(1)
    expect(rebuildResponse.body.summary.queuedForRebuild).toBe(
      rebuildResponse.body.summary.totalScanned
    )

    // dryRun 不得把任务放进变体队列
    const queueLength = (await agent.get('/api/admin/media/variants/stats')).body.data.queueLength
    expect(queueLength).toBe(beforeQueueLength)

    const statsResponse = await agent.get('/api/admin/media/variants/stats')

    expect(statsResponse.status).toBe(200)
    expect(statsResponse.body.data).toMatchObject({
      queueLength: expect.any(Number),
      processingCount: expect.any(Number),
      completedToday: expect.any(Number),
      failedToday: expect.any(Number),
    })
    expect(statsResponse.body.data.byType).toBeDefined()
    expect(statsResponse.body.data.byType.imageMap).toMatchObject({
      total: expect.any(Number),
      completed: expect.any(Number),
      failed: expect.any(Number),
      pending: expect.any(Number),
      missingFile: expect.any(Number),
    })
    expect(statsResponse.body.data.byType.songCover.total).toBeGreaterThanOrEqual(1)
    expect(statsResponse.body.data.byType.albumCover).toMatchObject({
      total: expect.any(Number),
      completed: expect.any(Number),
      failed: expect.any(Number),
      pending: expect.any(Number),
      missingFile: expect.any(Number),
    })
  })

  it('rejects an invalid rebuild type', async () => {
    const { agent, xsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )

    const response = await agent
      .post('/api/admin/media/variants/rebuild')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ type: 'bogus' })

    expect(response.status).toBe(400)
    expect(response.body.success).toBe(false)
  })

  it('defaults rebuild type to imageMap for backward compatibility', async () => {
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    await prisma.imageMap.create({
      data: {
        id: `test-variants-image-${suffix}`,
        md5: `test-variants-${suffix}`,
        localUrl: `/uploads/test-variants/default-${suffix}.png`,
      },
    })

    const { agent, xsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )

    const response = await agent
      .post('/api/admin/media/variants/rebuild')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ scope: 'missing', dryRun: true })

    expect(response.status).toBe(200)
    // 省略 type 时应只扫描 imageMap（不含歌曲/专辑封面），且包含本次创建的行
    const imageMapMissingCount = await prisma.imageMap.count({
      where: { deletedAt: null, OR: [{ thumbnailUrl: null }, { variantStatus: 'pending' }] },
    })
    expect(imageMapMissingCount).toBeGreaterThanOrEqual(1)
    expect(response.body.summary.breakdown.dbMissing).toBe(imageMapMissingCount)
    expect(response.body.summary.totalScanned).toBe(
      imageMapMissingCount + response.body.summary.breakdown.missingFile
    )
  })

  it('detects completed ImageMaps with missing local variant files while skipping intact and remote variants', async () => {
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const missingId = `test-variants-missing-${suffix}`
    const intactId = `test-variants-intact-${suffix}`
    const remoteId = `test-variants-remote-${suffix}`

    const intactDir = path.join(uploadsDir, 'variants', intactId)
    const intactPath = path.join(intactDir, '1080h.webp')
    await fs.mkdir(intactDir, { recursive: true })
    await fs.writeFile(intactPath, 'intact-webp')
    createdTestFiles.push(intactDir)

    await prisma.imageMap.createMany({
      data: [
        {
          id: missingId,
          md5: `test-variants-missing-${suffix}`,
          localUrl: `/uploads/test-variants/${missingId}.jpg`,
          thumbnailUrl: `/uploads/variants/${missingId}/1080h.webp`,
          variantStatus: 'completed',
        },
        {
          id: intactId,
          md5: `test-variants-intact-${suffix}`,
          localUrl: `/uploads/test-variants/${intactId}.jpg`,
          thumbnailUrl: `/uploads/variants/${intactId}/1080h.webp`,
          variantStatus: 'completed',
        },
        {
          id: remoteId,
          md5: `test-variants-remote-${suffix}`,
          localUrl: `/uploads/test-variants/${remoteId}.jpg`,
          thumbnailUrl: `https://cdn.example.com/uploads/variants/${remoteId}/1080h.webp`,
          variantStatus: 'completed',
        },
      ],
    })

    const { agent, xsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )

    const rebuildResponse = await agent
      .post('/api/admin/media/variants/rebuild')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ type: 'imageMap', scope: 'missing', dryRun: true })

    expect(rebuildResponse.status).toBe(200)
    expect(rebuildResponse.body.summary.breakdown.missingFile).toBeGreaterThanOrEqual(1)

    // 强制全部重建（force=true）应扫描包含 completed 在内的全部未删除记录
    const forceAllResponse = await agent
      .post('/api/admin/media/variants/rebuild')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ type: 'imageMap', scope: 'all', force: true, dryRun: true })

    expect(forceAllResponse.status).toBe(200)
    expect(forceAllResponse.body.summary.breakdown.forceOverwrite).toBeGreaterThanOrEqual(3)

    // 单图重建 dryRun（供图片资源库单图重建使用）
    const singleRebuild = await agent
      .post('/api/admin/media/variants/rebuild')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ type: 'imageMap', targetId: missingId, dryRun: true })
    expect(singleRebuild.status).toBe(200)
    expect(singleRebuild.body.summary.totalScanned).toBe(1)

    // 统一变体统计接口应上报缺失本地变体文件与孤儿变体计数，且 completed + thumbnailUrl: null 不计入 completed
    const nullThumbCompletedId = `test-variants-completed-null-${suffix}`
    await prisma.imageMap.create({
      data: {
        id: nullThumbCompletedId,
        md5: `test-variants-completed-null-${suffix}`,
        localUrl: `/uploads/test-variants/${nullThumbCompletedId}.jpg`,
        thumbnailUrl: null,
        variantStatus: 'completed',
      },
    })

    const statsRes = await agent.get('/api/admin/media/variants/stats')
    expect(statsRes.status).toBe(200)
    expect(statsRes.body.data.byType.imageMap.missingFile).toBeGreaterThanOrEqual(1)
    expect(statsRes.body.data.byType.imageMap.pending).toBeGreaterThanOrEqual(1)
    expect(statsRes.body.data.orphanVariantDirectories).toEqual(expect.any(Number))
    expect(statsRes.body.data.orphanMusicCoverThumbnails).toEqual(expect.any(Number))
  })
})
