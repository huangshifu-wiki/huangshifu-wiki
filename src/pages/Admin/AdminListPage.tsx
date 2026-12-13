import React, { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import {
  Ban,
  Book,
  Calendar,
  CheckCircle,
  Copy,
  Edit3,
  Image as ImageIcon,
  Layers,
  Megaphone,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Ticket,
  Trash2,
  Video,
  XCircle,
} from '@/src/components/icons'
import { clsx } from 'clsx'
import {
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  invalidateApiCacheByPrefix,
} from '../../lib/apiClient'
import { getErrorMessage } from '../../lib/errorHandler'
import { CONTENT_LIMITS } from '../../lib/contentLimits'
import { validateMaxLength, validateRequiredText, validateUrl } from '../../lib/clientValidation'
import { formatDateTime } from '../../lib/dateUtils'
import { formatVideoDateTime } from '../../lib/videoFormat'
import { getStatusClassName, getStatusText } from '../../lib/contentUtils'
import { useDialog } from '../../components/Dialog'
import { useToast } from '../../components/Toast'
import { useScrollRestore } from '../../hooks/useScrollRestore'
import Pagination from '../../components/Pagination'
import { useRoutedPagination } from '../../hooks/useRoutedPagination'
import { useEditorOrigin } from '../../hooks/useEditorOrigin'
import { SmartImage } from '../../components/SmartImage'
import type { ContentStatus } from '../../types/common'
import type { AdminDataItem } from '../../types/entities'
import type { AdminDataListResponse } from '../../types/api'
import { Button, Checkbox, Input, LinkButton, LoadErrorState } from '@/src/components/ui'
import { FormModal } from '../../components/Modal/FormModal'
import { AdminVideoFormModal } from '../../components/AdminVideoFormModal'
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard'
import { hasFormChanges } from '../../utils/formDirty'
import { PageSkeleton } from '@/src/components/PageSkeleton'
import { useInitialListLoading } from '@/src/components/ListPageState'

import { routeLoaders } from '../../lib/routePrefetch'
import { formatVideoPlatforms } from '../../lib/videoFormat'
import { useRouteActive } from '../../lib/routeActivity'

const AdminEventEdit = routeLoaders.AdminEventEditor.Component

type ListType =
  | 'wiki'
  | 'wiki-categories'
  | 'posts'
  | 'galleries'
  | 'ticket-listings'
  | 'events'
  | 'videos'
  | 'sections'
  | 'announcements'
type ColumnKey =
  | 'details'
  | 'status'
  | 'owner'
  | 'metrics'
  | 'relations'
  | 'tags'
  | 'media'
  | 'link'
  | 'order'
  | 'lifecycle'
  | 'permissions'
  | 'actions'

type ListConfig = {
  title: string
  icon: React.ElementType
  apiPath: string
  columns: { key: ColumnKey; label: string; className?: string }[]
  hasCreate: boolean
  editorBasePath?: string
}

const WIKI_CATEGORIES_ADMIN_PATH = '/api/admin/wiki-categories'
const WIKI_CATEGORIES_PUBLIC_PATH = '/api/wiki/categories'

const configMap: Record<ListType, ListConfig> = {
  wiki: {
    title: '百科管理',
    icon: Book,
    apiPath: 'wiki',
    columns: [
      { key: 'details', label: '页面', className: 'min-w-[280px]' },
      { key: 'status', label: '状态', className: 'min-w-[110px]' },
      { key: 'owner', label: '编辑者', className: 'min-w-[140px]' },
      { key: 'metrics', label: '数据', className: 'min-w-[180px]' },
      { key: 'tags', label: '标签/位置', className: 'min-w-[180px]' },
      { key: 'lifecycle', label: '时间', className: 'min-w-[170px]' },
      { key: 'actions', label: '操作', className: 'min-w-[240px] text-left' },
    ],
    hasCreate: false,
    editorBasePath: '/wiki',
  },
  'wiki-categories': {
    title: '百科分类',
    icon: Layers,
    apiPath: 'wiki-categories',
    columns: [
      { key: 'details', label: '分类', className: 'min-w-[260px]' },
      { key: 'order', label: '排序', className: 'min-w-[90px]' },
      { key: 'permissions', label: '权限', className: 'min-w-[140px]' },
      { key: 'lifecycle', label: '时间', className: 'min-w-[170px]' },
      { key: 'actions', label: '操作', className: 'min-w-[240px] text-left' },
    ],
    hasCreate: true,
  },
  posts: {
    title: '帖子管理',
    icon: MessageSquare,
    apiPath: 'posts',
    columns: [
      { key: 'details', label: '帖子', className: 'min-w-[300px]' },
      { key: 'status', label: '状态', className: 'min-w-[110px]' },
      { key: 'owner', label: '作者', className: 'min-w-[140px]' },
      { key: 'metrics', label: '数据', className: 'min-w-[210px]' },
      { key: 'relations', label: '关联', className: 'min-w-[180px]' },
      { key: 'lifecycle', label: '时间', className: 'min-w-[170px]' },
      { key: 'actions', label: '操作', className: 'min-w-[240px] text-left' },
    ],
    hasCreate: false,
    editorBasePath: '/forum',
  },
  galleries: {
    title: '图集管理',
    icon: ImageIcon,
    apiPath: 'galleries',
    columns: [
      { key: 'details', label: '图集', className: 'min-w-[280px]' },
      { key: 'status', label: '发布', className: 'min-w-[120px]' },
      { key: 'owner', label: '作者', className: 'min-w-[140px]' },
      { key: 'media', label: '图片/版权', className: 'min-w-[170px]' },
      { key: 'tags', label: '标签/位置', className: 'min-w-[180px]' },
      { key: 'lifecycle', label: '时间', className: 'min-w-[170px]' },
      { key: 'actions', label: '操作', className: 'min-w-[240px] text-left' },
    ],
    hasCreate: false,
    editorBasePath: '/gallery',
  },
  'ticket-listings': {
    title: '盘票管理',
    icon: Ticket,
    apiPath: 'ticket-listings',
    columns: [
      { key: 'details', label: '活动', className: 'min-w-[280px]' },
      { key: 'status', label: '状态', className: 'min-w-[110px]' },
      { key: 'owner', label: '作者', className: 'min-w-[140px]' },
      { key: 'relations', label: '票务信息', className: 'min-w-[180px]' },
      { key: 'lifecycle', label: '时间', className: 'min-w-[170px]' },
      { key: 'actions', label: '操作', className: 'min-w-[240px] text-left' },
    ],
    hasCreate: false,
    editorBasePath: '/tickets',
  },

  events: {
    title: '活动管理',
    icon: Calendar,
    apiPath: 'events',
    columns: [
      { key: 'details', label: '活动', className: 'min-w-[280px]' },
      { key: 'status', label: '公开', className: 'min-w-[110px]' },
      { key: 'owner', label: '创建者', className: 'min-w-[140px]' },
      { key: 'media', label: '图片/地点', className: 'min-w-[170px]' },
      { key: 'tags', label: '标签', className: 'min-w-[180px]' },
      { key: 'lifecycle', label: '时间', className: 'min-w-[170px]' },
      { key: 'actions', label: '操作', className: 'min-w-[260px] text-left' },
    ],
    hasCreate: false,
  },
  videos: {
    title: '视频管理',
    icon: Video,
    apiPath: 'videos',
    columns: [
      { key: 'details', label: '视频', className: 'min-w-[280px]' },
      { key: 'status', label: '公开', className: 'min-w-[110px]' },
      { key: 'owner', label: '创建者', className: 'min-w-[140px]' },
      { key: 'tags', label: '标签', className: 'min-w-[180px]' },
      { key: 'lifecycle', label: '时间', className: 'min-w-[180px]' },
      { key: 'actions', label: '操作', className: 'min-w-[240px] text-left' },
    ],
    hasCreate: false,
  },
  sections: {
    title: '版块管理',
    icon: Layers,
    apiPath: 'sections',
    columns: [
      { key: 'details', label: '版块', className: 'min-w-[260px]' },
      { key: 'order', label: '排序', className: 'min-w-[90px]' },
      { key: 'lifecycle', label: '时间', className: 'min-w-[170px]' },
      { key: 'actions', label: '操作', className: 'min-w-[240px] text-left' },
    ],
    hasCreate: true,
  },
  announcements: {
    title: '公告管理',
    icon: Megaphone,
    apiPath: 'announcements',
    columns: [
      { key: 'details', label: '公告', className: 'min-w-[300px]' },
      { key: 'link', label: '链接', className: 'min-w-[200px]' },
      { key: 'status', label: '状态', className: 'min-w-[110px]' },
      { key: 'lifecycle', label: '时间', className: 'min-w-[170px]' },
      { key: 'actions', label: '操作', className: 'min-w-[240px] text-left' },
    ],
    hasCreate: true,
  },
}

const contentStatuses = ['draft', 'pending', 'published', 'rejected'] as const

const isContentStatus = (value: unknown): value is ContentStatus =>
  typeof value === 'string' && contentStatuses.some((status) => status === value)

const toText = (value: unknown, fallback = 'N/A') =>
  typeof value === 'string' && value.trim() ? value : fallback

const toOptionalText = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value : null

const toNumber = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0

const getTags = (item: AdminDataItem) =>
  Array.isArray(item.tags) ? item.tags.filter((tag): tag is string => typeof tag === 'string') : []

const getImages = (item: AdminDataItem) => (Array.isArray(item.images) ? item.images : [])

const formatCount = (value: unknown) => toNumber(value).toLocaleString('zh-CN')

const renderBadge = (label: string, className = 'bg-surface-alt text-text-muted') => (
  <span
    className={clsx(
      'inline-flex items-center rounded px-2 py-0.5 text-[10px] font-medium',
      className
    )}
  >
    {label}
  </span>
)

const renderKeyedBadge = (key: string, label: string, className?: string) => (
  <React.Fragment key={key}>{renderBadge(label, className)}</React.Fragment>
)

const renderContentStatus = (status: unknown) =>
  isContentStatus(status)
    ? renderBadge(getStatusText(status), getStatusClassName(status))
    : renderBadge(toText(status, '未知'))

const getItemHref = (type: ListType, item: AdminDataItem) => {
  if (type === 'wiki' && item.slug) return `/wiki/${item.slug}`
  if (type === 'posts' && item.slug) return `/forum/${item.slug}`
  if (type === 'galleries' && item.slug) return `/gallery/${item.slug}`
  if (type === 'events' && item.slug) return `/events/${item.slug}`
  if (type === 'ticket-listings' && item.slug) return `/tickets/${item.slug}`
  return null
}

const renderDateBlock = (item: AdminDataItem) => {
  const reviewedAt = toOptionalText(item.reviewedAt)
  const deletionReason = toOptionalText(item.deletionReason)

  return (
    <div className="space-y-1 text-xs text-text-muted">
      {typeof item.videoTime === 'string' && item.videoTime.trim() && (
        <p>视频时间：{formatVideoDateTime(item.videoTime)}</p>
      )}
      <p>更新：{formatDateTime(item.updatedAt, 'N/A')}</p>
      <p>创建：{formatDateTime(item.createdAt, 'N/A')}</p>
      {reviewedAt && <p>审核：{formatDateTime(reviewedAt, 'N/A')}</p>}
      {item.deletedAt && (
        <p className="theme-text-error">删除：{formatDateTime(item.deletedAt, 'N/A')}</p>
      )}
      {item.deletedAt && deletionReason && (
        <p className="max-w-[220px] break-words theme-text-error">理由：{deletionReason}</p>
      )}
    </div>
  )
}

const renderTagsAndLocation = (item: AdminDataItem) => {
  const tags = getTags(item)
  return (
    <div className="space-y-2 text-xs">
      {renderTagBadges(tags)}
      <p className="line-clamp-1 text-wrap-anywhere text-text-muted">
        {toOptionalText(item.location) ||
          toOptionalText(item.locationName) ||
          toOptionalText(item.locationDetail) ||
          '未设置位置'}
      </p>
    </div>
  )
}

const renderTagBadges = (tags: string[]) =>
  tags.length > 0 ? (
    <div className="flex max-w-[220px] flex-wrap gap-1 text-xs">
      {tags.slice(0, 4).map((tag) => renderKeyedBadge(tag, tag, 'bg-surface-alt text-brand-gold'))}
      {tags.length > 4 && renderBadge(`+${tags.length - 4}`, 'bg-surface-alt text-text-muted')}
    </div>
  ) : (
    <span className="text-xs text-text-muted">无标签</span>
  )

const renderDetails = (type: ListType, item: AdminDataItem, Icon: React.ElementType) => {
  const href = getItemHref(type, item)
  const title = toText(
    item.title || item.eventName || item.displayName || item.name || item.slug || item.id
  )
  const subtitle =
    type === 'ticket-listings'
      ? `${item.type === 'offer' ? '出票' : '收票'} · ${item.quantity || 0}张 · ${item.ticketTier || '未填写票档'}`
      : type === 'videos'
        ? [
            formatVideoPlatforms(item.platforms ?? []),
            typeof item.description === 'string' && item.description.trim()
              ? item.description.trim().slice(0, 60)
              : typeof item.note === 'string'
                ? item.note.trim().slice(0, 60)
                : '',
          ]
            .filter(Boolean)
            .join(' · ')
        : item.content?.slice(0, 80) || item.description?.slice(0, 80) || ''

  return (
    <div className="flex items-center gap-3">
      {type === 'galleries' || type === 'events' || type === 'videos' ? (
        <SmartImage
          src={
            type === 'events' || type === 'videos'
              ? String(item.coverThumbnailUrl || item.coverUrl || '')
              : (getImages(item)[0] as { thumbnailUrl?: string } | undefined)?.thumbnailUrl || ''
          }
          alt=""
          className="h-11 w-11 rounded bg-surface-alt object-cover"
        />
      ) : (
        <div className="flex h-11 w-11 items-center justify-center rounded bg-surface-alt text-brand-gold">
          <Icon size={18} />
        </div>
      )}
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-text-primary">
          {href ? (
            <Link
              to={href}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-brand-gold hover:underline"
            >
              {title}
            </Link>
          ) : (
            title
          )}
          {item.isPinned && renderBadge('置顶', 'theme-status-warning')}
          {item.isDeleted && renderBadge('已删除', 'theme-status-error')}
        </p>
        {subtitle && (
          <p className="max-w-sm line-clamp-1 text-wrap-anywhere text-xs text-text-muted">
            {subtitle}
          </p>
        )}
        <p className="line-clamp-1 text-wrap-anywhere text-[11px] text-text-muted">
          {type === 'wiki' && `slug: ${toText(item.slug)}`}
          {type === 'posts' && `ID: ${toText(item.id)}`}
          {type === 'galleries' && `ID: ${toText(item.id)}`}
          {type === 'events' && `slug: ${toText(item.slug)}`}
          {type === 'videos' && `ID: ${toText(item.id)}`}
          {type === 'sections' && `ID: ${toText(item.id)}`}
          {type === 'wiki-categories' && `ID: ${toText(item.id)}`}
          {type === 'announcements' && `ID: ${toText(item.id)}`}
          {type === 'ticket-listings' && `slug: ${toText(item.slug)}`}
        </p>
      </div>
    </div>
  )
}

const renderStatus = (type: ListType, item: AdminDataItem) => {
  if (item.isDeleted) return renderBadge('回收站', 'theme-status-error')
  if (type === 'announcements') {
    return renderBadge(
      item.active ? '启用中' : '已禁用',
      item.active ? 'theme-status-success' : 'bg-surface-alt text-text-muted'
    )
  }
  if (type === 'events' || type === 'videos') {
    return renderBadge('公开', 'theme-status-success')
  }
  if (type === 'galleries') {
    const status = isContentStatus(item.status) ? item.status : null
    const published = status ? status === 'published' : Boolean(item.published)
    return (
      <div className="space-y-1">
        {status
          ? renderBadge(getStatusText(status), getStatusClassName(status))
          : renderBadge(
              published ? '已发布' : '未发布',
              published ? 'theme-status-success' : 'theme-status-warning'
            )}
        {toOptionalText(item.publishedAt) && (
          <p className="text-xs text-text-muted">
            {formatDateTime(toOptionalText(item.publishedAt))}
          </p>
        )}
      </div>
    )
  }
  return renderContentStatus(item.status)
}

const renderOwner = (type: ListType, item: AdminDataItem) => {
  if (type === 'wiki') {
    return (
      <div className="space-y-1 text-xs">
        <p className="font-medium text-text-primary">{toText(item.lastEditorName, '匿名')}</p>
        <p className="text-text-muted">{toText(item.lastEditorUid)}</p>
      </div>
    )
  }
  if (type === 'events' || type === 'videos') {
    return (
      <div className="space-y-1 text-xs">
        <p className="font-medium text-text-primary">{toText(item.createdByName, '匿名')}</p>
        <p className="text-text-muted">{toText(item.createdByUid)}</p>
      </div>
    )
  }
  return (
    <div className="space-y-1 text-xs">
      <p className="font-medium text-text-primary">{toText(item.authorName, '匿名')}</p>
      <p className="text-text-muted">{toText(item.authorUid)}</p>
    </div>
  )
}

const renderMetrics = (type: ListType, item: AdminDataItem) => {
  if (type === 'wiki') {
    return (
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-text-muted">
        <span>浏览 {formatCount(item.viewCount)}</span>
        <span>收藏 {formatCount(item.favoritesCount)}</span>
        <span>赞 {formatCount(item.likesCount)}</span>
        <span>踩 {formatCount(item.dislikesCount)}</span>
      </div>
    )
  }
  if (type === 'posts') {
    return (
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-text-muted">
        <span>浏览 {formatCount(item.viewCount)}</span>
        <span>评论 {formatCount(item.commentsCount)}</span>
        <span>赞 {formatCount(item.likesCount)}</span>
        <span>热度 {toNumber(item.hotScore).toFixed(1)}</span>
      </div>
    )
  }
  return <span className="text-xs text-text-muted">N/A</span>
}

const renderRelations = (type: ListType, item: AdminDataItem) => {
  if (type === 'ticket-listings') {
    return (
      <div className="space-y-1 text-xs text-text-muted">
        <p>活动：{toText(item.eventName || item.customEventName, '未命名活动')}</p>
        <p>类型：{item.type === 'offer' ? '出票' : '收票'}</p>
        <p>座位：{toText(item.seat, '未填写')}</p>
      </div>
    )
  }
  if (type === 'posts') {
    return (
      <div className="space-y-1 text-xs text-text-muted">
        <p>版块：{toText(item.section)}</p>
        <p>音乐：{toText(item.musicDocId, '未关联')}</p>
        <p>专辑：{toText(item.albumDocId, '未关联')}</p>
      </div>
    )
  }
  return <span className="text-xs text-text-muted">N/A</span>
}

const renderMedia = (item: AdminDataItem) => (
  <div className="space-y-1 text-xs text-text-muted">
    {'posters' in item ? (
      <>
        <p>海报：{Array.isArray(item.posters) ? item.posters.length : 0}</p>
        <p className="line-clamp-1 text-wrap-anywhere">地点：{toText(item.location, '未填写')}</p>
      </>
    ) : (
      <>
        <p>图片：{getImages(item).length}</p>
        <p className="line-clamp-1 text-wrap-anywhere">版权：{toText(item.copyright, '未填写')}</p>
      </>
    )}
  </div>
)

const renderLink = (item: AdminDataItem) =>
  toOptionalText(item.link) ? (
    <a
      href={toOptionalText(item.link) || '#'}
      target="_blank"
      rel="noopener noreferrer"
      className="text-xs text-brand-gold hover:underline"
    >
      {toOptionalText(item.link)}
    </a>
  ) : (
    <span className="text-xs text-text-muted">无链接</span>
  )

const renderCell = (
  type: ListType,
  item: AdminDataItem,
  key: ColumnKey,
  Icon: React.ElementType
) => {
  if (key === 'details') return renderDetails(type, item, Icon)
  if (key === 'status') return renderStatus(type, item)
  if (key === 'owner') return renderOwner(type, item)
  if (key === 'metrics') return renderMetrics(type, item)
  if (key === 'relations') return renderRelations(type, item)
  if (key === 'tags')
    return type === 'events' || type === 'videos'
      ? renderTagBadges(getTags(item))
      : renderTagsAndLocation(item)
  if (key === 'media') return renderMedia(item)
  if (key === 'link') return renderLink(item)
  if (key === 'order')
    return <span className="text-sm font-medium text-text-primary">{toNumber(item.order)}</span>
  if (key === 'permissions')
    return item.requiresAdminEdit
      ? renderBadge('仅管理员编辑', 'theme-status-warning')
      : renderBadge('开放协作', 'theme-status-success')
  if (key === 'lifecycle') return renderDateBlock(item)
  return null
}

const getAdminItemId = (item: AdminDataItem) => String(item.docId || item.id || item.uid || '')

const getWikiCategoryPayload = (item: AdminDataItem) => ({
  name: item.name?.trim(),
  description: item.description?.trim(),
  order: Number.isFinite(item.order) ? item.order : 0,
  requiresAdminEdit: Boolean(item.requiresAdminEdit),
})

const invalidateWikiCategoryCaches = () => {
  invalidateApiCacheByPrefix(WIKI_CATEGORIES_ADMIN_PATH)
  invalidateApiCacheByPrefix(WIKI_CATEGORIES_PUBLIC_PATH)
}

export const AdminListPage = ({ type }: { type: ListType }) => {
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const cfg = configMap[type]
  const Icon = cfg.icon
  const [data, setData] = useState<AdminDataItem[]>([])
  const [totalState, setTotal] = useState<{ scope: string; total: number }>()
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<unknown | null>(null)
  const [pendingActions, setPendingActions] = useState<
    Record<string, 'delete' | 'restore' | 'permanentDelete' | 'toggle'>
  >({})
  const [createSaving, setCreateSaving] = useState(false)
  const [categorySaving, setCategorySaving] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [createBaseline, setCreateBaseline] = useState<Record<string, unknown> | null>(null)
  const [editingCategory, setEditingCategory] = useState<AdminDataItem | null>(null)
  const [categoryBaseline, setCategoryBaseline] = useState<AdminDataItem | null>(null)
  const [eventEditor, setEventEditor] = useState<{
    mode: 'edit' | 'clone'
    eventId: string
  } | null>(null)
  const [videoEditor, setVideoEditor] = useState<{ video: AdminDataItem | null } | null>(null)
  const active = useRouteActive()
  useEffect(() => {
    if (!active) {
      if (type === 'videos') setVideoEditor(null)
      if (type === 'events') setEventEditor(null)
    }
  }, [active, type])
  const showDeleted = searchParams.get('includeDeleted') === 'true'
  const scope = JSON.stringify([type, showDeleted])
  const total = totalState?.scope === scope ? totalState.total : undefined
  const dialog = useDialog()
  const { show } = useToast()
  const saveScroll = useScrollRestore()
  const pagination = useRoutedPagination({
    totalCount: total,
    defaultPageSize: 50,
    pageSizeOptions: [20, 50, 100],
    pageParam: 'page',
    pageSizeParam: 'pageSize',
    showPageSizeSelector: true,
  })
  const requestIdRef = useRef(0)
  const [newItem, setNewItem] = useState<any>({})
  const createClosePendingRef = useRef(false)
  const categoryClosePendingRef = useRef(false)
  const createSubmitPendingRef = useRef(false)
  const categorySubmitPendingRef = useRef(false)
  const createInitialItem = (listType: ListType): Record<string, unknown> =>
    listType === 'sections'
      ? { name: '', description: '', order: 0 }
      : listType === 'wiki-categories'
        ? { id: '', name: '', description: '', order: 0, requiresAdminEdit: false }
        : { content: '', link: '', active: true }
  const createDirty =
    createOpen && createBaseline !== null && hasFormChanges(newItem, createBaseline)
  const categoryDirty =
    editingCategory !== null &&
    categoryBaseline !== null &&
    hasFormChanges(editingCategory, categoryBaseline)
  const createGuard = useUnsavedChangesGuard(createDirty)
  const categoryGuard = useUnsavedChangesGuard(categoryDirty)

  const invalidateCurrentDataCaches = () => {
    if (type === 'wiki-categories') {
      invalidateWikiCategoryCaches()
      return
    }

    invalidateApiCacheByPrefix(`/api/admin/${cfg.apiPath}`)
    if (type === 'events') {
      invalidateApiCacheByPrefix('/api/events')
      invalidateApiCacheByPrefix('/api/ticket-listings')
    }
    if (type === 'videos') {
      invalidateApiCacheByPrefix('/api/videos')
      invalidateApiCacheByPrefix('/api/search')
    }
  }

  const fetchData = async (options?: { silent?: boolean }) => {
    const requestId = ++requestIdRef.current
    const silent = options?.silent === true
    if (silent) saveScroll()
    else {
      setLoading(true)
      setLoadError(null)
    }
    try {
      const result = await apiGet<AdminDataListResponse>(`/api/admin/${cfg.apiPath}`, {
        includeDeleted: showDeleted ? 'true' : undefined,
        page: pagination.page,
        limit: pagination.pageSize,
      })
      if (requestId !== requestIdRef.current) return
      setData(result.data || [])
      setTotal({ scope, total: result.total || 0 })
      setLoadError(null)
    } catch (error) {
      if (requestId !== requestIdRef.current) return
      console.error(error)
      setLoadError(error)
    } finally {
      if (requestId === requestIdRef.current) setLoading(false)
    }
  }
  useEditorOrigin(() => void fetchData({ silent: true }))

  const setRowPendingAction = (
    id: string,
    action: 'delete' | 'restore' | 'permanentDelete' | 'toggle' | null
  ) => {
    setPendingActions((prev) => {
      if (action) return { ...prev, [id]: action }
      const next = { ...prev }
      delete next[id]
      return next
    })
  }

  useEffect(() => {
    setCreateOpen(false)
    setCreateBaseline(null)
    setNewItem(createInitialItem(type))
    setEditingCategory(null)
    setCategoryBaseline(null)
    setEventEditor(null)
    setVideoEditor(null)
    setCreateSaving(false)
    setCategorySaving(false)
    createClosePendingRef.current = false
    categoryClosePendingRef.current = false
    createSubmitPendingRef.current = false
    categorySubmitPendingRef.current = false
    createGuard.markClean()
    categoryGuard.markClean()
  }, [type])

  useEffect(() => {
    void fetchData()
  }, [type, showDeleted, pagination.page, pagination.pageSize])

  const handleToggleDeleted = () => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.delete('page')
      if (showDeleted) next.delete('includeDeleted')
      else next.set('includeDeleted', 'true')
      return next
    })
  }

  const handleDelete = async (id: string) => {
    const requiresReason =
      type === 'wiki' || type === 'posts' || type === 'galleries' || type === 'ticket-listings'
    const reasonInput = requiresReason
      ? await dialog.prompt({
          title: '删除理由',
          message: '删除理由（必填）',
          confirmText: '继续删除',
          variant: 'warning',
          multiline: true,
        })
      : ''
    if (reasonInput === null) return
    const trimmedReasonInput = reasonInput.trim()
    if (requiresReason && !trimmedReasonInput) {
      show('删除该内容必须填写删除理由', { variant: 'error' })
      return
    }
    const reasonError = validateMaxLength(
      trimmedReasonInput,
      'reason',
      '删除理由',
      CONTENT_LIMITS.userModeration.note
    )
    if (reasonError) {
      show(reasonError.message, { variant: 'error' })
      return
    }
    const confirmed = await dialog.confirm({
      title: '删除内容',
      message: '确定要删除吗？删除后可在回收站恢复。',
      confirmText: '删除',
      variant: 'danger',
    })
    if (!confirmed) return

    const previousData = data
    const deletedAt = new Date().toISOString()
    setRowPendingAction(id, 'delete')
    show('正在删除...', { duration: 1200 })
    setData((prev) =>
      showDeleted
        ? prev.map((item) =>
            String(item.docId || item.id || item.uid || '') === id
              ? { ...item, isDeleted: true, deletedAt, deletionReason: trimmedReasonInput || null }
              : item
          )
        : prev.filter((item) => String(item.docId || item.id || item.uid || '') !== id)
    )
    try {
      const deletePath = `/api/admin/${cfg.apiPath}/${id}`
      if (trimmedReasonInput) await apiDelete(deletePath, { reason: trimmedReasonInput })
      else await apiDelete(deletePath)
      show('已删除', { variant: 'success' })
      invalidateCurrentDataCaches()
      await fetchData({ silent: true })
    } catch (e) {
      setData(previousData)
      show(getErrorMessage(e, '删除失败'), { variant: 'error' })
    } finally {
      setRowPendingAction(id, null)
    }
  }

  const handleRestore = async (id: string) => {
    const previousData = data
    setRowPendingAction(id, 'restore')
    show('正在恢复...', { duration: 1200 })
    try {
      await apiPost(`/api/admin/${cfg.apiPath}/${id}/restore`)
      setData((prev) =>
        prev.map((item) =>
          String(item.docId || item.id || item.uid || '') === id
            ? { ...item, isDeleted: false, deletedAt: null, deletedBy: null }
            : item
        )
      )
      show('已恢复', { variant: 'success' })
      invalidateCurrentDataCaches()
      await fetchData({ silent: true })
    } catch (e) {
      setData(previousData)
      show(getErrorMessage(e, '恢复失败'), { variant: 'error' })
    } finally {
      setRowPendingAction(id, null)
    }
  }

  const handlePermanentDelete = async (id: string) => {
    const confirmed = await dialog.confirm({
      title: '彻底删除',
      message: '确定要彻底删除吗？此操作不可恢复。',
      confirmText: '彻底删除',
      variant: 'danger',
    })
    if (!confirmed) return
    const previousData = data
    setRowPendingAction(id, 'permanentDelete')
    show('正在彻底删除...', { duration: 1200 })
    setData((prev) => prev.filter((item) => String(item.docId || item.id || item.uid || '') !== id))
    try {
      await apiDelete(`/api/admin/${cfg.apiPath}/${id}/permanent`)
      show('已彻底删除', { variant: 'success' })
      invalidateCurrentDataCaches()
      await fetchData({ silent: true })
    } catch (e) {
      setData(previousData)
      show(getErrorMessage(e, '彻底删除失败'), { variant: 'error' })
    } finally {
      setRowPendingAction(id, null)
    }
  }

  const validateNewItem = () =>
    type === 'sections'
      ? validateRequiredText(newItem.name, 'name', '版块名称') ||
        validateMaxLength(newItem.name, 'name', '版块名称', CONTENT_LIMITS.section.name) ||
        validateMaxLength(
          newItem.description,
          'description',
          '版块描述',
          CONTENT_LIMITS.section.description
        ) ||
        (Number.isFinite(newItem.order ?? 0) && (newItem.order ?? 0) >= 0
          ? null
          : { field: 'order', message: '排序必须是非负数字' })
      : type === 'wiki-categories'
        ? validateRequiredText(newItem.id, 'id', '分类 ID') ||
          validateRequiredText(newItem.name, 'name', '分类名称') ||
          validateMaxLength(newItem.id, 'id', '分类 ID', CONTENT_LIMITS.wiki.slug) ||
          validateMaxLength(newItem.name, 'name', '分类名称', CONTENT_LIMITS.wiki.category) ||
          validateMaxLength(
            newItem.description,
            'description',
            '分类描述',
            CONTENT_LIMITS.section.description
          )
        : validateRequiredText(newItem.content, 'content', '公告内容') ||
          validateMaxLength(
            newItem.content,
            'content',
            '公告内容',
            CONTENT_LIMITS.announcement.content
          ) ||
          validateUrl(newItem.link, 'link', '公告链接', CONTENT_LIMITS.announcement.link)

  const handleCreate = async () => {
    if (createSubmitPendingRef.current) return
    const validationError = validateNewItem()
    if (validationError) {
      show(validationError.message, { variant: 'error' })
      return
    }
    createSubmitPendingRef.current = true
    setCreateSaving(true)
    try {
      if (type === 'sections') {
        await apiPost('/api/sections', {
          name: newItem.name?.trim(),
          description: newItem.description?.trim(),
          order: newItem.order ?? 0,
        })
      } else if (type === 'wiki-categories') {
        await apiPost(WIKI_CATEGORIES_ADMIN_PATH, {
          id: newItem.id?.trim(),
          ...getWikiCategoryPayload(newItem),
        })
      } else if (type === 'announcements') {
        await apiPost('/api/announcements', {
          content: newItem.content?.trim(),
          link: newItem.link?.trim() || null,
          active: newItem.active ?? true,
        })
      }
      createGuard.markClean()
      setCreateBaseline(null)
      setCreateOpen(false)
      setNewItem(createInitialItem(type))
      invalidateCurrentDataCaches()
      show('创建成功', { variant: 'success' })
      await fetchData({ silent: true })
    } catch (e) {
      show(getErrorMessage(e, '创建失败'), { variant: 'error' })
    } finally {
      createSubmitPendingRef.current = false
      setCreateSaving(false)
    }
  }

  const handleUpdateWikiCategory = async () => {
    if (type !== 'wiki-categories' || !editingCategory?.id) return
    if (categorySubmitPendingRef.current) return
    const validationError =
      validateRequiredText(editingCategory.name, 'name', '分类名称') ||
      (Number.isFinite(Number(editingCategory.order ?? 0)) &&
      Number(editingCategory.order ?? 0) >= 0
        ? null
        : { field: 'order', message: '排序必须是非负数字' }) ||
      validateMaxLength(
        editingCategory.description,
        'description',
        '分类描述',
        CONTENT_LIMITS.section.description
      )
    if (validationError) {
      show(validationError.message, { variant: 'error' })
      return
    }
    categorySubmitPendingRef.current = true
    setCategorySaving(true)
    try {
      await apiPatch(`${WIKI_CATEGORIES_ADMIN_PATH}/${editingCategory.id}`, {
        ...getWikiCategoryPayload(editingCategory),
      })
      categoryGuard.markClean()
      setCategoryBaseline(null)
      setEditingCategory(null)
      invalidateCurrentDataCaches()
      show('更新成功', { variant: 'success' })
      await fetchData({ silent: true })
    } catch (e) {
      show(getErrorMessage(e, '更新失败'), { variant: 'error' })
    } finally {
      categorySubmitPendingRef.current = false
      setCategorySaving(false)
    }
  }

  const openCreateModal = () => {
    const initial = createInitialItem(type)
    setNewItem(initial)
    setCreateBaseline(initial)
    setCreateOpen(true)
  }

  const closeCreateModal = async () => {
    if (createSaving || !createOpen || createClosePendingRef.current) return
    createClosePendingRef.current = true
    try {
      if (createDirty) {
        const confirmed = await dialog.confirm({
          title: '放弃修改？',
          message: '当前修改尚未保存，关闭后将丢失这些更改。',
          confirmText: '放弃修改',
          variant: 'warning',
        })
        if (!confirmed) return
      }
      createGuard.markClean()
      setCreateBaseline(null)
      setNewItem(createInitialItem(type))
      setCreateOpen(false)
    } finally {
      createClosePendingRef.current = false
    }
  }

  const openCategoryModal = (item: AdminDataItem) => {
    setEditingCategory(item)
    setCategoryBaseline(item)
  }

  const closeCategoryModal = async () => {
    if (categorySaving || !editingCategory || categoryClosePendingRef.current) return
    categoryClosePendingRef.current = true
    try {
      if (categoryDirty) {
        const confirmed = await dialog.confirm({
          title: '放弃修改？',
          message: '当前修改尚未保存，关闭后将丢失这些更改。',
          confirmText: '放弃修改',
          variant: 'warning',
        })
        if (!confirmed) return
      }
      categoryGuard.markClean()
      setCategoryBaseline(null)
      setEditingCategory(null)
    } finally {
      categoryClosePendingRef.current = false
    }
  }

  const toggleAnnouncement = async (item: AdminDataItem) => {
    if (!item.id || pendingActions[item.id]) return
    setRowPendingAction(item.id, 'toggle')
    try {
      const result = await apiPatch<{ announcement: AdminDataItem }>(
        `/api/announcements/${item.id}`,
        {
          active: !item.active,
        }
      )
      setData((prev) =>
        prev.map((d) =>
          d.id === item.id ? { ...d, active: result.announcement?.active ?? !item.active } : d
        )
      )
      show('状态已更新', { variant: 'success' })
      await fetchData({ silent: true })
    } catch (e) {
      show(getErrorMessage(e, '更新失败'), { variant: 'error' })
    } finally {
      setRowPendingAction(item.id, null)
    }
  }

  const renderActions = (item: AdminDataItem, rowId: string) => {
    const pendingAction = pendingActions[rowId]
    const isPending = Boolean(pendingAction)
    const itemHref = cfg.editorBasePath ? getItemHref(type, item) : null

    return (
      <div className="flex flex-wrap items-center justify-start gap-2">
        {itemHref && !item.isDeleted && !item.deletedAt && !isPending && (
          <LinkButton
            to={`${itemHref}/edit`}
            state={{ editorBackground: location }}
            variant="warning"
            appearance="plain"
            soft
            size="sm"
            leftIcon={<Edit3 size={14} />}
          >
            编辑
          </LinkButton>
        )}
        {isPending && pendingAction !== 'toggle' && (
          <Button
            variant={pendingAction === 'restore' ? 'success' : 'danger'}
            appearance="plain"
            soft
            size="sm"
            loading
          >
            {pendingAction === 'delete'
              ? '删除中...'
              : pendingAction === 'restore'
                ? '恢复中...'
                : '永久删除中...'}
          </Button>
        )}
        {type === 'announcements' && !item.isDeleted && (
          <Button
            onClick={() => toggleAnnouncement(item)}
            disabled={isPending}
            loading={pendingAction === 'toggle'}
            variant="warning"
            appearance="plain"
            soft
            size="sm"
            leftIcon={item.active ? <CheckCircle size={14} /> : <XCircle size={14} />}
          >
            {item.active ? '禁用' : '启用'}
          </Button>
        )}
        {type === 'wiki-categories' && !item.isDeleted && !isPending && (
          <Button
            onClick={() => openCategoryModal(item)}
            variant="warning"
            appearance="plain"
            soft
            size="sm"
            leftIcon={<Edit3 size={14} />}
          >
            编辑
          </Button>
        )}
        {type === 'events' && !item.isDeleted && !isPending && item.id && (
          <>
            <Button
              type="button"
              onClick={() => setEventEditor({ mode: 'edit', eventId: item.id })}
              data-prefetch-module="AdminEventEditor"
              variant="warning"
              appearance="plain"
              soft
              size="sm"
              leftIcon={<Edit3 size={14} />}
            >
              编辑
            </Button>
            <Button
              type="button"
              onClick={() => setEventEditor({ mode: 'clone', eventId: item.id })}
              data-prefetch-module="AdminEventEditor"
              variant="info"
              appearance="plain"
              soft
              size="sm"
              leftIcon={<Copy size={14} />}
            >
              克隆
            </Button>
          </>
        )}
        {type === 'videos' && !item.isDeleted && !isPending && item.id && (
          <Button
            type="button"
            onClick={() => setVideoEditor({ video: item })}
            variant="warning"
            appearance="plain"
            soft
            size="sm"
            leftIcon={<Edit3 size={14} />}
          >
            编辑
          </Button>
        )}
        {!isPending && item.isDeleted ? (
          <>
            <Button
              onClick={() => handleRestore(rowId)}
              variant="success"
              appearance="plain"
              soft
              size="sm"
              leftIcon={<RotateCcw size={14} />}
            >
              恢复
            </Button>
            <Button
              onClick={() => handlePermanentDelete(rowId)}
              variant="danger"
              appearance="plain"
              soft
              size="sm"
              leftIcon={<Trash2 size={14} />}
            >
              永久删除
            </Button>
          </>
        ) : !isPending ? (
          <Button
            onClick={() => handleDelete(rowId)}
            variant="danger"
            appearance="plain"
            soft
            size="sm"
            leftIcon={<Trash2 size={14} />}
          >
            删除
          </Button>
        ) : null}
      </div>
    )
  }

  if (useInitialListLoading(loading && data.length === 0)) {
    return <PageSkeleton variant="admin" />
  }

  return (
    <>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-[0.12em] text-text-primary">
            <Icon size={24} className="text-brand-gold" /> {cfg.title}
          </h1>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {cfg.editorBasePath && (
              <LinkButton
                to={`${cfg.editorBasePath}/new`}
                state={{ editorBackground: location }}
                leftIcon={<Plus size={14} />}
              >
                新增{cfg.title.replace(/管理$/, '')}
              </LinkButton>
            )}
            {type === 'events' && (
              <LinkButton
                variant="primary"
                to="/admin/events/new"
                state={{ editorBackground: location }}
              >
                <Plus size={14} /> 新增活动
              </LinkButton>
            )}
            {type === 'videos' && (
              <Button
                type="button"
                variant="primary"
                leftIcon={<Plus size={14} />}
                onClick={() => setVideoEditor({ video: null })}
              >
                新增视频
              </Button>
            )}
            <Button
              variant={showDeleted ? 'primary' : 'secondary'}
              aria-pressed={showDeleted}
              type="button"
              onClick={handleToggleDeleted}
            >
              <Ban size={14} /> 显示已删除
            </Button>
            <Button variant="secondary" type="button" onClick={() => void fetchData()}>
              <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} /> 刷新
            </Button>
          </div>
        </div>
        {loadError && data.length > 0 && (
          <LoadErrorState
            className="py-5"
            error={loadError}
            description="当前列表可能不是最新内容。"
            onRetry={() => void fetchData()}
          />
        )}

        {cfg.hasCreate && (
          <div className="flex justify-end">
            <Button onClick={openCreateModal} variant="primary" leftIcon={<Plus size={14} />}>
              新增
            </Button>
          </div>
        )}

        {cfg.hasCreate && (
          <FormModal
            open={createOpen}
            onClose={() => void closeCreateModal()}
            title={
              type === 'sections'
                ? '新增版块'
                : type === 'wiki-categories'
                  ? '新增百科分类'
                  : '新增公告'
            }
            onSubmit={(event) => {
              event.preventDefault()
              void handleCreate()
            }}
            submitText="创建"
            cancelText="取消"
            loading={createSaving}
            maxWidth="max-w-2xl"
          >
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {type === 'sections' && (
                <>
                  <label className="grid gap-1 text-sm text-text-secondary">
                    名称 <span className="theme-text-error">*</span>
                    <Input
                      aria-label="名称"
                      value={newItem.name || ''}
                      onChange={(event) => setNewItem({ ...newItem, name: event.target.value })}
                    />
                  </label>
                  <label className="grid gap-1 text-sm text-text-secondary">
                    描述
                    <Input
                      aria-label="描述"
                      value={newItem.description || ''}
                      onChange={(event) =>
                        setNewItem({ ...newItem, description: event.target.value })
                      }
                    />
                  </label>
                  <label className="grid gap-1 text-sm text-text-secondary">
                    排序
                    <Input
                      aria-label="排序"
                      type="number"
                      value={newItem.order ?? 0}
                      onChange={(event) =>
                        setNewItem({ ...newItem, order: Number(event.target.value) })
                      }
                    />
                  </label>
                </>
              )}
              {type === 'wiki-categories' && (
                <>
                  <label className="grid gap-1 text-sm text-text-secondary">
                    分类 ID <span className="theme-text-error">*</span>
                    <Input
                      aria-label="分类 ID"
                      value={newItem.id || ''}
                      onChange={(event) => setNewItem({ ...newItem, id: event.target.value })}
                    />
                  </label>
                  <label className="grid gap-1 text-sm text-text-secondary">
                    名称 <span className="theme-text-error">*</span>
                    <Input
                      aria-label="名称"
                      value={newItem.name || ''}
                      onChange={(event) => setNewItem({ ...newItem, name: event.target.value })}
                    />
                  </label>
                  <label className="grid gap-1 text-sm text-text-secondary">
                    描述
                    <Input
                      aria-label="描述"
                      value={newItem.description || ''}
                      onChange={(event) =>
                        setNewItem({ ...newItem, description: event.target.value })
                      }
                    />
                  </label>
                  <label className="grid gap-1 text-sm text-text-secondary">
                    排序
                    <Input
                      aria-label="排序"
                      type="number"
                      value={newItem.order ?? 0}
                      onChange={(event) =>
                        setNewItem({ ...newItem, order: Number(event.target.value) })
                      }
                    />
                  </label>
                  <div className="rounded border border-border bg-surface-alt px-4 py-2">
                    <Checkbox
                      checked={Boolean(newItem.requiresAdminEdit)}
                      onCheckedChange={(checked) =>
                        setNewItem({ ...newItem, requiresAdminEdit: checked === true })
                      }
                      label={<span className="text-text-secondary">仅管理员编辑</span>}
                    />
                  </div>
                </>
              )}
              {type === 'announcements' && (
                <>
                  <label className="grid gap-1 text-sm text-text-secondary md:col-span-2">
                    公告内容 <span className="theme-text-error">*</span>
                    <Input
                      aria-label="公告内容"
                      value={newItem.content || ''}
                      onChange={(event) => setNewItem({ ...newItem, content: event.target.value })}
                    />
                  </label>
                  <label className="grid gap-1 text-sm text-text-secondary">
                    跳转链接（可选）
                    <Input
                      aria-label="跳转链接（可选）"
                      value={newItem.link || ''}
                      onChange={(event) => setNewItem({ ...newItem, link: event.target.value })}
                    />
                  </label>
                </>
              )}
            </div>
          </FormModal>
        )}

        <FormModal
          open={type === 'wiki-categories' && editingCategory !== null}
          onClose={() => void closeCategoryModal()}
          title="编辑百科分类"
          onSubmit={(event) => {
            event.preventDefault()
            void handleUpdateWikiCategory()
          }}
          submitText="保存"
          cancelText="取消"
          loading={categorySaving}
          maxWidth="max-w-2xl"
        >
          {editingCategory && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <label className="grid gap-1 text-sm text-text-secondary">
                名称
                <Input
                  aria-label="名称"
                  value={editingCategory.name || ''}
                  onChange={(event) =>
                    setEditingCategory({ ...editingCategory, name: event.target.value })
                  }
                />
              </label>
              <label className="grid gap-1 text-sm text-text-secondary">
                描述
                <Input
                  aria-label="描述"
                  value={editingCategory.description || ''}
                  onChange={(event) =>
                    setEditingCategory({ ...editingCategory, description: event.target.value })
                  }
                />
              </label>
              <label className="grid gap-1 text-sm text-text-secondary">
                排序
                <Input
                  aria-label="排序"
                  type="number"
                  value={toNumber(editingCategory.order)}
                  onChange={(event) =>
                    setEditingCategory({ ...editingCategory, order: Number(event.target.value) })
                  }
                />
              </label>
              <div className="rounded border border-border bg-surface-alt px-4 py-2">
                <Checkbox
                  checked={Boolean(editingCategory.requiresAdminEdit)}
                  onCheckedChange={(checked) =>
                    setEditingCategory({
                      ...editingCategory,
                      requiresAdminEdit: checked === true,
                    })
                  }
                  label={<span className="text-text-secondary">仅管理员编辑</span>}
                />
              </div>
            </div>
          )}
        </FormModal>

        <div className="overflow-hidden rounded border border-border bg-surface">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-border bg-surface-alt">
                  {cfg.columns.map((col) => (
                    <th
                      key={col.key}
                      className={clsx(
                        'px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-text-muted lg:min-w-0',
                        col.className
                      )}
                    >
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {loadError && data.length === 0 ? (
                  <tr>
                    <td colSpan={cfg.columns.length}>
                      <LoadErrorState error={loadError} onRetry={() => void fetchData()} />
                    </td>
                  </tr>
                ) : data.length > 0 ? (
                  data.map((item) => {
                    const rowId = getAdminItemId(item)
                    return (
                      <tr
                        key={rowId}
                        className={clsx(
                          'transition-colors hover:bg-surface-alt',
                          item.isDeleted && 'opacity-70'
                        )}
                      >
                        {cfg.columns.map((col) => (
                          <td
                            key={col.key}
                            className={clsx(
                              'text-wrap-anywhere px-5 py-4 align-top',
                              col.key === 'actions' && 'text-left'
                            )}
                          >
                            {col.key === 'actions'
                              ? renderActions(item, rowId)
                              : renderCell(type, item, col.key, Icon)}
                          </td>
                        ))}
                      </tr>
                    )
                  })
                ) : loading ? (
                  [1, 2, 3].map((i) => (
                    <tr key={i} className="animate-pulse">
                      <td colSpan={cfg.columns.length} className="px-5 py-4">
                        {i === 1 && (
                          <span role="status" className="sr-only">
                            列表加载中
                          </span>
                        )}
                        <div className="h-6 rounded bg-surface-alt" />
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan={cfg.columns.length}
                      className="px-5 py-16 text-center italic text-text-muted"
                    >
                      暂无数据
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
        {pagination.hasMultiplePages ? (
          <Pagination
            page={pagination.page}
            totalPages={pagination.totalPages}
            onPageChange={pagination.handlePageChange}
            pageSize={pagination.pageSize}
            onPageSizeChange={pagination.handlePageSizeChange}
            pageSizeOptions={[20, 50, 100]}
            showPageSizeSelector
          />
        ) : null}
      </div>
      {type === 'events' && active && eventEditor && (
        <React.Suspense fallback={<div role="status">编辑器加载中...</div>}>
          <AdminEventEdit
            key={`${eventEditor.mode}:${eventEditor.eventId}`}
            {...(eventEditor.mode === 'edit'
              ? { eventId: eventEditor.eventId }
              : { cloneFromEventId: eventEditor.eventId })}
            onClose={() => setEventEditor(null)}
            onSaved={() => {
              setEventEditor(null)
              void fetchData({ silent: true })
            }}
          />
        </React.Suspense>
      )}
      {type === 'videos' && active && videoEditor && (
        <AdminVideoFormModal
          video={videoEditor.video}
          onClose={() => setVideoEditor(null)}
          onSuccess={() => {
            invalidateCurrentDataCaches()
            void fetchData({ silent: true })
          }}
        />
      )}
    </>
  )
}

export default AdminListPage
