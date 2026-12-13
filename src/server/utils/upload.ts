// 文件上传(S3/Superbed)、图片校验、路径管理

import fs from 'fs'
import path from 'path'
import { uploadsDir } from './config'
import { runtimeConfigService } from '../services/runtimeConfig.service'
import { parseInteger } from './parsers'
import { CONTENT_LIMITS } from '../../lib/contentLimits'
import {
  getImageExtensionByMimeType,
  isAllowedImageFile,
  SUPPORTED_IMAGE_FORMATS_LABEL,
} from '../../lib/uploadLimits'
import { logger } from './logger'
import {
  ALLOWED_IMAGE_EXTENSIONS as allowedImageExtensions,
  ALLOWED_IMAGE_MIME_TYPES as allowedImageMimeTypes,
} from '../types'

// ─── 曲目盘符/会话辅助 ──────────────────────────────────────────────

export type TrackDiscPayload = Array<{
  disc: number
  name: string
  songs: Array<{ songDocId: string; trackOrder: number }>
}>

export function normalizeTrackDiscPayload(rawTracks: unknown): TrackDiscPayload {
  if (!Array.isArray(rawTracks)) {
    return []
  }

  const normalized = rawTracks
    .map((item, index) => {
      if (!item || typeof item !== 'object') {
        return null
      }
      const record = item as Record<string, unknown>
      const disc = parseInteger(record.disc, index + 1, { min: 1, max: 20 })
      const nameRaw = typeof record.name === 'string' ? record.name.trim() : ''
      const name = (nameRaw || `Disc ${disc}`).slice(0, CONTENT_LIMITS.album.discName)
      const songsRaw = Array.isArray(record.songs) ? record.songs : []

      const songs = songsRaw
        .map((songItem, songIndex) => {
          if (!songItem || typeof songItem !== 'object') {
            return null
          }
          const songRecord = songItem as Record<string, unknown>
          const songDocId =
            typeof songRecord.songDocId === 'string' ? songRecord.songDocId.trim() : ''
          if (!songDocId) {
            return null
          }
          const trackOrder = parseInteger(songRecord.trackOrder, songIndex, { min: 0, max: 5000 })
          return {
            songDocId,
            trackOrder,
          }
        })
        .filter((entry): entry is { songDocId: string; trackOrder: number } => Boolean(entry))

      return {
        disc,
        name,
        songs,
      }
    })
    .filter(
      (
        entry
      ): entry is {
        disc: number
        name: string
        songs: Array<{ songDocId: string; trackOrder: number }>
      } => Boolean(entry)
    )

  normalized.sort((a, b) => a.disc - b.disc)
  return normalized
}

export function createUploadSessionExpiresAt(): Date {
  return new Date(Date.now() + runtimeConfigService.getConfig().uploadSessionTtlMinutes * 60 * 1000)
}

export function isUploadSessionExpired(expiresAt: Date): boolean {
  return expiresAt.getTime() <= Date.now()
}

// ─── 路径管理 ───────────────────────────────────────────────────────

export function buildUploadPublicUrl(fileName: string): string {
  return `/uploads/${fileName}`
}

export function resolveUploadPathByStorageKey(
  storageKey: string,
  baseDir: string = uploadsDir
): string | null {
  const normalized = storageKey.replace(/\\/g, '/').replace(/^\/+/, '')
  const base = path.resolve(baseDir)
  const target = path.resolve(base, normalized)
  if (target !== base && !target.startsWith(`${base}${path.sep}`)) {
    return null
  }
  return target
}

export function extractStorageKeyFromUploadUrl(url: string): string | null {
  if (!url.startsWith('/uploads/')) {
    return null
  }
  const raw = url.slice('/uploads/'.length)
  if (!raw) {
    return null
  }
  try {
    return decodeURIComponent(raw)
  } catch {
    return null
  }
}

export function resolveUploadPathByUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string') {
    return null
  }

  const storageKey = extractStorageKeyFromUploadUrl(url)
  if (!storageKey) {
    return null
  }

  return resolveUploadPathByStorageKey(storageKey)
}

export async function safeDeleteUploadFileByStorageKey(storageKey: string): Promise<void> {
  const filePath = resolveUploadPathByStorageKey(storageKey)
  if (!filePath) {
    return
  }
  try {
    await fs.promises.unlink(filePath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error('Delete upload file error:', error)
    }
  }
}

// ─── 存储上传（S3 / Superbed）────────────────────────────────────────

let s3ModuleCache: {
  s3Service: typeof import('../s3/s3Service')
  clientS3: typeof import('@aws-sdk/client-s3')
} | null = null

async function getS3Modules() {
  if (!s3ModuleCache) {
    s3ModuleCache = await Promise.all([
      import('../s3/s3Service'),
      import('@aws-sdk/client-s3'),
    ]).then(([s3Service, clientS3]) => ({ s3Service, clientS3 }))
  }
  return s3ModuleCache
}

export async function uploadFileToS3(
  filePath: string,
  objectKey: string,
  contentType: string
): Promise<{ success: boolean; url?: string; error?: string }> {
  try {
    const { getS3ClientWrite, getPublicConfig } = (await getS3Modules()).s3Service
    const { PutObjectCommand } = (await getS3Modules()).clientS3

    const s3Client = getS3ClientWrite()
    const config = getPublicConfig()

    if (!config.enabled) {
      return { success: false, error: 'S3 not enabled' }
    }

    const fileBuffer = await fs.promises.readFile(filePath)

    const s3Key = config.prefix ? `${config.prefix}${objectKey}` : objectKey

    await s3Client.send(
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: s3Key,
        Body: fileBuffer,
        ContentType: contentType,
      }),
      { requestTimeout: 10000 }
    )

    // URL 中的 key 需要编码
    const encodedKeyForUrl = encodeURIComponent(s3Key).replace(/%2F/g, '/')
    const url = config.publicDomain
      ? `${config.publicDomain}/${encodedKeyForUrl}`
      : `${config.endpoint}/${config.bucket}/${encodedKeyForUrl}`

    return { success: true, url }
  } catch (error) {
    console.error('[S3 Upload] Error:', error)
    return {
      success: false,
      error: error instanceof Error ? error.message : 'S3 upload failed',
    }
  }
}

export async function uploadToSuperbed(
  filePath: string,
  fileName: string,
  contentType: string,
  token: string,
  categories: string = ''
): Promise<{ success: boolean; url?: string; error?: string }> {
  try {
    if (!token) {
      return {
        success: false,
        error: 'Superbed API Token 未配置',
      }
    }

    const FormData = (await import('form-data')).default

    const formData = new FormData()
    formData.append('file', await fs.promises.readFile(filePath), {
      filename: fileName,
      contentType,
    })
    formData.append('token', token)
    if (categories) {
      formData.append('categories', categories)
    }

    const response = await fetch('https://api.superbed.cn/upload', {
      method: 'POST',
      headers: {
        ...formData.getHeaders(),
      },
      body: formData as unknown as BodyInit,
      signal: AbortSignal.timeout(10000),
    })

    if (!response.ok) {
      return {
        success: false,
        error: `Superbed upload failed: ${response.status} ${response.statusText}`,
      }
    }

    const data = await response.json()

    let superbedUrl: string | undefined
    if (data.url) {
      superbedUrl = data.url
    } else if (data.data?.url) {
      superbedUrl = data.data.url
    } else if (data.image?.url) {
      superbedUrl = data.image.url
    } else if (data.link) {
      superbedUrl = data.link
    }

    if (!superbedUrl) {
      return { success: false, error: 'Failed to parse Superbed upload response' }
    }

    logger.info({ fileName, url: superbedUrl }, '[Superbed Upload] Successfully uploaded')
    return { success: true, url: superbedUrl }
  } catch (error) {
    logger.error({ err: error, fileName }, '[Superbed Upload] Error')
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Superbed upload failed',
    }
  }
}

export async function deleteFromSuperbed(
  imageIds: string[],
  token: string
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!token) {
      return {
        success: false,
        error: 'Superbed API Token 未配置',
      }
    }

    if (imageIds.length === 0) {
      return { success: true }
    }

    const idsParam = imageIds.join(',')

    const params = new URLSearchParams()
    params.append('token', token)
    params.append('ids', idsParam)

    const response = await fetch('https://api.superbed.cn/delete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
      signal: AbortSignal.timeout(10000),
    })

    if (!response.ok) {
      return {
        success: false,
        error: `Superbed delete failed: ${response.status} ${response.statusText}`,
      }
    }

    const data = await response.json()

    if (data.code && data.code !== 0) {
      return {
        success: false,
        error: `Superbed delete failed: ${data.message || JSON.stringify(data)}`,
      }
    }

    logger.info({ imageIds }, '[Superbed Delete] Successfully deleted')
    return { success: true }
  } catch (error) {
    logger.error({ err: error, imageIds }, '[Superbed Delete] Error')
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Superbed delete failed',
    }
  }
}

// ─── 图片校验 ───────────────────────────────────────────────────────

const IMAGE_EXTENSIONS_BY_MIME: Record<string, string[]> = {
  'image/jpeg': ['.jpg', '.jpeg', '.jfif'],
  'image/png': ['.png'],
  'image/webp': ['.webp'],
  'image/gif': ['.gif'],
  'image/bmp': ['.bmp'],
  'image/avif': ['.avif'],
  'image/heic': ['.heic', '.heif'],
  'image/heif': ['.heif', '.heic'],
  'image/tiff': ['.tiff', '.tif'],
}

// 仅读取文件头部字节用于魔数识别，避免 200MB 大图整文件读入内存
const IMAGE_HEADER_READ_BYTES = 64

export async function readImageHeaderBytes(
  input: Buffer | string,
  bytes = IMAGE_HEADER_READ_BYTES
): Promise<Buffer> {
  if (Buffer.isBuffer(input)) {
    return input.subarray(0, bytes)
  }
  const handle = await fs.promises.open(input, 'r')
  try {
    const buffer = Buffer.alloc(bytes)
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

export function imageUploadFileFilter(
  _req: unknown,
  file: Express.Multer.File,
  cb: (error: Error | null, acceptFile?: boolean) => void
) {
  if (!isAllowedImageFile({ name: file.originalname, type: file.mimetype })) {
    cb(new Error(`仅支持 ${SUPPORTED_IMAGE_FORMATS_LABEL} 图片上传`))
    return
  }
  cb(null, true)
}

export async function validateUploadedImage(
  file: Express.Multer.File
): Promise<{ mimeType: string; extension: string }> {
  const ext = path.extname(file.originalname).toLowerCase()
  if (!allowedImageExtensions.has(ext)) {
    throw new Error('不支持的图片扩展名')
  }

  const header = await readImageHeaderBytes(file.path)
  const detectedMimeType = detectImageMimeType(header)
  if (!detectedMimeType || !allowedImageMimeTypes.has(detectedMimeType)) {
    throw new Error('文件内容与图片格式不匹配')
  }

  const extensions = IMAGE_EXTENSIONS_BY_MIME[detectedMimeType]

  return {
    mimeType: detectedMimeType,
    extension: extensions.includes(ext) ? ext : extensions[0],
  }
}

/**
 * 解析 ISO BMFF (ftyp box) 头部中的 major brand 与 compatible brands，用于区分 AVIF / HEIC / HEIF
 */
function detectIsoBmffImageMimeType(buffer: Buffer): string | null {
  if (buffer.length < 16) return null
  // offset 4..7 必须为 'ftyp'
  if (buffer.toString('ascii', 4, 8) !== 'ftyp') return null

  const boxSize = buffer.readUInt32BE(0)
  let majorOffset = 8
  let compatibleOffset = 16
  let limit: number

  if (boxSize === 0) {
    // boxSize === 0 表示 box 延伸到文件末尾
    limit = buffer.length
  } else if (boxSize === 1) {
    // boxSize === 1 表示 64-bit extended size（位于 offset 8..15）
    if (buffer.length < 24) return null
    const extendedSize = Number(buffer.readBigUInt64BE(8))
    if (!Number.isFinite(extendedSize) || extendedSize < 24) return null
    majorOffset = 16
    compatibleOffset = 24
    limit = Math.min(extendedSize, buffer.length)
  } else if (boxSize >= 16) {
    limit = Math.min(boxSize, buffer.length)
  } else {
    // 合法 ftyp box 至少 16 字节，2..15 为畸形 box
    return null
  }

  const brands: string[] = [buffer.toString('ascii', majorOffset, majorOffset + 4)]
  for (let offset = compatibleOffset; offset + 4 <= limit; offset += 4) {
    brands.push(buffer.toString('ascii', offset, offset + 4))
  }

  if (brands.some((brand) => brand === 'avif' || brand === 'avis')) {
    return 'image/avif'
  }
  if (
    brands.some(
      (brand) => brand === 'heic' || brand === 'heix' || brand === 'hevc' || brand === 'hevx'
    )
  ) {
    return 'image/heic'
  }
  if (brands.some((brand) => brand === 'mif1' || brand === 'msf1' || brand === 'heif')) {
    return 'image/heif'
  }
  return null
}

export function detectImageMimeType(buffer: Buffer): string | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg'
  }

  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png'
  }

  if (
    buffer.length >= 6 &&
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38 &&
    (buffer[4] === 0x37 || buffer[4] === 0x39) &&
    buffer[5] === 0x61
  ) {
    return 'image/gif'
  }

  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return 'image/webp'
  }

  if (buffer.length >= 2 && buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return 'image/bmp'
  }

  // TIFF (little-endian II* / BigTIFF II+) 与 (big-endian MM* / BigTIFF MM+)
  if (
    buffer.length >= 4 &&
    ((buffer[0] === 0x49 &&
      buffer[1] === 0x49 &&
      (buffer[2] === 0x2a || buffer[2] === 0x2b) &&
      buffer[3] === 0x00) ||
      (buffer[0] === 0x4d &&
        buffer[1] === 0x4d &&
        buffer[2] === 0x00 &&
        (buffer[3] === 0x2a || buffer[3] === 0x2b)))
  ) {
    return 'image/tiff'
  }

  return detectIsoBmffImageMimeType(buffer)
}

export function getExtensionForImageMimeType(mimeType: string): string | null {
  return getImageExtensionByMimeType(mimeType)
}
