import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import crypto from 'node:crypto'
import request from 'supertest'
import { app } from '../../server'
import { prisma, createTestGallery, createTestUser, cleanupTestMediaAssets } from './setup'

const GALLERY_TITLE_PREFIX = 'ROI Gallery EventDate'
const STORAGE_KEY_PREFIX = 'roi-gallery-event-date/'
const PUBLIC_URL_PREFIX = `/uploads/${STORAGE_KEY_PREFIX}`

function pickCookie(setCookieHeader: string | string[] | undefined, cookieName: string) {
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
  const xsrfToken = pickCookie(loginResponse.headers['set-cookie'], 'XSRF-TOKEN')
  expect(xsrfToken).toBeTruthy()
  return { agent, xsrfToken: xsrfToken! }
}

async function cleanupGalleryEventDateData() {
  await prisma.gallery.deleteMany({
    where: { title: { startsWith: GALLERY_TITLE_PREFIX } },
  })
  await cleanupTestMediaAssets({
    storageKeyPrefix: STORAGE_KEY_PREFIX,
    localUrlPrefix: PUBLIC_URL_PREFIX,
  })
  await prisma.user.deleteMany({
    where: { email: { startsWith: 'roi_gallery_event_date_' } },
  })
}

async function createTestImageAsset(suffix: string) {
  const fileName = `gallery-event-date-${suffix}.jpg`
  const storageKey = `${STORAGE_KEY_PREFIX}${fileName}`
  const md5 = crypto.createHash('md5').update(storageKey).digest('hex')
  const imageMap = await prisma.imageMap.create({
    data: { id: `map-${suffix}`, md5, localUrl: `${PUBLIC_URL_PREFIX}${fileName}` },
  })

  return prisma.mediaAsset.create({
    data: {
      imageMapId: imageMap.id,
      storageKey,
      publicUrl: `${PUBLIC_URL_PREFIX}${fileName}`,
      fileName,
      mimeType: 'image/jpeg',
      sizeBytes: 1024,
      status: 'ready',
    },
  })
}

describe('Galleries API eventDate handling', () => {
  let adminUser: Awaited<ReturnType<typeof createTestUser>>

  beforeEach(async () => {
    await cleanupGalleryEventDateData()
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    adminUser = await createTestUser({
      role: 'admin',
      email: `roi_gallery_event_date_${suffix}@example.com`,
      displayName: `RoiGalleryEventDate_${suffix}`,
    })
  })

  afterEach(async () => {
    await cleanupGalleryEventDateData()
  })

  it('creates galleries when eventDate is omitted and when a valid date is provided', async () => {
    const { agent, xsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const [assetWithoutDate, assetWithDate] = await Promise.all([
      createTestImageAsset(`${suffix}-empty`),
      createTestImageAsset(`${suffix}-dated`),
    ])

    const responseWithoutDate = await agent
      .post('/api/galleries')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({
        title: `${GALLERY_TITLE_PREFIX} Without Date ${suffix}`,
        description: 'Create without eventDate',
        assetIds: [assetWithoutDate.id],
      })

    expect(responseWithoutDate.status).toBe(201)
    expect(responseWithoutDate.body.gallery.eventDate).toBeNull()

    const responseWithDate = await agent
      .post('/api/galleries')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({
        title: `${GALLERY_TITLE_PREFIX} With Date ${suffix}`,
        description: 'Create with eventDate',
        eventDate: '2024-06-15',
        assetIds: [assetWithDate.id],
      })

    expect(responseWithDate.status).toBe(201)
    expect(responseWithDate.body.gallery.eventDate).toBe('2024-06-15')
  })

  it('updates other fields without eventDate and validates explicit eventDate changes', async () => {
    const gallery = await createTestGallery({
      title: `${GALLERY_TITLE_PREFIX} Patch`,
      authorUid: adminUser.user.uid,
      authorName: adminUser.user.displayName,
    })
    const { agent, xsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )

    const titleOnlyResponse = await agent
      .patch(`/api/galleries/${gallery.id}`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ title: `${GALLERY_TITLE_PREFIX} Patch Renamed` })

    expect(titleOnlyResponse.status).toBe(200)
    expect(titleOnlyResponse.body.gallery.title).toBe(`${GALLERY_TITLE_PREFIX} Patch Renamed`)
    expect(titleOnlyResponse.body.gallery.eventDate).toBeNull()

    const datedResponse = await agent
      .patch(`/api/galleries/${gallery.id}`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ eventDate: '2024-06-15' })

    expect(datedResponse.status).toBe(200)
    expect(datedResponse.body.gallery.eventDate).toBe('2024-06-15')

    const invalidResponse = await agent
      .patch(`/api/galleries/${gallery.id}`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ eventDate: '2024-02-31' })

    expect(invalidResponse.status).toBe(400)
  })

  it('创建图集时保存相关链接，站内路径和站外地址都接受', async () => {
    const { agent, xsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const asset = await createTestImageAsset(`${suffix}-links`)
    const relatedLinks = [
      { label: '配套游记', url: '/events/259' },
      { label: '站外报道', url: 'https://example.com/news' },
    ]

    const response = await agent
      .post('/api/galleries')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({
        title: `${GALLERY_TITLE_PREFIX} Related Links ${suffix}`,
        description: 'Create with related links',
        assetIds: [asset.id],
        relatedLinks,
      })

    expect(response.status).toBe(201)
    expect(response.body.gallery.relatedLinks).toEqual(relatedLinks)
  })

  it('创建图集时拒绝非法 assetIds 类型或空元素并返回 400', async () => {
    const { agent, xsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )

    for (const invalidAssetIds of ['not-an-array', [''], [123]]) {
      const response = await agent
        .post('/api/galleries')
        .set('X-XSRF-TOKEN', xsrfToken)
        .send({
          title: `${GALLERY_TITLE_PREFIX} Invalid AssetIds`,
          assetIds: invalidAssetIds,
        })
      expect(response.status).toBe(400)
      expect(response.body.error).toBe('图片列表包含无效资源')
    }
  })

  it('更新相关链接支持覆盖与清空，非法地址返回 400 且不改库', async () => {
    const gallery = await createTestGallery({
      title: `${GALLERY_TITLE_PREFIX} Related Links Patch`,
      authorUid: adminUser.user.uid,
      authorName: adminUser.user.displayName,
    })
    const { agent, xsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )
    const patch = (body: Record<string, unknown>) =>
      agent.patch(`/api/galleries/${gallery.id}`).set('X-XSRF-TOKEN', xsrfToken).send(body)

    const updated = await patch({ relatedLinks: [{ label: '另一个图集', url: '/gallery/1024' }] })
    expect(updated.status).toBe(200)
    expect(updated.body.gallery.relatedLinks).toEqual([
      { label: '另一个图集', url: '/gallery/1024' },
    ])

    const rejected = await patch({ relatedLinks: [{ label: '坏链接', url: '//evil.com' }] })
    expect(rejected.status).toBe(400)
    const storedAfterRejection = await prisma.gallery.findUnique({
      where: { id: gallery.id },
      select: { relatedLinks: true },
    })
    expect(storedAfterRejection?.relatedLinks).toEqual([
      { label: '另一个图集', url: '/gallery/1024' },
    ])

    const cleared = await patch({ relatedLinks: [] })
    expect(cleared.status).toBe(200)
    expect(cleared.body.gallery.relatedLinks).toEqual([])

    const titleOnly = await patch({ title: `${GALLERY_TITLE_PREFIX} Related Links Renamed` })
    expect(titleOnly.body.gallery.relatedLinks).toEqual([])
  })
  it('按可见性聚合去重排序的画廊标签建议', async () => {
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const viewer = await createTestUser({
      role: 'user',
      email: `roi_gallery_event_date_viewer_${suffix}@example.com`,
      displayName: `RoiGalleryEventDateViewer_${suffix}`,
    })
    const publicGallery = await createTestGallery({
      title: `${GALLERY_TITLE_PREFIX} Tag Public`,
      authorUid: adminUser.user.uid,
    })
    const ownDraft = await createTestGallery({
      title: `${GALLERY_TITLE_PREFIX} Tag Own Draft`,
      status: 'draft',
      authorUid: viewer.user.uid,
    })
    const otherDraft = await createTestGallery({
      title: `${GALLERY_TITLE_PREFIX} Tag Other Draft`,
      status: 'draft',
      authorUid: adminUser.user.uid,
    })
    const deletedGallery = await createTestGallery({
      title: `${GALLERY_TITLE_PREFIX} Tag Deleted`,
      authorUid: viewer.user.uid,
    })

    await Promise.all([
      prisma.gallery.update({
        where: { id: publicGallery.id },
        data: { tags: ['公开画廊标签', '重复画廊标签'] },
      }),
      prisma.gallery.update({
        where: { id: ownDraft.id },
        data: { tags: ['本人画廊草稿标签'] },
      }),
      prisma.gallery.update({
        where: { id: otherDraft.id },
        data: { tags: ['他人画廊草稿标签'] },
      }),
      prisma.gallery.update({
        where: { id: deletedGallery.id },
        data: { tags: ['删除画廊标签'], deletedAt: new Date() },
      }),
    ])

    const anonymousResponse = await request(app).get('/api/galleries/tags')
    expect(anonymousResponse.status).toBe(200)
    expect(anonymousResponse.body.tags).toContain('公开画廊标签')
    expect(anonymousResponse.body.tags).not.toContain('本人画廊草稿标签')
    expect(anonymousResponse.body.tags).not.toContain('他人画廊草稿标签')
    expect(anonymousResponse.body.tags).not.toContain('删除画廊标签')
    expect(
      anonymousResponse.body.tags.filter((tag: string) => tag === '重复画廊标签')
    ).toHaveLength(1)

    const { agent } = await createAuthenticatedAgent(viewer.user.email, viewer.plainPassword)
    const authenticatedResponse = await agent.get('/api/galleries/tags')
    expect(authenticatedResponse.status).toBe(200)
    expect(authenticatedResponse.body.tags).toContain('本人画廊草稿标签')
    expect(authenticatedResponse.body.tags).not.toContain('他人画廊草稿标签')
    expect(authenticatedResponse.body.tags).not.toContain('删除画廊标签')
  })

  it('supports tag filtering with any/all modes, length validation, and isolated public cache', async () => {
    const uniqueTagA = `画廊筛选A_${Date.now()}`
    const uniqueTagB = `画廊筛选B_${Date.now()}`

    const [onlyA, onlyB, bothAB] = await Promise.all([
      createTestGallery({
        title: `${GALLERY_TITLE_PREFIX} Tag Only A`,
        authorUid: adminUser.user.uid,
      }),
      createTestGallery({
        title: `${GALLERY_TITLE_PREFIX} Tag Only B`,
        authorUid: adminUser.user.uid,
      }),
      createTestGallery({
        title: `${GALLERY_TITLE_PREFIX} Tag Both AB`,
        authorUid: adminUser.user.uid,
      }),
    ])

    await Promise.all([
      prisma.gallery.update({ where: { id: onlyA.id }, data: { tags: [uniqueTagA] } }),
      prisma.gallery.update({ where: { id: onlyB.id }, data: { tags: [uniqueTagB] } }),
      prisma.gallery.update({
        where: { id: bothAB.id },
        data: { tags: [uniqueTagA, uniqueTagB] },
      }),
    ])

    // 先触发无筛选公开缓存，验证后续带标签查询不会误命中全量缓存
    const unfiltered = await request(app).get('/api/galleries').query({ limit: 50 })
    expect(unfiltered.status).toBe(200)

    const anyMode = await request(app)
      .get('/api/galleries')
      .query({ tag: [uniqueTagA, uniqueTagB], tagMode: 'any', limit: 50 })
    expect(anyMode.status).toBe(200)
    const anyIds = (anyMode.body.galleries as Array<{ id: string }>).map((item) => item.id)
    expect(anyIds).toEqual(expect.arrayContaining([onlyA.id, onlyB.id, bothAB.id]))
    expect(anyIds).toHaveLength(3)

    const allMode = await request(app)
      .get('/api/galleries')
      .query({ tag: [uniqueTagA, uniqueTagB], tagMode: 'all', limit: 50 })
    expect(allMode.status).toBe(200)
    const allIds = (allMode.body.galleries as Array<{ id: string }>).map((item) => item.id)
    expect(allIds).toEqual([bothAB.id])

    const tooLong = await request(app)
      .get('/api/galleries')
      .query({ tag: ['长'.repeat(51)] })
    expect(tooLong.status).toBe(400)
  })

  it('creates, preserves, updates, clears, and validates string location on galleries', async () => {
    const { agent, xsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const asset = await createTestImageAsset(`${suffix}-location`)

    const createResponse = await agent
      .post('/api/galleries')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({
        title: `${GALLERY_TITLE_PREFIX} Location ${suffix}`,
        description: 'Gallery location test',
        location: '  上海 · 静安体育中心  ',
        assetIds: [asset.id],
      })

    expect(createResponse.status).toBe(201)
    expect(createResponse.body.gallery.location).toBe('上海 · 静安体育中心')

    const galleryId = createResponse.body.gallery.id as string

    const omittedUpdate = await agent
      .patch(`/api/galleries/${galleryId}`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ description: 'Keep existing location' })

    expect(omittedUpdate.status).toBe(200)
    expect(omittedUpdate.body.gallery.location).toBe('上海 · 静安体育中心')

    const updatedLocation = await agent
      .patch(`/api/galleries/${galleryId}`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ location: '  杭州大剧院  ' })

    expect(updatedLocation.status).toBe(200)
    expect(updatedLocation.body.gallery.location).toBe('杭州大剧院')

    const clearedLocation = await agent
      .patch(`/api/galleries/${galleryId}`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ location: '   ' })

    expect(clearedLocation.status).toBe(200)
    expect(clearedLocation.body.gallery.location).toBe('')

    const tooLongLocation = await agent
      .patch(`/api/galleries/${galleryId}`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ location: '地'.repeat(201) })

    expect(tooLongLocation.status).toBe(400)
  })
})
