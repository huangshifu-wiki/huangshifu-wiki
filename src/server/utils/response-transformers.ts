// API 响应 → DTO 转换器

import { serializeTags } from './parsers'

import {
  resolveSongDisplayAlbum,
  resolveSongCoverUrl,
  resolveAlbumCoverUrl,
  resolveSongCoverThumbnailUrl,
  resolveAlbumCoverThumbnailUrl,
  normalizeSongCustomPlatformLinks,
} from './music'

import { Prisma, UserRole as PrismaUserRole } from '@prisma/client'
import type { MusicPlayableOverride, VariantStatus } from '@prisma/client'
import { normalizeStringListInput } from '../../lib/musicCredits'
import { isPlayableSong } from '../../lib/musicPlayback'
import type { LyricType } from '../../lib/lrcParser'
import { RELATION_TYPE_LABELS } from '../../lib/relationConstants'

import type {
  UserStatus,
  ContentStatus,
  TicketListingType,
  WikiRelationType,
  FavoriteTargetType,
  ModerationTargetType,
  NotificationType,
  BrowsingTargetType,
  PostSortType,
  MusicPlatform,
  DisplayAlbumMode,
  WikiRelationRecord,
  WikiRelationResolved,
  WikiRelationGraphNode,
  WikiRelationGraphEdge,
  MusicTrackWithRelations,
  MusicExternalSourceRecord,
  PlayUrlCacheValue,
  ImportSongInput,
  SongCustomPlatformLink,
  SessionJwtPayload,
  ApiUser,
  AuthenticatedRequest,
  WikiResponseInput,
  WikiRelationPageLite,
  WikiReverseRelationEntry,
  WikiRelationBundle,
  WikiBranchWithPage,
  WikiPullRequestWithRelations,
} from '../types'

import { prisma } from './config'
import { getImagePreferenceCached, type ImagePreference } from '../services/imagePreference.service'
import {
  LOCAL_IMAGE_PREFERENCE,
  originalImageSourcesSelect,
  selectMusicCoverUrl,
  selectOriginalImageUrl,
  selectThumbnailImageUrl,
  type MusicCoverDelivery,
  type OriginalImageSources,
} from '../services/mediaDelivery.service'

// ---------------------------------------------------------------------------
// 内部辅助：serializeRelations 及其依赖链（原 index.ts 局部函数）
// ---------------------------------------------------------------------------

const RELATION_LABEL_TO_TYPE: Record<string, WikiRelationType> = Object.fromEntries(
  Object.entries(RELATION_TYPE_LABELS).map(([type, label]) => [label, type as WikiRelationType])
)

function formatDateOnly(value?: Date | null) {
  return value ? value.toISOString().slice(0, 10) : null
}

function serializeMusicExternalSources(sources: MusicExternalSourceRecord[]) {
  return sources.map((source) => ({
    id: source.id,
    resourceType: source.resourceType,
    platform: source.platform,
    sourceId: source.sourceId,
    sourceUrl: source.sourceUrl,
    isPrimary: source.isPrimary,
    createdAt: source.createdAt.toISOString(),
    updatedAt: source.updatedAt.toISOString(),
  }))
}

function parseBoolean(value: unknown, fallback = false) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const lowered = value.trim().toLowerCase()
    if (lowered === 'true' || lowered === '1') return true
    if (lowered === 'false' || lowered === '0') return false
  }
  if (typeof value === 'number') {
    if (value === 1) return true
    if (value === 0) return false
  }
  return fallback
}

function normalizeWikiSlug(value: unknown) {
  if (typeof value !== 'string') return ''
  return value.trim().toLowerCase()
}

function normalizeWikiRelationType(value: unknown): WikiRelationType | null {
  if (
    value === 'related_person' ||
    value === 'work_relation' ||
    value === 'timeline_relation' ||
    value === 'custom'
  ) {
    return value
  }

  if (typeof value !== 'string') {
    return null
  }

  const normalized = value.trim()
  const mapped = RELATION_LABEL_TO_TYPE[normalized]
  if (mapped) return mapped
  return null
}

function normalizeWikiRelationLabel(value: unknown) {
  if (typeof value !== 'string') {
    return undefined
  }
  const normalized = value.trim()
  if (!normalized) {
    return undefined
  }
  return normalized.slice(0, 60)
}

function normalizeWikiRelationList(value: unknown, sourceSlug?: string): WikiRelationRecord[] {
  if (Array.isArray(value)) {
    return doNormalizeArray(value, sourceSlug)
  }

  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value)
      if (Array.isArray(parsed)) {
        return doNormalizeArray(parsed, sourceSlug)
      }
    } catch {
      // JSON parse failed — fall through to default empty return
    }
  }

  if (value != null && typeof value !== 'string') {
    console.warn(
      '[normalizeWikiRelationList] Unexpected non-array input, data dropped:',
      typeof value
    )
  }

  return [] as WikiRelationRecord[]
}

function doNormalizeArray(value: unknown[], sourceSlug: string | undefined): WikiRelationRecord[] {
  const normalizedSourceSlug = normalizeWikiSlug(sourceSlug)
  const deduped = new Set<string>()
  const relations: WikiRelationRecord[] = []

  value.forEach((item) => {
    if (!item || typeof item !== 'object') return
    const record = item as Record<string, unknown>

    const type = normalizeWikiRelationType(record.type)
    if (!type) return

    const targetSlug = normalizeWikiSlug(record.targetSlug)
    if (!targetSlug) return
    if (normalizedSourceSlug && targetSlug === normalizedSourceSlug) return

    const label = normalizeWikiRelationLabel(record.label)
    const bidirectional = parseBoolean(record.bidirectional, true)

    const dedupeKey = `${type}|${targetSlug}|${(label || '').toLowerCase()}`
    if (deduped.has(dedupeKey)) return
    deduped.add(dedupeKey)

    relations.push({
      type,
      targetSlug,
      label,
      bidirectional,
    })
  })

  return relations.slice(0, 80)
}

function serializeRelations(value: unknown, sourceSlug?: string) {
  return normalizeWikiRelationList(value, sourceSlug)
}

// ---------------------------------------------------------------------------
// 导出的响应转换函数
// ---------------------------------------------------------------------------

export function toNotificationResponse(notification: {
  id: string
  userUid: string
  type: NotificationType
  payload: unknown
  isRead: boolean
  createdAt: Date
}) {
  return {
    id: notification.id,
    userUid: notification.userUid,
    type: notification.type,
    payload: notification.payload,
    isRead: notification.isRead,
    createdAt: notification.createdAt.toISOString(),
  }
}

export function toWikiResponse(page: WikiResponseInput) {
  const deletedAt = 'deletedAt' in page ? (page.deletedAt as Date | null | undefined) : null
  const deletedBy = 'deletedBy' in page ? (page.deletedBy as string | null | undefined) : null
  return {
    id: page.id,
    slug: page.slug,
    title: page.title,
    category: page.category,
    content: page.content,
    tags: serializeTags(page.tags),
    relations: serializeRelations(page.relations, page.slug),
    eventDate: page.eventDate,
    locationCode: page.locationCode || null,
    locationName: page.location?.fullName || null,
    locationDetail: page.locationDetail || null,
    status: page.status,
    reviewNote: page.reviewNote,
    reviewedBy: page.reviewedBy,
    reviewedAt: page.reviewedAt ? page.reviewedAt.toISOString() : null,
    viewCount: page.viewCount ?? 0,
    favoritesCount: page.favoritesCount,
    isPinned: page.isPinned,
    likesCount: page.likesCount,
    dislikesCount: page.dislikesCount,
    isDeleted: Boolean(deletedAt),
    deletedAt: deletedAt ? deletedAt.toISOString() : null,
    deletedBy: deletedBy ?? null,
    lastEditorUid: page.lastEditorUid,
    lastEditorName: page.lastEditor?.displayName || '匿名',
    createdAt: page.createdAt.toISOString(),
    updatedAt: page.updatedAt.toISOString(),
  }
}

export function toWikiListResponse(page: WikiResponseInput) {
  const { content: _, ...rest } = toWikiResponse(page)
  return rest
}

export function toWikiBranchResponse(branch: WikiBranchWithPage) {
  return {
    id: branch.id,
    pageSlug: branch.pageSlug,
    editorUid: branch.editorUid,
    editorName: branch.editorName,
    status: branch.status,
    latestRevisionId: branch.latestRevisionId,
    createdAt: branch.createdAt.toISOString(),
    updatedAt: branch.updatedAt.toISOString(),
    page: branch.page
      ? {
          slug: branch.page.slug,
          title: branch.page.title,
          category: branch.page.category,
        }
      : null,
  }
}

export function toWikiPullRequestResponse(pr: WikiPullRequestWithRelations) {
  return {
    id: pr.id,
    branchId: pr.branchId,
    pageSlug: pr.pageSlug,
    title: pr.title,
    description: pr.description,
    status: pr.status,
    createdByUid: pr.createdByUid,
    createdByName: pr.createdByName,
    reviewedBy: pr.reviewedBy,
    reviewedAt: pr.reviewedAt ? pr.reviewedAt.toISOString() : null,
    mergedAt: pr.mergedAt ? pr.mergedAt.toISOString() : null,
    baseRevisionId: pr.baseRevisionId,
    conflictData: pr.conflictData ?? null,
    createdAt: pr.createdAt.toISOString(),
    updatedAt: pr.updatedAt.toISOString(),
    branch: pr.branch ? toWikiBranchResponse(pr.branch) : null,
    page: pr.page
      ? {
          slug: pr.page.slug,
          title: pr.page.title,
          category: pr.page.category,
        }
      : null,
    comments: (pr.comments || []).map((comment) => ({
      id: comment.id,
      prId: comment.prId,
      authorUid: comment.authorUid,
      authorName: comment.authorName,
      content: comment.content,
      createdAt: comment.createdAt.toISOString(),
    })),
  }
}

export function toPostResponse(post: {
  id: string
  slug?: string
  title: string
  section: string
  musicDocId?: string | null
  albumDocId?: string | null
  content: string
  mentionTargets?: Array<{
    uid: string
    publicId?: string
    displayName: string
    photoURL?: string | null
  }>
  tags: unknown
  locationCode?: string | null
  locationDetail?: string | null
  authorUid: string
  author?: { publicId?: string; displayName: string } | null
  status: ContentStatus
  reviewNote?: string | null
  reviewedBy?: string | null
  reviewedAt?: Date | null
  hotScore?: number
  viewCount?: number
  likesCount: number
  dislikesCount: number
  commentsCount: number
  isPinned?: boolean
  createdAt: Date
  updatedAt: Date
  location?: { code: string; name: string; fullName: string } | null
  deletedAt?: Date | null
  deletedBy?: string | null
  pendingReviewBaseContent?: string | null
}) {
  const { pendingReviewBaseContent: _pendingReviewBaseContent, ...publicPost } = post
  return {
    ...publicPost,
    authorPublicId: post.author?.publicId || null,
    authorName: post.author?.displayName || null,
    locationCode: post.locationCode || null,
    locationName: post.location?.fullName || null,
    locationDetail: post.locationDetail || null,
    hotScore: post.hotScore ?? 0,
    viewCount: post.viewCount ?? 0,
    tags: serializeTags(post.tags),
    musicDocId: post.musicDocId || null,
    albumDocId: post.albumDocId || null,
    isDeleted: Boolean(post.deletedAt),
    deletedAt: post.deletedAt ? post.deletedAt.toISOString() : null,
    deletedBy: post.deletedBy ?? null,
    reviewedAt: post.reviewedAt ? post.reviewedAt.toISOString() : null,
    createdAt: post.createdAt.toISOString(),
    updatedAt: post.updatedAt.toISOString(),
  }
}
type TicketListingTransformerInput = {
  id: string
  slug: string
  type: TicketListingType
  eventId: string | null
  customEventName: string | null
  quantity: number
  ticketTier: string
  seat: string
  description?: string
  contact?: string
  authorUid: string
  status?: ContentStatus
  reviewNote?: string | null
  reviewedBy?: string | null
  reviewedAt?: Date | null
  deletedAt?: Date | null
  deletedBy?: string | null
  createdAt: Date
  updatedAt: Date
  event?: {
    id: string
    slug: string
    title: string
    location: string
    deletedAt?: Date | null
  } | null
  author?: { publicId: string; displayName: string } | null
  deletionReason?: string | null
}

type TicketListingResponseOptions = {
  includePrivate?: boolean
  includeContent?: boolean
}

function toTicketListingBaseResponse(
  listing: TicketListingTransformerInput,
  options: TicketListingResponseOptions = {}
) {
  const includePrivate = options.includePrivate === true
  const eventUnavailable = Boolean(listing.event?.deletedAt)
  const eventName = listing.event?.title || listing.customEventName || '未命名活动'
  const response = {
    id: listing.id,
    slug: listing.slug,
    type: listing.type,
    eventId: eventUnavailable ? null : listing.eventId,
    customEventName:
      listing.customEventName || (eventUnavailable ? listing.event?.title || null : null),
    eventName,
    eventSlug: eventUnavailable ? null : listing.event?.slug || null,
    eventLocation: listing.event?.location || null,
    quantity: listing.quantity,
    ticketTier: listing.ticketTier,
    seat: listing.seat,
    authorUid: listing.authorUid,
    authorPublicId: listing.author?.publicId || null,
    authorName: listing.author?.displayName || '匿名',
    createdAt: listing.createdAt.toISOString(),
    updatedAt: listing.updatedAt.toISOString(),
    ...(options.includeContent === true
      ? { description: listing.description || '', contact: listing.contact || '' }
      : {}),
    ...(includePrivate
      ? {
          status: listing.status,
          reviewNote: listing.reviewNote,
          reviewedAt: listing.reviewedAt ? listing.reviewedAt.toISOString() : null,
          isDeleted: Boolean(listing.deletedAt),
          deletedAt: listing.deletedAt ? listing.deletedAt.toISOString() : null,
          deletedBy: listing.deletedBy || null,
          deletionReason: listing.deletionReason || null,
        }
      : {}),
  }
  return response
}

export function toTicketListingResponse(
  listing: TicketListingTransformerInput,
  options: TicketListingResponseOptions = {}
) {
  return toTicketListingBaseResponse(listing, { ...options, includeContent: true })
}

export function toTicketListingListResponse(
  listing: TicketListingTransformerInput,
  options: TicketListingResponseOptions = {}
) {
  return toTicketListingBaseResponse(listing, { ...options, includeContent: false })
}

const DELETED_COMMENT_PLACEHOLDER = '评论已删除'

type CommentResponseInput = {
  id: string
  postId?: string | null
  galleryId?: string | null
  authorUid: string
  content: string
  mentionTargets?: Array<{
    uid: string
    publicId?: string
    displayName: string
    photoURL?: string | null
  }>
  parentId: string | null
  replyToId?: string | null
  deletedAt?: Date | null
  deletedBy?: string | null
  createdAt: Date
  _count?: {
    likes?: number
  }
  // author 关系是可选的——评论查询时如果忘记 include 就回退到 null/匿名，
  // 而不是直接抛 TS 错误。生产路径都应该 include 关系。
  author?: {
    publicId?: string
    displayName: string
    photoURL: string | null
  } | null
  replyTo?: {
    authorUid: string
    author?: {
      displayName: string
    } | null
  } | null
}

export function toCommentResponse(
  comment: CommentResponseInput,
  options?: {
    maskDeletedContent?: boolean
    hideDeletedAuthor?: boolean
    likedByMe?: boolean
    deletedByName?: string | null
  }
) {
  const isDeleted = Boolean(comment.deletedAt)
  const hideDeletedAuthor = Boolean(options?.hideDeletedAuthor && isDeleted)
  return {
    id: comment.id,
    postId: comment.postId ?? null,
    galleryId: comment.galleryId ?? null,
    authorUid: comment.authorUid,
    authorPublicId: comment.author?.publicId ?? null,
    authorName: hideDeletedAuthor ? null : (comment.author?.displayName ?? '匿名用户'),
    authorPhoto: hideDeletedAuthor ? null : (comment.author?.photoURL ?? null),
    content:
      options?.maskDeletedContent && isDeleted ? DELETED_COMMENT_PLACEHOLDER : comment.content,
    mentionTargets: options?.maskDeletedContent && isDeleted ? [] : (comment.mentionTargets ?? []),
    parentId: comment.parentId,
    replyToId: comment.replyToId ?? null,
    replyToAuthorUid: comment.replyTo?.authorUid ?? null,
    replyToAuthorName: comment.replyTo?.author?.displayName ?? null,
    isDeleted,
    deletedAt: comment.deletedAt ? comment.deletedAt.toISOString() : null,
    deletedBy: comment.deletedBy ?? null,
    deletedByName: options?.deletedByName ?? null,
    likesCount: comment._count?.likes ?? 0,
    likedByMe: Boolean(options?.likedByMe),
    createdAt: comment.createdAt.toISOString(),
  }
}

type GalleryInput = {
  id: string
  slug?: string
  title: string
  description: string
  authorUid: string
  author?: { publicId?: string; displayName?: string | null } | null
  authorName: string
  tags: unknown
  relatedLinks?: unknown
  eventDate?: string | null
  location?: string | null
  copyright?: string | null
  status: ContentStatus
  reviewNote?: string | null
  reviewedBy?: string | null
  reviewedAt?: Date | null
  published: boolean
  publishedAt: Date | null
  likesCount?: number
  dislikesCount?: number
  favoritesCount?: number
  likedByMe?: boolean
  dislikedByMe?: boolean
  favoritedByMe?: boolean
  deletedAt?: Date | null
  deletedBy?: string | null
  createdAt: Date
  updatedAt: Date
  images: MediaImageInput[]
}

type GalleryImageMapEntry = OriginalImageSources & {
  id?: string
  thumbnailUrl: string | null
  thumbnailS3Url?: string | null
  thumbnailS3Key?: string | null
  variantStatus: VariantStatus | null
}

type MediaImageInput = {
  id: string
  url: string
  name: string
  sortOrder: number
  assetId?: string | null
  asset?: {
    id?: string
    imageMapId?: string | null
    publicUrl: string | null
    fileName: string
    mimeType: string
    sizeBytes: number
    status: string
    storageKey: string | null
    imageMap?: GalleryImageMapEntry | null
  } | null
}

type ImageMapLookupInput = Pick<MediaImageInput, 'url' | 'asset'>

type GalleryImageMapLookup = {
  byId: Map<string, GalleryImageMapEntry>
  byUrl: Map<string, GalleryImageMapEntry>
  preference: ImagePreference
}

function getImageMap(image: ImageMapLookupInput, lookup: GalleryImageMapLookup) {
  return (
    image.asset?.imageMap ||
    (image.asset?.imageMapId ? lookup.byId.get(image.asset.imageMapId) : null) ||
    lookup.byUrl.get(image.asset?.storageKey ? `/uploads/${image.asset.storageKey}` : image.url)
  )
}

function resolveImageUrl(image: ImageMapLookupInput, lookup: GalleryImageMapLookup) {
  const imageMap = getImageMap(image, lookup)
  return imageMap
    ? selectOriginalImageUrl(imageMap, lookup.preference) || ''
    : image.asset?.publicUrl || image.url
}

function resolveThumbnailUrl(image: ImageMapLookupInput, lookup: GalleryImageMapLookup) {
  const imageMap = getImageMap(image, lookup)
  return imageMap ? selectThumbnailImageUrl(imageMap, lookup.preference) : null
}

function resolveThumbnailStatus(image: ImageMapLookupInput, lookup: GalleryImageMapLookup) {
  return getImageMap(image, lookup)?.variantStatus ?? null
}

async function loadImageMaps(
  images: readonly (ImageMapLookupInput | null)[]
): Promise<GalleryImageMapLookup> {
  const ids = new Set<string>()
  const localUrls = new Set<string>()
  const remoteUrls = new Set<string>()
  for (const image of images) {
    if (!image || image.asset?.imageMap) continue
    if (image.asset?.imageMapId) ids.add(image.asset.imageMapId)
    const url = image.asset?.storageKey ? `/uploads/${image.asset.storageKey}` : image.url
    if (url.startsWith('/uploads/')) localUrls.add(url)
    else if (/^https?:\/\//i.test(url)) remoteUrls.add(url)
  }
  const conditions: Prisma.ImageMapWhereInput[] = []
  if (ids.size) conditions.push({ id: { in: [...ids] } })
  if (localUrls.size) conditions.push({ localUrl: { in: [...localUrls] } })
  if (remoteUrls.size) {
    const urls = [...remoteUrls]
    conditions.push({ s3Url: { in: urls } }, { externalUrl: { in: urls } })
  }
  const [preference, imageMaps] = await Promise.all([
    images.some(Boolean) ? getImagePreferenceCached() : LOCAL_IMAGE_PREFERENCE,
    conditions.length
      ? prisma.imageMap.findMany({
          where: { deletedAt: null, retiredAt: null, OR: conditions },
          select: {
            id: true,
            ...originalImageSourcesSelect,
            thumbnailUrl: true,
            thumbnailS3Url: true,
            thumbnailS3Key: true,
            variantStatus: true,
          },
        })
      : [],
  ])
  const byUrl = new Map<string, GalleryImageMapEntry>()
  for (const imageMap of imageMaps) {
    if (imageMap.localUrl) byUrl.set(imageMap.localUrl, imageMap)
    if (imageMap.s3Url) byUrl.set(imageMap.s3Url, imageMap)
    if (imageMap.externalUrl) byUrl.set(imageMap.externalUrl, imageMap)
  }
  return {
    preference,
    byId: new Map(imageMaps.map((imageMap) => [imageMap.id, imageMap] as const)),
    byUrl,
  }
}

function toGalleryImageResponse(image: MediaImageInput, imageMapLookup: GalleryImageMapLookup) {
  const thumbnailUrl = resolveThumbnailUrl(image, imageMapLookup)
  return {
    id: image.id,
    assetId: image.assetId || image.asset?.id || null,
    url: thumbnailUrl || '',
    originalUrl: resolveImageUrl(image, imageMapLookup),
    thumbnailUrl,
    thumbnailStatus: resolveThumbnailStatus(image, imageMapLookup),
    name: image.asset?.fileName || image.name,
    mimeType: image.asset?.mimeType || null,
    sizeBytes: image.asset?.sizeBytes || null,
  }
}

function toGalleryResponseWithImageMaps(
  gallery: GalleryInput,
  imageMapLookup: GalleryImageMapLookup
) {
  return {
    id: gallery.id,
    slug: gallery.slug || gallery.id,
    title: gallery.title,
    description: gallery.description,
    authorUid: gallery.authorUid,
    authorPublicId: gallery.author?.publicId || null,
    authorName: gallery.authorName,
    tags: serializeTags(gallery.tags),
    relatedLinks: arrayJson(gallery.relatedLinks),
    eventDate: gallery.eventDate ?? null,
    location: gallery.location || '',
    copyright: gallery.copyright || null,
    status: gallery.status,
    reviewNote: gallery.reviewNote ?? null,
    reviewedBy: gallery.reviewedBy ?? null,
    reviewedAt: gallery.reviewedAt ? gallery.reviewedAt.toISOString() : null,
    published: gallery.published,
    publishedAt: gallery.publishedAt ? gallery.publishedAt.toISOString() : null,
    likesCount: gallery.likesCount ?? 0,
    dislikesCount: gallery.dislikesCount ?? 0,
    favoritesCount: gallery.favoritesCount ?? 0,
    likedByMe: Boolean(gallery.likedByMe),
    dislikedByMe: Boolean(gallery.dislikedByMe),
    favoritedByMe: Boolean(gallery.favoritedByMe),
    isDeleted: Boolean(gallery.deletedAt),
    deletedAt: gallery.deletedAt ? gallery.deletedAt.toISOString() : null,
    deletedBy: gallery.deletedBy ?? null,
    createdAt: gallery.createdAt.toISOString(),
    updatedAt: gallery.updatedAt.toISOString(),
    images: gallery.images
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((image) => toGalleryImageResponse(image, imageMapLookup)),
  }
}

export async function toGalleryResponse(gallery: GalleryInput) {
  const imageMapLookup = await loadImageMaps(gallery.images)
  return toGalleryResponseWithImageMaps(gallery, imageMapLookup)
}

export async function toGalleryListResponse(galleries: GalleryInput[]) {
  if (galleries.length === 0) return []
  const imageMapLookup = await loadImageMaps(galleries.flatMap((gallery) => gallery.images))
  return galleries.map((gallery) => toGalleryResponseWithImageMaps(gallery, imageMapLookup))
}

type EventImageInput = MediaImageInput

type EventInput = {
  id: string
  slug: string
  title: string
  location: string
  content: string
  timeSlots: unknown
  timeStatus?: 'pending' | 'postponed' | null
  ticketPrices: unknown
  saleTimes: unknown
  lineup: unknown
  tags: unknown
  externalLinks: unknown
  relatedLinks: unknown
  sortStart?: string | null
  sortEnd?: string | null
  coverAssetId?: string | null
  coverUrl?: string | null
  coverName?: string | null
  coverAsset?: EventImageInput['asset']
  createdByUid: string
  updatedByUid?: string | null
  deletedAt?: Date | null
  deletedBy?: string | null
  createdAt: Date
  updatedAt: Date
  createdBy?: { displayName: string } | null
  updatedBy?: { displayName: string } | null
  posters: EventImageInput[]
}

function arrayJson(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function resolveCoverImage(cover: {
  coverAssetId?: string | null
  coverUrl?: string | null
  coverName?: string | null
  coverAsset?: MediaImageInput['asset']
}): MediaImageInput | null {
  if (!cover.coverUrl && !cover.coverAsset?.publicUrl) return null
  return {
    id: cover.coverAssetId || 'cover',
    assetId: cover.coverAssetId || null,
    url: cover.coverUrl || cover.coverAsset?.publicUrl || '',
    name: cover.coverName || cover.coverAsset?.fileName || 'cover',
    sortOrder: 0,
    asset: cover.coverAsset || null,
  }
}

function getEventImages(event: EventInput): EventImageInput[] {
  const cover = resolveCoverImage(event)
  return cover ? [cover, ...event.posters] : event.posters
}

function toEventPosterResponse(image: EventImageInput, imageMapLookup: GalleryImageMapLookup) {
  const thumbnailUrl = resolveThumbnailUrl(image, imageMapLookup)
  const originalUrl = resolveImageUrl(image, imageMapLookup)

  return {
    id: image.id,
    assetId: image.assetId || image.asset?.id || null,
    url: thumbnailUrl || originalUrl,
    originalUrl,
    thumbnailUrl,
    thumbnailStatus: resolveThumbnailStatus(image, imageMapLookup),
    name: image.asset?.fileName || image.name,
  }
}

function toEventResponseWithImageMaps(event: EventInput, imageMapLookup: GalleryImageMapLookup) {
  const cover = resolveCoverImage(event)
  const coverResponse = cover ? toEventPosterResponse(cover, imageMapLookup) : null

  return {
    id: event.id,
    slug: event.slug,
    title: event.title,
    location: event.location,
    content: event.content,
    timeSlots: arrayJson(event.timeSlots),
    timeStatus: event.timeStatus ?? null,
    ticketPrices: arrayJson(event.ticketPrices),
    saleTimes: arrayJson(event.saleTimes),
    lineup: arrayJson(event.lineup),
    tags: serializeTags(event.tags),
    externalLinks: arrayJson(event.externalLinks),
    relatedLinks: arrayJson(event.relatedLinks),
    sortStart: event.sortStart || null,
    sortEnd: event.sortEnd || null,
    coverAssetId: event.coverAssetId || null,
    coverUrl: coverResponse ? coverResponse.originalUrl || null : event.coverUrl || null,
    coverName: event.coverName || event.coverAsset?.fileName || null,
    coverThumbnailUrl: coverResponse?.thumbnailUrl || null,
    coverThumbnailStatus: coverResponse?.thumbnailStatus || null,
    createdByUid: event.createdByUid,
    createdByName: event.createdBy?.displayName || null,
    updatedByUid: event.updatedByUid || null,
    updatedByName: event.updatedBy?.displayName || null,
    isDeleted: Boolean(event.deletedAt),
    deletedAt: event.deletedAt ? event.deletedAt.toISOString() : null,
    deletedBy: event.deletedBy || null,
    createdAt: event.createdAt.toISOString(),
    updatedAt: event.updatedAt.toISOString(),
    posters: [...event.posters]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((poster) => toEventPosterResponse(poster, imageMapLookup)),
  }
}

export async function toEventResponse(event: EventInput) {
  const imageMapLookup = await loadImageMaps(getEventImages(event))
  return toEventResponseWithImageMaps(event, imageMapLookup)
}

export async function toEventListResponse(events: EventInput[]) {
  if (events.length === 0) return []
  const imageMapLookup = await loadImageMaps(events.flatMap(getEventImages))
  return events.map((event) => toEventResponseWithImageMaps(event, imageMapLookup))
}

type VideoInput = {
  id: string
  title: string
  platforms: { label: string; url: string }[]
  videoTime?: string | null
  description: string
  note: string
  tags: unknown
  coverAssetId?: string | null
  coverUrl?: string | null
  coverName?: string | null
  coverAsset?: MediaImageInput['asset']
  createdByUid: string
  updatedByUid?: string | null
  deletedAt?: Date | null
  deletedBy?: string | null
  createdAt: Date
  updatedAt: Date
  createdBy?: { displayName: string } | null
  updatedBy?: { displayName: string } | null
}

function toVideoResponseWithImageMaps(
  video: VideoInput,
  cover: MediaImageInput | null,
  imageMapLookup: GalleryImageMapLookup
) {
  const thumbnailUrl = cover ? resolveThumbnailUrl(cover, imageMapLookup) : null
  const originalUrl = cover ? resolveImageUrl(cover, imageMapLookup) : null
  const thumbnailStatus = cover ? resolveThumbnailStatus(cover, imageMapLookup) : null

  return {
    id: video.id,
    title: video.title,
    platforms: video.platforms,
    videoTime: video.videoTime || null,
    description: video.description,
    note: video.note,
    tags: serializeTags(video.tags),
    coverAssetId: video.coverAssetId || null,
    coverUrl: cover ? originalUrl || null : video.coverUrl || null,
    coverName: video.coverName || video.coverAsset?.fileName || null,
    coverThumbnailUrl: thumbnailUrl,
    coverThumbnailStatus: thumbnailStatus,
    createdByUid: video.createdByUid,
    createdByName: video.createdBy?.displayName || null,
    updatedByUid: video.updatedByUid || null,
    updatedByName: video.updatedBy?.displayName || null,
    isDeleted: Boolean(video.deletedAt),
    deletedAt: video.deletedAt ? video.deletedAt.toISOString() : null,
    deletedBy: video.deletedBy || null,
    createdAt: video.createdAt.toISOString(),
    updatedAt: video.updatedAt.toISOString(),
  }
}

export async function toVideoResponse(video: VideoInput) {
  const cover = resolveCoverImage(video)
  const imageMapLookup = await loadImageMaps(cover ? [cover] : [])
  return toVideoResponseWithImageMaps(video, cover, imageMapLookup)
}

export async function toVideoListResponse(videos: VideoInput[]) {
  if (videos.length === 0) return []
  const covers = videos.map(resolveCoverImage)
  const imageMapLookup = await loadImageMaps(covers)
  return videos.map((video, index) =>
    toVideoResponseWithImageMaps(video, covers[index], imageMapLookup)
  )
}

export function toMusicResponse(
  track: {
    docId: string
    slug?: string
    title: string
    artists: string[]
    lyricists?: string[]
    composers?: string[]
    arrangers?: string[]
    vocals?: string[]
    album: string
    audioUrl: string
    description?: string | null
    tags?: unknown
    customPlatformLinks?: unknown
    playableOverride?: MusicPlayableOverride
    lyric?: string | null
    releaseDate?: Date | null
    durationMs?: number | null
    coverId?: string | null
    coverAlbumDocId?: string | null
    covers?: Array<MusicCoverDelivery & { id: string; isDefault?: boolean }>
    albumRelations?: Array<{
      album: {
        docId: string
        coverId: string | null
        covers: Array<MusicCoverDelivery & { id: string; isDefault?: boolean }>
      }
    }>
    externalSources?: MusicExternalSourceRecord[]
    displayAlbumMode: string
    manualAlbumName?: string | null
    deletedAt?: Date | null
    deletedBy?: string | null
    createdAt: Date
    updatedAt: Date
  },
  options?: { favoritedByMe?: boolean; imagePreference?: ImagePreference }
) {
  const selection = {
    coverId: track.coverId ?? null,
    coverAlbumDocId: track.coverAlbumDocId ?? null,
    covers: track.covers || [],
    albumRelations: track.albumRelations || [],
  }
  const cover = resolveSongCoverUrl(selection, options?.imagePreference)
  const coverThumbnail = resolveSongCoverThumbnailUrl(selection, options?.imagePreference)

  return {
    docId: track.docId,
    slug: track.slug || track.docId,
    title: track.title,
    artists: normalizeStringListInput(track.artists),
    lyricists: normalizeStringListInput(track.lyricists),
    composers: normalizeStringListInput(track.composers),
    arrangers: normalizeStringListInput(track.arrangers),
    vocals: normalizeStringListInput(track.vocals),
    album: track.album,
    tags: serializeTags(track.tags),
    cover,
    coverThumbnail,
    audioUrl: track.audioUrl,
    lyric: track.lyric || null,
    releaseDate: formatDateOnly(track.releaseDate),
    durationMs: track.durationMs ?? null,
    sources: serializeMusicExternalSources(track.externalSources || []),
    playable: isPlayableSong(track),
    playableOverride: track.playableOverride ?? 'auto',
    favoritedByMe: Boolean(options?.favoritedByMe),
    displayAlbumMode: track.displayAlbumMode,
    manualAlbumName: track.manualAlbumName || null,
    isDeleted: Boolean(track.deletedAt),
    deletedAt: track.deletedAt ? track.deletedAt.toISOString() : null,
    deletedBy: track.deletedBy ?? null,
    ...(track.description !== undefined ? { description: track.description } : {}),
    ...(track.customPlatformLinks !== undefined
      ? { customPlatformLinks: normalizeSongCustomPlatformLinks(track.customPlatformLinks) }
      : {}),
    createdAt: track.createdAt.toISOString(),
    updatedAt: track.updatedAt.toISOString(),
  }
}

export function toEditLockResponse(lock: {
  id: string
  collection: string
  recordId: string
  userId: string
  username: string
  createdAt: Date
  expiresAt: Date
}) {
  return {
    ...lock,
    createdAt: lock.createdAt.toISOString(),
    expiresAt: lock.expiresAt.toISOString(),
  }
}

type UserResponseInput = {
  uid: string
  publicId: string
  email: string
  displayName: string
  photoURL: string | null
  photoAssetId?: string | null
  role: PrismaUserRole
  status: UserStatus
  banReason: string | null
  bannedAt: Date | null
  emailVerifiedAt?: Date | null
  level: number
  signature: string
  bio: string
  deletedAt?: Date | null
  deletedBy?: string | null
  createdAt: Date
  updatedAt: Date
}

export async function resolveAvatarUrls(
  users: readonly { photoURL: string | null; photoAssetId?: string | null }[]
) {
  const assetIds = new Set<string>()
  const legacyUrls = new Set<string>()
  for (const user of users) {
    if (user.photoAssetId) assetIds.add(user.photoAssetId)
    else if (user.photoURL?.startsWith('/uploads/')) legacyUrls.add(user.photoURL)
  }
  if (!assetIds.size && !legacyUrls.size) return users.map(({ photoURL }) => photoURL)
  const [preference, assets, legacyMaps] = await Promise.all([
    getImagePreferenceCached(),
    assetIds.size
      ? prisma.mediaAsset.findMany({
          where: {
            id: { in: [...assetIds] },
            status: 'ready',
            imageMap: { deletedAt: null, retiredAt: null },
          },
          select: { id: true, imageMap: { select: originalImageSourcesSelect } },
        })
      : [],
    legacyUrls.size
      ? prisma.imageMap.findMany({
          where: { localUrl: { in: [...legacyUrls] }, deletedAt: null, retiredAt: null },
          select: originalImageSourcesSelect,
        })
      : [],
  ])
  const byAsset = new Map<string, OriginalImageSources | null>(
    assets.map(({ id, imageMap }) => [id, imageMap] as const)
  )
  const byUrl = new Map<string, OriginalImageSources>(
    legacyMaps.map((imageMap) => [imageMap.localUrl, imageMap] as const)
  )
  return users.map(({ photoURL, photoAssetId }) => {
    const imageMap = photoAssetId ? byAsset.get(photoAssetId) : photoURL && byUrl.get(photoURL)
    return imageMap ? selectOriginalImageUrl(imageMap, preference) : photoURL
  })
}

function serializeUserResponse(user: UserResponseInput, photoURL: string | null) {
  return {
    ...user,
    photoURL,
    photoAssetId: user.photoAssetId ?? null,
    emailVerified: Boolean(user.emailVerifiedAt),
    emailVerifiedAt: user.emailVerifiedAt ? user.emailVerifiedAt.toISOString() : null,
    isDeleted: Boolean(user.deletedAt),
    deletedAt: user.deletedAt ? user.deletedAt.toISOString() : null,
    deletedBy: user.deletedBy ?? null,
    bannedAt: user.bannedAt ? user.bannedAt.toISOString() : null,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  }
}

export async function toUserResponse(user: UserResponseInput) {
  const [photoURL] = await resolveAvatarUrls([user])
  return serializeUserResponse(user, photoURL)
}

export async function toUserListResponse(users: UserResponseInput[]) {
  const urls = await resolveAvatarUrls(users)
  return users.map((user, index) => serializeUserResponse(user, urls[index]))
}

export function toUploadSessionResponse(session: {
  id: string
  ownerUid: string
  status: string
  maxFiles: number
  uploadedFiles: number
  expiresAt: Date
  createdAt: Date
  updatedAt: Date
}) {
  return {
    id: session.id,
    ownerUid: session.ownerUid,
    status: session.status,
    maxFiles: session.maxFiles,
    uploadedFiles: session.uploadedFiles,
    expiresAt: session.expiresAt.toISOString(),
    createdAt: session.createdAt.toISOString(),
    updatedAt: session.updatedAt.toISOString(),
  }
}

export function toSongResponse(
  song: MusicTrackWithRelations,
  options?: {
    favoritedByMe?: boolean
    excludeLyric?: boolean
    excludeDescription?: boolean
    imagePreference?: ImagePreference
  }
) {
  const preference = options?.imagePreference ?? LOCAL_IMAGE_PREFERENCE
  const displayAlbum = resolveSongDisplayAlbum(song)
  const coverUrl = resolveSongCoverUrl(song, preference)
  const coverThumbnail = resolveSongCoverThumbnailUrl(song, preference)
  const customPlatformLinks = normalizeSongCustomPlatformLinks(song.customPlatformLinks)

  const base = {
    docId: song.docId,
    slug: song.slug || song.docId,
    title: song.title,
    artists: normalizeStringListInput(song.artists),
    lyricists: normalizeStringListInput(song.lyricists),
    composers: normalizeStringListInput(song.composers),
    arrangers: normalizeStringListInput(song.arrangers),
    vocals: normalizeStringListInput(song.vocals),
    album: song.album,
    tags: serializeTags(song.tags),
    cover: coverUrl,
    coverThumbnail,
    audioUrl: song.audioUrl,
    releaseDate: formatDateOnly(song.releaseDate),
    durationMs: song.durationMs ?? null,
    sources: serializeMusicExternalSources(song.externalSources),
    playable: isPlayableSong(song),
    playableOverride: song.playableOverride ?? 'auto',
    customPlatformLinks,
    displayAlbumMode: song.displayAlbumMode,
    displayAlbum,
    manualAlbumName: song.manualAlbumName,
    coverId: song.coverId,
    coverAlbumDocId: song.coverAlbumDocId,
    covers: song.covers.map((cover) => ({
      id: cover.id,
      url: selectMusicCoverUrl(cover, preference) || '',
      thumbnailUrl: selectThumbnailImageUrl(cover, preference),
      isDefault: cover.isDefault,
      sortOrder: cover.sortOrder,
    })),
    linkedAlbums: song.albumRelations.map((relation) => ({
      albumDocId: relation.albumDocId,
      albumId: relation.album.docId,
      albumSlug: relation.album.slug,
      title: relation.album.title,
      artist: relation.album.artist,
      discNumber: relation.discNumber,
      trackOrder: relation.trackOrder,
      isDisplay: relation.isDisplay,
    })),
    isInstrumental: (song.instrumentalLinks?.length || 0) > 0,
    favoritedByMe: Boolean(options?.favoritedByMe),
    createdAt: song.createdAt.toISOString(),
    updatedAt: song.updatedAt.toISOString(),
  }

  const withOptionalFields = {
    ...base,
    ...(options?.excludeLyric
      ? {}
      : {
          lyric: song.lyric,
          lyricType: song.lyricType,
          lyricPlain: song.lyricPlain,
          lyricSource: song.lyricSource,
        }),
    ...(options?.excludeDescription ? {} : { description: song.description }),
  }

  return withOptionalFields
}

export function toAlbumResponse(
  album: {
    docId: string
    slug?: string
    title: string
    artist: string
    description: string | null
    tags?: Prisma.JsonValue
    tracks?: Prisma.JsonValue
    releaseDate?: Date | null
    coverId: string | null
    deletedAt?: Date | null
    deletedBy?: string | null
    createdAt: Date
    updatedAt: Date
    covers?: Array<MusicCoverDelivery & { id: string; isDefault: boolean; sortOrder: number }>
    externalSources?: MusicExternalSourceRecord[]
    songRelations?: Array<{
      songDocId: string
      discNumber: number
      trackOrder: number
      isDisplay: boolean
      song?: {
        docId: string
        slug?: string
        title: string
        artists: string[]
        coverId: string | null
        coverAlbumDocId: string | null
        covers: Array<MusicCoverDelivery & { id: string; isDefault: boolean }>
        albumRelations: MusicTrackWithRelations['albumRelations']
      }
    }>
  },
  preference = LOCAL_IMAGE_PREFERENCE
) {
  const selection = { coverId: album.coverId, covers: album.covers || [] }
  const coverUrl = resolveAlbumCoverUrl(selection, preference)
  const coverThumbnail = resolveAlbumCoverThumbnailUrl(selection, preference)

  return {
    docId: album.docId,
    slug: album.slug || album.docId,
    title: album.title,
    artist: album.artist,
    cover: coverUrl,
    coverThumbnail,
    description: album.description,
    tags: serializeTags(album.tags),
    sources: serializeMusicExternalSources(album.externalSources || []),
    releaseDate: formatDateOnly(album.releaseDate),
    tracks: album.tracks || [],
    coverId: album.coverId,
    isDeleted: Boolean(album.deletedAt),
    deletedAt: album.deletedAt ? album.deletedAt.toISOString() : null,
    deletedBy: album.deletedBy ?? null,
    covers: (album.covers || []).map((cover) => ({
      id: cover.id,
      url: selectMusicCoverUrl(cover, preference) || '',
      thumbnailUrl: selectThumbnailImageUrl(cover, preference),
      isDefault: cover.isDefault,
      sortOrder: cover.sortOrder,
    })),
    songs: (album.songRelations || []).map((relation) => ({
      songDocId: relation.songDocId,
      discNumber: relation.discNumber,
      trackOrder: relation.trackOrder,
      isDisplay: relation.isDisplay,
      song: relation.song
        ? {
            docId: relation.song.docId,
            slug: relation.song.slug || relation.song.docId,
            title: relation.song.title,
            artists: normalizeStringListInput(relation.song.artists),
            cover: resolveSongCoverUrl(relation.song, preference),
            coverThumbnail: resolveSongCoverThumbnailUrl(relation.song, preference),
          }
        : null,
    })),
    createdAt: album.createdAt.toISOString(),
    updatedAt: album.updatedAt.toISOString(),
  }
}
