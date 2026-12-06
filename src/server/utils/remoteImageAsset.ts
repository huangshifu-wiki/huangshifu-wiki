import dns from 'node:dns/promises'
import fs from 'fs/promises'
import net from 'node:net'
import path from 'path'
import sharp from 'sharp'

import { UPLOAD_MAX_FILE_SIZE_BYTES } from '../../lib/uploadLimits'
import {
  buildUploadPublicUrl,
  createUploadStorageInfo,
  extractStorageKeyFromUploadUrl,
} from '../uploadPath'
import { ALLOWED_IMAGE_EXTENSIONS, ALLOWED_IMAGE_MIME_TYPES } from '../types'
import { prisma, uploadsDir } from './config'
import { createOrReuseUploadedAsset, getCanonicalMediaUrl } from '../services/mediaAssetService'

type LocalizedImageAsset = {
  assetId: string
  imageMapId: string | null
  storageKey: string
  publicUrl: string
  fileName: string
  mimeType: string
  sizeBytes: number
}

type LocalizeRemoteImageOptions = {
  namespace: string
  ownerUid?: string
  fallbackName?: string
  requireOwner?: boolean
}

export const IMAGE_EXTENSION_BY_FORMAT: Record<string, string> = {
  jpeg: '.jpg',
  jpg: '.jpg',
  png: '.png',
  webp: '.webp',
  gif: '.gif',
  bmp: '.bmp',
  heif: '.heic',
  avif: '.avif',
  tiff: '.tiff',
  svg: '.svg',
}

const IMAGE_MIME_BY_FORMAT: Record<string, string> = {
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
}

function normalizeRemoteImageUrl(url: string) {
  const trimmed = url.trim()
  if (!trimmed) {
    throw new Error('图片 URL 不能为空')
  }

  const parsed = new URL(trimmed)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('只支持 HTTP/HTTPS 图片 URL')
  }
  return parsed
}

function getFileNameFromUrl(url: URL, fallbackName: string) {
  const basename = path.basename(decodeURIComponent(url.pathname || ''))
  return basename && basename.includes('.') ? basename : fallbackName
}

function normalizeExtension(format: string | undefined, originalName: string) {
  const detectedExt = format ? IMAGE_EXTENSION_BY_FORMAT[format] : ''
  const originalExt = path.extname(originalName).toLowerCase()
  const ext = detectedExt || originalExt || '.jpg'
  if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
    throw new Error(`不支持的图片格式：${ext}`)
  }
  return ext
}

function normalizeMimeType(format: string | undefined, responseContentType: string | null) {
  const detectedMime = format ? IMAGE_MIME_BY_FORMAT[format] : ''
  const headerMime = responseContentType?.split(';')[0]?.trim().toLowerCase() || ''
  const mime = detectedMime || headerMime
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
    throw new Error(`不支持的图片类型：${mime || 'unknown'}`)
  }
  return mime
}

async function resolveMediaAssetOwnerUid(ownerUid: string | undefined, requireOwner: boolean) {
  if (ownerUid) {
    const user = await prisma.user.findFirst({
      where: { uid: ownerUid, deletedAt: null },
      select: { uid: true },
    })
    if (user) return user.uid
    if (requireOwner) throw new Error('媒体资源所有者不存在或已删除')
  } else if (requireOwner) {
    throw new Error('媒体资源缺少明确所有者')
  }

  const user = await prisma.user.findFirst({
    where: { deletedAt: null },
    orderBy: [{ role: 'desc' }, { createdAt: 'asc' }],
    select: { uid: true },
  })
  if (!user) throw new Error('无法创建媒体资源：系统中没有可用用户')
  return user.uid
}

function isPrivateOrBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number)
    const [a, b] = parts
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 100 && b >= 64 && b <= 127) return true // CGNAT
    if (a === 169 && b === 254) return true // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a >= 224) return true // multicast / reserved
    return false
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase()
    if (lower === '::' || lower === '::1') return true
    if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrBlockedIp(lower.slice('::ffff:'.length))
    }
    return false
  }
  return true
}

/**
 * 校验远端回拉 URL 的安全性，拦截非 HTTP(S) 协议和内网/回环/元数据地址
 */
export async function assertSafeRemoteRestoreUrl(rawUrl: string): Promise<URL> {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    throw new Error('远端图片 URL 格式无效')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 HTTP/HTTPS 远端地址')
  }
  const host = parsed.hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('禁止访问内网或本地主机地址')
  }
  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) throw new Error('禁止访问私网或回环 IP 地址')
    return parsed
  }
  const resolved = await dns.lookup(host, { all: true })
  if (resolved.length === 0) throw new Error('无法解析远端域名')
  for (const item of resolved) {
    if (isPrivateOrBlockedIp(item.address)) {
      throw new Error('远端域名解析到受限内网地址')
    }
  }
  return parsed
}

export interface DownloadRemoteImageOptions {
  enforceSsrfCheck?: boolean
  redirect?: RequestRedirect
  timeoutMs?: number
}

export async function downloadRemoteImageBuffer(
  url: URL | string,
  options: DownloadRemoteImageOptions = {}
) {
  const targetUrl = options.enforceSsrfCheck
    ? await assertSafeRemoteRestoreUrl(typeof url === 'string' ? url : url.toString())
    : typeof url === 'string'
      ? new URL(url)
      : url

  const response = await fetch(targetUrl, {
    headers: {
      Accept: [...ALLOWED_IMAGE_MIME_TYPES].join(','),
      'User-Agent': 'huangshifu-wiki/1.0',
    },
    ...(options.redirect ? { redirect: options.redirect } : {}),
    signal: AbortSignal.timeout(options.timeoutMs ?? 15000),
  })

  if (!response.ok) {
    throw new Error(`下载图片失败：${response.status} ${response.statusText}`)
  }

  const contentLength = Number(response.headers.get('content-length') || 0)
  if (contentLength > UPLOAD_MAX_FILE_SIZE_BYTES) {
    throw new Error('图片超过 20MB 限制')
  }

  if (!response.body) {
    throw new Error('远端响应体为空')
  }

  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    const buffer = Buffer.from(chunk)
    total += buffer.length
    if (total > UPLOAD_MAX_FILE_SIZE_BYTES) {
      throw new Error('图片超过 20MB 限制')
    }
    chunks.push(buffer)
  }

  return {
    buffer: Buffer.concat(chunks),
    contentType: response.headers.get('content-type'),
  }
}

async function findReadyMediaAssetByPublicUrl(
  publicUrl: string
): Promise<LocalizedImageAsset | null> {
  const asset = await prisma.mediaAsset.findFirst({
    where: {
      status: 'ready',
      OR: [
        { publicUrl },
        { imageMap: { localUrl: publicUrl } },
        { imageMap: { externalUrl: publicUrl } },
        { imageMap: { s3Url: publicUrl } },
      ],
    },
    select: {
      id: true,
      storageKey: true,
      publicUrl: true,
      fileName: true,
      mimeType: true,
      sizeBytes: true,
      imageMapId: true,
      imageMap: {
        select: { id: true, localUrl: true, externalUrl: true, s3Url: true },
      },
    },
  })
  if (!asset) return null

  const canonicalUrl = getCanonicalMediaUrl(asset) || publicUrl
  const canonicalStorageKey = extractStorageKeyFromUploadUrl(canonicalUrl) || asset.storageKey || ''
  return {
    assetId: asset.id,
    imageMapId: asset.imageMapId,
    storageKey: canonicalStorageKey,
    publicUrl: canonicalUrl,
    fileName: asset.fileName,
    mimeType: asset.mimeType,
    sizeBytes: asset.sizeBytes,
  }
}

export async function localizeImageUrlAsMediaAsset(
  imageUrl: string,
  options: LocalizeRemoteImageOptions
): Promise<LocalizedImageAsset> {
  const trimmed = imageUrl.trim()
  if (trimmed.startsWith('/uploads/')) {
    const asset = await findReadyMediaAssetByPublicUrl(trimmed)
    if (!asset) {
      throw new Error('本地图片未关联可用媒体资源')
    }
    return asset
  }

  const parsedUrl = normalizeRemoteImageUrl(trimmed)
  const { buffer, contentType } = await downloadRemoteImageBuffer(parsedUrl)
  // metadata 只做头部解析、不解码像素，无需像素限制；超限的合法大图也应正常落库，
  // 后续变体/blurhash 各自优雅降级
  const metadata = await sharp(buffer, { animated: true }).metadata()
  const ext = normalizeExtension(metadata.format, getFileNameFromUrl(parsedUrl, 'image.jpg'))
  const mimeType = normalizeMimeType(metadata.format, contentType)
  const ownerUid = await resolveMediaAssetOwnerUid(options.ownerUid, options.requireOwner ?? false)
  const originalName = getFileNameFromUrl(parsedUrl, options.fallbackName || `image${ext}`)
  const basename = path.basename(originalName, path.extname(originalName)) || 'image'
  const normalizedName = `${basename}${ext}`
  const storageInfo = createUploadStorageInfo(uploadsDir, options.namespace, normalizedName)
  const absolutePath = path.join(storageInfo.absoluteDir, storageInfo.fileName)

  await fs.writeFile(absolutePath, buffer)

  try {
    const result = await createOrReuseUploadedAsset({
      ownerUid,
      tempFilePath: absolutePath,
      originalFileName: normalizedName,
      mimeType,
      sizeBytes: buffer.length,
    })
    return {
      assetId: result.assetId,
      imageMapId: result.imageMapId,
      storageKey: result.storageKey || storageInfo.storageKey,
      publicUrl: result.publicUrl || buildUploadPublicUrl(storageInfo.storageKey),
      fileName: result.fileName,
      mimeType: result.mimeType,
      sizeBytes: result.sizeBytes,
    }
  } catch (error) {
    await fs.unlink(absolutePath).catch(() => undefined)
    throw error
  }
}
