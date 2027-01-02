import type { Router } from 'express'
import { createRouter } from '../utils/typed-router'
import { requireAdmin } from '../middleware/auth'
import { adminAlbumTrackReorderSchema, adminBatchAlbumCoversSchema, validateBody } from '../schemas'
import {
  prisma,
  toAlbumResponse,
  toSongResponse,
  toPostResponse,
  addAlbumCoverFromAsset,
  buildPostVisibilityWhere,
  parsePostSort,
  parseMusicPlatform,
  normalizeTrackDiscPayload,
  parseInteger,
  createPaginationMeta,
  parseBoolean,
  normalizeOptionalDateOnly,
  applyAlbumTracksToRelations,
  normalizeMusicExternalSourceInputs,
  findDuplicateAlbumSources,
  invalidateMusicContentCaches,
  enhancedCache,
  ensureTextLimit,
  softDeleteData,
  allocateNumericSlug,
  isNumericSlug,
  buildTagFilterWhere,
} from '../utils'
import { MediaAssetRequestError, releaseMediaAsset } from '../services/mediaAssetService'
import { getImagePreferenceCached } from '../services/imagePreference.service'
import { musicCoverDeliverySelect } from '../services/mediaDelivery.service'
import { getMediaDeliveryCacheGeneration } from '../utils/cache'
import { queueS3ThumbnailCleanup } from '../services/mediaLifecycle.persistence'
import type { AuthenticatedRequest } from '../types'
import { CONTENT_LIMITS } from '../../lib/contentLimits'
import { normalizeStringListInput } from '../../lib/musicCredits'
import { normalizeTagFilter } from '../../lib/tagFilters'

const router = createRouter()

type AlbumListSortOrder = 'asc' | 'desc'

function parseAlbumListSortOrder(value: unknown): AlbumListSortOrder {
  return value === 'asc' || value === 'desc' ? value : 'desc'
}

function ensureAlbumTextLimits(
  res: Parameters<typeof ensureTextLimit>[0],
  input: Record<string, unknown>
) {
  const tags = normalizeStringListInput(input.tags)
  if (tags.some((item) => item.length > CONTENT_LIMITS.music.tag)) {
    res.status(400).json({ error: `标签单项长度不能超过 ${CONTENT_LIMITS.music.tag} 个字符` })
    return false
  }
  if (tags.length > CONTENT_LIMITS.music.tags) {
    res.status(400).json({ error: `标签最多 ${CONTENT_LIMITS.music.tags} 个` })
    return false
  }

  return (
    ensureTextLimit(res, input.title, '专辑标题', CONTENT_LIMITS.album.title) &&
    ensureTextLimit(res, input.artist, '艺人', CONTENT_LIMITS.album.artist) &&
    ensureTextLimit(res, input.description, '专辑描述', CONTENT_LIMITS.album.description) &&
    ensureTextLimit(res, input.name, 'Disc 名称', CONTENT_LIMITS.album.discName)
  )
}

async function deleteAlbumCoverById(albumDocId: string, coverId: string) {
  const [album, cover] = await Promise.all([
    prisma.album.findUnique({ where: { docId: albumDocId }, select: { coverId: true } }),
    prisma.albumCover.findFirst({
      where: {
        id: coverId,
        albumDocId,
      },
    }),
  ])

  if (!cover) return false

  await prisma.$transaction(async (tx) => {
    const deleted = await tx.albumCover.delete({ where: { id: cover.id } })
    await queueS3ThumbnailCleanup(tx, deleted)
  })

  if (cover.assetId) {
    await releaseMediaAsset(cover.assetId)
  }

  const remaining = await prisma.albumCover.findMany({
    where: { albumDocId },
    orderBy: { sortOrder: 'asc' },
    select: {
      id: true,
      isDefault: true,
    },
  })

  if (!remaining.length && album?.coverId === coverId) {
    await prisma.album.update({
      where: { docId: albumDocId },
      data: { coverId: null },
    })
  } else if (album?.coverId === coverId || cover.isDefault) {
    const fallback = remaining.find((item) => item.isDefault) || remaining[0]
    if (fallback && album?.coverId === coverId) {
      await prisma.album.update({
        where: { docId: albumDocId },
        data: { coverId: fallback.id },
      })
    }
    if (fallback && !fallback.isDefault) {
      await prisma.albumCover.update({
        where: { id: fallback.id },
        data: { isDefault: true },
      })
    }
  }

  return true
}

// Albums list
router.get('/', async (req: AuthenticatedRequest, res) => {
  try {
    const platform = parseMusicPlatform(req.query.platform)
    const filter = normalizeTagFilter(req.query.tag, req.query.tagMode)
    const limit = parseInteger(req.query.limit, 20, { min: 1, max: 100 })
    const page = parseInteger(req.query.page, 1, { min: 1 })
    const skip = (page - 1) * limit
    const sortOrder = parseAlbumListSortOrder(req.query.sortOrder)

    const cacheKey = !req.authUser
      ? `album_list:${getMediaDeliveryCacheGeneration()}:${platform || 'all'}:${sortOrder}:${page}:${limit}:${JSON.stringify([filter.tags, filter.mode])}`
      : null
    if (cacheKey) {
      const cached = enhancedCache.get(cacheKey)
      if (cached) {
        res.json(cached)
        return
      }
    }

    const where = {
      deletedAt: null,
      ...(platform ? { externalSources: { some: { platform } } } : {}),
      ...buildTagFilterWhere(filter),
    }

    const [albums, total] = await Promise.all([
      prisma.album.findMany({
        where,
        select: {
          docId: true,
          slug: true,
          title: true,
          artist: true,
          description: true,
          tags: true,
          coverId: true,
          releaseDate: true,
          createdAt: true,
          updatedAt: true,
          covers: {
            orderBy: { sortOrder: 'asc' },
            select: {
              id: true,
              publicUrl: true,
              ...musicCoverDeliverySelect,
              isDefault: true,
              sortOrder: true,
            },
          },
          externalSources: {
            orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
          },
          _count: {
            select: {
              songRelations: {
                where: { song: { deletedAt: null } },
              },
            },
          },
        },
        orderBy: [
          { releaseDate: { sort: sortOrder, nulls: 'last' } },
          { createdAt: 'desc' },
          { docId: 'asc' },
        ],
        take: limit,
        skip,
      }),
      prisma.album.count({ where }),
    ])

    const imagePreference = await getImagePreferenceCached()
    const result = {
      albums: albums.map((album) => ({
        ...toAlbumResponse(album, imagePreference),
        trackCount: album._count.songRelations,
      })),
      ...createPaginationMeta(total, page, limit, albums.length),
    }

    if (cacheKey) {
      enhancedCache.set(cacheKey, result, 120)
    }

    res.json(result)
  } catch (error) {
    console.error('Fetch albums error:', error)
    res.status(500).json({ error: '获取专辑失败' })
  }
})

router.get('/tags', async (_req, res) => {
  const rows = await prisma.$queryRaw<Array<{ tag: string }>>`
    SELECT DISTINCT album_tag.tag AS tag
    FROM "Album"
    CROSS JOIN LATERAL jsonb_array_elements_text("Album"."tags") AS album_tag(tag)
    WHERE "Album"."deletedAt" IS NULL AND btrim(album_tag.tag) <> ''
  `
  const tags = rows.map((row) => row.tag).sort((a, b) => a.localeCompare(b, 'zh-CN'))
  res.json({ tags })
})

// Get album by public numeric slug
router.get('/:slug', async (req: AuthenticatedRequest, res) => {
  try {
    if (!isNumericSlug(req.params.slug)) {
      res.status(404).json({ error: '专辑不存在' })
      return
    }

    let album = await prisma.album.findUnique({
      where: { slug: req.params.slug },
      include: {
        covers: {
          orderBy: { sortOrder: 'asc' },
          include: { asset: musicCoverDeliverySelect.asset },
        },
        externalSources: {
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        },
      },
    })

    if (!album || album.deletedAt) {
      res.status(404).json({ error: '专辑不存在' })
      return
    }

    const relations = await prisma.songAlbumRelation.findMany({
      where: { albumDocId: album.docId, song: { deletedAt: null } },
      include: {
        song: {
          include: {
            covers: {
              orderBy: { sortOrder: 'asc' },
              include: { asset: musicCoverDeliverySelect.asset },
            },
            albumRelations: {
              where: { album: { deletedAt: null } },
              include: {
                album: {
                  include: {
                    covers: {
                      orderBy: { sortOrder: 'asc' },
                      include: { asset: musicCoverDeliverySelect.asset },
                    },
                  },
                },
              },
              orderBy: [{ discNumber: 'asc' }, { trackOrder: 'asc' }],
            },
            externalSources: {
              orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
            },
          },
        },
      },
      orderBy: [{ discNumber: 'asc' }, { trackOrder: 'asc' }],
    })

    const favoritedMusicSet = new Set<string>()
    if (req.authUser && relations.length) {
      const favorites = await prisma.favorite.findMany({
        where: {
          userUid: req.authUser.uid,
          targetType: 'music',
          targetId: { in: relations.map((item) => item.songDocId) },
        },
        select: { targetId: true },
      })
      favorites.forEach((item) => favoritedMusicSet.add(item.targetId))
    }

    const imagePreference = await getImagePreferenceCached()
    const tracks = relations.map((relation) => ({
      ...toSongResponse(relation.song, {
        imagePreference,
        favoritedByMe: favoritedMusicSet.has(relation.songDocId),
        excludeLyric: true,
        excludeDescription: true,
      }),
      trackOrder: relation.trackOrder,
      discNumber: relation.discNumber,
    }))

    const albumResponse = toAlbumResponse(
      {
        ...album,
        songRelations: relations,
      },
      imagePreference
    )

    res.json({
      album: {
        ...albumResponse,
        id: album.docId,
        tracks,
        discs: normalizeTrackDiscPayload(album.tracks),
      },
    })
  } catch (error) {
    console.error('Fetch album detail error:', error)
    res.status(500).json({ error: '获取专辑详情失败' })
  }
})

// Get album posts
router.get('/:id/posts', async (req: AuthenticatedRequest, res) => {
  try {
    const docId = req.params.id
    const album = await prisma.album.findUnique({
      where: { docId },
      select: { deletedAt: true },
    })
    if (!album || album.deletedAt) {
      res.status(404).json({ error: '专辑不存在' })
      return
    }
    const limit = parseInteger(req.query.limit, 20, { min: 1, max: 100 })
    const sort = parsePostSort(req.query.sort)
    const visibilityWhere = buildPostVisibilityWhere(req.authUser)

    const where = {
      albumDocId: docId,
      ...visibilityWhere,
    }

    let orderBy: Array<Record<string, 'asc' | 'desc'>>
    if (sort === 'hot') {
      orderBy = [{ hotScore: 'desc' }, { updatedAt: 'desc' }]
    } else if (sort === 'recommended') {
      orderBy = [{ commentsCount: 'desc' }, { likesCount: 'desc' }, { updatedAt: 'desc' }]
    } else {
      orderBy = [{ updatedAt: 'desc' }]
    }

    const posts = await prisma.post.findMany({
      where,
      orderBy,
      take: limit,
    })

    const likedPostSet = new Set<string>()
    const favoritedPostSet = new Set<string>()
    if (req.authUser && posts.length) {
      const [likedPosts, favoritedPosts] = await Promise.all([
        prisma.postLike.findMany({
          where: {
            userUid: req.authUser.uid,
            postId: { in: posts.map((item) => item.id) },
          },
          select: { postId: true },
        }),
        prisma.favorite.findMany({
          where: {
            userUid: req.authUser.uid,
            targetType: 'post',
            targetId: { in: posts.map((item) => item.id) },
          },
          select: { targetId: true },
        }),
      ])
      likedPosts.forEach((item) => likedPostSet.add(item.postId))
      favoritedPosts.forEach((item) => favoritedPostSet.add(item.targetId))
    }

    res.json({
      posts: posts.map((post) => ({
        ...toPostResponse(post),
        likedByMe: likedPostSet.has(post.id),
        favoritedByMe: favoritedPostSet.has(post.id),
      })),
    })
  } catch (error) {
    console.error('Fetch album posts error:', error)
    res.status(500).json({ error: '获取专辑关联帖子失败' })
  }
})

// Create album
router.post('/', requireAdmin, async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    const artist = typeof body.artist === 'string' ? body.artist.trim() : ''
    const description = typeof body.description === 'string' ? body.description.trim() : null
    const hasReleaseDate = Object.prototype.hasOwnProperty.call(body, 'releaseDate')
    const releaseDate = hasReleaseDate ? normalizeOptionalDateOnly(body.releaseDate) : null
    const tracks = normalizeTrackDiscPayload(body.tracks)
    const sources = normalizeMusicExternalSourceInputs(body.sources)
    if (!ensureAlbumTextLimits(res, body)) {
      return
    }
    if (releaseDate === undefined) {
      res.status(400).json({ error: '发行日期格式无效' })
      return
    }

    if (!title || !artist) {
      res.status(400).json({ error: '缺少专辑信息' })
      return
    }

    // 同一平台 id 可被多张专辑共享，重复时只提醒不拒绝。
    // 必须先检查再创建：若并行，新建专辑自身的来源行会被当成重复上报。
    const duplicateSources = await findDuplicateAlbumSources(sources)

    const created = await prisma.$transaction(async (tx) => {
      const slug = await allocateNumericSlug(tx, 'Album')
      return tx.album.create({
        data: {
          slug,
          title,
          artist,
          description,
          tags: normalizeStringListInput(body.tags),
          releaseDate,
          tracks,
          ...(sources.length
            ? {
                externalSources: {
                  create: sources.map((source) => ({
                    resourceType: 'album' as const,
                    platform: source.platform,
                    sourceId: source.sourceId,
                    sourceUrl: source.sourceUrl,
                    isPrimary: source.isPrimary,
                  })),
                },
              }
            : {}),
        },
        include: {
          covers: {
            orderBy: { sortOrder: 'asc' },
            include: { asset: musicCoverDeliverySelect.asset },
          },
          externalSources: {
            orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
          },
          songRelations: {
            include: {
              song: {
                select: {
                  docId: true,
                  slug: true,
                  title: true,
                  artists: true,
                  coverId: true,
                  coverAlbumDocId: true,
                  covers: {
                    orderBy: { sortOrder: 'asc' },
                    include: { asset: musicCoverDeliverySelect.asset },
                  },
                  albumRelations: {
                    include: {
                      album: {
                        include: {
                          covers: {
                            orderBy: { sortOrder: 'asc' },
                            include: { asset: musicCoverDeliverySelect.asset },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      })
    })

    if (tracks.length) {
      await applyAlbumTracksToRelations(created.docId, tracks)
    }

    res.status(201).json({
      album: toAlbumResponse(created, await getImagePreferenceCached()),
      duplicates: duplicateSources,
    })
    invalidateMusicContentCaches()
  } catch (error) {
    console.error('Create album error:', error)
    res.status(500).json({ error: '创建专辑失败' })
  }
})

// Update album
router.patch('/:docId', requireAdmin, async (req, res) => {
  try {
    const docId = req.params.docId
    const existing = await prisma.album.findUnique({ where: { docId } })
    if (!existing || existing.deletedAt) {
      res.status(404).json({ error: '专辑不存在' })
      return
    }

    const body = (req.body || {}) as Record<string, unknown>
    const updateData: Record<string, unknown> = {}

    if (typeof body.title === 'string') {
      const title = body.title.trim()
      if (!title) {
        res.status(400).json({ error: '专辑标题不能为空' })
        return
      }
      updateData.title = title
    }
    if (typeof body.artist === 'string') {
      const artist = body.artist.trim()
      if (!artist) {
        res.status(400).json({ error: '艺人不能为空' })
        return
      }
      updateData.artist = artist
    }
    if (typeof body.description === 'string' || body.description === null)
      updateData.description = body.description
    if (Object.prototype.hasOwnProperty.call(body, 'releaseDate')) {
      const releaseDate = normalizeOptionalDateOnly(body.releaseDate)
      if (releaseDate === undefined) {
        res.status(400).json({ error: '发行日期格式无效' })
        return
      }
      updateData.releaseDate = releaseDate
    }
    if (!ensureAlbumTextLimits(res, body)) {
      return
    }
    if (Object.prototype.hasOwnProperty.call(body, 'tags')) {
      updateData.tags = normalizeStringListInput(body.tags)
    }

    const normalizedTracks =
      body.tracks === undefined ? undefined : normalizeTrackDiscPayload(body.tracks)
    if (normalizedTracks !== undefined) {
      updateData.tracks = normalizedTracks
    }

    const shouldReplaceSources = Object.prototype.hasOwnProperty.call(body, 'sources')
    const sources = shouldReplaceSources ? normalizeMusicExternalSourceInputs(body.sources) : []
    const duplicateSourcesPromise = shouldReplaceSources
      ? findDuplicateAlbumSources(sources, docId).catch((error) => {
          console.warn('重复来源检查失败，跳过提醒:', error)
          return []
        })
      : Promise.resolve([])
    const [, duplicateSources] = await Promise.all([
      prisma.$transaction(async (tx) => {
        await tx.album.update({
          where: { docId },
          data: updateData,
        })
        if (normalizedTracks !== undefined) {
          await applyAlbumTracksToRelations(docId, normalizedTracks, tx)
        }
        if (shouldReplaceSources) {
          await tx.musicExternalSource.deleteMany({
            where: { resourceType: 'album', albumDocId: docId },
          })
          if (sources.length) {
            await tx.musicExternalSource.createMany({
              data: sources.map((source) => ({
                resourceType: 'album',
                albumDocId: docId,
                platform: source.platform,
                sourceId: source.sourceId,
                sourceUrl: source.sourceUrl,
                isPrimary: source.isPrimary,
              })),
            })
          }
        }
      }),
      duplicateSourcesPromise,
    ])

    const updated = await prisma.album.findUniqueOrThrow({
      where: { docId },
      include: {
        covers: {
          orderBy: { sortOrder: 'asc' },
          include: { asset: musicCoverDeliverySelect.asset },
        },
        externalSources: {
          orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        },
        songRelations: {
          include: {
            song: {
              select: {
                docId: true,
                slug: true,
                title: true,
                artists: true,
                coverId: true,
                coverAlbumDocId: true,
                covers: {
                  orderBy: { sortOrder: 'asc' },
                  include: { asset: musicCoverDeliverySelect.asset },
                },
                albumRelations: {
                  include: {
                    album: {
                      include: {
                        covers: {
                          orderBy: { sortOrder: 'asc' },
                          include: { asset: musicCoverDeliverySelect.asset },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          orderBy: [{ discNumber: 'asc' }, { trackOrder: 'asc' }],
        },
      },
    })

    res.json({
      album: toAlbumResponse(updated, await getImagePreferenceCached()),
      duplicates: duplicateSources,
    })
    invalidateMusicContentCaches()
  } catch (error) {
    console.error('Update album error:', error)
    res.status(500).json({ error: '更新专辑失败' })
  }
})

// Delete album
router.delete('/:docId', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const docId = req.params.docId
    const album = await prisma.album.findUnique({
      where: { docId },
      include: {
        covers: true,
      },
    })
    if (!album || album.deletedAt) {
      res.status(404).json({ error: '专辑不存在' })
      return
    }

    await prisma.$transaction(async (tx) => {
      await tx.album.update({
        where: { docId },
        data: softDeleteData(req.authUser!.uid),
      })
      await tx.moderationLog.create({
        data: {
          targetType: 'album',
          targetId: docId,
          action: 'delete',
          operatorUid: req.authUser!.uid,
          note: null,
        },
      })
    })

    res.json({ success: true })
    invalidateMusicContentCaches()
  } catch (error) {
    console.error('Delete album error:', error)
    res.status(500).json({ error: '删除专辑失败' })
  }
})

// Get album covers
router.get('/:docId/covers', async (req, res) => {
  try {
    const album = await prisma.album.findUnique({
      where: { docId: req.params.docId },
      select: {
        deletedAt: true,
        covers: {
          orderBy: { sortOrder: 'asc' },
          select: {
            id: true,
            assetId: true,
            storageKey: true,
            publicUrl: true,
            thumbnailUrl: true,
            isDefault: true,
            sortOrder: true,
          },
        },
      },
    })

    if (!album || album.deletedAt) {
      res.status(404).json({ error: '专辑不存在' })
      return
    }

    res.json({
      covers: (album.covers || []).map((cover) => ({
        id: cover.id,
        assetId: cover.assetId,
        storageKey: cover.storageKey,
        url: cover.publicUrl,
        thumbnailUrl: cover.thumbnailUrl,
        isDefault: cover.isDefault,
        sortOrder: cover.sortOrder,
      })),
    })
  } catch (error) {
    console.error('Fetch album covers error:', error)
    res.status(500).json({ error: '获取专辑封面失败' })
  }
})

// Add album cover
router.post('/:docId/covers', requireAdmin, async (req, res) => {
  try {
    const albumDocId = req.params.docId
    const assetId = typeof req.body?.assetId === 'string' ? req.body.assetId.trim() : ''
    const isDefault = parseBoolean(req.body?.isDefault, false)

    if (!assetId) {
      res.status(400).json({ error: '缺少 assetId' })
      return
    }

    const album = await prisma.album.findUnique({ where: { docId: albumDocId } })
    if (!album || album.deletedAt) {
      res.status(404).json({ error: '专辑不存在' })
      return
    }

    const cover = await addAlbumCoverFromAsset(albumDocId, assetId, isDefault)

    res.status(201).json({
      cover: {
        id: cover.id,
        assetId: cover.assetId,
        storageKey: cover.storageKey,
        url: cover.publicUrl,
        thumbnailUrl: cover.thumbnailUrl,
        isDefault: cover.isDefault,
        sortOrder: cover.sortOrder,
      },
    })
    invalidateMusicContentCaches()
  } catch (error) {
    if (error instanceof MediaAssetRequestError) {
      res.status(error.statusCode).json({ error: error.message })
      return
    }
    console.error('Create album cover error:', error)
    res.status(500).json({ error: '添加专辑封面失败' })
  }
})

// Delete album cover
router.delete(
  '/:docId/covers',
  requireAdmin,
  validateBody(adminBatchAlbumCoversSchema),
  async (req, res) => {
    try {
      const albumDocId = req.params.docId
      const album = await prisma.album.findUnique({
        where: { docId: albumDocId },
        select: { docId: true, deletedAt: true },
      })
      if (!album || album.deletedAt) {
        res.status(404).json({ error: '专辑不存在' })
        return
      }

      let deleted = 0
      for (const coverId of req.body.coverIds as string[]) {
        if (await deleteAlbumCoverById(albumDocId, coverId)) {
          deleted++
        }
      }

      if (deleted === 0) {
        res.status(404).json({ error: '封面不存在' })
        return
      }

      invalidateMusicContentCaches()
      res.json({ success: true, deleted })
    } catch (error) {
      console.error('Delete album covers error:', error)
      res.status(500).json({ error: '删除专辑封面失败' })
    }
  }
)
router.delete('/:docId/covers/:coverId', requireAdmin, async (req, res) => {
  try {
    const { docId: albumDocId, coverId } = req.params
    const album = await prisma.album.findUnique({
      where: { docId: albumDocId },
      select: { deletedAt: true },
    })
    if (!album || album.deletedAt) {
      res.status(404).json({ error: '专辑不存在' })
      return
    }
    const deleted = await deleteAlbumCoverById(albumDocId, coverId)
    if (!deleted) {
      res.status(404).json({ error: '封面不存在' })
      return
    }

    invalidateMusicContentCaches()
    res.json({ success: true })
  } catch (error) {
    console.error('Delete album cover error:', error)
    res.status(500).json({ error: '删除专辑封面失败' })
  }
})

// Set default album cover
router.patch('/:docId/covers/:coverId/default', requireAdmin, async (req, res) => {
  try {
    const { docId: albumDocId, coverId } = req.params
    const album = await prisma.album.findUnique({
      where: { docId: albumDocId },
      select: { deletedAt: true },
    })
    if (!album || album.deletedAt) {
      res.status(404).json({ error: '专辑不存在' })
      return
    }
    const cover = await prisma.albumCover.findFirst({
      where: {
        id: coverId,
        albumDocId,
      },
    })
    if (!cover) {
      res.status(404).json({ error: '封面不存在' })
      return
    }

    await prisma.albumCover.updateMany({
      where: { albumDocId },
      data: { isDefault: false },
    })
    await prisma.albumCover.update({
      where: { id: coverId },
      data: { isDefault: true },
    })
    await prisma.album.update({
      where: { docId: albumDocId },
      data: { coverId },
    })
    invalidateMusicContentCaches()

    res.json({ success: true })
  } catch (error) {
    console.error('Set album default cover error:', error)
    res.status(500).json({ error: '设置默认封面失败' })
  }
})

// Sync album covers to songs
router.post('/:docId/sync-covers-to-songs', requireAdmin, async (req, res) => {
  try {
    const albumDocId = req.params.docId
    const songDocIdsRaw = Array.isArray(req.body?.songDocIds) ? req.body.songDocIds : []
    const songDocIds = songDocIdsRaw
      .filter((item: unknown): item is string => typeof item === 'string')
      .map((item: string) => item.trim())
      .filter(Boolean)

    const album = await prisma.album.findUnique({
      where: { docId: albumDocId },
      include: {
        covers: true,
      },
    })
    if (!album || album.deletedAt) {
      res.status(404).json({ error: '专辑不存在' })
      return
    }

    const hasDisplayCover = Boolean(
      album.covers.find((item) => item.id === album.coverId) ||
      album.covers.find((item) => item.isDefault) ||
      album.covers[0]
    )
    if (!hasDisplayCover) {
      res.status(400).json({ error: '专辑没有可同步的封面' })
      return
    }

    const relations = await prisma.songAlbumRelation.findMany({
      where: {
        albumDocId,
        ...(songDocIds.length ? { songDocId: { in: songDocIds } } : {}),
      },
      select: {
        songDocId: true,
      },
    })

    const targetSongDocIds = relations.map((item) => item.songDocId)
    if (!targetSongDocIds.length) {
      res.status(400).json({ error: '没有可同步的歌曲' })
      return
    }

    await prisma.musicTrack.updateMany({
      where: {
        docId: { in: targetSongDocIds },
      },
      data: {
        coverId: null,
        coverAlbumDocId: albumDocId,
      },
    })
    invalidateMusicContentCaches()

    res.json({
      success: true,
      syncedCount: targetSongDocIds.length,
    })
  } catch (error) {
    console.error('Sync album covers error:', error)
    res.status(500).json({ error: '同步专辑封面失败' })
  }
})

// Create album disc
router.post('/:docId/discs', requireAdmin, async (req, res) => {
  try {
    const docId = req.params.docId
    const album = await prisma.album.findUnique({ where: { docId } })
    if (!album || album.deletedAt) {
      res.status(404).json({ error: '专辑不存在' })
      return
    }

    const tracks = normalizeTrackDiscPayload(album.tracks)
    const requestedDisc = parseInteger(req.body?.discNumber, 0, { min: 1, max: 20 })
    const nextDisc = requestedDisc || (tracks.length ? tracks[tracks.length - 1].disc + 1 : 1)
    if (tracks.some((item) => item.disc === nextDisc)) {
      res.status(400).json({ error: 'Disc 已存在' })
      return
    }

    const discName =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim()
        : `Disc ${nextDisc}`
    if (!ensureTextLimit(res, discName, 'Disc 名称', CONTENT_LIMITS.album.discName)) {
      return
    }
    tracks.push({
      disc: nextDisc,
      name: discName,
      songs: [],
    })
    tracks.sort((a, b) => a.disc - b.disc)

    await prisma.album.update({
      where: { docId },
      data: {
        tracks,
      },
    })

    res.status(201).json({
      disc: {
        disc: nextDisc,
        name: discName,
      },
    })
  } catch (error) {
    console.error('Create album disc error:', error)
    res.status(500).json({ error: '新增 Disc 失败' })
  }
})

// Delete album disc
router.delete('/:docId/discs/:discNumber', requireAdmin, async (req, res) => {
  try {
    const docId = req.params.docId
    const discNumber = parseInteger(req.params.discNumber, 0, { min: 1, max: 20 })
    if (!discNumber) {
      res.status(400).json({ error: 'Disc 参数无效' })
      return
    }

    const album = await prisma.album.findUnique({ where: { docId } })
    if (!album || album.deletedAt) {
      res.status(404).json({ error: '专辑不存在' })
      return
    }

    const tracks = normalizeTrackDiscPayload(album.tracks)
    const target = tracks.find((item) => item.disc === discNumber)
    if (!target) {
      res.status(404).json({ error: 'Disc 不存在' })
      return
    }
    if (target.songs.length) {
      res.status(400).json({ error: 'Disc 下仍有歌曲，无法删除' })
      return
    }

    const nextTracks = tracks.filter((item) => item.disc !== discNumber)
    await prisma.album.update({
      where: { docId },
      data: {
        tracks: nextTracks,
      },
    })

    res.json({ success: true })
  } catch (error) {
    console.error('Delete album disc error:', error)
    res.status(500).json({ error: '删除 Disc 失败' })
  }
})

// Reorder album tracks
router.patch(
  '/:docId/tracks/reorder',
  requireAdmin,
  validateBody(adminAlbumTrackReorderSchema),
  async (req, res) => {
    try {
      const docId = req.params.docId
      const album = await prisma.album.findUnique({
        where: { docId },
        select: { deletedAt: true },
      })
      if (!album || album.deletedAt) {
        res.status(404).json({ error: '专辑不存在' })
        return
      }

      const tracks = normalizeTrackDiscPayload(req.body.tracks)
      const requested = tracks.flatMap((disc) =>
        disc.songs.map((song) => ({
          songDocId: song.songDocId,
          discNumber: disc.disc,
          trackOrder: song.trackOrder,
        }))
      )
      const requestedIds = requested.map((song) => song.songDocId)
      const result = await prisma.$transaction(async (tx) => {
        const updated = await tx.album.updateMany({
          where: { docId, deletedAt: null, updatedAt: new Date(req.body.updatedAt) },
          data: { tracks },
        })
        if (!updated.count) return 'conflict'

        const validCount = await tx.musicTrack.count({
          where: { docId: { in: requestedIds }, deletedAt: null },
        })
        if (validCount !== requestedIds.length) throw new Error('INVALID_ALBUM_TRACKS')

        const existing = await tx.songAlbumRelation.findMany({
          where: { albumDocId: docId, song: { deletedAt: null } },
          select: {
            id: true,
            songDocId: true,
            isDisplay: true,
            discNumber: true,
            trackOrder: true,
          },
        })
        const bySong = new Map(existing.map((relation) => [relation.songDocId, relation]))
        const requestedSet = new Set(requestedIds)
        const removed = existing.filter((relation) => !requestedSet.has(relation.songDocId))
        if (removed.length) {
          await tx.songAlbumRelation.deleteMany({
            where: { id: { in: removed.map((item) => item.id) } },
          })
        }
        for (const relation of removed.filter((item) => item.isDisplay)) {
          const remaining = await tx.songAlbumRelation.findMany({
            where: { songDocId: relation.songDocId, album: { deletedAt: null } },
            orderBy: [{ discNumber: 'asc' }, { trackOrder: 'asc' }],
          })
          if (remaining.length && !remaining.some((item) => item.isDisplay)) {
            await tx.songAlbumRelation.update({
              where: { id: remaining[0].id },
              data: { isDisplay: true },
            })
          }
        }
        for (const song of requested) {
          const relation = bySong.get(song.songDocId)
          if (relation) {
            if (
              relation.discNumber !== song.discNumber ||
              relation.trackOrder !== song.trackOrder
            ) {
              await tx.songAlbumRelation.update({
                where: { id: relation.id },
                data: { discNumber: song.discNumber, trackOrder: song.trackOrder },
              })
            }
          } else {
            await tx.songAlbumRelation.create({
              data: { ...song, albumDocId: docId, isDisplay: false },
            })
          }
        }
        return 'saved'
      })
      if (result === 'conflict') {
        res.status(409).json({ error: '专辑已更新，请重新加载后再保存' })
        return
      }

      invalidateMusicContentCaches()
      res.json({ success: true })
    } catch (error) {
      if (error instanceof Error && error.message === 'INVALID_ALBUM_TRACKS') {
        res.status(400).json({ error: '曲目包含不存在或已删除的歌曲' })
        return
      }
      console.error('Reorder album tracks error:', error)
      res.status(500).json({ error: '重排专辑曲目失败' })
    }
  }
)

// Sync display to songs
router.post('/:docId/sync-display-to-songs', requireAdmin, async (req, res) => {
  try {
    const albumDocId = req.params.docId
    const relationRows = await prisma.songAlbumRelation.findMany({
      where: { albumDocId },
      orderBy: [{ discNumber: 'asc' }, { trackOrder: 'asc' }],
    })

    if (!relationRows.length) {
      res.json({ success: true, updated: 0 })
      return
    }

    const songDocIdsRaw = Array.isArray(req.body?.songDocIds) ? req.body.songDocIds : []
    const selectedSongDocIds = songDocIdsRaw
      .filter((item: unknown): item is string => typeof item === 'string')
      .map((item: string) => item.trim())
      .filter(Boolean)

    const targetSongDocIds = selectedSongDocIds.length
      ? relationRows
          .map((item) => item.songDocId)
          .filter((id: string) => selectedSongDocIds.includes(id))
      : relationRows.map((item) => item.songDocId)

    if (!targetSongDocIds.length) {
      res.json({ success: true, updated: 0 })
      return
    }

    await prisma.songAlbumRelation.updateMany({
      where: { songDocId: { in: targetSongDocIds } },
      data: { isDisplay: false },
    })

    await prisma.songAlbumRelation.updateMany({
      where: {
        albumDocId,
        songDocId: { in: targetSongDocIds },
      },
      data: { isDisplay: true },
    })

    await prisma.musicTrack.updateMany({
      where: { docId: { in: targetSongDocIds } },
      data: {
        displayAlbumMode: 'linked',
      },
    })
    invalidateMusicContentCaches()

    res.json({ success: true, updated: targetSongDocIds.length })
  } catch (error) {
    console.error('Sync display album info error:', error)
    res.status(500).json({ error: '同步展示专辑失败' })
  }
})

export function registerAlbumsRoutes(app: Router) {
  app.use('/api/albums', router)
}
