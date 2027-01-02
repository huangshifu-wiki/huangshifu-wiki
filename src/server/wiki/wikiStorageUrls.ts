import type { StorageType } from '@prisma/client'
import { prisma } from '../prisma'
import { buildS3PublicUrl, getS3BaseUrl, resolveS3ObjectKey } from '../s3/s3Service'
import { runtimeConfigService } from '../services/runtimeConfig.service'

export interface WikiStorageConfig {
  localBaseUrl?: string
  s3BaseUrl?: string
  externalBaseUrl?: string
}

function directoryUrl(base: string | undefined) {
  const trimmed = base?.trim().replace(/\/+$/, '')
  return trimmed ? `${trimmed}/` : undefined
}

interface WikiStorageUrls {
  localPath(url: string): string | undefined
  classify(url: string): StorageType | undefined
  canonicalS3Url(storedUrl: string | null, storedKey: string | null): string | undefined
}

export function wikiStorageUrls(siteUrl?: string, config: WikiStorageConfig = {}): WikiStorageUrls {
  const site = siteUrl ? URL.parse(siteUrl) : null
  const siteOrigin = site?.origin
  const uploadBase = '/uploads/'
  const localBase = directoryUrl(config.localBaseUrl)
  const localOriginBase = localBase && URL.parse(localBase)
  const s3Base = getS3BaseUrl()
  const s3Bases = [directoryUrl(s3Base), directoryUrl(config.s3BaseUrl)]
  const externalBases = [
    directoryUrl(runtimeConfigService.getConfig().lskyBaseUrl),
    directoryUrl(config.externalBaseUrl),
  ]

  function localPath(url: string) {
    if (!url.startsWith('//') && url.startsWith('/')) {
      if (
        url.startsWith(uploadBase) ||
        (localBase?.startsWith('/') && url.startsWith(localBase)) ||
        (localOriginBase && url.startsWith(localOriginBase.pathname))
      ) {
        return url
      }
      return undefined
    }
    if (!/^https?:\/\/|^\/\//i.test(url)) return undefined
    const absolute = URL.parse(url, site?.href)
    if (!absolute || /^(?:https?:)?\/\/[^/]*@/i.test(url)) return undefined
    if (
      (absolute.origin === siteOrigin &&
        (absolute.pathname.startsWith(uploadBase) ||
          (localBase?.startsWith('/') && absolute.pathname.startsWith(localBase)))) ||
      (localOriginBase &&
        absolute.origin === localOriginBase.origin &&
        absolute.pathname.startsWith(localOriginBase.pathname))
    ) {
      return absolute.pathname + absolute.search + absolute.hash
    }
    return undefined
  }

  function classify(url: string): StorageType | undefined {
    if (localPath(url)) return 'local'
    const absolute = url.startsWith('//') && site ? `${site.protocol}${url}` : url
    if (s3Bases.some((base) => base && absolute.startsWith(base))) return 's3'
    if (/^https?:\/\//i.test(absolute) && resolveS3ObjectKey(null, absolute)) return 's3'
    if (externalBases.some((base) => base && absolute.startsWith(base))) return 'external'
    return undefined
  }

  function canonicalS3Url(storedUrl: string | null, storedKey: string | null) {
    if (!s3Base || (!storedUrl && !storedKey)) return undefined
    // 不把无法识别的历史 URL 或其中的旧相对键移植到新域名。
    const key = resolveS3ObjectKey(storedUrl ? null : storedKey, storedUrl)
    return key ? buildS3PublicUrl(key) : undefined
  }

  return { localPath, classify, canonicalS3Url }
}

const thumbnailSelect = {
  thumbnailUrl: true,
  thumbnailS3Url: true,
  thumbnailS3Key: true,
} as const

export async function buildWikiStorageReplacements(
  urls: WikiStorageUrls,
  target: StorageType,
  source?: StorageType
) {
  const [imageMaps, songCovers, albumCovers] = await Promise.all([
    prisma.imageMap.findMany({
      where: { deletedAt: null, retiredAt: null },
      select: { localUrl: true, externalUrl: true, s3Url: true, s3Key: true, ...thumbnailSelect },
    }),
    target === 'external' || source === 'external'
      ? []
      : prisma.songCover.findMany({
          where: { song: { deletedAt: null } },
          select: thumbnailSelect,
        }),
    target === 'external' || source === 'external'
      ? []
      : prisma.albumCover.findMany({
          where: { album: { deletedAt: null } },
          select: thumbnailSelect,
        }),
  ])
  const replacements = new Map<string, string | null>()

  function add(
    local: string | null,
    external: string | null,
    storedS3Url: string | null,
    s3Key: string | null
  ) {
    const canonicalS3 = urls.canonicalS3Url(storedS3Url, s3Key)
    const s3 = canonicalS3 || storedS3Url
    const localStorage = local ? (urls.classify(local) ?? 'external') : undefined
    const known = { local: localStorage === 'local' ? local : null, s3, external }
    const destination = known[target]
    const aliases = new Map<string, boolean>()
    function addAlias(url: string | null | undefined, storage: StorageType) {
      if (url) aliases.set(url, aliases.get(url) || !source || source === storage)
    }
    if (localStorage) addAlias(local, localStorage)
    addAlias(storedS3Url, 's3')
    addAlias(canonicalS3, 's3')
    addAlias(external, 'external')
    for (const [url, eligible] of aliases) register(url, eligible ? destination : null)
  }

  function register(url: string, destination: string | null) {
    const key = urls.localPath(url) ?? url
    const previous = replacements.get(key)
    // 若同一 URL 对应不同资源，不按数据库返回顺序任选一个。
    replacements.set(key, previous === undefined || previous === destination ? destination : null)
  }

  function addThumbnail(row: {
    thumbnailUrl: string | null
    thumbnailS3Url: string | null
    thumbnailS3Key: string | null
  }) {
    add(row.thumbnailUrl, null, row.thumbnailS3Url, row.thumbnailS3Key)
  }

  for (const row of imageMaps) {
    add(row.localUrl, row.externalUrl, row.s3Url, row.s3Key)
    if (target !== 'external' && source !== 'external') addThumbnail(row)
  }
  for (const row of songCovers) addThumbnail(row)
  for (const row of albumCovers) addThumbnail(row)

  return replacements
}
