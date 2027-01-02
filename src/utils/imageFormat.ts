/**
 * 图片格式检测和自动选择工具
 * 用于首屏性能优化 - 自动选择最佳图片格式
 */

export type SupportedImageFormat = 'avif' | 'webp' | 'jpeg' | 'png'

export interface ImageFormatSupport {
  avif: boolean
  webp: boolean
  jpeg: boolean
  png: boolean
}

// 缓存格式支持检测结果
let formatSupportCache: ImageFormatSupport | null = null

/**
 * 检测浏览器对各种图片格式的支持
 */
export const detectImageFormatSupport = async (): Promise<ImageFormatSupport> => {
  if (formatSupportCache) {
    return formatSupportCache
  }

  const support: ImageFormatSupport = {
    avif: false,
    webp: false,
    jpeg: true,
    png: true,
  }

  // 检测 AVIF 支持
  try {
    const avifData =
      'data:image/avif;base64,AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADybWV0YQAAAAAAAAAoaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAGxpYmF2aWYAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAABGgAAAB0AAAAoaWluZgAAAAAAAQAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAamlwcnAAAABLaXBjbwAAABRpc3BlAAAAAAAAAAIAAAACAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgQ0MAAAAABNjb2xybmNseAACAAIAAYAAAAAXaXBtYQAAAAAAAAABAAEEAQKDBAAAACVtZGF0EgAKCBgANogQEAwgMg8f8D///8WfhwB8+ErK42A='
    support.avif = await checkImageFormatSupport(avifData)
  } catch {
    support.avif = false
  }

  // 检测 WebP 支持
  try {
    const webpData = 'data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=='
    support.webp = await checkImageFormatSupport(webpData)
  } catch {
    support.webp = false
  }

  formatSupportCache = support
  return support
}

/**
 * 检查特定图片格式是否被支持
 */
const checkImageFormatSupport = (dataUrl: string): Promise<boolean> => {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(true)
    img.onerror = () => resolve(false)
    img.src = dataUrl
  })
}

/**
 * 获取最佳图片格式
 * 优先级：AVIF > WebP > JPEG
 */
export const getBestImageFormat = async (): Promise<SupportedImageFormat> => {
  const support = await detectImageFormatSupport()

  if (support.avif) return 'avif'
  if (support.webp) return 'webp'
  return 'jpeg'
}

const transformCdnOrigins = new Set(
  (import.meta.env?.VITE_IMAGE_TRANSFORM_CDN_ORIGINS ?? '')
    .split(',')
    .map((origin: string) => origin.trim().replace(/\/$/, '').toLowerCase())
    .filter(Boolean)
)
const signedQueryKey =
  /^(?:x-(?:amz|goog|oss|cos)-|q-sign-|(?:sig|signature|x-signature|auth_key|token|policy|key-pair-id)$)/i

function getTransformableUrl(url: string): URL | null {
  if (!transformCdnOrigins.size || !/^https?:\/\//i.test(url)) return null

  try {
    const parsed = new URL(url)
    if (!transformCdnOrigins.has(parsed.origin) || !parsed.href.startsWith(`${parsed.origin}/`)) {
      return null
    }
    for (const name of parsed.searchParams.keys()) {
      if (signedQueryKey.test(name)) return null
    }
    return parsed
  } catch {
    return null
  }
}

function setImageFormat(url: URL, format: SupportedImageFormat, quality: number): void {
  url.searchParams.set('f', format)
  url.searchParams.set('q', String(quality))
}

/** 仅为明确支持 f/q/w 参数的 CDN 修改未签名 URL。 */
export const convertToFormat = (
  url: string,
  format: SupportedImageFormat,
  quality = 80
): string => {
  if (format === 'jpeg') return url
  const parsed = getTransformableUrl(url)
  if (!parsed) return url

  setImageFormat(parsed, format, quality)
  return parsed.href
}

/**
 * 生成响应式图片 srcset
 * 支持多尺寸和格式
 */
export interface ResponsiveImageOptions {
  widths: number[]
  format?: SupportedImageFormat
  quality?: number
}

export const generateSrcSet = (baseUrl: string, options: ResponsiveImageOptions): string => {
  const parsed = getTransformableUrl(baseUrl)
  if (!parsed) return ''

  const { widths, format = 'webp', quality = 80 } = options
  if (format !== 'jpeg') setImageFormat(parsed, format, quality)

  return widths
    .map((width) => {
      parsed.searchParams.set('w', String(width))
      return `${parsed.href} ${width}w`
    })
    .join(', ')
}

/**
 * 检测元素是否在首屏（视口）内
 * 用于自动设置 fetchpriority="high"
 */
export const isInViewport = (element: Element | null, threshold = 0): boolean => {
  if (!element) return false

  const rect = element.getBoundingClientRect()
  const windowHeight = window.innerHeight || document.documentElement.clientHeight
  const windowWidth = window.innerWidth || document.documentElement.clientWidth

  return (
    rect.top >= -threshold &&
    rect.left >= -threshold &&
    rect.bottom <= windowHeight + threshold &&
    rect.right <= windowWidth + threshold
  )
}

/**
 * 检测元素是否在首屏上方（需要优先加载）
 */
export const isAboveTheFold = (element: Element | null): boolean => {
  if (!element) return false

  const rect = element.getBoundingClientRect()
  const windowHeight = window.innerHeight || document.documentElement.clientHeight

  // 元素在视口内或上方，且距离顶部不超过视口高度
  return rect.top < windowHeight && rect.bottom > 0
}

/**
 * 预加载关键图片
 */
export const preloadCriticalImage = (url: string, as: 'image' | 'fetch' = 'image'): void => {
  if (typeof document === 'undefined') return

  const link = document.createElement('link')
  link.rel = 'preload'
  link.as = as
  link.href = url

  if (as === 'image') {
    link.setAttribute('fetchpriority', 'high')
  }

  document.head.appendChild(link)
}

/**
 * 清除格式支持缓存（用于测试）
 */
export const clearFormatSupportCache = (): void => {
  formatSupportCache = null
}

export const getCoverImageSrc = (
  cover: { coverUrl?: string | null; coverThumbnailUrl?: string | null },
  preferOriginal = false
) =>
  preferOriginal
    ? cover.coverUrl || cover.coverThumbnailUrl || ''
    : cover.coverThumbnailUrl || cover.coverUrl || ''
