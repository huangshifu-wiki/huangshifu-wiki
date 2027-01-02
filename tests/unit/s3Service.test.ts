import { createHash } from 'node:crypto'
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import type * as S3Sdk from '@aws-sdk/client-s3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  buildS3PublicUrl,
  deleteS3Object,
  downloadS3Object,
  getS3BaseUrl,
  isS3Configured,
  resolveS3ObjectKey,
  testS3Connection,
} from '../../src/server/s3/s3Service'
import {
  DEFAULT_RUNTIME_CONFIG,
  runtimeConfigService,
} from '../../src/server/services/runtimeConfig.service'
import {
  DEFAULT_SECRETS_CONFIG,
  secretsConfigService,
} from '../../src/server/services/secretsConfig.service'
import { uploadFileToS3 } from '../../src/server/utils/upload'

type S3Request = {
  method: string
  path: string
  hostname: string
  headers: Record<string, string>
  body?: Readable | Uint8Array
}

type S3Response = {
  response: { statusCode: number; headers: Record<string, string>; body?: Readable }
}

const { handle } = vi.hoisted(() => ({
  handle: vi.fn<(request: S3Request) => Promise<S3Response>>(),
}))

// 只替换网络传输，保留 AWS SDK 的请求构建、签名和响应解析。
vi.mock('@aws-sdk/client-s3', async (importOriginal) => {
  const sdk = await importOriginal<typeof S3Sdk>()
  return {
    ...sdk,
    S3Client: class extends sdk.S3Client {
      constructor(config: S3Sdk.S3ClientConfig) {
        super({ ...config, requestHandler: { handle, destroy() {} }, maxAttempts: 1 })
      }
    },
  }
})

function response(
  statusCode: number,
  body?: string,
  headers: Record<string, string> = {}
): S3Response {
  return {
    response: {
      statusCode,
      headers,
      body: body === undefined ? undefined : Readable.from([Buffer.from(body)]),
    },
  }
}

const config = {
  ...DEFAULT_RUNTIME_CONFIG,
  s3Enabled: true,
  s3EndpointUrl: 'https://objects.example.test',
  s3ForcePathStyle: true,
  s3PublicBucketName: 'bucket',
  s3PublicBucketRegion: 'auto',
  s3PublicBucketPrefix: 'current',
  s3PublicDomain: '',
}

const secrets = {
  ...DEFAULT_SECRETS_CONFIG,
  s3WriteAccessKeyId: 'example-write-key',
  s3WriteSecretAccessKey: 'example-write-secret',
}

beforeEach(() => {
  vi.spyOn(runtimeConfigService, 'getConfig').mockReturnValue(config)
  vi.spyOn(secretsConfigService, 'getSecrets').mockReturnValue(secrets)
  handle.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('S3 对象键和公开 URL', () => {
  it('统一 bucket、虚拟主机和带路径的 CDN 访问形式，并逐段编码完整键', () => {
    const key = 'prefix/曲目 #1?.jpg'
    expect(buildS3PublicUrl(key)).toBe(
      'https://objects.example.test/bucket/prefix/%E6%9B%B2%E7%9B%AE%20%231%3F.jpg'
    )
    vi.mocked(runtimeConfigService.getConfig).mockReturnValue({
      ...config,
      s3EndpointUrl: 'https://objects.example.test:8443/api///',
      s3ForcePathStyle: false,
    })
    expect(getS3BaseUrl()).toBe('https://bucket.objects.example.test:8443/api')
    vi.mocked(runtimeConfigService.getConfig).mockReturnValue({
      ...config,
      s3PublicDomain: 'https://cdn.example.test/images///',
    })
    expect(buildS3PublicUrl(key)).toBe(
      'https://cdn.example.test/images/prefix/%E6%9B%B2%E7%9B%AE%20%231%3F.jpg'
    )
  })

  it('从历史 URL 恢复旧前缀（含未拼斜杠），且拒绝其他站点的手工 URL', () => {
    vi.mocked(runtimeConfigService.getConfig).mockReturnValue({
      ...config,
      s3EndpointUrl: 'https://objects.example.test/gateway/',
      s3ForcePathStyle: false,
      s3PublicDomain: 'https://cdn.example.test/assets/',
    })
    expect(
      resolveS3ObjectKey(
        'image-maps/a #.jpg',
        'https://objects.example.test/gateway//bucket/oldimage-maps/a%20%23.jpg'
      )
    ).toBe('oldimage-maps/a #.jpg')
    expect(
      resolveS3ObjectKey(
        'image-maps/a.jpg',
        'https://cdn.example.test/assets//old/image-maps/a.jpg'
      )
    ).toBe('old/image-maps/a.jpg')
    expect(resolveS3ObjectKey('old/image-maps/a.jpg', 'https://retired.example.test/a.jpg')).toBe(
      'old/image-maps/a.jpg'
    )
    expect(resolveS3ObjectKey('full/a.jpg', 'https://cdn.example.test/assets/unrelated.jpg')).toBe(
      'full/a.jpg'
    )
    expect(
      resolveS3ObjectKey(undefined, 'https://cdn.example.test/assets/a%252Fb.jpg?resize=1')
    ).toBe('a%2Fb.jpg')
    expect(resolveS3ObjectKey(undefined, 'https://cdn.example.test/assets-other/a.jpg')).toBeNull()
    expect(resolveS3ObjectKey(undefined, 'https://other.example.test/bucket/a.jpg')).toBeNull()
    expect(
      resolveS3ObjectKey(undefined, 'https://cdn.example.test/assets/one/%2e%2e/a.jpg')
    ).toBeNull()
  })

  it('只读或不完整的写入凭证不能使 S3 策略就绪', () => {
    expect(isS3Configured()).toBe(true)
    vi.mocked(secretsConfigService.getSecrets).mockReturnValue({
      ...secrets,
      s3ReadAccessKeyId: 'example-read-key',
      s3ReadSecretAccessKey: 'example-read-secret',
      s3WriteSecretAccessKey: '',
    })
    expect(isS3Configured()).toBe(false)
  })
})

describe('S3 文件读写', () => {
  it('以定长流发送文件和正确的 MD5/ACL，不协商可选的 SDK checksum', async () => {
    const dir = await mkdtemp(join(tmpdir(), 's3-upload-'))
    const file = join(dir, 'cover.jpg')
    const block = Buffer.alloc(64 * 1024)
    const blocks = 32
    const size = block.length * blocks
    try {
      await writeFile(file, '')
      await truncate(file, size)
      const digest = createHash('md5')
      for (let i = 0; i < blocks; i++) digest.update(block)
      const expectedMd5 = digest.digest('base64')
      vi.mocked(runtimeConfigService.getConfig).mockReturnValue({
        ...config,
        s3PublicBucketPrefix: ' /uploads/archive/// ',
        s3DefaultAcl: 'public-read',
        s3EnableMd5Verification: true,
      })
      handle.mockImplementationOnce(async ({ method, path, headers, body }) => {
        expect(method).toBe('PUT')
        expect(path).toBe('/bucket/uploads/archive/image-maps/a.jpg')
        expect(headers['content-length']).toBe(String(size))
        expect(headers['content-type']).toBe('image/jpeg')
        expect(headers['content-md5']).toBe(expectedMd5)
        expect(headers['x-amz-acl']).toBe('public-read')
        expect(Object.keys(headers).filter((name) => name.includes('checksum'))).toEqual([])
        expect(body).toBeInstanceOf(Readable)
        if (!(body instanceof Readable)) throw new Error('需要流式请求体')
        let received = 0
        const streamDigest = createHash('md5')
        for await (const chunk of body) {
          received += chunk.length
          streamDigest.update(chunk)
        }
        expect(received).toBe(size)
        expect(streamDigest.digest('base64')).toBe(expectedMd5)
        return response(200)
      })
      await expect(uploadFileToS3(file, 'image-maps/a.jpg', 'image/jpeg')).resolves.toEqual({
        success: true,
        key: 'uploads/archive/image-maps/a.jpg',
        url: 'https://objects.example.test/bucket/uploads/archive/image-maps/a.jpg',
      })

      vi.mocked(runtimeConfigService.getConfig).mockReturnValue({ ...config, s3DefaultAcl: '' })
      handle.mockImplementationOnce(async ({ path, headers, body }) => {
        expect(path).toBe('/bucket/older/image-maps/a.jpg')
        expect(headers).not.toHaveProperty('content-md5')
        expect(headers).not.toHaveProperty('x-amz-acl')
        if (body instanceof Readable) body.resume()
        return response(200)
      })
      await expect(
        uploadFileToS3(file, 'older/image-maps/a.jpg', 'image/jpeg', { fullKey: true })
      ).resolves.toMatchObject({ success: true, key: 'older/image-maps/a.jpg' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('直接读取完整键，缺少完整读凭证时回退写凭证，且不请求可选响应校验和', async () => {
    vi.mocked(secretsConfigService.getSecrets).mockReturnValue({
      ...secrets,
      s3ReadAccessKeyId: 'example-unused-partial-key',
    })
    handle.mockImplementationOnce(async ({ method, path, headers }) => {
      expect(method).toBe('GET')
      expect(path).toBe('/bucket/old/image-maps/a.jpg')
      expect(headers.authorization).toContain('Credential=example-write-key/')
      expect(headers).not.toHaveProperty('x-amz-checksum-mode')
      return response(200, 'image', { 'content-length': '5' })
    })
    await expect(downloadS3Object('old/image-maps/a.jpg', 5)).resolves.toEqual(Buffer.from('image'))
  })

  it('流的实际大小超过限制时拒绝，不依赖响应声明的长度', async () => {
    handle.mockResolvedValueOnce(response(200, 'image', { 'content-length': '2' }))
    await expect(downloadS3Object('old/image-maps/a.jpg', 4)).rejects.toThrow('超过下载大小限制')
  })

  it('删除完整键时忽略对象不存在，不吞没权限或桶错误', async () => {
    handle.mockResolvedValueOnce(response(404))
    handle.mockResolvedValueOnce(response(404, '<Error><Code>NoSuchKey</Code></Error>'))
    handle.mockResolvedValueOnce(response(404, '<Error><Code>NoSuchBucket</Code></Error>'))
    handle.mockResolvedValueOnce(response(403, '<Error><Code>AccessDenied</Code></Error>'))
    const key = 'old/image-maps/a.jpg'
    await expect(deleteS3Object(key)).resolves.toBeUndefined()
    await expect(deleteS3Object(key)).resolves.toBeUndefined()
    await expect(deleteS3Object(key)).rejects.toMatchObject({ name: 'NoSuchBucket' })
    await expect(deleteS3Object(key)).rejects.toMatchObject({ name: 'AccessDenied' })
    expect(handle.mock.calls.map(([request]) => [request.method, request.path])).toEqual(
      Array(4).fill(['DELETE', '/bucket/old/image-maps/a.jpg'])
    )
  })
})

describe('S3 连接诊断', () => {
  it('按权限分离运行临时对象生命周期，匿名读取校验真实内容且始终早于删除', async () => {
    vi.mocked(secretsConfigService.getSecrets).mockReturnValue({
      ...secrets,
      s3ReadAccessKeyId: 'example-read-key',
      s3ReadSecretAccessKey: 'example-read-secret',
    })
    const log: string[] = []
    let key = ''
    let uploaded: Uint8Array | undefined
    handle.mockImplementation(async ({ method, path, hostname, headers, body }) => {
      expect(hostname).toBe('unsaved.example.test')
      if (method === 'PUT') {
        expect(path).toMatch(/^\/unsaved-bucket\/check\/_diagnostics\/[\da-f-]+\.txt$/)
        expect(body).toBeInstanceOf(Uint8Array)
        if (!(body instanceof Uint8Array)) throw new Error('缺少测试对象内容')
        uploaded = body
        key = path.slice('/unsaved-bucket/'.length)
        log.push('putObject')
      } else if (method === 'HEAD' && path.replace(/\/$/, '') === '/unsaved-bucket') {
        log.push('headBucket')
      } else {
        expect(path).toBe(`/unsaved-bucket/${key}`)
        log.push(method === 'HEAD' ? 'headObject' : 'deleteObject')
      }
      const expectedCredential = method === 'HEAD' && key ? 'read' : 'write'
      expect(headers.authorization).toContain(`Credential=example-${expectedCredential}-key/`)
      return response(200)
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        expect(url).toBe(`https://cdn.example.test/assets/${key}`)
        log.push('publicRead')
        return new Response(uploaded ? Buffer.from(uploaded) : undefined)
      })
    )

    const result = await testS3Connection({
      s3EndpointUrl: 'https://unsaved.example.test',
      s3PublicBucketName: 'unsaved-bucket',
      s3PublicBucketPrefix: '/check/',
      s3PublicDomain: 'https://cdn.example.test/assets/',
    })
    expect(result).toEqual({
      success: true,
      steps: {
        headBucket: { status: 'passed' },
        putObject: { status: 'passed' },
        headObject: { status: 'passed' },
        publicRead: { status: 'passed', statusCode: 200 },
        deleteObject: { status: 'passed' },
      },
    })
    expect(log).toEqual(['headBucket', 'putObject', 'headObject', 'publicRead', 'deleteObject'])
  })

  it('写入结果不确定仍清理测试对象，诊断不回显服务商错误或请求细节', async () => {
    const sensitiveDetail = 'provider echoed example-write-secret and /internal-url'
    handle.mockResolvedValueOnce(response(200))
    handle.mockRejectedValueOnce(
      Object.assign(new Error(sensitiveDetail), { $metadata: { httpStatusCode: 403 } })
    )
    handle.mockResolvedValueOnce(response(204))
    const result = await testS3Connection()
    expect(result).toMatchObject({
      success: false,
      steps: {
        headBucket: { status: 'passed' },
        putObject: { status: 'failed', statusCode: 403 },
        headObject: { status: 'skipped' },
        publicRead: { status: 'skipped' },
        deleteObject: { status: 'passed' },
      },
    })
    expect(JSON.stringify(result)).not.toContain(sensitiveDetail)
    expect(handle.mock.calls.map(([request]) => request.method)).toEqual(['HEAD', 'PUT', 'DELETE'])
    expect(handle.mock.calls[1][0].path).toBe(handle.mock.calls[2][0].path)
  })

  it('无公网域名时不发匿名请求，桶探测失败仍检查对象访问', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    handle.mockResolvedValueOnce(response(403))
    handle.mockResolvedValue(response(200))
    const result = await testS3Connection()
    expect(result).toMatchObject({
      success: false,
      steps: {
        headBucket: { status: 'failed', statusCode: 403 },
        putObject: { status: 'passed' },
        headObject: { status: 'passed' },
        publicRead: { status: 'skipped' },
        deleteObject: { status: 'passed' },
      },
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
