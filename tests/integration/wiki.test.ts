import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import request from 'supertest'
import { app } from '../../server'
import {
  prisma,
  createTestToken,
  createTestUser,
  createTestWikiPage,
  ensureTestWikiCategory,
  nextTestNumericSlug,
} from './setup'

const WIKI_TITLE_PREFIX = 'ROI Wiki'
const WIKI_SLUG_PREFIX = 'roi-wiki-'

async function cleanupWikiTestData() {
  await prisma.wikiImageEmbedding.deleteMany({
    where: { wikiPageSlug: { startsWith: WIKI_SLUG_PREFIX } },
  })
  await prisma.textEmbeddingChunk.deleteMany({
    where: {
      sourceType: 'wiki',
      sourceId: { startsWith: WIKI_SLUG_PREFIX },
    },
  })
  await prisma.notification.deleteMany({
    where: {
      OR: [
        { payload: { path: ['title'], string_starts_with: WIKI_TITLE_PREFIX } },
        { payload: { path: ['targetType'], equals: 'wiki' } },
      ],
    },
  })
  await prisma.moderationLog.deleteMany({
    where: {
      targetType: 'wiki',
      OR: [{ targetId: { startsWith: WIKI_SLUG_PREFIX } }, { note: { contains: 'ROI' } }],
    },
  })
  await prisma.wikiPage.deleteMany({
    where: {
      OR: [
        { slug: { startsWith: WIKI_SLUG_PREFIX } },
        { title: { startsWith: WIKI_TITLE_PREFIX } },
      ],
    },
  })
  await prisma.wikiCategory.deleteMany({
    where: { id: { startsWith: 'roi-wiki-category-' } },
  })
  await prisma.user.deleteMany({
    where: { email: { startsWith: 'roi_wiki_' } },
  })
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

async function createAuthenticatedAgent(email: string, password: string) {
  const agent = request.agent(app)
  const loginResponse = await agent.post('/api/auth/login').send({ email, password })
  expect(loginResponse.status).toBe(200)
  const xsrfToken = pickCookie(loginResponse.headers['set-cookie'], 'XSRF-TOKEN')
  expect(xsrfToken).toBeTruthy()
  return { agent, xsrfToken: xsrfToken! }
}

describe('Wiki API', () => {
  let normalUser: Awaited<ReturnType<typeof createTestUser>>
  let adminUser: Awaited<ReturnType<typeof createTestUser>>
  let userToken: string

  beforeEach(async () => {
    await cleanupWikiTestData()
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    normalUser = await createTestUser({
      role: 'user',
      email: `roi_wiki_user_${suffix}@example.com`,
      displayName: `RoiWikiUser_${suffix}`,
    })
    adminUser = await createTestUser({
      role: 'admin',
      email: `roi_wiki_admin_${suffix}@example.com`,
      displayName: `RoiWikiAdmin_${suffix}`,
    })
    userToken = await createTestToken(normalUser.user.uid, normalUser.user.role)
    await ensureTestWikiCategory('general', 'General')
  })

  afterEach(async () => {
    await cleanupWikiTestData()
  })

  it('returns standard pagination metadata for the mini-app Wiki list', async () => {
    const category = 'roi-wiki-category-pagination'
    await ensureTestWikiCategory(category)
    const pages = [0, 1, 2].map((index) => ({
      slug: `${WIKI_SLUG_PREFIX}pagination-${index}`,
      title: `${WIKI_TITLE_PREFIX} Pagination ${index}`,
      titleKey: `${WIKI_TITLE_PREFIX} Pagination ${index}`.toLowerCase(),
      category,
      content: '# Test Content',
      tags: ['test'],
      status: 'published' as const,
      lastEditorUid: normalUser.user.uid,
      updatedAt: new Date(`2025-03-01T00:00:0${3 - index}.000Z`),
    }))
    await prisma.wikiPage.createMany({ data: pages })

    const firstPage = await request(app).get('/api/mp/wiki').query({ category, page: 1, limit: 2 })
    expect(firstPage.status).toBe(200)
    expect(firstPage.body.items.map((page: { slug: string }) => page.slug)).toEqual([
      pages[0].slug,
      pages[1].slug,
    ])
    expect(firstPage.body).toMatchObject({
      total: 3,
      page: 1,
      limit: 2,
      totalPages: 2,
      hasMore: true,
    })

    const lastPage = await request(app).get('/api/mp/wiki').query({ category, page: 2, limit: 2 })
    expect(lastPage.body.items.map((page: { slug: string }) => page.slug)).toEqual([pages[2].slug])
    expect(lastPage.body).toMatchObject({
      total: 3,
      page: 2,
      limit: 2,
      totalPages: 2,
      hasMore: false,
    })

    const emptyPage = await request(app)
      .get('/api/mp/wiki')
      .query({ category: 'roi-wiki-pagination-empty', page: 1, limit: 2 })
    expect(emptyPage.body.items).toEqual([])
    expect(emptyPage.body).toMatchObject({
      total: 0,
      page: 1,
      limit: 2,
      totalPages: 1,
      hasMore: false,
    })

    const beyondLastPage = await request(app)
      .get('/api/mp/wiki')
      .query({ category, page: 9, limit: 2 })
    expect(beyondLastPage.body.items).toEqual([])
    expect(beyondLastPage.body).toMatchObject({
      total: 3,
      page: 9,
      limit: 2,
      totalPages: 2,
      hasMore: false,
    })
  })
  it('lists only published pages to visitors', async () => {
    const publishedPage = await createTestWikiPage({
      slug: `${WIKI_SLUG_PREFIX}published`,
      title: `${WIKI_TITLE_PREFIX} Published`,
      status: 'published',
      authorUid: normalUser.user.uid,
    })
    const draftPage = await createTestWikiPage({
      slug: `${WIKI_SLUG_PREFIX}draft`,
      title: `${WIKI_TITLE_PREFIX} Draft`,
      status: 'draft',
      authorUid: normalUser.user.uid,
    })

    const publicResponse = await request(app)
      .get('/api/wiki')
      .query({ category: 'general', limit: 50 })
    expect(publicResponse.status).toBe(200)
    const publicSlugs = publicResponse.body.pages.map((page: { slug: string }) => page.slug)
    expect(publicSlugs).toContain(publishedPage.slug)
    expect(publicSlugs).not.toContain(draftPage.slug)

    const visitorDetailResponse = await request(app).get(`/api/wiki/${draftPage.slug}`)
    expect(visitorDetailResponse.status).toBe(404)
  })

  it.each([
    ['匿名', null, false],
    ['普通读者', 'user', false],
    ['最近编辑者', 'editor', true],
    ['管理员', 'admin', true],
  ] as const)('历史列表与版本预览返回%s的回滚权限', async (_label, role, allowed) => {
    const editor = role === 'editor' || role === 'admin' ? normalUser.user : adminUser.user
    const page = await createTestWikiPage({
      slug: await nextTestNumericSlug(),
      title: `${WIKI_TITLE_PREFIX} Rollback Permission`,
      authorUid: editor.uid,
    })
    const revision = await prisma.wikiRevision.create({
      data: {
        pageSlug: page.slug,
        title: page.title,
        content: page.content,
        editorUid: editor.uid,
        editorName: editor.displayName,
      },
    })
    const account = role === 'admin' ? adminUser : normalUser
    const client = role
      ? (await createAuthenticatedAgent(account.user.email, account.plainPassword)).agent
      : request(app)
    const base = `/api/wiki/${page.slug}`
    for (const path of ['/history', `/revisions/${revision.id}`]) {
      const response = await client.get(base + path)
      expect(response.status).toBe(200)
      expect(response.body.canRollback).toBe(allowed)
    }
  })

  it('creates pages with review-aware defaults and rejects anonymous writes', async () => {
    const { agent: userAgent, xsrfToken: userXsrfToken } = await createAuthenticatedAgent(
      normalUser.user.email,
      normalUser.plainPassword
    )
    const { agent: adminAgent, xsrfToken: adminXsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )

    const userResponse = await userAgent
      .post('/api/wiki')
      .set('X-XSRF-TOKEN', userXsrfToken)
      .send({
        slug: `${WIKI_SLUG_PREFIX}client-user`,
        title: `${WIKI_TITLE_PREFIX} Created By User`,
        category: 'general',
        content: 'User content',
      })
    const adminResponse = await adminAgent
      .post('/api/wiki')
      .set('X-XSRF-TOKEN', adminXsrfToken)
      .send({
        slug: `${WIKI_SLUG_PREFIX}client-admin`,
        title: `${WIKI_TITLE_PREFIX} Created By Admin`,
        category: 'general',
        content: 'Admin content',
      })
    const anonymousResponse = await request(app)
      .post('/api/wiki')
      .send({
        title: `${WIKI_TITLE_PREFIX} Anonymous`,
        category: 'general',
        content: 'Anonymous content',
      })

    expect(userResponse.status).toBe(201)
    expect(userResponse.body.page.status).toBe('draft')
    expect(userResponse.body.page.slug).toMatch(/^[1-9]\d*$/)
    expect(adminResponse.status).toBe(201)
    expect(adminResponse.body.page.status).toBe('published')
    expect(anonymousResponse.status).toBe(401)
  })

  it('enforces update ownership while allowing admins to edit any page', async () => {
    const otherUser = await createTestUser({
      email: `roi_wiki_other_${Date.now()}@example.com`,
      displayName: `RoiWikiOther_${Date.now()}`,
    })
    const page = await createTestWikiPage({
      slug: `${WIKI_SLUG_PREFIX}update-owned`,
      title: `${WIKI_TITLE_PREFIX} Update Owned`,
      status: 'published',
      authorUid: otherUser.user.uid,
    })
    const { agent: userAgent, xsrfToken: userXsrfToken } = await createAuthenticatedAgent(
      normalUser.user.email,
      normalUser.plainPassword
    )
    const { agent: adminAgent, xsrfToken: adminXsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )

    const forbiddenResponse = await userAgent
      .put(`/api/wiki/${page.slug}`)
      .set('X-XSRF-TOKEN', userXsrfToken)
      .send({
        title: `${WIKI_TITLE_PREFIX} Hijacked`,
        category: 'general',
        content: 'Nope',
      })
    expect(forbiddenResponse.status).toBe(403)

    const adminResponse = await adminAgent
      .put(`/api/wiki/${page.slug}`)
      .set('X-XSRF-TOKEN', adminXsrfToken)
      .send({
        title: `${WIKI_TITLE_PREFIX} Admin Updated`,
        category: 'general',
        content: 'Admin updated content',
      })
    expect(adminResponse.status).toBe(200)
    expect(adminResponse.body.page.title).toBe(`${WIKI_TITLE_PREFIX} Admin Updated`)
    await expect(prisma.wikiPage.findUnique({ where: { slug: page.slug } })).resolves.toMatchObject(
      {
        title: `${WIKI_TITLE_PREFIX} Admin Updated`,
      }
    )
  })

  it('moves user edits of published pages back to review', async () => {
    const { agent, xsrfToken } = await createAuthenticatedAgent(
      normalUser.user.email,
      normalUser.plainPassword
    )
    const page = await createTestWikiPage({
      slug: `${WIKI_SLUG_PREFIX}review-status`,
      title: `${WIKI_TITLE_PREFIX} Review Status`,
      status: 'published',
      authorUid: normalUser.user.uid,
    })

    const pendingResponse = await agent
      .put(`/api/wiki/${page.slug}`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({
        title: `${WIKI_TITLE_PREFIX} Review Pending`,
        category: 'general',
        content: 'Needs review',
      })
    expect(pendingResponse.status).toBe(200)
    expect(pendingResponse.body.page.status).toBe('pending')

    const explicitDraftResponse = await agent
      .put(`/api/wiki/${page.slug}`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({
        title: `${WIKI_TITLE_PREFIX} Explicit Draft Still Pending`,
        category: 'general',
        content: 'Published pages still need review after user edits',
        status: 'draft',
      })
    expect(explicitDraftResponse.status).toBe(200)
    expect(explicitDraftResponse.body.page.status).toBe('pending')
  })

  it('prevents non-admin deletion and requires admins to provide a reason', async () => {
    const page = await createTestWikiPage({
      slug: `${WIKI_SLUG_PREFIX}delete`,
      title: `${WIKI_TITLE_PREFIX} Delete`,
      status: 'published',
      authorUid: normalUser.user.uid,
    })
    const { agent: userAgent, xsrfToken: userXsrfToken } = await createAuthenticatedAgent(
      normalUser.user.email,
      normalUser.plainPassword
    )
    const { agent: adminAgent, xsrfToken: adminXsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )

    const userResponse = await userAgent
      .delete(`/api/wiki/${page.slug}`)
      .set('X-XSRF-TOKEN', userXsrfToken)
      .send({ reason: 'ROI self delete' })
    expect(userResponse.status).toBe(403)

    const missingReasonResponse = await adminAgent
      .delete(`/api/wiki/${page.slug}`)
      .set('X-XSRF-TOKEN', adminXsrfToken)
      .send({})
    expect(missingReasonResponse.status).toBe(400)

    const deleteResponse = await adminAgent
      .delete(`/api/wiki/${page.slug}`)
      .set('X-XSRF-TOKEN', adminXsrfToken)
      .send({ reason: 'ROI duplicate content' })
    expect(deleteResponse.status).toBe(200)
    const deletedPage = await prisma.wikiPage.findUnique({ where: { slug: page.slug } })
    expect(deletedPage?.deletedAt).toBeInstanceOf(Date)
    expect(deletedPage?.deletedBy).toBe(adminUser.user.uid)

    const notification = await prisma.notification.findFirst({
      where: { userUid: normalUser.user.uid, type: 'review_result' },
      orderBy: { createdAt: 'desc' },
    })
    expect(notification).not.toBeNull()
    expect(notification!.payload).toMatchObject({
      action: 'deleted',
      targetType: 'wiki',
      targetId: page.slug,
      note: 'ROI duplicate content',
    })
  })

  it('rejects invalid create payloads without creating a page', async () => {
    const { agent, xsrfToken } = await createAuthenticatedAgent(
      normalUser.user.email,
      normalUser.plainPassword
    )
    const response = await agent
      .post('/api/wiki')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({
        title: `${WIKI_TITLE_PREFIX} Invalid`,
        category: 'general',
      })

    expect(response.status).toBe(400)
    await expect(
      prisma.wikiPage.count({ where: { title: `${WIKI_TITLE_PREFIX} Invalid` } })
    ).resolves.toBe(0)
  })

  it('returns 404 for missing numeric details and rejects non-numeric public slugs', async () => {
    const missingResponse = await request(app).get(`/api/wiki/${nextTestNumericSlug()}`)
    const legacySlugResponse = await request(app).get(`/api/wiki/${WIKI_SLUG_PREFIX}legacy`)

    expect(missingResponse.status).toBe(404)
    expect(legacySlugResponse.status).toBe(404)
  })
  it('按可见性聚合去重排序的Wiki标签建议', async () => {
    const publicPage = await createTestWikiPage({
      slug: `${WIKI_SLUG_PREFIX}tag-public`,
      title: `${WIKI_TITLE_PREFIX} Tag Public`,
      authorUid: normalUser.user.uid,
    })
    const ownDraft = await createTestWikiPage({
      slug: `${WIKI_SLUG_PREFIX}tag-own-draft`,
      title: `${WIKI_TITLE_PREFIX} Tag Own Draft`,
      status: 'draft',
      authorUid: normalUser.user.uid,
    })
    const otherDraft = await createTestWikiPage({
      slug: `${WIKI_SLUG_PREFIX}tag-other-draft`,
      title: `${WIKI_TITLE_PREFIX} Tag Other Draft`,
      status: 'draft',
      authorUid: adminUser.user.uid,
    })
    const deletedPage = await createTestWikiPage({
      slug: `${WIKI_SLUG_PREFIX}tag-deleted`,
      title: `${WIKI_TITLE_PREFIX} Tag Deleted`,
      authorUid: normalUser.user.uid,
    })

    await Promise.all([
      prisma.wikiPage.update({
        where: { id: publicPage.id },
        data: { tags: ['公开Wiki标签', '重复Wiki标签'] },
      }),
      prisma.wikiPage.update({
        where: { id: ownDraft.id },
        data: { tags: ['本人Wiki草稿标签'] },
      }),
      prisma.wikiPage.update({
        where: { id: otherDraft.id },
        data: { tags: ['他人Wiki草稿标签'] },
      }),
      prisma.wikiPage.update({
        where: { id: deletedPage.id },
        data: { tags: ['删除Wiki标签'], deletedAt: new Date() },
      }),
    ])

    const anonymousResponse = await request(app).get('/api/wiki/tags')
    expect(anonymousResponse.status).toBe(200)
    expect(anonymousResponse.body.tags).toContain('公开Wiki标签')
    expect(anonymousResponse.body.tags).not.toContain('本人Wiki草稿标签')
    expect(anonymousResponse.body.tags).not.toContain('他人Wiki草稿标签')
    expect(anonymousResponse.body.tags).not.toContain('删除Wiki标签')
    expect(
      anonymousResponse.body.tags.filter((tag: string) => tag === '重复Wiki标签')
    ).toHaveLength(1)

    const { agent } = await createAuthenticatedAgent(
      normalUser.user.email,
      normalUser.plainPassword
    )
    const authenticatedResponse = await agent.get('/api/wiki/tags')
    expect(authenticatedResponse.status).toBe(200)
    expect(authenticatedResponse.body.tags).toContain('本人Wiki草稿标签')
    expect(authenticatedResponse.body.tags).not.toContain('他人Wiki草稿标签')
    expect(authenticatedResponse.body.tags).not.toContain('删除Wiki标签')
  })

  it('允许 Wiki 创建与更新时将可选事件日期提交为 null 或清空', async () => {
    const { agent, xsrfToken } = await createAuthenticatedAgent(
      adminUser.user.email,
      adminUser.plainPassword
    )

    const createResponse = await agent
      .post('/api/wiki')
      .set('x-xsrf-token', xsrfToken)
      .send({
        title: `${WIKI_TITLE_PREFIX} Empty EventDate`,
        category: 'general',
        content: '# 内容',
        tags: [],
        eventDate: null,
        locationCode: null,
        locationDetail: null,
        status: 'pending',
      })

    expect(createResponse.status).toBe(201)
    expect(createResponse.body.page.eventDate).toBeNull()

    const slug = createResponse.body.page.slug as string

    const setDateResponse = await agent
      .put(`/api/wiki/${slug}`)
      .set('x-xsrf-token', xsrfToken)
      .send({
        title: `${WIKI_TITLE_PREFIX} Empty EventDate`,
        category: 'general',
        content: '# 更新内容',
        tags: [],
        eventDate: '2025-05-01',
        locationCode: null,
        locationDetail: null,
        status: 'pending',
      })

    expect(setDateResponse.status).toBe(200)
    expect(setDateResponse.body.page.eventDate).toBe('2025-05-01')

    // PUT 省略 eventDate 时保留原值，不被误清空
    const omittedDateResponse = await agent
      .put(`/api/wiki/${slug}`)
      .set('x-xsrf-token', xsrfToken)
      .send({
        title: `${WIKI_TITLE_PREFIX} Empty EventDate`,
        category: 'general',
        content: '# 省略事件日期时保留原值',
        tags: [],
        status: 'pending',
      })

    expect(omittedDateResponse.status).toBe(200)
    expect(omittedDateResponse.body.page.eventDate).toBe('2025-05-01')

    // 显式传 null 或空白串则清空
    const clearDateResponse = await agent
      .put(`/api/wiki/${slug}`)
      .set('x-xsrf-token', xsrfToken)
      .send({
        title: `${WIKI_TITLE_PREFIX} Empty EventDate`,
        category: 'general',
        content: '# 清空事件日期',
        tags: [],
        eventDate: null,
        locationCode: null,
        locationDetail: null,
        status: 'pending',
      })

    expect(clearDateResponse.status).toBe(200)
    expect(clearDateResponse.body.page.eventDate).toBeNull()
  })
})
