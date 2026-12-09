import type { Router } from 'express'
import { Prisma } from '@prisma/client'
import { createRouter } from '../utils/typed-router'
import { requireAdmin } from '../middleware/auth'
import { asyncHandler } from '../middleware/asyncHandler'
import { validateBody, eventWriteSchema } from '../schemas'
import type { AuthenticatedRequest } from '../types'
import { prisma } from '../prisma'
import { CONTENT_LIMITS } from '../../lib/contentLimits'
import { normalizeTagFilter } from '../../lib/tagFilters'
import {
  allocateNumericSlug,
  parsePagination,
  createPaginationMeta,
  softDeleteData,
  restoreDeleteData,
  toEventResponse,
  toEventListResponse,
  invalidateTicketListingCaches,
  isNumericSlug,
  logger,
  buildTagFilterWhere,
} from '../utils'
import {
  cleanupUnusedMediaAssetById,
  cleanupUntrackedUploadImageByUrl,
} from '../services/mediaAssetCleanupService'
import {
  getCanonicalMediaUrl,
  getReadyMediaAssets,
  MediaAssetRequestError,
  releaseMediaAsset,
  toCoverMediaData,
} from '../services/mediaAssetService'
import type { EventWriteInput } from '../schemas/event.schema'

const router = createRouter()

const eventInclude = {
  coverAsset: { include: { imageMap: true } },
  createdBy: { select: { displayName: true } },
  updatedBy: { select: { displayName: true } },
  posters: {
    orderBy: { sortOrder: 'asc' as const },
    include: { asset: { include: { imageMap: true } } },
  },
}

function deriveEventSortFields(timeSlots: EventWriteInput['timeSlots']) {
  const values = timeSlots
    .flatMap((slot) => [slot.start, slot.end])
    .filter((value): value is string => Boolean(value))
    .sort()

  return {
    sortStart: values[0] || null,
    sortEnd: values[values.length - 1] || null,
  }
}

async function resolveEventMediaData(
  coverAssetId: string | null | undefined,
  posters: EventWriteInput['posters'],
  tx: Prisma.TransactionClient,
  currentEventId?: string
) {
  const existingIds = posters
    .filter((poster): poster is { imageId: string } => 'imageId' in poster)
    .map((poster) => poster.imageId)
  const posterAssetIds = posters
    .filter((poster): poster is { assetId: string } => 'assetId' in poster)
    .map((poster) => poster.assetId)

  if (new Set(existingIds).size !== existingIds.length) {
    throw new MediaAssetRequestError(400, '海报列表包含重复图片')
  }
  if (new Set(posterAssetIds).size !== posterAssetIds.length) {
    throw new MediaAssetRequestError(400, '海报列表包含重复资源')
  }

  const existingPosters =
    existingIds.length && currentEventId
      ? await tx.eventPoster.findMany({
          where: { id: { in: existingIds }, eventId: currentEventId },
          select: {
            id: true,
            assetId: true,
            url: true,
            name: true,
            asset: { select: { imageMapId: true } },
          },
        })
      : []
  if (existingPosters.length !== existingIds.length) {
    throw new MediaAssetRequestError(400, '海报列表包含无效图片')
  }

  // 合并封面与新海报资产 ID 一次性按序加锁读取，消除交叉死锁与重复查询
  const combinedAssetIds = [...(coverAssetId ? [coverAssetId] : []), ...posterAssetIds]
  const assetMap = new Map(
    (await getReadyMediaAssets(tx, combinedAssetIds)).map((asset) => [asset.id, asset])
  )
  const cover = toCoverMediaData(coverAssetId ? assetMap.get(coverAssetId) : null)
  const posterMap = new Map(existingPosters.map((poster) => [poster.id, poster]))
  const createData = posters.map((poster, index) => {
    if ('imageId' in poster) {
      const existing = posterMap.get(poster.imageId)
      if (!existing) throw new MediaAssetRequestError(400, '海报列表包含无效图片')
      return {
        id: existing.id,
        assetId: existing.assetId,
        imageMapId: existing.asset?.imageMapId || `legacy:${existing.id}`,
        url: existing.url,
        name: existing.name,
        sortOrder: index,
      }
    }

    const asset = assetMap.get(poster.assetId)
    if (!asset) throw new MediaAssetRequestError(400, '海报列表包含无效资源')
    return {
      assetId: asset.id,
      imageMapId: asset.imageMapId,
      url: getCanonicalMediaUrl(asset),
      name: `poster-${index + 1}`,
      sortOrder: index,
    }
  })

  if (new Set(createData.map((poster) => poster.imageMapId)).size !== createData.length) {
    throw new MediaAssetRequestError(400, '海报列表包含重复图片内容')
  }
  return {
    cover,
    posterCreateData: createData.map(({ imageMapId: _imageMapId, ...poster }) => poster),
  }
}
function isString(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.length > 0
}

type EventListSortOrder = 'asc' | 'desc' | 'upcoming'

function parseEventSortOrder(value: unknown): EventListSortOrder {
  return value === 'asc' || value === 'upcoming' ? value : 'desc'
}

function getLocalTodayValue() {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

// 状态活动置顶；upcoming 模式再按未来、过去和无时间活动分页。
async function findEventsInUpcomingOrder(
  where: Prisma.EventWhereInput,
  skip: number,
  take: number
) {
  const today = getLocalTodayValue()
  const statusWhere = { ...where, timeStatus: { not: null } }
  const futureWhere = { ...where, sortStart: { gte: today }, timeStatus: null }
  const pastWhere = { ...where, sortStart: { lt: today }, timeStatus: null }

  const statusEvents = await prisma.event.findMany({
    where: statusWhere,
    include: eventInclude,
    orderBy: [{ timeStatus: 'asc' }, { createdAt: 'desc' }],
    skip,
    take,
  })
  if (statusEvents.length === take) return statusEvents

  // 状态桶不足一页时，先折算其数量，再继续读取有明确时间的活动。
  const statusCount =
    statusEvents.length > 0
      ? skip + statusEvents.length
      : await prisma.event.count({ where: statusWhere })
  const futureSkip = Math.max(0, skip - statusCount)
  const future = await prisma.event.findMany({
    where: futureWhere,
    include: eventInclude,
    orderBy: [{ sortStart: 'asc' }, { createdAt: 'desc' }],
    skip: futureSkip,
    take: take - statusEvents.length,
  })
  const merged = [...statusEvents, ...future]
  if (merged.length === take) return merged

  // 未填满时未来桶必然已耗尽：返回数大于 0 说明 futureCount = skip + 返回数，否则需查 count。
  const futureCount =
    future.length > 0
      ? futureSkip + future.length
      : await prisma.event.count({ where: futureWhere })

  const pastSkip = Math.max(0, futureSkip - futureCount)
  const past = await prisma.event.findMany({
    where: pastWhere,
    include: eventInclude,
    orderBy: [{ sortStart: 'desc' }, { createdAt: 'desc' }],
    skip: pastSkip,
    take: take - merged.length,
  })
  const withPast = [...merged, ...past]
  if (withPast.length === take) return withPast

  const pastCount =
    past.length > 0 ? pastSkip + past.length : await prisma.event.count({ where: pastWhere })
  const withoutTime = await prisma.event.findMany({
    where: { ...where, sortStart: null, timeStatus: null },
    include: eventInclude,
    orderBy: [{ createdAt: 'desc' }],
    skip: Math.max(0, skip - statusCount - futureCount - pastCount),
    take: take - withPast.length,
  })
  return [...withPast, ...withoutTime]
}

async function cleanupRemovedAssetReferences(
  removed: Array<{ assetId: string | null; url?: string | null }>
) {
  const assetIds = [...new Set(removed.map((item) => item.assetId).filter(isString))]
  const urlsWithoutAsset = [
    ...new Set(
      removed
        .filter((item) => !item.assetId)
        .map((item) => item.url)
        .filter(isString)
    ),
  ]
  await Promise.all([
    ...assetIds.map((assetId) => cleanupUnusedMediaAssetById(assetId)),
    ...urlsWithoutAsset.map((url) => cleanupUntrackedUploadImageByUrl(url)),
  ])
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { limit, page, offset: skip } = parsePagination(req.query)
    const filter = normalizeTagFilter(req.query.tag, req.query.tagMode)
    const sortOrder = parseEventSortOrder(req.query.sortOrder)
    if (filter.tags.some((tag) => tag.length > CONTENT_LIMITS.event.tag)) {
      res.status(400).json({ error: `标签不能超过${CONTENT_LIMITS.event.tag}个字符` })
      return
    }
    const where: Prisma.EventWhereInput = {
      deletedAt: null,
      ...buildTagFilterWhere(filter),
    }
    const [total, events] = await Promise.all([
      prisma.event.count({ where }),
      sortOrder === 'upcoming'
        ? findEventsInUpcomingOrder(where, skip, limit)
        : prisma.event.findMany({
            where,
            include: eventInclude,
            orderBy: [
              { timeStatus: { sort: 'asc', nulls: 'last' } },
              { sortStart: { sort: sortOrder, nulls: 'last' } },
              { createdAt: 'desc' },
            ],
            skip,
            take: limit,
          }),
    ])

    res.json({
      events: await toEventListResponse(events),
      ...createPaginationMeta(total, page, limit, events.length),
    })
  })
)

router.get(
  '/tags',
  asyncHandler(async (_req, res) => {
    const rows = await prisma.$queryRaw<Array<{ tag: string }>>`
      SELECT DISTINCT event_tag.tag AS tag
      FROM "Event"
      CROSS JOIN LATERAL jsonb_array_elements_text("Event"."tags") AS event_tag(tag)
      WHERE "Event"."deletedAt" IS NULL AND btrim(event_tag.tag) <> ''
    `
    const tags = rows
      .map((row) => row.tag)
      .sort((left, right) => left.localeCompare(right, 'zh-CN'))

    res.json({ tags })
  })
)

router.get(
  '/:slug',
  asyncHandler(async (req, res) => {
    if (!isNumericSlug(req.params.slug)) {
      res.status(404).json({ error: '活动不存在' })
      return
    }

    const event = await prisma.event.findFirst({
      where: { slug: req.params.slug, deletedAt: null },
      include: eventInclude,
    })

    if (!event) {
      res.status(404).json({ error: '活动不存在' })
      return
    }

    res.json({ event: await toEventResponse(event) })
  })
)

router.post(
  '/',
  requireAdmin,
  validateBody(eventWriteSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const input = req.body as EventWriteInput
    const sortFields = deriveEventSortFields(input.timeSlots)
    const event = await prisma.$transaction(async (tx) => {
      const { cover, posterCreateData } = await resolveEventMediaData(
        input.coverAssetId,
        input.posters,
        tx
      )
      const slug = await allocateNumericSlug(tx, 'Event')
      return tx.event.create({
        data: {
          slug,
          title: input.title,
          location: input.location,
          content: input.content,
          timeSlots: input.timeSlots,
          timeStatus: input.timeStatus,
          ticketPrices: input.ticketPrices,
          saleTimes: input.saleTimes,
          lineup: input.lineup,
          tags: input.tags,
          externalLinks: input.externalLinks,
          relatedLinks: input.relatedLinks,
          ...sortFields,
          ...cover,
          createdByUid: req.authUser!.uid,
          updatedByUid: req.authUser!.uid,
          posters: { create: posterCreateData },
        },
        include: eventInclude,
      })
    })
    res.status(201).json({ event: await toEventResponse(event) })
  })
)

router.put(
  '/:id',
  requireAdmin,
  validateBody(eventWriteSchema),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const input = req.body as EventWriteInput
    const sortFields = deriveEventSortFields(input.timeSlots)
    const result = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw(
        Prisma.sql`SELECT id FROM "Event" WHERE id = ${req.params.id} AND "deletedAt" IS NULL FOR UPDATE`
      )
      const current = await tx.event.findFirst({
        where: { id: req.params.id, deletedAt: null },
        include: { posters: true },
      })
      if (!current) return null

      const { cover, posterCreateData } = await resolveEventMediaData(
        input.coverAssetId,
        input.posters,
        tx,
        current.id
      )
      await tx.eventPoster.deleteMany({ where: { eventId: current.id } })
      const event = await tx.event.update({
        where: { id: current.id },
        data: {
          title: input.title,
          location: input.location,
          content: input.content,
          timeSlots: input.timeSlots,
          timeStatus: input.timeStatus,
          ticketPrices: input.ticketPrices,
          saleTimes: input.saleTimes,
          lineup: input.lineup,
          tags: input.tags,
          externalLinks: input.externalLinks,
          relatedLinks: input.relatedLinks,
          ...sortFields,
          ...cover,
          updatedByUid: req.authUser!.uid,
          posters: { create: posterCreateData },
        },
        include: eventInclude,
      })
      return { current, event }
    })
    if (!result) {
      res.status(404).json({ error: '活动不存在' })
      return
    }
    const { current, event } = result

    const nextPosterAssetIds = new Set(
      event.posters.map((poster) => poster.assetId).filter(isString)
    )
    const nextPosterUrlsWithoutAsset = new Set(
      event.posters.filter((poster) => !poster.assetId).map((poster) => poster.url)
    )
    const removedPosterAssets = current.posters
      .filter((poster) =>
        poster.assetId
          ? !nextPosterAssetIds.has(poster.assetId)
          : !nextPosterUrlsWithoutAsset.has(poster.url)
      )
      .map((poster) => ({ assetId: poster.assetId, url: poster.url }))
    const removedCoverAsset =
      current.coverAssetId !== event.coverAssetId || current.coverUrl !== event.coverUrl
        ? [{ assetId: current.coverAssetId, url: current.coverUrl }]
        : []

    await cleanupRemovedAssetReferences([...removedPosterAssets, ...removedCoverAsset]).catch(
      (error) =>
        logger.error({ err: error, eventId: current.id }, 'Cleanup removed event images error')
    )
    invalidateTicketListingCaches()
    res.json({ event: await toEventResponse(event) })
  })
)

router.delete(
  '/:id',
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const deletedEvent = await prisma.$transaction(async (tx) => {
      const event = await tx.event.findFirst({
        where: { id: req.params.id, deletedAt: null },
        select: {
          id: true,
          coverAssetId: true,
          posters: { select: { assetId: true } },
        },
      })
      if (!event) return null
      const updated = await tx.event.updateMany({
        where: { id: event.id, deletedAt: null },
        data: softDeleteData(req.authUser!.uid),
      })
      if (updated.count !== 1) return null
      await tx.moderationLog.create({
        data: {
          targetType: 'event',
          targetId: event.id,
          action: 'delete',
          operatorUid: req.authUser!.uid,
          note: null,
        },
      })
      return event
    })
    if (!deletedEvent) {
      res.status(404).json({ error: '活动不存在' })
      return
    }
    const assetIds = [
      ...new Set([
        ...(deletedEvent.coverAssetId ? [deletedEvent.coverAssetId] : []),
        ...deletedEvent.posters.map((poster) => poster.assetId).filter(isString),
      ]),
    ]
    for (const assetId of assetIds) {
      await releaseMediaAsset(assetId).catch((error) =>
        console.error('Release deleted event media asset error:', error)
      )
    }

    invalidateTicketListingCaches()
    res.json({ success: true })
  })
)

router.post(
  '/:id/restore',
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const current = await prisma.event.findUnique({
      where: { id: req.params.id },
      select: { id: true, deletedAt: true },
    })
    if (!current) {
      res.status(404).json({ error: '活动不存在' })
      return
    }
    if (!current.deletedAt) {
      res.status(400).json({ error: '该记录未被删除' })
      return
    }

    const event = await prisma.$transaction(async (tx) => {
      const restored = await tx.event.update({
        where: { id: req.params.id },
        data: {
          ...restoreDeleteData,
          updatedByUid: req.authUser!.uid,
        },
        include: eventInclude,
      })
      await tx.moderationLog.create({
        data: {
          targetType: 'event',
          targetId: req.params.id,
          action: 'restore',
          operatorUid: req.authUser!.uid,
          note: null,
        },
      })
      return restored
    })

    invalidateTicketListingCaches()
    res.json({ event: await toEventResponse(event) })
  })
)

router.delete(
  '/:id/permanent',
  requireAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const event = await prisma.event.findUnique({
      where: { id: req.params.id },
      include: { posters: true },
    })
    if (!event) {
      res.status(404).json({ error: '活动不存在' })
      return
    }

    await prisma.$transaction(async (tx) => {
      await tx.ticketListing.updateMany({
        where: { eventId: event.id },
        data: { eventId: null, customEventName: event.title },
      })
      await tx.event.delete({ where: { id: event.id } })
      await tx.moderationLog.create({
        data: {
          targetType: 'event',
          targetId: event.id,
          action: 'permanentDelete',
          operatorUid: req.authUser!.uid,
          note: null,
        },
      })
    })
    await cleanupRemovedAssetReferences([
      ...event.posters.map((poster) => ({ assetId: poster.assetId, url: poster.url })),
      { assetId: event.coverAssetId, url: event.coverUrl },
    ]).catch((error) => {
      console.error('Cleanup permanently deleted event images error:', error)
    })

    invalidateTicketListingCaches()
    res.json({ success: true })
  })
)

export function registerEventsRoutes(app: Router) {
  app.use('/api/events', router)
}
