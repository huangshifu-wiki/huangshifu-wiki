import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { expect, it } from 'vitest'
import { app } from '../../server'
import { createTestUser, createTestWikiPage, prisma } from './setup'

it('三个 Wiki 链接写入入口均提交页面内容并记录登录管理员的真实修订', async () => {
  const id = randomUUID()
  const slug = `wiki-link-write-${id}`
  const { user, plainPassword } = await createTestUser({
    role: 'admin',
    email: `wiki-link-${id}@example.com`,
    displayName: `Wiki链接管理员${id.slice(0, 8)}`,
  })
  const local = `/uploads/wiki-test/${id}.webp`
  const external = `https://wiki-media.example.test/${id}.webp`
  const original = `https://old-wiki-media.example.test/${id}.webp`
  const image = (url: string) => `![测试图片](${url})`

  try {
    await createTestWikiPage({ slug, content: image(original), authorUid: user.uid })
    await prisma.imageMap.create({
      data: { id, md5: id.replaceAll('-', ''), localUrl: local, externalUrl: external },
    })

    const agent = request.agent(app)
    const login = await agent
      .post('/api/auth/login')
      .send({ email: user.email, password: plainPassword })
    expect(login.status).toBe(200)
    const cookieHeader: string | string[] | undefined = login.headers['set-cookie']
    const cookies = Array.isArray(cookieHeader) ? cookieHeader : [cookieHeader]
    const xsrf = cookies
      .find((cookie) => cookie?.startsWith('XSRF-TOKEN='))
      ?.split(';')[0]
      ?.slice('XSRF-TOKEN='.length)
    expect(xsrf).toBeTruthy()

    const operations = [
      { path: 'update', body: { mappings: [{ oldUrl: original, newUrl: local }] }, url: local },
      { path: 'sync-with-imagemap', body: { targetStorage: 'external' }, url: external },
      { path: 'switch-storage', body: { fromStorage: 'external', toStorage: 'local' }, url: local },
    ]
    const revisionIds = new Set<string>()
    for (const operation of operations) {
      const response = await agent
        .post(`/api/admin/wiki-links/${operation.path}`)
        .set('X-XSRF-TOKEN', xsrf!)
        .send({ ...operation.body, dryRun: false })
      expect(response.status).toBe(200)
      const batch = operation.path === 'sync-with-imagemap' ? response.body.result : response.body
      expect(batch.results).toContainEqual(expect.objectContaining({ slug, success: true }))

      const currentPage = await prisma.wikiPage.findUniqueOrThrow({ where: { slug } })
      expect(currentPage.content).toBe(image(operation.url))
      const revisions = await prisma.wikiRevision.findMany({ where: { pageSlug: slug } })
      const revision = revisions.find((row) => !revisionIds.has(row.id))
      expect(revision).toMatchObject({
        content: image(operation.url),
        editorUid: user.uid,
        editorName: user.displayName,
      })
      revisionIds.add(revision!.id)
    }
  } finally {
    await prisma.wikiPage.deleteMany({ where: { slug } })
    await prisma.imageMap.deleteMany({ where: { id } })
    await prisma.user.deleteMany({ where: { uid: user.uid } })
  }
})
