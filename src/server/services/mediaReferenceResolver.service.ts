import type { PrismaClient } from '@prisma/client'
import type { MediaHealthReference } from './mediaHealth.service'
import { collectReferences, refsForImageMap } from './mediaHealth.service'
import { chunkArray } from './variantIntegrity'

export interface EnrichedMediaReference extends MediaHealthReference {
  sourceLabel: string
  entityTitle: string | null
  displayLabel: string
  linkPath: string | null
}

export interface ImageMapReferenceDetail {
  imageMapId: string
  md5: string
  localUrl: string
  s3Url: string | null
  externalUrl: string | null
  thumbnailUrl: string | null
  mediaAssets: Array<{
    id: string
    ownerUid: string
    ownerName: string | null
    fileName: string
    storageKey: string | null
    publicUrl: string | null
    status: string
    createdAt: string
  }>
  references: EnrichedMediaReference[]
}

const SOURCE_LABELS: Record<string, string> = {
  User: '用户头像',
  GalleryImage: '图集图片',
  Event: '活动',
  EventPoster: '活动海报',
  Video: '视频封面',
  SongCover: '歌曲封面',
  AlbumCover: '专辑封面',
  MediaAsset: '上传资源',
  WikiPage: '百科页面',
  WikiRevision: '百科历史版本',
  WikiPullRequest: '百科修订请求',
  WikiPullRequestComment: '百科修订评论',
  Post: '论坛帖子',
  PostComment: '评论内容',
  Announcement: '站点公告',
  WikiImageEmbedding: '百科图片向量',
  PostImageEmbedding: '帖子图片向量',
}

type ResolvedMeta = {
  entityTitle: string | null
  displayLabel: string
  linkPath: string | null
}

function getSourceLabel(source: string) {
  return SOURCE_LABELS[source] || source
}

function groupIdsBySource(refs: MediaHealthReference[]): Map<string, string[]> {
  const grouped = new Map<string, Set<string>>()
  for (const ref of refs) {
    if (!ref.id) continue
    let set = grouped.get(ref.source)
    if (!set) {
      set = new Set<string>()
      grouped.set(ref.source, set)
    }
    set.add(ref.id)
  }
  const result = new Map<string, string[]>()
  for (const [source, set] of grouped.entries()) {
    result.set(source, [...set])
  }
  return result
}

async function queryChunked<T>(
  ids: string[],
  loader: (chunk: string[]) => Promise<T[]>
): Promise<T[]> {
  if (ids.length === 0) return []
  const chunks = chunkArray(ids, 500)
  const results = await Promise.all(chunks.map((chunk) => loader(chunk)))
  return results.flat()
}

async function resolveReferenceMetaMap(
  prisma: PrismaClient,
  references: MediaHealthReference[]
): Promise<Map<string, ResolvedMeta>> {
  const metaByKey = new Map<string, ResolvedMeta>()
  if (references.length === 0) return metaByKey

  const idsBySource = groupIdsBySource(references)
  const getIds = (source: string) => idsBySource.get(source) ?? []
  const setMeta = (source: string, id: string, meta: ResolvedMeta) => {
    metaByKey.set(`${source}:${id}`, meta)
  }

  const [
    eventPosters,
    events,
    galleryImages,
    songCovers,
    albumCovers,
    wikiPages,
    wikiRevisions,
    wikiPullRequests,
    wikiPrComments,
    posts,
    postComments,
    videos,
    users,
    announcements,
    wikiEmbeddings,
    postEmbeddings,
  ] = await Promise.all([
    queryChunked(getIds('EventPoster'), (ids) =>
      prisma.eventPoster.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          sortOrder: true,
          name: true,
          event: { select: { id: true, title: true, slug: true } },
        },
      })
    ),
    queryChunked(getIds('Event'), (ids) =>
      prisma.event.findMany({
        where: { id: { in: ids } },
        select: { id: true, title: true, slug: true },
      })
    ),
    queryChunked(getIds('GalleryImage'), (ids) =>
      prisma.galleryImage.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          sortOrder: true,
          gallery: { select: { id: true, title: true, slug: true } },
        },
      })
    ),
    queryChunked(getIds('SongCover'), (ids) =>
      prisma.songCover.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          songDocId: true,
          song: { select: { docId: true, title: true } },
        },
      })
    ),
    queryChunked(getIds('AlbumCover'), (ids) =>
      prisma.albumCover.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          albumDocId: true,
          album: { select: { docId: true, title: true } },
        },
      })
    ),
    queryChunked(getIds('WikiPage'), (ids) =>
      prisma.wikiPage.findMany({
        where: { id: { in: ids } },
        select: { id: true, title: true, slug: true },
      })
    ),
    queryChunked(getIds('WikiRevision'), (ids) =>
      prisma.wikiRevision.findMany({
        where: { id: { in: ids } },
        select: { id: true, title: true, pageSlug: true },
      })
    ),
    queryChunked(getIds('WikiPullRequest'), (ids) =>
      prisma.wikiPullRequest.findMany({
        where: { id: { in: ids } },
        select: { id: true, title: true, pageSlug: true },
      })
    ),
    queryChunked(getIds('WikiPullRequestComment'), (ids) =>
      prisma.wikiPullRequestComment.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          pr: { select: { id: true, title: true, pageSlug: true } },
        },
      })
    ),
    queryChunked(getIds('Post'), (ids) =>
      prisma.post.findMany({
        where: { id: { in: ids } },
        select: { id: true, title: true, slug: true },
      })
    ),
    queryChunked(getIds('PostComment'), (ids) =>
      prisma.postComment.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          post: { select: { id: true, title: true, slug: true } },
          gallery: { select: { id: true, title: true, slug: true } },
        },
      })
    ),
    queryChunked(getIds('Video'), (ids) =>
      prisma.video.findMany({
        where: { id: { in: ids } },
        select: { id: true, title: true },
      })
    ),
    queryChunked(getIds('User'), (ids) =>
      prisma.user.findMany({
        where: { uid: { in: ids } },
        select: { uid: true, displayName: true, publicId: true },
      })
    ),
    queryChunked(getIds('Announcement'), (ids) =>
      prisma.announcement.findMany({
        where: { id: { in: ids } },
        select: { id: true, content: true },
      })
    ),
    queryChunked(getIds('WikiImageEmbedding'), (ids) =>
      prisma.wikiImageEmbedding.findMany({
        where: { id: { in: ids } },
        select: { id: true, wikiPageSlug: true },
      })
    ),
    queryChunked(getIds('PostImageEmbedding'), (ids) =>
      prisma.postImageEmbedding.findMany({
        where: { id: { in: ids } },
        select: { id: true, postId: true },
      })
    ),
  ])

  for (const row of eventPosters) {
    const title = row.event?.title || null
    const order = Number.isFinite(row.sortOrder) ? `（第 ${row.sortOrder + 1} 张）` : ''
    setMeta('EventPoster', row.id, {
      entityTitle: title,
      displayLabel: title ? `活动海报 · ${title}${order}` : `活动海报 #${row.id.slice(0, 8)}`,
      linkPath: row.event?.slug ? `/events/${encodeURIComponent(row.event.slug)}` : null,
    })
  }

  for (const row of events) {
    setMeta('Event', row.id, {
      entityTitle: row.title,
      displayLabel: `活动 · ${row.title}`,
      linkPath: row.slug ? `/events/${encodeURIComponent(row.slug)}` : null,
    })
  }

  for (const row of galleryImages) {
    const title = row.gallery?.title || null
    const order = Number.isFinite(row.sortOrder) ? `（第 ${row.sortOrder + 1} 张）` : ''
    setMeta('GalleryImage', row.id, {
      entityTitle: title,
      displayLabel: title ? `图集 · ${title}${order}` : `图集图片 #${row.id.slice(0, 8)}`,
      linkPath: row.gallery?.slug
        ? `/gallery/${encodeURIComponent(row.gallery.slug)}`
        : row.gallery?.id
          ? `/gallery/${encodeURIComponent(row.gallery.id)}`
          : null,
    })
  }

  for (const row of songCovers) {
    const title = row.song?.title || null
    setMeta('SongCover', row.id, {
      entityTitle: title,
      displayLabel: title ? `歌曲封面 · ${title}` : `歌曲封面 #${row.id.slice(0, 8)}`,
      linkPath: row.songDocId ? `/music/${encodeURIComponent(row.songDocId)}` : null,
    })
  }

  for (const row of albumCovers) {
    const title = row.album?.title || null
    setMeta('AlbumCover', row.id, {
      entityTitle: title,
      displayLabel: title ? `专辑封面 · ${title}` : `专辑封面 #${row.id.slice(0, 8)}`,
      linkPath: row.albumDocId ? `/album/${encodeURIComponent(row.albumDocId)}` : null,
    })
  }

  for (const row of wikiPages) {
    setMeta('WikiPage', row.id, {
      entityTitle: row.title,
      displayLabel: `百科 · ${row.title}`,
      linkPath: row.slug ? `/wiki/${encodeURIComponent(row.slug)}` : null,
    })
  }

  for (const row of wikiRevisions) {
    setMeta('WikiRevision', row.id, {
      entityTitle: row.title,
      displayLabel: `百科历史版本 · ${row.title}`,
      linkPath: row.pageSlug ? `/wiki/${encodeURIComponent(row.pageSlug)}` : null,
    })
  }

  for (const row of wikiPullRequests) {
    setMeta('WikiPullRequest', row.id, {
      entityTitle: row.title,
      displayLabel: `百科修订请求 · ${row.title}`,
      linkPath: row.pageSlug ? `/wiki/${encodeURIComponent(row.pageSlug)}` : null,
    })
  }

  for (const row of wikiPrComments) {
    const title = row.pr?.title || null
    setMeta('WikiPullRequestComment', row.id, {
      entityTitle: title,
      displayLabel: title ? `百科修订评论 · ${title}` : `百科修订评论 #${row.id.slice(0, 8)}`,
      linkPath: row.pr?.pageSlug ? `/wiki/${encodeURIComponent(row.pr.pageSlug)}` : null,
    })
  }

  for (const row of posts) {
    setMeta('Post', row.id, {
      entityTitle: row.title,
      displayLabel: `帖子 · ${row.title}`,
      linkPath: row.slug ? `/forum/${encodeURIComponent(row.slug)}` : null,
    })
  }

  for (const row of postComments) {
    if (row.post) {
      setMeta('PostComment', row.id, {
        entityTitle: row.post.title,
        displayLabel: `帖子评论 · ${row.post.title}`,
        linkPath: row.post.slug ? `/forum/${encodeURIComponent(row.post.slug)}` : null,
      })
    } else if (row.gallery) {
      setMeta('PostComment', row.id, {
        entityTitle: row.gallery.title,
        displayLabel: `图集评论 · ${row.gallery.title}`,
        linkPath: row.gallery.slug ? `/gallery/${encodeURIComponent(row.gallery.slug)}` : null,
      })
    }
  }

  for (const row of videos) {
    setMeta('Video', row.id, {
      entityTitle: row.title,
      displayLabel: `视频封面 · ${row.title}`,
      linkPath: '/videos',
    })
  }

  for (const row of users) {
    const name = row.displayName || row.uid
    setMeta('User', row.uid, {
      entityTitle: name,
      displayLabel: `用户头像 · ${name}`,
      linkPath: `/users/${encodeURIComponent(row.publicId || row.uid)}`,
    })
  }

  for (const row of announcements) {
    const snippet = row.content.trim().slice(0, 32)
    setMeta('Announcement', row.id, {
      entityTitle: snippet || null,
      displayLabel: snippet ? `公告 · ${snippet}` : `公告 #${row.id.slice(0, 8)}`,
      linkPath: '/announcements',
    })
  }

  for (const row of wikiEmbeddings) {
    setMeta('WikiImageEmbedding', row.id, {
      entityTitle: row.wikiPageSlug,
      displayLabel: `百科图片向量 · ${row.wikiPageSlug}`,
      linkPath: `/wiki/${encodeURIComponent(row.wikiPageSlug)}`,
    })
  }

  for (const row of postEmbeddings) {
    setMeta('PostImageEmbedding', row.id, {
      entityTitle: row.postId,
      displayLabel: `帖子图片向量 · ${row.postId}`,
      linkPath: null,
    })
  }

  return metaByKey
}

function formatEnrichedReferences(
  references: MediaHealthReference[],
  metaByKey: Map<string, ResolvedMeta>,
  dedupe: boolean
): EnrichedMediaReference[] {
  const result: EnrichedMediaReference[] = []
  const seen = dedupe ? new Set<string>() : null

  for (const ref of references) {
    const sourceLabel = getSourceLabel(ref.source)
    const meta = ref.id ? metaByKey.get(`${ref.source}:${ref.id}`) : undefined
    const displayLabel =
      meta?.displayLabel ||
      (ref.id ? `${sourceLabel} #${ref.id.slice(0, 10)}` : `${sourceLabel}（${ref.field}）`)
    if (seen) {
      const key = `${ref.source}:${ref.id || ''}:${ref.field}:${displayLabel}`
      if (seen.has(key)) continue
      seen.add(key)
    }

    result.push({
      ...ref,
      sourceLabel,
      entityTitle: meta?.entityTitle ?? null,
      displayLabel,
      linkPath: meta?.linkPath ?? null,
    })
  }

  return result
}

/**
 * 批量为单组媒体引用补充人类可读的业务标题和跳转路径
 */
export async function enrichMediaReferences(
  prisma: PrismaClient,
  references: MediaHealthReference[],
  dedupe = true
): Promise<EnrichedMediaReference[]> {
  if (references.length === 0) return []
  const metaByKey = await resolveReferenceMetaMap(prisma, references)
  return formatEnrichedReferences(references, metaByKey, dedupe)
}

/**
 * 一次性批量解析多条媒体记录的引用，并对每条记录内部独立去重（避免跨记录同实体引用丢失）
 */
export async function enrichMediaReferenceGroups(
  prisma: PrismaClient,
  groups: MediaHealthReference[][]
): Promise<EnrichedMediaReference[][]> {
  if (groups.length === 0) return []
  const allRefs = groups.flat()
  if (allRefs.length === 0) return groups.map(() => [])
  const metaByKey = await resolveReferenceMetaMap(prisma, allRefs)
  return groups.map((refs) => formatEnrichedReferences(refs, metaByKey, true))
}

/**
 * 查询单张规范图片（ImageMap）的关联上传资源与全站业务引用溯源
 */
export async function getImageMapReferenceDetail(
  prisma: PrismaClient,
  imageMapId: string
): Promise<ImageMapReferenceDetail | null> {
  const imageMap = await prisma.imageMap.findUnique({
    where: { id: imageMapId },
    select: {
      id: true,
      md5: true,
      localUrl: true,
      s3Url: true,
      externalUrl: true,
      thumbnailUrl: true,
      mediaAssets: {
        where: { status: { not: 'deleted' } },
        select: {
          id: true,
          ownerUid: true,
          fileName: true,
          storageKey: true,
          publicUrl: true,
          status: true,
          createdAt: true,
          owner: { select: { displayName: true } },
        },
        orderBy: { createdAt: 'desc' },
      },
    },
  })

  if (!imageMap) return null

  const index = await collectReferences(prisma, 'strict')
  const rawRefs = refsForImageMap(imageMap, index)

  // 也聚合挂在关联 MediaAsset 上的结构化引用（如 EventPoster.assetId / GalleryImage.assetId）
  for (const asset of imageMap.mediaAssets) {
    const assetRefs = index.mediaAssetIds.get(asset.id) || []
    rawRefs.push(...assetRefs)
    if (asset.storageKey) {
      rawRefs.push(...(index.storageKeys.get(asset.storageKey) || []))
    }
    if (asset.publicUrl) {
      rawRefs.push(...(index.urls.get(asset.publicUrl.trim()) || []))
    }
  }

  // 排除自身 MediaAsset -> ImageMap 内部回指，仅向管理员展示真实业务引用
  const businessRefs = rawRefs.filter((ref) => ref.source !== 'MediaAsset')
  const enriched = await enrichMediaReferences(prisma, businessRefs)

  return {
    imageMapId: imageMap.id,
    md5: imageMap.md5,
    localUrl: imageMap.localUrl,
    s3Url: imageMap.s3Url,
    externalUrl: imageMap.externalUrl,
    thumbnailUrl: imageMap.thumbnailUrl,
    mediaAssets: imageMap.mediaAssets.map((asset) => ({
      id: asset.id,
      ownerUid: asset.ownerUid,
      ownerName: asset.owner?.displayName ?? null,
      fileName: asset.fileName,
      storageKey: asset.storageKey,
      publicUrl: asset.publicUrl,
      status: asset.status,
      createdAt: asset.createdAt.toISOString(),
    })),
    references: enriched,
  }
}
