import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runtimeConfigService } from '../../src/server/services/runtimeConfig.service'
import {
  scanAllWikiLinks,
  switchWikiStorage,
  updateWikiStorage,
} from '../../src/server/wiki/markdownLinkUpdater'

const db = vi.hoisted(() => ({
  imageMap: { findMany: vi.fn() },
  songCover: { findMany: vi.fn() },
  albumCover: { findMany: vi.fn() },
  wikiPage: { findMany: vi.fn(), update: vi.fn() },
  wikiRevision: { create: vi.fn() },
  $transaction: vi.fn(),
}))
vi.mock('../../src/server/prisma', () => ({ prisma: db }))

const editor = { uid: 'admin-1', displayName: '维护者' }
const preview = { dryRun: true, editor }
const site = 'https://wiki.example.test'
const cdn = 'https://static.example.test/library'
const endpoint = 'https://objects.example.test'
const local = '/uploads/wiki/cover.webp'
const external = 'https://images.example.test/other-filename.webp'
const endpointObject = `${endpoint}/wiki-media/existing/original.webp`
const s3 = `${cdn}/existing/original.webp`
const map = {
  localUrl: local,
  externalUrl: external,
  s3Url: endpointObject,
  s3Key: 'existing/original.webp',
  thumbnailUrl: '/uploads/variants/image/1080h.webp',
  thumbnailS3Url: `${cdn}/rendered/image/1080h.webp`,
  thumbnailS3Key: 'rendered/image/1080h.webp',
}

function page(content: string) {
  db.wikiPage.findMany.mockResolvedValue([{ slug: 'example', title: '示例', content }])
}

function image(url: string) {
  return `![插图](${url})`
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(runtimeConfigService, 'getConfig').mockReturnValue({
    ...runtimeConfigService.getConfig(),
    s3Enabled: true,
    s3PublicDomain: cdn,
    s3EndpointUrl: endpoint,
    s3PublicBucketName: 'wiki-media',
    s3ForcePathStyle: true,
    lskyBaseUrl: 'https://images.example.test',
  })
  db.imageMap.findMany.mockResolvedValue([map])
  db.songCover.findMany.mockResolvedValue([])
  db.albumCover.findMany.mockResolvedValue([])
  db.$transaction.mockImplementation((write: (tx: typeof db) => Promise<void>) => write(db))
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Wiki 链接存储切换', () => {
  it('从精确登记地址及本站本地地址同步到 S3，不改写相似地址或未上传的资源', async () => {
    const unsynced = '/uploads/wiki/pending.webp'
    db.imageMap.findMany.mockResolvedValue([
      map,
      { ...map, localUrl: unsynced, externalUrl: null, s3Key: null, s3Url: null },
    ])
    const content = [
      image(local),
      image(`${site}${local}`),
      image(`//wiki.example.test${local}`),
      `<img src='${external}' />`,
      `[ref]: <${endpointObject}> "原图"`,
      `[longer]: ${external}.bak`,
      image(`${site}.invalid${local}`),
      image(`${local}?different=resource`),
      image(unsynced),
    ].join('\n')
    page(content)

    const result = await updateWikiStorage('s3', site, preview)
    expect(result?.results[0]?.replaceResult?.content).toBe(
      [
        image(s3),
        image(s3),
        image(s3),
        `<img src='${s3}' />`,
        `[ref]: <${s3}> "原图"`,
        `[longer]: ${external}.bak`,
        image(`${site}.invalid${local}`),
        image(`${local}?different=resource`),
        image(unsynced),
      ].join('\n')
    )
    expect(db.wikiPage.update).not.toHaveBeenCalled()
    expect(db.wikiRevision.create).not.toHaveBeenCalled()
  })

  it('同步本地和外部图床时写入实际登记地址，三种已登记缩略图独立切换', async () => {
    const song = {
      thumbnailUrl: '/uploads/variants/songs/cover.webp',
      thumbnailS3Url: `${cdn}/song/cover.webp`,
      thumbnailS3Key: 'song/cover.webp',
    }
    const album = {
      thumbnailUrl: '/uploads/variants/albums/cover.webp',
      thumbnailS3Url: `${cdn}/album/cover.webp`,
      thumbnailS3Key: 'album/cover.webp',
    }
    db.songCover.findMany.mockResolvedValue([song])
    db.albumCover.findMany.mockResolvedValue([album])

    page(
      [external, s3, map.thumbnailS3Url, song.thumbnailS3Url, album.thumbnailS3Url]
        .map(image)
        .join('\n')
    )
    await updateWikiStorage('local', site, { editor })
    const localContent = [local, local, map.thumbnailUrl, song.thumbnailUrl, album.thumbnailUrl]
      .map(image)
      .join('\n')
    expect(db.wikiPage.update).toHaveBeenLastCalledWith({
      where: { slug: 'example' },
      data: { content: localContent, updatedAt: expect.any(Date) },
    })
    expect(db.wikiRevision.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        pageSlug: 'example',
        content: localContent,
        editorUid: editor.uid,
        editorName: editor.displayName,
      }),
    })

    page(localContent)
    const externalPreview = await updateWikiStorage('external', site, preview)
    expect(externalPreview?.results[0]?.replaceResult?.content).toBe(
      [external, external, map.thumbnailUrl, song.thumbnailUrl, album.thumbnailUrl]
        .map(image)
        .join('\n')
    )
  })

  it('仅切换选定来源，扫描识别配置的 CDN、对象存储端点及本站的引用定义', async () => {
    const unknown = `${cdn}/not-registered.webp`
    const unrelated = `https://static.example.test/library-old/unrelated.webp`
    page(
      [
        image(s3),
        image(endpointObject),
        image(external),
        image(unknown),
        image(unrelated),
        `[ref]: ${site}${local}`,
      ].join('\n')
    )
    const scan = await scanAllWikiLinks({ siteUrl: site })
    expect(scan.details[0]?.distribution).toEqual({
      s3Links: [s3, endpointObject, unknown],
      localLinks: [`${site}${local}`],
      externalLinks: [external, unrelated],
      unknownLinks: [],
    })

    const switched = await switchWikiStorage('s3', 'local', undefined, site, preview)
    expect(switched.results[0]?.replaceResult?.content).toBe(
      [
        image(local),
        image(local),
        image(external),
        image(unknown),
        image(unrelated),
        `[ref]: ${site}${local}`,
      ].join('\n')
    )
  })

  it('同一个来源指向不同资源时不选择任意目标', async () => {
    db.imageMap.findMany.mockResolvedValue([
      map,
      { ...map, localUrl: '/uploads/wiki/different.webp', s3Key: null, s3Url: null },
    ])
    page(image(external))

    const result = await updateWikiStorage('local', site, preview)
    expect(result?.results[0]?.replaceResult?.content).toBe(image(external))
  })
})
