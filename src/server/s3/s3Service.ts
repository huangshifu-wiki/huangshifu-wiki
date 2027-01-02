import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { isIP } from 'node:net'
import { addAbortSignal, Readable } from 'node:stream'
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  type ObjectCannedACL,
} from '@aws-sdk/client-s3'

import {
  RuntimeConfigValidationError,
  runtimeConfigService,
  type RuntimeConfig,
} from '../services/runtimeConfig.service'
import { secretsConfigService } from '../services/secretsConfig.service'

export type S3ConnectionConfig = Pick<
  RuntimeConfig,
  | 's3Enabled'
  | 's3PublicBucketName'
  | 's3PublicBucketRegion'
  | 's3PublicBucketPrefix'
  | 's3EndpointUrl'
  | 's3ForcePathStyle'
  | 's3PublicDomain'
  | 's3DefaultAcl'
  | 's3EnableMd5Verification'
>

type Credentials = { accessKeyId: string; secretAccessKey: string }
type ClientCache = { fingerprint: string; client: S3Client }
type ClientPurpose = 'read' | 'write'

export interface S3PublicConfig {
  enabled: boolean
  endpoint: string
  bucket: string
  prefix: string
  publicDomain?: string
  md5Required: boolean
  s3BaseUrl: string
}

const clients: Partial<Record<ClientPurpose, ClientCache>> = {}
const DIAGNOSTIC_TIMEOUT_MS = 5_000
const OBJECT_REQUEST_TIMEOUT_MS = 30_000

export function normalizePrefix(prefix: string): string {
  return prefix.trim().replace(/^\/+|\/+$/g, '')
}

function isObjectKey(key: string): boolean {
  if (
    typeof key !== 'string' ||
    !key ||
    Buffer.byteLength(key) > 1024 ||
    key.startsWith('/') ||
    key.includes('\\')
  ) {
    return false
  }
  if (/(?:^|\/)\.{1,2}(?:\/|$)/.test(key)) return false
  for (let i = 0; i < key.length; i++) {
    const code = key.charCodeAt(i)
    if (code < 32 || code === 127) return false
  }
  return true
}

export function validateObjectKey(key: string): { valid: boolean; error?: string } {
  return isObjectKey(key) ? { valid: true } : { valid: false, error: 'S3 对象键不合法' }
}

function assertObjectKey(key: string): void {
  if (!isObjectKey(key)) throw new Error('S3 对象键不合法')
}

function makeFullKey(config: S3ConnectionConfig, relativeKey: string): string {
  assertObjectKey(relativeKey)
  const prefix = normalizePrefix(config.s3PublicBucketPrefix)
  if (!prefix) return relativeKey
  const key = `${prefix}/${relativeKey}`
  assertObjectKey(key)
  return key
}

function parseBaseUrl(value: string): URL | null {
  try {
    const url = new URL(value)
    if (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    ) {
      return url
    }
  } catch {
    return null
  }
  return null
}

function withoutTrailingSlash(url: URL): string {
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

function getEndpointBase(config: S3ConnectionConfig, forcePathStyle: boolean): string {
  const endpoint = parseBaseUrl(config.s3EndpointUrl)
  const bucket = config.s3PublicBucketName
  if (!endpoint || !bucket) return ''

  if (
    forcePathStyle ||
    isIP(endpoint.hostname.replace(/^\[|\]$/g, '')) ||
    !/^[a-z\d][a-z\d-]{1,61}[a-z\d]$/.test(bucket)
  ) {
    return `${withoutTrailingSlash(endpoint)}/${encodeURIComponent(bucket)}`
  }
  endpoint.hostname = `${bucket}.${endpoint.hostname}`
  return withoutTrailingSlash(endpoint)
}

function getPublicBase(config: S3ConnectionConfig): string {
  if (config.s3PublicDomain) {
    const domain = parseBaseUrl(config.s3PublicDomain)
    return domain ? withoutTrailingSlash(domain) : ''
  }
  return getEndpointBase(config, config.s3ForcePathStyle)
}

export function getS3BaseUrl(): string {
  return getPublicBase(runtimeConfigService.getConfig())
}

function buildPublicUrl(base: string, fullKey: string): string {
  if (!base) throw new Error('S3 公开访问地址未配置')
  return `${base}/${fullKey.split('/').map(encodeURIComponent).join('/')}`
}

export function buildS3PublicUrl(fullKey: string): string {
  assertObjectKey(fullKey)
  return buildPublicUrl(getS3BaseUrl(), fullKey)
}

function keyFromUrl(config: S3ConnectionConfig, input: string): string | null {
  // URL 会折叠点路径；不要把手工填写的遍历路径当作另一对象的真实键。
  const rawPath = input.split(/[?#]/, 1)[0]
  if (rawPath.includes('\\') || /\/(?:\.|%2e){1,2}(?:\/|$)/i.test(rawPath)) return null
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return null
  }
  if (url.username || url.password) return null

  // 旧上传逻辑始终返回 path-style URL，即使 SDK 使用虚拟主机访问。
  const bases = [
    getPublicBase(config),
    getEndpointBase(config, true),
    getEndpointBase(config, false),
  ]
  // 旧实现直接拼接配置地址，保留其尾部斜杠精确匹配，不改写真实键中的斜杠。
  if (config.s3EndpointUrl.endsWith('/') && config.s3PublicBucketName) {
    const endpoint = parseBaseUrl(config.s3EndpointUrl)
    if (endpoint) {
      const bucket = encodeURIComponent(config.s3PublicBucketName)
      bases.push(`${endpoint.origin}${endpoint.pathname}/${bucket}`)
    }
  }
  if (config.s3PublicDomain.endsWith('/')) {
    const domain = parseBaseUrl(config.s3PublicDomain)
    if (domain) bases.push(`${domain.origin}${domain.pathname}`)
  }
  const fullPath = `${url.origin}${url.pathname}`
  // 同源 CDN 和端点可能重叠，优先匹配更具体的根路径。
  let base = ''
  for (const candidate of bases) {
    if (candidate.length > base.length && fullPath.startsWith(`${candidate}/`)) base = candidate
  }
  if (!base) return null

  try {
    const key = decodeURIComponent(fullPath.slice(base.length + 1))
    return isObjectKey(key) ? key : null
  } catch {
    return null
  }
}

export function resolveS3ObjectKey(
  storedKey: string | null | undefined,
  url?: string | null
): string | null {
  const key = storedKey && isObjectKey(storedKey) ? storedKey : null
  const urlKey = url ? keyFromUrl(runtimeConfigService.getConfig(), url) : null
  // 旧记录只写相对键，且直接拼接 prefix（没有尾斜杠时也不补）；URL 记录了实际键。
  return urlKey && (!key || urlKey.endsWith(key)) ? urlKey : key
}

function getCredentials(purpose: ClientPurpose): Credentials | undefined {
  const secrets = secretsConfigService.getSecrets()
  if (purpose === 'read' && secrets.s3ReadAccessKeyId && secrets.s3ReadSecretAccessKey) {
    return {
      accessKeyId: secrets.s3ReadAccessKeyId,
      secretAccessKey: secrets.s3ReadSecretAccessKey,
    }
  }
  if (secrets.s3WriteAccessKeyId && secrets.s3WriteSecretAccessKey) {
    return {
      accessKeyId: secrets.s3WriteAccessKeyId,
      secretAccessKey: secrets.s3WriteSecretAccessKey,
    }
  }
}

export function isS3Configured(): boolean {
  const config = runtimeConfigService.getConfig()
  if (!config.s3Enabled) return false
  try {
    runtimeConfigService.validateS3Config(config)
    return true
  } catch (error) {
    if (error instanceof RuntimeConfigValidationError) return false
    throw error
  }
}

function makeClient(config: S3ConnectionConfig, credentials: Credentials): S3Client {
  return new S3Client({
    region: config.s3PublicBucketRegion || 'auto',
    credentials,
    endpoint: config.s3EndpointUrl.replace(/\/+$/, ''),
    forcePathStyle: config.s3ForcePathStyle,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  })
}

function getClient(config: RuntimeConfig, purpose: ClientPurpose): S3Client {
  if (!config.s3Enabled) throw new Error('S3 存储未启用，请在管理后台启用 S3 存储')
  runtimeConfigService.validateS3Config(config)
  const credentials = getCredentials(purpose)
  if (!credentials) throw new Error('S3 凭证未配置，请在管理后台配置 S3 凭证')

  const fingerprint = JSON.stringify([
    config.s3EndpointUrl,
    config.s3ForcePathStyle,
    config.s3PublicBucketRegion,
    credentials,
  ])
  const cached = clients[purpose]
  if (cached?.fingerprint === fingerprint) return cached.client
  const client = makeClient(config, credentials)
  clients[purpose] = { fingerprint, client }
  return client
}

export function getPublicConfig(): S3PublicConfig {
  const config = runtimeConfigService.getConfig()
  const enabled = isS3Configured()
  return {
    enabled,
    endpoint: enabled ? config.s3EndpointUrl : '',
    bucket: enabled ? config.s3PublicBucketName : '',
    prefix: enabled ? normalizePrefix(config.s3PublicBucketPrefix) : '',
    publicDomain: enabled && config.s3PublicDomain ? config.s3PublicDomain : undefined,
    md5Required: enabled && config.s3EnableMd5Verification,
    s3BaseUrl: enabled ? getPublicBase(config) : '',
  }
}

function getAcl(config: S3ConnectionConfig): ObjectCannedACL | undefined {
  return (config.s3DefaultAcl.trim() || undefined) as ObjectCannedACL | undefined
}

export async function putS3File(
  filePath: string,
  objectKey: string,
  contentType: string,
  fullKey: boolean
): Promise<{ key: string; url: string }> {
  const config = runtimeConfigService.getConfig()
  const client = getClient(config, 'write')
  if (fullKey) assertObjectKey(objectKey)
  const key = fullKey ? objectKey : makeFullKey(config, objectKey)
  const url = buildPublicUrl(getPublicBase(config), key)
  const { size } = await stat(filePath)
  let md5: string | undefined
  if (config.s3EnableMd5Verification) {
    const digest = createHash('md5')
    for await (const chunk of createReadStream(filePath)) digest.update(chunk)
    md5 = digest.digest('base64')
  }

  const body = createReadStream(filePath)
  // 给连接留出固定余量，再按 512 KiB/s 为大对象预留传输时间。
  const timeoutMs = OBJECT_REQUEST_TIMEOUT_MS + Math.ceil(size / (512 * 1024)) * 1000
  try {
    await client.send(
      new PutObjectCommand({
        Bucket: config.s3PublicBucketName,
        Key: key,
        Body: body,
        ContentLength: size,
        ContentType: contentType,
        ContentMD5: md5,
        ACL: getAcl(config),
      }),
      { abortSignal: AbortSignal.timeout(timeoutMs) }
    )
  } finally {
    body.destroy()
  }
  return { key, url }
}

export async function downloadS3Object(fullKey: string, maxBytes: number): Promise<Buffer> {
  assertObjectKey(fullKey)
  const config = runtimeConfigService.getConfig()
  const signal = AbortSignal.timeout(OBJECT_REQUEST_TIMEOUT_MS)
  const response = await getClient(config, 'read').send(
    new GetObjectCommand({ Bucket: config.s3PublicBucketName, Key: fullKey }),
    { abortSignal: signal }
  )
  const body = response.Body
  if (!(body instanceof Readable)) throw new Error('S3 对象没有可读取的响应体')
  addAbortSignal(signal, body)

  const chunks: Buffer[] = []
  let size = 0
  try {
    if ((response.ContentLength ?? 0) > maxBytes) throw new Error('S3 对象超过下载大小限制')
    for await (const chunk of body) {
      size += chunk.length
      if (size > maxBytes) throw new Error('S3 对象超过下载大小限制')
      chunks.push(chunk)
    }
    return chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, size)
  } finally {
    body.destroy()
  }
}

function getHttpStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('$metadata' in error)) return undefined
  const metadata = error.$metadata
  if (typeof metadata !== 'object' || metadata === null || !('httpStatusCode' in metadata)) {
    return undefined
  }
  const code = metadata.httpStatusCode
  return typeof code === 'number' && Number.isInteger(code) && code >= 100 && code <= 599
    ? code
    : undefined
}

async function deleteObject(client: S3Client, bucket: string, fullKey: string, timeout: number) {
  try {
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: fullKey }), {
      abortSignal: AbortSignal.timeout(timeout),
    })
  } catch (error) {
    const name = typeof error === 'object' && error && 'name' in error ? error.name : undefined
    if (name === 'NoSuchKey' || (name !== 'NoSuchBucket' && getHttpStatus(error) === 404)) return
    throw error
  }
}

export async function deleteS3Object(fullKey: string): Promise<void> {
  assertObjectKey(fullKey)
  const config = runtimeConfigService.getConfig()
  await deleteObject(
    getClient(config, 'write'),
    config.s3PublicBucketName,
    fullKey,
    OBJECT_REQUEST_TIMEOUT_MS
  )
}

type S3DiagnosticStep = {
  status: 'passed' | 'failed' | 'skipped'
  message?: string
  statusCode?: number
}
type S3DiagnosticSteps = Record<
  'headBucket' | 'putObject' | 'headObject' | 'publicRead' | 'deleteObject',
  S3DiagnosticStep
>

export interface S3ConnectionResult {
  success: boolean
  steps: S3DiagnosticSteps
}

async function checkPublicObject(url: string, expected: Buffer): Promise<S3DiagnosticStep> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(DIAGNOSTIC_TIMEOUT_MS),
    redirect: 'error',
  })
  const reader = response.body?.getReader()
  try {
    if (!response.ok || !reader) {
      return {
        status: 'failed',
        statusCode: response.status,
        message: '匿名 HTTP 请求未能读取测试对象',
      }
    }
    let offset = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done && offset === expected.length)
        return { status: 'passed', statusCode: response.status }
      if (done || !expected.subarray(offset, offset + value.length).equals(value)) {
        return {
          status: 'failed',
          statusCode: response.status,
          message: '公网地址返回的内容与测试对象不一致',
        }
      }
      offset += value.length
    }
  } finally {
    await reader?.cancel()
  }
}

export async function testS3Connection(
  overrides?: Partial<S3ConnectionConfig>
): Promise<S3ConnectionResult> {
  const config = { ...runtimeConfigService.getConfig(), ...overrides }
  const steps: S3DiagnosticSteps = {
    headBucket: { status: 'skipped' },
    putObject: { status: 'skipped' },
    headObject: { status: 'skipped' },
    publicRead: { status: 'skipped' },
    deleteObject: { status: 'skipped' },
  }
  try {
    runtimeConfigService.validateS3Config(config)
  } catch (error) {
    if (!(error instanceof RuntimeConfigValidationError)) throw error
    steps.headBucket = { status: 'failed', message: error.message }
    return { success: false, steps }
  }
  const credentials = getCredentials('write')
  if (!credentials) {
    steps.headBucket = { status: 'failed', message: 'S3 写入凭证未配置' }
    return { success: false, steps }
  }

  let key: string
  const token = randomUUID()
  try {
    key = makeFullKey(config, `_diagnostics/${token}.txt`)
  } catch {
    steps.putObject = { status: 'failed', message: 'S3 桶前缀无法生成合法的对象键' }
    return { success: false, steps }
  }

  const run = async (
    step: keyof S3DiagnosticSteps,
    message: string,
    action: () => Promise<S3DiagnosticStep | void>
  ) => {
    try {
      const outcome = await action()
      steps[step] = outcome || { status: 'passed' }
    } catch (error) {
      // 供应商错误可能包含 URL、请求详情或凭证，只回传安全的状态信息。
      steps[step] = { status: 'failed', message, statusCode: getHttpStatus(error) }
    }
  }
  const options = () => ({ abortSignal: AbortSignal.timeout(DIAGNOSTIC_TIMEOUT_MS) })
  const writeClient = makeClient(config, credentials)
  const bucket = config.s3PublicBucketName
  const body = Buffer.from(token)
  await run('headBucket', '无法访问 S3 桶；请检查桶名和写入凭证的权限', async () => {
    await writeClient.send(new HeadBucketCommand({ Bucket: bucket }), options())
  })
  try {
    await run('putObject', '无法写入测试对象；请检查写入权限和 ACL 设置', async () => {
      await writeClient.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentLength: body.length,
          ContentType: 'text/plain',
          ContentMD5: config.s3EnableMd5Verification
            ? createHash('md5').update(body).digest('base64')
            : undefined,
          ACL: getAcl(config),
        }),
        options()
      )
    })
    if (steps.putObject.status === 'passed') {
      await run('headObject', '无法读取测试对象的元信息；请检查读取凭证的权限', async () => {
        const readCredentials = getCredentials('read') ?? credentials
        const reuse =
          readCredentials.accessKeyId === credentials.accessKeyId &&
          readCredentials.secretAccessKey === credentials.secretAccessKey
        const client = reuse ? writeClient : makeClient(config, readCredentials)
        try {
          await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }), options())
        } finally {
          if (!reuse) client.destroy()
        }
      })
      if (config.s3PublicDomain) {
        await run('publicRead', '无法通过配置的公开域名读取测试对象', () =>
          checkPublicObject(buildPublicUrl(getPublicBase(config), key), body)
        )
      }
    }
  } finally {
    // 即使 PUT 超时，服务端也可能已写入测试对象。
    await run('deleteObject', '无法删除测试对象；请检查写入凭证的删除权限', () =>
      deleteObject(writeClient, bucket, key, DIAGNOSTIC_TIMEOUT_MS)
    )
    writeClient.destroy()
  }
  return { success: Object.values(steps).every((step) => step.status !== 'failed'), steps }
}
