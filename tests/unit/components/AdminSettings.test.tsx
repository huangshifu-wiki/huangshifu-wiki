// @vitest-environment jsdom
import { EventEmitter, once } from 'node:events'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ToastProvider } from '../../../src/components/Toast'
import { DialogProvider } from '../../../src/components/Dialog'
import AdminSettings from '../../../src/pages/Admin/AdminSettings'
import { apiGet, apiPatch, apiPost, apiRequest } from '../../../src/lib/apiClient'
import { DEFAULT_RATE_LIMIT_CONFIG } from '../../../src/lib/rateLimitConfig'
import type {
  EmailVerificationAdminConfig,
  RuntimeAdminConfig,
  SecretsAdminConfig,
} from '../../../src/types/api'

vi.mock('../../../src/lib/apiClient', () => ({
  apiGet: vi.fn(),
  apiPatch: vi.fn(),
  apiPost: vi.fn(),
  apiRequest: vi.fn(),
  clearApiCache: vi.fn(),
  generateApiCacheKey: vi.fn(() => 'cache-key'),
}))

const mockedApiGet = vi.mocked(apiGet)
const mockedApiPatch = vi.mocked(apiPatch)
const mockedApiRequest = vi.mocked(apiRequest)

const emailConfig: EmailVerificationAdminConfig = {
  enabled: false,
  publicBaseUrl: '',
  tokenTtlMinutes: 30,
  smtpHost: '',
  smtpPort: 587,
  smtpSecure: false,
  smtpUser: '',
  smtpFrom: '',
  smtpPassSet: false,
  verificationSubject: '验证账号邮箱',
  verificationTextBody: '验证正文',
  verificationHtmlBody: '<p>验证正文</p>',
  resetSubject: '重置密码',
  resetTextBody: '重置正文',
  resetHtmlBody: '<p>重置正文</p>',
}

const runtimeConfig: RuntimeAdminConfig = {
  semanticSearchEnabled: false,
  galleryAdminOnly: false,
  allowSuperAdminManageSuperAdmins: false,
  turnstileEnabled: false,
  blurhashEnabled: true,
  blurhashAutoGenerate: true,
  blurhashComponentsX: 4,
  blurhashComponentsY: 3,
  uploadSessionTtlMinutes: 45,
  backupRetainCount: 20,
  playUrlCacheTtlSeconds: 600,
  cacheMaxKeys: 5000,
  qdrantTimeoutMs: 2000,
  imageEmbeddingBatchSize: 100,
  editLockCleanupIntervalMs: 90000,
  mediaCleanupIntervalMs: 90000,
  variantMaxConcurrent: 3,
  variantTaskTimeoutMs: 30000,
  variantQueueMaxWaitMs: 300000,
  variantSharpMemoryLimitMb: 512,
  variantMaxRetries: 3,
  cloudSyncMaxConcurrent: 2,
  cloudSyncMaxRetries: 3,
  logLevel: 'info',
  s3Enabled: false,
  s3PublicBucketName: '',
  s3PublicBucketRegion: 'auto',
  s3PublicBucketPrefix: '',
  s3EndpointUrl: 'https://s3.example.com',
  s3ForcePathStyle: true,
  s3PublicDomain: '',
  s3DefaultAcl: 'public-read',
  s3EnableMd5Verification: false,
  qdrantUrl: 'http://127.0.0.1:6333',
  qdrantCollection: 'images',
  qdrantTextCollection: 'texts',
  lskyBaseUrl: '',
  lskyStrategyId: '',
  lskyTimeout: 30000,
}

const secretsConfig: SecretsAdminConfig = {
  disabled: false,
  secrets: {},
}

function renderPage() {
  return render(
    <ToastProvider>
      <DialogProvider>
        <AdminSettings />
      </DialogProvider>
    </ToastProvider>
  )
}

describe('AdminSettings 保存反馈', () => {
  beforeEach(() => {
    vi.clearAllMocks()

    mockedApiRequest.mockImplementation((path) => {
      if (path === '/api/config/email-verification/admin') {
        return Promise.resolve(emailConfig) as never
      }
      if (path === '/api/config/registration/admin') {
        return Promise.resolve({ enabled: true }) as never
      }
      if (path === '/api/config/search-hot-keywords/admin') {
        return Promise.resolve({ enabled: true }) as never
      }
      throw new Error(`unexpected apiRequest path: ${path}`)
    })

    mockedApiGet.mockImplementation((path) => {
      if (path === '/api/admin/rate-limits/config') {
        return Promise.resolve({ success: true, data: DEFAULT_RATE_LIMIT_CONFIG }) as never
      }
      if (path === '/api/admin/runtime-config') {
        return Promise.resolve({ success: true, data: runtimeConfig }) as never
      }
      if (path === '/api/admin/secrets-config') {
        return Promise.resolve({ success: true, data: secretsConfig }) as never
      }
      throw new Error(`unexpected apiGet path: ${path}`)
    })

    mockedApiPatch.mockImplementation((path) => {
      if (path === '/api/config/email-verification') {
        return Promise.resolve({ success: true, config: emailConfig }) as never
      }
      if (path === '/api/config/registration') {
        return Promise.resolve({ success: true, config: { enabled: true } }) as never
      }
      if (path === '/api/config/search-hot-keywords') {
        return Promise.resolve({ success: true, config: { enabled: true } }) as never
      }
      if (path === '/api/admin/rate-limits/config') {
        return Promise.resolve({ success: true, data: DEFAULT_RATE_LIMIT_CONFIG }) as never
      }
      if (path === '/api/admin/runtime-config') {
        return Promise.resolve({ success: true, data: runtimeConfig }) as never
      }
      throw new Error(`unexpected apiPatch path: ${path}`)
    })
  })

  it('批量保存只显示统一成功提示，不显示限流配置成功提示', async () => {
    renderPage()

    await waitFor(() => expect(screen.getByRole('button', { name: '保存' })).toBeInTheDocument())
    screen.getByRole('button', { name: '保存' }).click()

    expect(await screen.findByText('站点设置已保存')).toBeInTheDocument()
    expect(screen.queryByText('请求限流配置已保存')).not.toBeInTheDocument()
  })

  it('测试未保存的 S3 设置，分步显示失败和清理结果', async () => {
    const apiPostMock = vi.mocked(apiPost)
    apiPostMock.mockResolvedValueOnce({
      success: true,
      data: {
        success: false,
        steps: {
          headBucket: { status: 'passed' },
          putObject: { status: 'passed' },
          headObject: { status: 'failed', statusCode: 403, message: '无法读取测试对象的元信息' },
          publicRead: { status: 'skipped' },
          deleteObject: { status: 'passed' },
        },
      },
    })
    renderPage()

    const bucketInput = await screen.findByRole('textbox', { name: '公有桶名称' })
    fireEvent.change(bucketInput, { target: { value: 'draft-bucket' } })
    fireEvent.click(screen.getByRole('button', { name: '测试 S3 连接' }))

    expect(await screen.findByText('S3 连接测试未通过')).toBeInTheDocument()
    const steps = within(screen.getByRole('list', { name: 'S3 诊断步骤' }))
    expect(steps.getByText(/读取对象元数据/)).toHaveTextContent(
      '失败 · HTTP 403 · 无法读取测试对象的元信息'
    )
    expect(steps.getByText(/删除测试对象/)).toHaveTextContent('通过')
    expect(apiPostMock).toHaveBeenCalledWith(
      '/api/admin/s3/test',
      expect.objectContaining({ s3Enabled: false, s3PublicBucketName: 'draft-bucket' })
    )
    expect(mockedApiPatch).not.toHaveBeenCalled()

    fireEvent.change(bucketInput, { target: { value: 'different-bucket' } })
    expect(screen.queryByText('S3 连接测试未通过')).not.toBeInTheDocument()
  })

  it('同时修改写入凭证和启用开关时，先保存凭证再提交启用', async () => {
    const credentialsSaved = new EventEmitter()
    const fallbackPatch = mockedApiPatch.getMockImplementation()!
    mockedApiPatch.mockImplementation(async (path, ...args) => {
      if (path !== '/api/admin/secrets-config') return fallbackPatch(path, ...args)
      await once(credentialsSaved, 'saved')
      return { success: true, data: secretsConfig }
    })
    renderPage()

    fireEvent.change(await screen.findByLabelText('S3 写入 AccessKeyId'), {
      target: { value: 'test-write-access' },
    })
    fireEvent.change(screen.getByLabelText('S3 写入 SecretAccessKey'), {
      target: { value: 'test-write-secret' },
    })
    fireEvent.click(await screen.findByRole('switch', { name: '启用 S3 存储' }))
    expect(screen.getByRole('button', { name: '测试 S3 连接' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    expect(mockedApiPatch).toHaveBeenCalledWith('/api/admin/secrets-config', {
      s3WriteAccessKeyId: 'test-write-access',
      s3WriteSecretAccessKey: 'test-write-secret',
    })
    expect(mockedApiPatch).not.toHaveBeenCalledWith('/api/admin/runtime-config', expect.anything())
    credentialsSaved.emit('saved')
    expect(await screen.findByText('站点设置已保存')).toBeInTheDocument()
    expect(mockedApiPatch).toHaveBeenCalledWith(
      '/api/admin/runtime-config',
      expect.objectContaining({ s3Enabled: true })
    )
  })
})
