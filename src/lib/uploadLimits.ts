export const UPLOAD_MAX_FILE_SIZE_BYTES = 200 * 1024 * 1024
export const UPLOAD_MAX_FILE_SIZE_MB = 200
// 匿名以图搜图独立上限：CLIP 仅需 1024px 输入，收紧至 20MB 防止匿名大图 DoS/OOM
export const SEARCH_IMAGE_MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024
export const SEARCH_IMAGE_MAX_FILE_SIZE_MB = 20

export function formatUploadLimit(maxSizeBytes: number = UPLOAD_MAX_FILE_SIZE_BYTES): string {
  return `${(maxSizeBytes / (1024 * 1024)).toFixed(0)}MB`
}

export function formatUploadLimitWithSize(
  maxSizeBytes: number = UPLOAD_MAX_FILE_SIZE_BYTES
): string {
  return `最大 ${formatUploadLimit(maxSizeBytes)}`
}

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/avif',
  'image/heic',
  'image/heif',
  'image/tiff',
] as const

export const ALLOWED_IMAGE_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.jfif',
  '.png',
  '.webp',
  '.gif',
  '.bmp',
  '.avif',
  '.heic',
  '.heif',
  '.tif',
  '.tiff',
] as const

// 同时包含 MIME 与扩展名，避免部分系统/浏览器无法识别 .heic/.heif/.avif/.tiff/.jfif 的 MIME
export const IMAGE_UPLOAD_ACCEPT = [...ALLOWED_IMAGE_MIME_TYPES, ...ALLOWED_IMAGE_EXTENSIONS].join(
  ','
)

export const SUPPORTED_IMAGE_FORMATS_LABEL = 'JPG、PNG、WEBP、GIF、BMP、AVIF、HEIC/HEIF、TIFF'

const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
}

const PRIMARY_IMAGE_EXTENSION_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/avif': '.avif',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'image/tiff': '.tiff',
}

const ALLOWED_MIME_SET = new Set<string>(ALLOWED_IMAGE_MIME_TYPES)
const ALLOWED_EXT_SET = new Set<string>(ALLOWED_IMAGE_EXTENSIONS)

function extractNormalizedExtension(nameOrPath: string): string {
  const normalized = (nameOrPath || '').trim().toLowerCase()
  const baseName = normalized.slice(
    Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\')) + 1
  )
  // 排除无后缀文件及隐藏文件（如 ".jpg"），与 Node path.extname 行为保持一致
  const dotIndex = baseName.lastIndexOf('.')
  return dotIndex > 0 ? baseName.slice(dotIndex) : ''
}

export function getImageMimeTypeByExtension(extOrPath: string): string | null {
  const normalized = (extOrPath || '').trim().toLowerCase()
  const ext =
    normalized.startsWith('.') && !normalized.includes('/') && !normalized.includes('\\')
      ? normalized
      : extractNormalizedExtension(normalized)
  return IMAGE_MIME_BY_EXTENSION[ext] ?? null
}

export function getImageExtensionByMimeType(mimeType: string): string | null {
  return PRIMARY_IMAGE_EXTENSION_BY_MIME[(mimeType || '').trim().toLowerCase()] ?? null
}

/**
 * 推导图片文件的有效 MIME：仅当浏览器返回空字符串或 application/octet-stream 时，
 * 按合法扩展名推导具体 MIME；若明确传入非法非空 MIME（如 text/plain），直接返回 fallback。
 */
export function resolveImageMimeType(
  file: { type?: string; name: string },
  fallback = 'image/jpeg'
): string {
  const mime = (file.type || '').trim().toLowerCase()
  if (!mime || mime === 'application/octet-stream') {
    return getImageMimeTypeByExtension(file.name) ?? fallback
  }
  return ALLOWED_MIME_SET.has(mime) ? mime : fallback
}

/**
 * 校验待上传图片文件的扩展名与 MIME 类型。
 * 部分系统选择 HEIC/HEIF/TIFF 时浏览器会返回空 MIME 或 application/octet-stream，
 * 此时按合法扩展名放行，由服务端文件头魔数校验最终把关。
 */
export function isAllowedImageFile(file: { type?: string; name: string }): boolean {
  const extension = extractNormalizedExtension(file.name)
  if (!ALLOWED_EXT_SET.has(extension)) {
    return false
  }

  const mime = (file.type || '').toLowerCase().trim()
  if (!mime || mime === 'application/octet-stream') {
    return true
  }
  return ALLOWED_MIME_SET.has(mime)
}

/**
 * 统一校验前端待上传图片的格式与大小，返回可直接展示的错误提示或 null。
 */
export function validateImageUploadFile(
  file: { type?: string; name: string; size: number },
  maxSizeBytes: number = UPLOAD_MAX_FILE_SIZE_BYTES
): string | null {
  if (!isAllowedImageFile(file)) {
    return `请选择 ${SUPPORTED_IMAGE_FORMATS_LABEL} 图片`
  }
  if (file.size > maxSizeBytes) {
    return `图片大小不能超过 ${formatUploadLimit(maxSizeBytes)}`
  }
  return null
}
