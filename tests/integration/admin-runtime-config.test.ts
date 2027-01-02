import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, beforeEach, afterEach, it, expect } from 'vitest'
import request from 'supertest'
import { app } from '../../server'
import { runtimeConfigService } from '../../src/server/services/runtimeConfig.service'
import { secretsConfigService } from '../../src/server/services/secretsConfig.service'
import { createTestUser } from './setup'

function findCookieValue(setCookieHeader: string | string[] | undefined, cookieName: string) {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : []
  const targetCookie = cookies.find((cookie) => cookie?.startsWith(`${cookieName}=`))
  return targetCookie?.split(';')[0].split('=')[1]
}

async function createAdminAgent(role: 'super_admin' | 'admin' = 'super_admin') {
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const user = await createTestUser({
    role,
    email: `test_runtime_${suffix}@example.com`,
    displayName: `TestRuntime_${suffix}`,
  })
  const agent = request.agent(app)
  const loginResponse = await agent.post('/api/auth/login').send({
    email: user.user.email,
    password: user.plainPassword,
  })
  expect(loginResponse.status).toBe(200)
  const xsrfToken = findCookieValue(loginResponse.headers['set-cookie'], 'XSRF-TOKEN')
  expect(xsrfToken).toBeTruthy()
  return { agent, xsrfToken: xsrfToken! }
}

describe('Admin runtime config API（env→DB 迁移字段）', () => {
  const TEST_BASELINE = {
    qdrantUrl: 'http://127.0.0.1:6333',
    qdrantCollection: 'hsf_image_embeddings_test',
    qdrantTextCollection: 'hsf_text_embeddings_test',
    s3Enabled: false,
    s3EndpointUrl: '',
    s3PublicBucketName: '',
    s3PublicDomain: '',
    lskyBaseUrl: '',
    lskyTimeout: 30000,
  }

  const writeCredentials = {
    s3WriteAccessKeyId: 'test-write-access-key',
    s3WriteSecretAccessKey: 'test-write-secret-key',
  }
  let savedCredentials: typeof writeCredentials

  beforeEach(async () => {
    await runtimeConfigService.updateConfig(TEST_BASELINE)
    const { s3WriteAccessKeyId, s3WriteSecretAccessKey } = secretsConfigService.getSecrets()
    savedCredentials = { s3WriteAccessKeyId, s3WriteSecretAccessKey }
    await secretsConfigService.updateSecrets({
      s3WriteAccessKeyId: null,
      s3WriteSecretAccessKey: null,
    })
  })

  afterEach(async () => {
    await runtimeConfigService.updateConfig(TEST_BASELINE)
    await secretsConfigService.updateSecrets(savedCredentials)
  })

  it('PATCH logLevel 即时生效并持久化', async () => {
    const { agent, xsrfToken } = await createAdminAgent()

    const patchResponse = await agent
      .patch('/api/admin/runtime-config')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ logLevel: 'debug' })
      .expect(200)

    expect(patchResponse.body.data.logLevel).toBe('debug')
    expect(patchResponse.body.data.s3Enabled).toBe(false)

    const getResponse = await agent.get('/api/admin/runtime-config').expect(200)
    expect(getResponse.body.data.logLevel).toBe('debug')
  })

  it('拒绝越界的枚举值', async () => {
    const { agent, xsrfToken } = await createAdminAgent()

    await agent
      .patch('/api/admin/runtime-config')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({ logLevel: 'verbose' })
      .expect(400)
  })

  it('迁移字段可通过新端点读写（s3/vector/image-hosting）', async () => {
    const { agent, xsrfToken } = await createAdminAgent()
    await agent
      .patch('/api/admin/secrets-config')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send(writeCredentials)
      .expect(200)

    const patchResponse = await agent
      .patch('/api/admin/runtime-config')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({
        s3Enabled: true,
        s3EndpointUrl: 'https://s3.example.com',
        s3PublicBucketName: 'wiki-media',
        qdrantUrl: 'http://127.0.0.1:6333',
        qdrantCollection: 'img_collection',
        lskyBaseUrl: 'https://lsky.example.com',
        lskyTimeout: 15000,
      })
      .expect(200)

    expect(patchResponse.body.data).toEqual(
      expect.objectContaining({
        s3Enabled: true,
        s3EndpointUrl: 'https://s3.example.com',
        qdrantCollection: 'img_collection',
        lskyTimeout: 15000,
      })
    )

    const getResponse = await agent.get('/api/admin/runtime-config').expect(200)
    expect(getResponse.body.data.lskyBaseUrl).toBe('https://lsky.example.com')
  })

  it('拒绝启用不完整或 URL 非法的 S3 配置，不覆盖已保存参数', async () => {
    const { agent, xsrfToken } = await createAdminAgent()
    const patch = (config: object) =>
      agent
        .patch('/api/admin/runtime-config')
        .set('X-XSRF-TOKEN', xsrfToken)
        .send({ s3Enabled: true, ...config })
        .expect(400)
    const s3EndpointUrl = 'https://s3.example.com'
    const s3PublicBucketName = 'wiki-media'

    expect((await patch({})).body.error).toContain('S3 端点 URL')
    expect((await patch({ s3EndpointUrl })).body.error).toContain('公有桶名称')
    expect(
      (await patch({ s3EndpointUrl: 'ftp://s3.example.com', s3PublicBucketName })).body.error
    ).toContain('HTTP(S) URL')
    expect(
      (
        await patch({
          s3EndpointUrl,
          s3PublicBucketName,
          s3PublicDomain: 'https://cdn.example.com?token=opaque',
        })
      ).body.error
    ).toContain('公网访问 URL')
    await secretsConfigService.updateSecrets({
      s3WriteAccessKeyId: writeCredentials.s3WriteAccessKeyId,
    })
    expect((await patch({ s3EndpointUrl, s3PublicBucketName })).body.error).toContain(
      '完整的 S3 写入凭证'
    )

    const response = await agent.get('/api/admin/runtime-config').expect(200)
    expect(response.body.data).toMatchObject({
      s3Enabled: false,
      s3EndpointUrl: '',
      s3PublicBucketName: '',
    })
  })

  it('普通管理员无权发起 S3 连接测试', async () => {
    const { agent, xsrfToken } = await createAdminAgent('admin')
    await agent.post('/api/admin/s3/test').set('X-XSRF-TOKEN', xsrfToken).send({}).expect(403)
  })

  it('配置未填完整时报告分步原因，而不是尝试连接', async () => {
    const { agent, xsrfToken } = await createAdminAgent()
    const response = await agent
      .post('/api/admin/s3/test')
      .set('X-XSRF-TOKEN', xsrfToken)
      .send({})
      .expect(200)
    expect(response.body.data).toMatchObject({
      success: false,
      steps: {
        headBucket: { status: 'failed', message: expect.stringContaining('端点 URL') },
        putObject: { status: 'skipped' },
        headObject: { status: 'skipped' },
        publicRead: { status: 'skipped' },
        deleteObject: { status: 'skipped' },
      },
    })
  })

  it('使用未保存的 URL 和桶发出诊断请求并删除测试对象，不改动站点配置', async () => {
    const { agent, xsrfToken } = await createAdminAgent()
    await secretsConfigService.updateSecrets(writeCredentials)
    const requests: string[] = []
    const provider = createServer((req, res) => {
      requests.push(`${req.method} ${new URL(req.url!, 'http://localhost').pathname}`)
      req.resume()
      req.once('end', () => res.writeHead(req.method === 'DELETE' ? 204 : 200).end())
    })
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    try {
      const { port } = provider.address() as AddressInfo
      const result = await agent
        .post('/api/admin/s3/test')
        .set('X-XSRF-TOKEN', xsrfToken)
        .send({
          s3EndpointUrl: `http://127.0.0.1:${port}`,
          s3PublicBucketName: 'wiki-media',
          s3PublicBucketPrefix: 'staging',
          s3ForcePathStyle: true,
          s3DefaultAcl: '',
        })
        .expect(200)
      expect(result.body.data).toMatchObject({
        success: true,
        steps: {
          headBucket: { status: 'passed' },
          putObject: { status: 'passed' },
          headObject: { status: 'passed' },
          publicRead: { status: 'skipped' },
          deleteObject: { status: 'passed' },
        },
      })
      expect(requests).toHaveLength(4)
      expect(requests[0]).toMatch(/^HEAD \/wiki-media\/?$/)
      expect(requests[1]).toMatch(/^PUT \/wiki-media\/staging\/_diagnostics\/.+\.txt$/)
      const objectPath = requests[1].slice('PUT '.length)
      expect(requests.slice(2)).toEqual([`HEAD ${objectPath}`, `DELETE ${objectPath}`])
      expect(JSON.stringify(result.body)).not.toContain(writeCredentials.s3WriteAccessKeyId)
      expect(JSON.stringify(result.body)).not.toContain(writeCredentials.s3WriteSecretAccessKey)
      const response = await agent.get('/api/admin/runtime-config').expect(200)
      expect(response.body.data).toMatchObject({
        s3Enabled: false,
        s3EndpointUrl: '',
        s3PublicBucketName: '',
      })
    } finally {
      const closed = once(provider, 'close')
      provider.close()
      await closed
    }
  })
})
