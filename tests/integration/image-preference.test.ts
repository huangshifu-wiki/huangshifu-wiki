import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../../server'
import { runtimeConfigService } from '../../src/server/services/runtimeConfig.service'
import { secretsConfigService } from '../../src/server/services/secretsConfig.service'
import { enhancedCache } from '../../src/server/utils/cache'
import { createTestGallery, createTestToken, createTestUser, prisma } from './setup'

const preferencePath = '/api/config/image-preference'
const preferenceKey = 'image_preference'
const csrfToken = 'image-preference-test-csrf'

interface TestCredentials {
  uid: string
  token: string
}

async function createCredentials(role: 'admin' | 'user'): Promise<TestCredentials> {
  const { user } = await createTestUser({ role, email: `${randomUUID()}@example.com` })
  return { uid: user.uid, token: await createTestToken(user.uid, role) }
}

describe('对象存储配置 API', () => {
  let admin: TestCredentials
  let user: TestCredentials

  beforeAll(async () => {
    admin = await createCredentials('admin')
    user = await createCredentials('user')
  })

  afterAll(async () => {
    const uids = [admin?.uid, user?.uid].filter((uid) => uid !== undefined)
    await prisma.user.deleteMany({ where: { uid: { in: uids } } })
  })

  async function resetPreference() {
    await prisma.siteConfig.deleteMany({ where: { key: preferenceKey } })
    enhancedCache.clear()
  }

  beforeEach(resetPreference)
  afterEach(resetPreference)

  function patchPreference(body: object, token = admin.token) {
    return request(app)
      .patch(preferencePath)
      .set('Authorization', `Bearer ${token}`)
      .set('Cookie', `XSRF-TOKEN=${csrfToken}`)
      .set('X-XSRF-TOKEN', csrfToken)
      .send(body)
  }

  it('访客可读偏好，但只有管理员能读 S3 配置或更改偏好', async () => {
    const configPath = '/api/s3/config'
    await request(app).get(configPath).expect(401)
    await request(app).get(configPath).set('Authorization', `Bearer ${user.token}`).expect(403)
    await request(app).patch(preferencePath).send({ fallback: false }).expect(401)
    await patchPreference({ fallback: false }, user.token).expect(403)
    await request(app).get(preferencePath).expect(200, { strategy: 'local', fallback: true })
    await request(app)
      .get(configPath)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect('Cache-Control', 'no-store')
      .expect(200)
  })

  it('移除所有预签名路由及配置别名', async () => {
    for (const path of [
      '/api/config/s3/config',
      '/api/config/s3/presign-upload?filename=photo.jpg',
      '/api/config/s3/presign-download/photo.jpg',
      '/api/config/s3/presign-delete/photo.jpg',
      '/api/s3/presign-upload?filename=photo.jpg',
      '/api/s3/presign-download/photo.jpg',
      '/api/s3/presign-delete/photo.jpg',
    ]) {
      await request(app).get(path).set('Authorization', `Bearer ${admin.token}`).expect(404)
    }
  })

  it('合并并发的部分设置，更改后立即返回完整偏好', async () => {
    await request(app).get(preferencePath).expect(200, { strategy: 'local', fallback: true })
    await Promise.all([
      patchPreference({ strategy: 'external', autoSync: false }).expect(200),
      patchPreference({ fallback: false }).expect(200),
    ])
    const expected = { strategy: 'external', fallback: false }
    await request(app).get(preferencePath).expect(200, expected)
    const persisted = await prisma.siteConfig.findUnique({ where: { key: preferenceKey } })
    expect(persisted?.value).toEqual(expected)
  })

  it('切换策略后不再返回图集列表中已缓存的旧图片地址', async () => {
    const gallery = await createTestGallery({ authorUid: admin.uid })
    const tag = `cache-${randomUUID().slice(0, 8)}`
    const oldUrl = 'https://images.example.test/old.jpg'
    const newUrl = 'https://images.example.test/new.jpg'
    try {
      await prisma.gallery.update({ where: { id: gallery.id }, data: { tags: [tag] } })
      const image = await prisma.galleryImage.create({
        data: { galleryId: gallery.id, name: 'photo.jpg', url: oldUrl },
      })
      const readOriginalUrl = async () => {
        const response = await request(app).get('/api/galleries').query({ tag }).expect(200)
        return response.body.galleries[0]?.images[0]?.originalUrl
      }
      expect(await readOriginalUrl()).toBe(oldUrl)

      await prisma.galleryImage.update({ where: { id: image.id }, data: { url: newUrl } })
      expect(await readOriginalUrl()).toBe(oldUrl)

      await patchPreference({ strategy: 'external', autoSync: false }).expect(200)
      expect(await readOriginalUrl()).toBe(newUrl)
    } finally {
      await prisma.gallery.delete({ where: { id: gallery.id } })
    }
  })

  it('仅将可核实且无签名的 S3 端点地址切换到当前公开域名', async () => {
    const previous = runtimeConfigService.getConfig()
    const endpoint = 'https://objects.example.test'
    const cdn = 'https://cdn.example.test/media'
    const key = `image-maps/${randomUUID()}.jpg`
    const staged = `${endpoint}/images/${key}`
    const fixtures = [
      { url: staged, expected: `${cdn}/${key}` },
      { url: `${staged}?X-Amz-Signature=example`, expected: `${staged}?X-Amz-Signature=example` },
      { url: `https://old.example.test/${key}`, expected: `https://old.example.test/${key}` },
    ].map((fixture) => ({ ...fixture, id: randomUUID() }))
    try {
      await runtimeConfigService.updateConfig({
        s3Enabled: false,
        s3EndpointUrl: endpoint,
        s3PublicBucketName: 'images',
        s3ForcePathStyle: true,
        s3PublicDomain: cdn,
      })
      await prisma.imageMap.createMany({
        data: fixtures.map(({ id, url }) => ({
          id,
          md5: id.replaceAll('-', ''),
          localUrl: `/uploads/${id}.jpg`,
          s3Url: url,
          s3Key: key,
        })),
      })
      for (const { id, expected } of fixtures) {
        const response = await request(app).get(`/api/image-maps/${id}`).expect(200)
        expect(response.body.item.s3Url).toBe(expected)
      }
    } finally {
      await prisma.imageMap.deleteMany({ where: { id: { in: fixtures.map(({ id }) => id) } } })
      await runtimeConfigService.updateConfig(previous)
    }
  })

  it('为旧的不完整偏好补齐默认值，同时保留已经保存的字段', async () => {
    await prisma.siteConfig.create({ data: { key: preferenceKey, value: { fallback: false } } })
    await request(app).get(preferencePath).expect(200, { strategy: 'local', fallback: false })
  })

  it('拒绝非法枚举、非布尔字段和未知配置且不覆盖现有偏好', async () => {
    await patchPreference({ fallback: false }).expect(200)
    for (const body of [
      { strategy: 'remote' },
      { fallback: 'false' },
      { autoSync: 0 },
      { endpoint: 'https://internal.example.test' },
    ]) {
      await patchPreference(body).expect(400)
    }
    await request(app).get(preferencePath).expect(200, { strategy: 'local', fallback: false })
  })

  it('只在切换到 S3 时校验完整配置，也允许关闭 S3 后更改 fallback', async () => {
    const runtimeBefore = runtimeConfigService.getConfig()
    const { s3WriteAccessKeyId, s3WriteSecretAccessKey } = secretsConfigService.getSecrets()
    const where = { key: 'secrets_config' }
    const secretRow = await prisma.siteConfig.findUnique({ where })
    vi.stubEnv(
      'SECRETS_ENCRYPTION_KEY',
      process.env.SECRETS_ENCRYPTION_KEY || Buffer.alloc(32, 7).toString('base64')
    )
    try {
      await runtimeConfigService.updateConfig({ s3Enabled: false })
      await patchPreference({ strategy: 's3', fallback: false, autoSync: false }).expect(400)
      await request(app).get(preferencePath).expect(200, { strategy: 'local', fallback: true })

      await secretsConfigService.updateSecrets({
        s3WriteAccessKeyId: 'integration-access-id',
        s3WriteSecretAccessKey: 'integration-access-secret',
      })
      const s3EndpointUrl = 'https://internal-s3.example.test'
      await runtimeConfigService.updateConfig({
        s3Enabled: true,
        s3PublicBucketName: 'images-integration',
        s3EndpointUrl,
      })
      const details = await request(app)
        .get('/api/s3/config')
        .set('Authorization', `Bearer ${admin.token}`)
        .expect(200)
      expect(details.body.endpoint).toBe(s3EndpointUrl)

      await patchPreference({ strategy: 's3', autoSync: false }).expect(200, {
        success: true,
        preference: { strategy: 's3', fallback: true },
        syncTask: null,
      })
      await runtimeConfigService.updateConfig({ s3Enabled: false })
      await patchPreference({ fallback: false }).expect(200, {
        success: true,
        preference: { strategy: 's3', fallback: false },
        syncTask: null,
      })
      await request(app).get(preferencePath).expect(200, { strategy: 's3', fallback: false })
    } finally {
      try {
        await runtimeConfigService.updateConfig({ s3Enabled: false })
        await secretsConfigService.updateSecrets({ s3WriteAccessKeyId, s3WriteSecretAccessKey })
        if (!secretRow) await prisma.siteConfig.deleteMany({ where })
        await runtimeConfigService.updateConfig(runtimeBefore)
      } finally {
        vi.unstubAllEnvs()
      }
    }
  })
})
