import { describe, beforeEach, afterEach, it, expect } from 'vitest'
import request from 'supertest'
import { app } from '../../server'
import { prisma, createTestUser } from './setup'

async function cleanupVideoTestData() {
  await prisma.video.deleteMany({
    where: {
      title: {
        startsWith: 'Video Test',
      },
    },
  })
  await prisma.user.deleteMany({
    where: {
      email: {
        startsWith: 'test_videos_',
      },
    },
  })
  await prisma.imageMap.deleteMany({ where: { id: { startsWith: 'test-video-cover-' } } })
}

function pickCookie(setCookieHeader: string | string[] | undefined, cookieName: string) {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : []
  const targetCookie = cookies.find((cookie) => cookie?.startsWith(`${cookieName}=`))
  return targetCookie?.split(';')[0].split('=')[1]
}
async function createAuthenticatedAgent(email: string, plainPassword: string) {
  const agent = request.agent(app)
  const loginResponse = await agent.post('/api/auth/login').send({ email, password: plainPassword })
  expect(loginResponse.status).toBe(200)
  const xsrfToken = pickCookie(loginResponse.headers['set-cookie'], 'XSRF-TOKEN')
  expect(xsrfToken).toBeTruthy()
  return { agent, xsrfToken: xsrfToken! }
}

describe('Videos API 集成测试', () => {
  let adminUser: Awaited<ReturnType<typeof createTestUser>>
  let regularUser: Awaited<ReturnType<typeof createTestUser>>

  beforeEach(async () => {
    await cleanupVideoTestData()
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    adminUser = await createTestUser({
      role: 'admin',
      email: `test_videos_admin_${suffix}@example.com`,
      displayName: `TestVideosAdmin_${suffix}`,
    })
    regularUser = await createTestUser({
      role: 'user',
      email: `test_videos_user_${suffix}@example.com`,
      displayName: `TestVideosUser_${suffix}`,
    })
  })

  afterEach(async () => {
    await cleanupVideoTestData()
  })

  it('非管理员无法创建视频', async () => {
    const { agent, xsrfToken } = await createAuthenticatedAgent(
      regularUser.user.email,
      regularUser.plainPassword
    )

    const response = await agent
      .post('/api/videos')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({
        title: 'Video Test Unauthorized',
        platforms: [{ label: 'B站' }],
      })

    expect(response.status).toBe(403)
  })

  it('管理员创建视频后支持公开按平台、标签、时间排序检索及聚合端点', async () => {
    const { agent, xsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )
    const platforms = [
      { label: 'B站', url: 'https://www.bilibili.com/video/BV1' },
      { label: 'YouTube', url: 'https://www.youtube.com/watch?v=example' },
    ]

    const createdOld = await agent
      .post('/api/videos')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({
        title: 'Video Test Old Bili',
        platforms,
        videoTime: '2024-03-01',
        description: '旧视频简介',
        note: '旧视频公开备注',
        tags: ['现场', '合唱'],
      })
      .expect(201)

    await agent
      .post('/api/videos')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({
        title: 'Video Test New Weibo',
        platforms: [{ label: '微博' }],
        videoTime: '2025-06-15T20:00',
        tags: ['现场'],
      })
      .expect(201)

    const listAll = await request(app).get('/api/videos').query({ tag: '现场' }).expect(200)
    expect(listAll.body.videos.map((v: { title: string }) => v.title)).toEqual([
      'Video Test New Weibo',
      'Video Test Old Bili',
    ])

    const listAscYouTube = await request(app)
      .get('/api/videos')
      .query({ platform: 'YouTube', sortOrder: 'asc', tag: ['现场', '合唱'], tagMode: 'all' })
      .expect(200)
    expect(listAscYouTube.body.total).toBe(1)
    expect(listAscYouTube.body.videos[0].id).toBe(createdOld.body.video.id)

    const platformsRes = await request(app).get('/api/videos/platforms').expect(200)
    expect(platformsRes.body.platforms).toEqual(expect.arrayContaining(['B站', '微博', 'YouTube']))

    const tagsRes = await request(app).get('/api/videos/tags').expect(200)
    expect(tagsRes.body.tags).toEqual(expect.arrayContaining(['现场', '合唱']))

    const detailRes = await request(app).get(`/api/videos/${createdOld.body.video.id}`).expect(200)
    expect(detailRes.body.video.note).toBe('旧视频公开备注')
    expect(detailRes.body.video.platforms).toEqual(platforms)
  })

  it('全站搜索与搜索建议包含视频，detail=1 可匹配简介和备注', async () => {
    const { agent, xsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )

    await agent
      .post('/api/videos')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({
        title: 'Video Test Searchable Clip',
        platforms: [{ label: '抖音' }, { label: '独立视频平台XYZ' }],
        description: '包含特殊关键词寻芳记',
        note: '唯一备注标记XYZ987',
      })
      .expect(201)

    const platformSearch = await request(app)
      .get('/api/search')
      .query({ q: '独立视频平台XYZ', type: 'videos' })
      .expect(200)
    expect(platformSearch.body.videos.items.map((item: { title: string }) => item.title)).toEqual([
      'Video Test Searchable Clip',
    ])

    const noteSearchWithoutDetail = await request(app)
      .get('/api/search')
      .query({ q: 'XYZ987', type: 'videos' })
      .expect(200)
    expect(noteSearchWithoutDetail.body.videos.total).toBe(0)

    const noteSearchWithDetail = await request(app)
      .get('/api/search')
      .query({ q: 'XYZ987', type: 'videos', detail: '1' })
      .expect(200)
    expect(noteSearchWithDetail.body.videos.total).toBe(1)

    const suggestRes = await request(app)
      .get('/api/search/suggest')
      .query({ q: '独立视频平台XYZ' })
      .expect(200)
    expect(suggestRes.body.suggestions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'video',
          text: 'Video Test Searchable Clip',
          subtext: '抖音、独立视频平台XYZ',
        }),
      ])
    )
  })

  it.each(['0', '1'])('混合搜索按页返回视频关键词结果（detail=%s）', async (detail) => {
    const videos = await prisma.video.createManyAndReturn({
      data: Array.from({ length: 21 }, (_, index) => ({
        title: `Video Test Search Paging ${index + 1}`,
        videoTime: `2026-01-${String(index + 1).padStart(2, '0')}`,
        createdByUid: adminUser.user.uid,
      })),
      select: { id: true },
    })
    await prisma.videoPlatform.createMany({
      data: videos.map(({ id }) => ({ videoId: id, position: 0, label: 'B站' })),
    })

    const response = await request(app)
      .get('/api/search')
      .query({ q: 'Video Test Search Paging', mode: 'hybrid', detail, videosPage: 2 })
      .expect(200)

    expect(response.body.videos).toMatchObject({ total: 21, page: 2, totalPages: 2 })
    expect(response.body.videos.items.map((item: { title: string }) => item.title)).toEqual([
      'Video Test Search Paging 1',
    ])
  })

  it('管理员更新、软删除、回收站恢复及永久删除视频', async () => {
    const { agent, xsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )
    const coverId = `test-video-cover-${adminUser.user.uid}`
    const coverUrl = `/uploads/${coverId}.jpg`
    const cover = await prisma.mediaAsset.create({
      data: {
        owner: { connect: { uid: adminUser.user.uid } },
        fileName: `${coverId}.jpg`,
        mimeType: 'image/jpeg',
        sizeBytes: 1024,
        publicUrl: coverUrl,
        imageMap: { create: { id: coverId, md5: coverId, localUrl: coverUrl } },
      },
    })
    await prisma.user.update({ where: { uid: regularUser.user.uid }, data: { role: 'admin' } })
    const editor = await createAuthenticatedAgent(regularUser.user.email, regularUser.plainPassword)

    const created = await agent
      .post('/api/videos')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({
        title: 'Video Test Lifecycle',
        platforms: [{ label: 'B站' }, { label: '微博' }],
        coverAssetId: cover.id,
      })
      .expect(201)
    const videoId = created.body.video.id as string

    const updated = await editor.agent
      .put(`/api/videos/${videoId}`)
      .set('X-XSRF-TOKEN', editor.xsrfToken)
      .send({
        title: 'Video Test Lifecycle Updated',
        platforms: [{ label: 'YouTube' }],
        videoTime: '2025-07-01',
        note: '已更新备注',
        coverAssetId: cover.id,
      })
      .expect(200)
    expect(updated.body.video.platforms).toEqual([{ label: 'YouTube', url: '' }])

    const replacement = await prisma.mediaAsset.create({
      data: {
        ownerUid: adminUser.user.uid,
        fileName: cover.fileName,
        mimeType: cover.mimeType,
        sizeBytes: cover.sizeBytes,
        publicUrl: coverUrl,
        imageMapId: cover.imageMapId,
      },
    })
    await agent
      .put(`/api/videos/${videoId}`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({
        title: updated.body.video.title,
        platforms: updated.body.video.platforms,
        coverAssetId: replacement.id,
      })
      .expect(200)
    expect(await prisma.mediaAsset.findUnique({ where: { id: cover.id } })).toMatchObject({
      status: 'deleted',
    })

    await agent.delete(`/api/videos/${videoId}`).set('X-XSRF-TOKEN', xsrfToken).expect(200)

    await request(app).get(`/api/videos/${videoId}`).expect(404)
    const retained = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: replacement.id } })
    expect(retained.status).toBe('ready')

    const adminTrash = await agent
      .get('/api/admin/videos')
      .query({ includeDeleted: 'true' })
      .expect(200)
    expect(adminTrash.body.data.some((item: { id: string }) => item.id === videoId)).toBe(true)

    await agent
      .post(`/api/admin/videos/${videoId}/restore`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .expect(200)

    const restored = await request(app).get(`/api/videos/${videoId}`).expect(200)
    expect(restored.body.video.coverUrl).toBe(coverUrl)
    expect(restored.body.video.platforms).toEqual(updated.body.video.platforms)

    await agent
      .delete(`/api/videos/${videoId}/permanent`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .expect(200)

    const afterPermanent = await prisma.video.findUnique({ where: { id: videoId } })
    expect(afterPermanent).toBeNull()
    const released = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: replacement.id } })
    expect(released.status).toBe('deleted')
  })
})
