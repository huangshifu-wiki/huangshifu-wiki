import type { Router } from 'express'
import { Prisma } from '@prisma/client'
import { createRouter } from '../utils/typed-router'
import { requireAdmin } from '../middleware/auth'
import { asyncHandler } from '../middleware/asyncHandler'
import { validateBody, videoWriteSchema } from '../schemas'
import type { VideoWriteInput } from '../schemas'
import type { AuthenticatedRequest } from '../types'
import { prisma } from '../prisma'
import { CONTENT_LIMITS } from '../../lib/contentLimits'
import { normalizeTagFilter } from '../../lib/tagFilters'
import { VIDEO_PLATFORM_PRESETS } from '../../lib/videoFormat'
import {
  parsePagination,
  createPaginationMeta,
  toVideoResponse,
  toVideoListResponse,
  buildTagFilterWhere,
} from '../utils'
import { resolveCoverMediaData } from '../services/mediaAssetService'
import {
  cleanupVideoCover,
  invalidateVideoCaches,
  permanentlyDeleteVideo,
  restoreVideo,
  softDeleteVideo,
  videoInclude,
} from '../services/videoModeration.service'

const router = createRouter()

const PRESET_PLATFORM_ORDER = new Map<string, number>(
  VIDEO_PLATFORM_PRESETS.map((platform, index) => [platform, index])
)

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { limit, page, offset: skip } = parsePagination(req.query)
    const platform = typeof req.query.platform === 'string' ? req.query.platform.trim() : ''
    const filter = normalizeTagFilter(req.query.tag, req.query.tagMode)
    const sortOrder = req.query.sortOrder === 'asc' ? 'asc' : 'desc'

    if (filter.tags.some((tag) => tag.length > CONTENT_LIMITS.video.tag)) {
      res.status(400).json({ error: `标签不能超过${CONTENT_LIMITS.video.tag}个字符` })
      return
    }

    const where: Prisma.VideoWhereInput = {
      deletedAt: null,
      ...(platform ? { platforms: { some: { label: platform } } } : {}),
      ...buildTagFilterWhere(filter),
    }

    const [total, videos] = await Promise.all([
      prisma.video.count({ where }),
      prisma.video.findMany({
        where,
        include: videoInclude,
        orderBy: [
          { videoTime: { sort: sortOrder, nulls: 'last' } },
          { createdAt: 'desc' },
          { id: 'asc' },
        ],
        skip,
        take: limit,
      }),
    ])

    res.json({
      videos: await toVideoListResponse(videos),
      ...createPaginationMeta(total, page, limit, videos.length),
    })
  })
)

router.get(
  '/tags',
  asyncHandler(async (_req, res) => {
    const rows = await prisma.$queryRaw<Array<{ tag: string }>>`
      SELECT DISTINCT video_tag.tag AS tag
      FROM "Video"
      CROSS JOIN LATERAL jsonb_array_elements_text("Video"."tags") AS video_tag(tag)
      WHERE "Video"."deletedAt" IS NULL AND btrim(video_tag.tag) <> ''
    `
    const tags = rows
      .map((row) => row.tag)
      .sort((left, right) => left.localeCompare(right, 'zh-CN'))

    res.json({ tags })
  })
)

router.get(
  '/platforms',
  asyncHandler(async (_req, res) => {
    const rows = await prisma.videoPlatform.groupBy({
      by: ['label'],
      where: { video: { deletedAt: null } },
    })

    const platforms = rows
      .map((row) => row.label)
      .sort((left, right) => {
        const leftOrder = PRESET_PLATFORM_ORDER.get(left)
        const rightOrder = PRESET_PLATFORM_ORDER.get(right)
        if (leftOrder !== undefined && rightOrder !== undefined) return leftOrder - rightOrder
        if (leftOrder !== undefined) return -1
        if (rightOrder !== undefined) return 1
        return left.localeCompare(right, 'zh-CN')
      })

    res.json({ platforms })
  })
)

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const video = await prisma.video.findFirst({
      where: { id: req.params.id, deletedAt: null },
      include: videoInclude,
    })

    if (!video) {
      res.status(404).json({ error: '视频不存在' })
      return
    }

    res.json({ video: await toVideoResponse(video) })
  })
)

router.post(
  '/',
  requireAdmin,
  validateBody(videoWriteSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { coverAssetId, platforms, ...fields } = req.body as VideoWriteInput
    const uid = req.authUser!.uid
    const video = await prisma.$transaction(async (tx) => {
      const cover = await resolveCoverMediaData(tx, coverAssetId)
      return tx.video.create({
        data: {
          ...fields,
          ...cover,
          platforms: {
            createMany: { data: platforms.map((link, position) => ({ ...link, position })) },
          },
          createdByUid: uid,
          updatedByUid: uid,
        },
        include: videoInclude,
      })
    })

    invalidateVideoCaches()
    res.status(201).json({ video: await toVideoResponse(video) })
  })
)

router.put(
  '/:id',
  requireAdmin,
  validateBody(videoWriteSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const { coverAssetId, platforms, ...fields } = req.body as VideoWriteInput
    const { id } = req.params
    const uid = req.authUser!.uid
    const result = await prisma.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<
        Array<{ coverAssetId: string | null; coverUrl: string | null }>
      >`SELECT "coverAssetId", "coverUrl" FROM "Video"
        WHERE id = ${id} AND "deletedAt" IS NULL FOR UPDATE`
      if (!current) return null

      // 未更换封面时跳过无谓行锁与覆盖写
      const cover =
        coverAssetId && coverAssetId === current.coverAssetId
          ? {}
          : await resolveCoverMediaData(tx, coverAssetId)
      const video = await tx.video.update({
        where: { id },
        data: {
          ...fields,
          ...cover,
          updatedByUid: uid,
          platforms: {
            deleteMany: {},
            createMany: { data: platforms.map((link, position) => ({ ...link, position })) },
          },
        },
        include: videoInclude,
      })
      return { current, video }
    })
    if (!result) {
      res.status(404).json({ error: '视频不存在' })
      return
    }
    const { current, video } = result

    invalidateVideoCaches()
    if (current.coverAssetId !== video.coverAssetId || current.coverUrl !== video.coverUrl) {
      await cleanupVideoCover(id, current)
    }
    res.json({ video: await toVideoResponse(video) })
  })
)

router.delete(
  '/:id',
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!(await softDeleteVideo(req.params.id, req.authUser!.uid))) {
      res.status(404).json({ error: '视频不存在' })
      return
    }

    res.json({ success: true })
  })
)

router.post(
  '/:id/restore',
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const video = await restoreVideo(req.params.id, req.authUser!.uid)
    if (!video) {
      res.status(404).json({ error: '视频不存在' })
      return
    }
    if (video === 'active') {
      res.status(400).json({ error: '该记录未被删除' })
      return
    }

    res.json({ video: await toVideoResponse(video) })
  })
)

router.delete(
  '/:id/permanent',
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    if (!(await permanentlyDeleteVideo(req.params.id, req.authUser!.uid))) {
      res.status(404).json({ error: '视频不存在' })
      return
    }

    res.json({ success: true })
  })
)

export function registerVideosRoutes(app: Router) {
  app.use('/api/videos', router)
}
