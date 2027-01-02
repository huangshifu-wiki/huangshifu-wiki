import { buildS3PublicUrl, getS3BaseUrl, resolveS3ObjectKey } from '../s3/s3Service'
import type { ImagePreference } from './imagePreference.service'

export const LOCAL_IMAGE_PREFERENCE: ImagePreference = { strategy: 'local', fallback: true }

export type OriginalImageSources = {
  localUrl: string
  s3Url: string | null
  s3Key?: string | null
  externalUrl: string | null
}

type ThumbnailSources = {
  thumbnailUrl?: string | null
  thumbnailS3Url?: string | null
  thumbnailS3Key?: string | null
}

export const originalImageSourcesSelect = {
  localUrl: true,
  s3Url: true,
  s3Key: true,
  externalUrl: true,
} as const

export const musicCoverDeliverySelect = {
  thumbnailUrl: true,
  thumbnailS3Url: true,
  thumbnailS3Key: true,
  asset: { select: { imageMap: { select: originalImageSourcesSelect } } },
} as const

export function normalizePublicS3Url(
  url: string | null | undefined,
  key: string | null | undefined
) {
  if (url && /^https?:\/\//i.test(url)) {
    // 未知域名或带查询参数的历史地址不改写，避免跨桶误映射或破坏签名。
    if (!key || /[?#]/.test(url)) return url
    const base = getS3BaseUrl()
    if (!base || (url.startsWith(base) && url[base.length] === '/')) return url
    return resolveS3ObjectKey(null, url) === key ? buildS3PublicUrl(key) : url
  }
  if (!url && !key) return null
  const base = getS3BaseUrl()
  if (!base) return null
  const fullKey = resolveS3ObjectKey(key, url)
  if (fullKey) return buildS3PublicUrl(fullKey)
  if (!url || /^(?:\/\/|[a-z][a-z\d+.-]*:)/i.test(url)) return null
  const resolved = resolveS3ObjectKey(null, `${base}/${url.replace(/^\//, '')}`)
  return resolved ? buildS3PublicUrl(resolved) : null
}

export function selectOriginalImageUrl(sources: OriginalImageSources, preference: ImagePreference) {
  const { localUrl, externalUrl, s3Url, s3Key } = sources
  const { strategy, fallback } = preference
  if (strategy === 'local') {
    return localUrl || (fallback ? normalizePublicS3Url(s3Url, s3Key) || externalUrl : null) || null
  }
  if (strategy === 'external') {
    return externalUrl || (fallback ? normalizePublicS3Url(s3Url, s3Key) || localUrl : null) || null
  }
  return normalizePublicS3Url(s3Url, s3Key) || (fallback ? localUrl || externalUrl : null) || null
}

export function selectThumbnailImageUrl(sources: ThumbnailSources, preference: ImagePreference) {
  const { thumbnailUrl, thumbnailS3Url, thumbnailS3Key } = sources
  const { strategy, fallback } = preference
  if (strategy === 'local') {
    return (
      thumbnailUrl ||
      (fallback ? normalizePublicS3Url(thumbnailS3Url, thumbnailS3Key) : null) ||
      null
    )
  }
  // 外部图床只保存原图，使用同策略下的 S3 变体。
  return (
    normalizePublicS3Url(thumbnailS3Url, thumbnailS3Key) || (fallback ? thumbnailUrl || null : null)
  )
}

export type MusicCoverDelivery = ThumbnailSources & {
  publicUrl: string
  asset?: { imageMap: OriginalImageSources | null } | null
}

export function selectMusicCoverUrl(cover: MusicCoverDelivery, preference: ImagePreference) {
  const imageMap = cover.asset?.imageMap
  return imageMap ? selectOriginalImageUrl(imageMap, preference) : cover.publicUrl
}
