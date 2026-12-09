import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import request from 'supertest'
import { app } from '../../server'
import { prisma, createTestUser, cleanupTestMediaAssets } from './setup'

const UPLOAD_TEST_PREFIX = 'media-upload-integrity-'
const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
)

function pickCookie(setCookieHeader: string[] | string | undefined, cookieName: string) {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : []
  return cookies
    .find((cookie) => cookie.startsWith(`${cookieName}=`))
    ?.split(';')[0]
    .split('=')[1]
}
describe('Media upload integrity', () => {
  let ownerUid: string
  let extraUserUids: string[]
  let createdSessionIds: string[]
  let createdAssetIds: string[]
  let createdMapIds: string[]
  let agent: ReturnType<typeof request.agent>
  let xsrfToken: string

  beforeEach(async () => {
    extraUserUids = []
    createdSessionIds = []
    createdAssetIds = []
    createdMapIds = []
    const created = await createTestUser({
      email: `${UPLOAD_TEST_PREFIX}${Date.now()}@example.com`,
      displayName: 'MediaUploadTestUser',
    })
    ownerUid = created.user.uid
    agent = request.agent(app)
    const login = await agent.post('/api/auth/login').send({
      email: created.user.email,
      password: created.plainPassword,
    })
    expect(login.status).toBe(200)
    xsrfToken = pickCookie(login.headers['set-cookie'], 'XSRF-TOKEN')!
  })

  afterEach(async () => {
    await cleanupTestMediaAssets({
      ids: createdAssetIds,
      sessionIds: createdSessionIds,
      imageMapIds: createdMapIds,
    })
    await prisma.user.deleteMany({ where: { uid: { in: [ownerUid, ...extraUserUids] } } })
  })

  it('连续上传相同字节只创建一个 ImageMap 和两个逻辑 claim', async () => {
    const sessionResponse = await agent
      .post('/api/uploads/sessions')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ maxFiles: 2 })
    expect(sessionResponse.status).toBe(201)
    const sessionId = sessionResponse.body.session.id
    createdSessionIds.push(sessionId)

    expect(sessionResponse.body.session.maxFiles).toBe(2)
    const sessionGet = await agent.get(`/api/uploads/sessions/${sessionId}`)
    expect(sessionGet.status).toBe(200)
    expect(sessionGet.body.session.maxFiles).toBe(2)

    const upload = () =>
      agent
        .post(`/api/uploads/sessions/${sessionId}/files`)
        .set('X-XSRF-TOKEN', xsrfToken)
        .attach('file', ONE_PIXEL_PNG, 'same.png')
    const first = await upload()
    const second = await upload()

    expect(first.status).toBe(201)
    expect(second.status).toBe(201)
    createdAssetIds.push(first.body.asset.id, second.body.asset.id)
    createdMapIds.push(first.body.asset.imageMapId, second.body.asset.imageMapId)
    expect(first.body.asset).toMatchObject({ status: 'uploaded', md5: expect.any(String) })
    expect(second.body.asset).toMatchObject({
      imageMapId: first.body.asset.imageMapId,
      reused: true,
      md5: first.body.asset.md5,
    })

    const finalized = await agent
      .post(`/api/uploads/sessions/${sessionId}/finalize`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .send()
    expect(finalized.status).toBe(200)

    const maps = await prisma.imageMap.findMany({ where: { md5: first.body.asset.md5 } })
    const claims = await prisma.mediaAsset.findMany({ where: { sessionId, status: 'ready' } })
    expect(maps).toHaveLength(1)
    expect(claims).toHaveLength(2)
    expect(claims.every((claim) => claim.imageMapId === maps[0].id)).toBe(true)

    const secondFinalize = await agent
      .post(`/api/uploads/sessions/${sessionId}/finalize`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .send()
    expect(secondFinalize.status).toBe(200)

    const release = await agent
      .delete(`/api/uploads/assets/${claims[0].id}`)
      .set('X-XSRF-TOKEN', xsrfToken)
    expect(release.status).toBe(200)
    expect(
      await prisma.mediaAsset.count({ where: { imageMapId: maps[0].id, status: 'ready' } })
    ).toBe(1)
    expect(await prisma.imageMap.count({ where: { id: maps[0].id } })).toBe(1)
  })
  it('并发上传相同字节在 advisory lock 下只创建一个 ImageMap', async () => {
    const sessionResponse = await agent
      .post('/api/uploads/sessions')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ maxFiles: 2 })
    const sessionId = sessionResponse.body.session.id
    createdSessionIds.push(sessionId)
    const upload = () =>
      agent
        .post(`/api/uploads/sessions/${sessionId}/files`)
        .set('X-XSRF-TOKEN', xsrfToken)
        .attach('file', ONE_PIXEL_PNG, 'concurrent.png')

    const responses = await Promise.all([upload(), upload()])
    expect(responses.map((response) => response.status)).toEqual([201, 201])
    createdAssetIds.push(responses[0].body.asset.id, responses[1].body.asset.id)
    createdMapIds.push(responses[0].body.asset.imageMapId, responses[1].body.asset.imageMapId)
    const md5 = responses[0].body.asset.md5
    expect(responses[1].body.asset.md5).toBe(md5)
    expect(await prisma.imageMap.count({ where: { md5 } })).toBe(1)
    expect(
      await prisma.mediaAsset.count({
        where: { sessionId, imageMapId: responses[0].body.asset.imageMapId },
      })
    ).toBe(2)
  })

  it('其他用户通过 /api/uploads/assets/reuse 直接复用同一公开就绪资产而不重复建行', async () => {
    const sessionResponse = await agent
      .post('/api/uploads/sessions')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ maxFiles: 1 })
    const sessionId = sessionResponse.body.session.id
    createdSessionIds.push(sessionId)

    const uploaded = await agent
      .post(`/api/uploads/sessions/${sessionId}/files`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .attach('file', ONE_PIXEL_PNG, 'shared.png')
    expect(uploaded.status).toBe(201)
    createdAssetIds.push(uploaded.body.asset.id)
    createdMapIds.push(uploaded.body.asset.imageMapId)

    await agent
      .post(`/api/uploads/sessions/${sessionId}/finalize`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .send()
      .expect(200)

    const otherUser = await createTestUser({
      email: `${UPLOAD_TEST_PREFIX}other_${Date.now()}@example.com`,
      displayName: 'MediaReuseOtherUser',
    })
    extraUserUids.push(otherUser.user.uid)
    const otherAgent = request.agent(app)
    const otherLogin = await otherAgent.post('/api/auth/login').send({
      email: otherUser.user.email,
      password: otherUser.plainPassword,
    })
    const otherXsrf = pickCookie(otherLogin.headers['set-cookie'], 'XSRF-TOKEN')!

    const reused = await otherAgent
      .post('/api/uploads/assets/reuse')
      .set('X-XSRF-TOKEN', otherXsrf)
      .send({
        imageMapId: uploaded.body.asset.imageMapId,
        fileName: 'reused-by-other.png',
        mimeType: 'image/png',
        sizeBytes: ONE_PIXEL_PNG.length,
      })
      .expect(201)

    expect(reused.body.asset).toMatchObject({
      id: uploaded.body.asset.id,
      imageMapId: uploaded.body.asset.imageMapId,
      reused: true,
    })
    expect(
      await prisma.mediaAsset.count({
        where: { imageMapId: uploaded.body.asset.imageMapId, status: 'ready' },
      })
    ).toBe(1)
  })

  it('普通用户不能释放他人会话内或无会话的共享资产，且重复释放已退役资产幂等不推迟 retiredAt', async () => {
    const sessionResponse = await agent
      .post('/api/uploads/sessions')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ maxFiles: 1 })
    const sessionId = sessionResponse.body.session.id
    createdSessionIds.push(sessionId)

    const uploaded = await agent
      .post(`/api/uploads/sessions/${sessionId}/files`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .attach('file', ONE_PIXEL_PNG, 'protected.png')
      .expect(201)
    const assetId = uploaded.body.asset.id as string
    const imageMapId = uploaded.body.asset.imageMapId as string
    createdAssetIds.push(assetId)
    createdMapIds.push(imageMapId)

    const otherUser = await createTestUser({
      email: `${UPLOAD_TEST_PREFIX}intruder_${Date.now()}@example.com`,
      displayName: 'MediaReleaseIntruder',
    })
    extraUserUids.push(otherUser.user.uid)
    const otherAgent = request.agent(app)
    const otherLogin = await otherAgent.post('/api/auth/login').send({
      email: otherUser.user.email,
      password: otherUser.plainPassword,
    })
    const otherXsrf = pickCookie(otherLogin.headers['set-cookie'], 'XSRF-TOKEN')!

    // 进行中上传会话资产不可被他人删除
    await otherAgent
      .delete(`/api/uploads/assets/${assetId}`)
      .set('X-XSRF-TOKEN', otherXsrf)
      .expect(403)
    expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: assetId } })).status).toBe(
      'uploaded'
    )

    // finalize 后仍不可被他人删除
    await agent
      .post(`/api/uploads/sessions/${sessionId}/finalize`)
      .set('X-XSRF-TOKEN', xsrfToken)
      .send()
      .expect(200)
    await otherAgent
      .delete(`/api/uploads/assets/${assetId}`)
      .set('X-XSRF-TOKEN', otherXsrf)
      .expect(403)
    expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: assetId } })).status).toBe(
      'ready'
    )

    // 无 sessionId 的共享资产不允许普通用户释放，但管理员可释放
    const sharedAsset = await prisma.mediaAsset.create({
      data: {
        imageMapId,
        storageKey: 'shared-no-session.png',
        publicUrl: '/uploads/shared-no-session.png',
        fileName: 'shared-no-session.png',
        mimeType: 'image/png',
        sizeBytes: ONE_PIXEL_PNG.length,
        status: 'ready',
      },
    })
    createdAssetIds.push(sharedAsset.id)

    await otherAgent
      .delete(`/api/uploads/assets/${sharedAsset.id}`)
      .set('X-XSRF-TOKEN', otherXsrf)
      .expect(403)

    const admin = await createTestUser({
      role: 'admin',
      email: `${UPLOAD_TEST_PREFIX}admin_${Date.now()}@example.com`,
      displayName: 'MediaReleaseAdmin',
    })
    extraUserUids.push(admin.user.uid)
    const adminAgent = request.agent(app)
    const adminLogin = await adminAgent.post('/api/auth/login').send({
      email: admin.user.email,
      password: admin.plainPassword,
    })
    const adminXsrf = pickCookie(adminLogin.headers['set-cookie'], 'XSRF-TOKEN')!

    await adminAgent
      .delete(`/api/uploads/assets/${sharedAsset.id}`)
      .set('X-XSRF-TOKEN', adminXsrf)
      .expect(200)

    // 会话拥有者本人释放后进入 retiredAt，重复释放不应推迟 retiredAt
    await agent.delete(`/api/uploads/assets/${assetId}`).set('X-XSRF-TOKEN', xsrfToken).expect(200)
    const firstRetiredAt = (await prisma.imageMap.findUniqueOrThrow({ where: { id: imageMapId } }))
      .retiredAt
    expect(firstRetiredAt).toBeInstanceOf(Date)

    await new Promise((resolve) => setTimeout(resolve, 25))
    await agent.delete(`/api/uploads/assets/${assetId}`).set('X-XSRF-TOKEN', xsrfToken).expect(200)
    const secondRetiredAt = (await prisma.imageMap.findUniqueOrThrow({ where: { id: imageMapId } }))
      .retiredAt
    expect(secondRetiredAt?.getTime()).toBe(firstRetiredAt?.getTime())
  })
})
