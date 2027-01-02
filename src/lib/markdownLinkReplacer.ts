/**
 * Markdown 资源链接替换工具
 *
 * 功能：
 * - 扫描 Markdown 内容中的所有资源链接（图片、文件等）
 * - 根据映射规则替换链接地址
 * - 支持批量处理 Wiki 页面内容
 * - 保留原始格式，仅替换链接
 */

export interface LinkMapping {
  /** 原始链接地址（非正则模式下必须匹配整个 URL） */
  oldUrl: string
  /** 新链接地址 */
  newUrl: string
  /** 是否使用正则匹配（默认 false 为 URL 精确匹配） */
  useRegex?: boolean
}

export interface ReplaceResult {
  /** 替换后的内容 */
  content: string
  /** 是否发生了替换 */
  replaced: boolean
  /** 替换的链接数量 */
  replaceCount: number
  /** 替换详情 */
  replacements: Array<{
    oldUrl: string
    newUrl: string
    type: 'image' | 'link' | 'reference'
  }>
}

export interface ScanResult {
  /** 发现的图片链接 */
  images: string[]
  /** 发现的普通链接 */
  links: string[]
  /** 发现的引用式链接 */
  references: Array<{ id: string; url: string }>
}

// 分离 URL 与其前缀，替换时保留链接文字、标题和标签属性。
const inlineDestination =
  /(!?\[[^\]\r\n]*\]\([ \t]*<?)([^>\s)]+)(?:>)?(?:[ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*'))?[ \t]*\)/g
const referenceDestination = /^( {0,3}\[([^\]\r\n]+)\]:[ \t]*<?)([^>\s]+)/gm
const htmlDestination = /(<(img|a)\b[^>]*?\s)(src|href)\s*=\s*(["'])(.*?)\4/gi

type Destination = {
  start: number
  url: string
  type: ReplaceResult['replacements'][number]['type']
  referenceId?: string
}

function getDestinations(content: string): Destination[] {
  const destinations: Destination[] = []
  for (const match of content.matchAll(inlineDestination)) {
    destinations.push({
      start: match.index + match[1].length,
      url: match[2],
      type: match[1].startsWith('!') ? 'image' : 'link',
    })
  }
  for (const match of content.matchAll(referenceDestination)) {
    destinations.push({
      start: match.index + match[1].length,
      url: match[3],
      type: 'reference',
      referenceId: match[2],
    })
  }
  for (const match of content.matchAll(htmlDestination)) {
    const isImage = match[2].toLowerCase() === 'img'
    if (match[3].toLowerCase() !== (isImage ? 'src' : 'href')) continue
    destinations.push({
      start: match.index + match[0].length - match[5].length - 1,
      url: match[5],
      type: isImage ? 'image' : 'link',
    })
  }
  return destinations
}

export function scanMarkdownLinks(content: string): ScanResult {
  const images = new Set<string>()
  const links = new Set<string>()
  const references: ScanResult['references'] = []
  for (const { url, type, referenceId } of getDestinations(content)) {
    if (referenceId !== undefined) references.push({ id: referenceId, url })
    else if (type === 'image') images.add(url)
    else links.add(url)
  }
  return { images: [...images], links: [...links], references }
}

export type LinkResolver = (url: string) => string | undefined

export function replaceMarkdownLinks(
  content: string,
  mappings: LinkMapping[] | LinkResolver
): ReplaceResult {
  const replacements: ReplaceResult['replacements'] = []
  const replaceExact = (text: string, resolve: LinkResolver) => {
    const destinations = getDestinations(text).sort((a, b) => a.start - b.start)
    let cursor = 0
    let output = ''
    for (const { start, url, type } of destinations) {
      if (start < cursor) continue
      const newUrl = resolve(url)
      if (!newUrl || newUrl === url) continue
      output += text.slice(cursor, start) + newUrl
      cursor = start + url.length
      replacements.push({ oldUrl: url, newUrl, type })
    }
    return cursor ? output + text.slice(cursor) : text
  }

  let newContent = content
  if (typeof mappings === 'function') {
    newContent = replaceExact(content, mappings)
  } else {
    const exact = new Map<string, string>()
    for (const { oldUrl, newUrl, useRegex } of mappings) {
      if (!useRegex) {
        if (!exact.has(oldUrl)) exact.set(oldUrl, newUrl)
        continue
      }
      if (exact.size) {
        newContent = replaceExact(newContent, (url) => exact.get(url))
        exact.clear()
      }
      try {
        const regex = new RegExp(oldUrl, 'g')
        const count = newContent.match(regex)?.length ?? 0
        if (count) {
          newContent = newContent.replace(regex, newUrl)
          for (let index = 0; index < count; index++) {
            replacements.push({ oldUrl, newUrl, type: 'link' })
          }
        }
      } catch {
        console.error(`Invalid regex pattern: ${oldUrl}`)
      }
    }
    if (exact.size) newContent = replaceExact(newContent, (url) => exact.get(url))
  }
  return {
    content: newContent,
    replaced: replacements.length > 0,
    replaceCount: replacements.length,
    replacements,
  }
}

export interface LinkDistribution {
  localLinks: string[]
  externalLinks: string[]
  s3Links: string[]
  unknownLinks: string[]
}

export function analyzeLinkDistribution(
  content: string,
  classify?: (url: string) => 'local' | 's3' | 'external' | undefined
): LinkDistribution {
  const allLinks = new Set(getDestinations(content).map(({ url }) => url))

  const localLinks: string[] = []
  const externalLinks: string[] = []
  const s3Links: string[] = []
  const unknownLinks: string[] = []

  for (const link of allLinks) {
    const storage = classify?.(link) ?? defaultLinkStorage(link)
    if (storage === 'local') {
      localLinks.push(link)
    } else if (storage === 's3') {
      s3Links.push(link)
    } else if (storage === 'external') {
      externalLinks.push(link)
    } else {
      unknownLinks.push(link)
    }
  }

  return {
    localLinks,
    externalLinks,
    s3Links,
    unknownLinks,
  }
}

function defaultLinkStorage(link: string) {
  if (link.startsWith('/uploads/') || link.startsWith('./') || link.startsWith('../'))
    return 'local'
  if (!/^https?:\/\/|^\/\//i.test(link)) return undefined
  try {
    const { hostname } = new URL(link, 'https://localhost')
    return /(^|\.)s3[.-]/i.test(hostname) ? 's3' : 'external'
  } catch {
    return undefined
  }
}
