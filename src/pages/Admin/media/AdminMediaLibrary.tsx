import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle,
  Cloud,
  Download,
  Edit2,
  ExternalLink,
  FileText,
  Images,
  Link2,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  Zap,
} from '@/src/components/icons'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  EmptyState,
  Field,
  IconButton,
  Input,
  LinkButton,
  LoadErrorState,
  Panel,
  SegmentedControl,
  Select,
  Switch,
  Textarea,
} from '@/src/components/ui'
import { PageSkeleton } from '@/src/components/PageSkeleton'
import { useInitialListLoading } from '@/src/components/ListPageState'
import { useDialog } from '../../../components/Dialog'
import Pagination from '../../../components/Pagination'
import { SmartImage } from '../../../components/SmartImage'
import { useToast } from '../../../components/Toast'
import { useRoutedPagination } from '../../../hooks/useRoutedPagination'
import { useScrollRestore } from '../../../hooks/useScrollRestore'
import {
  apiDelete,
  apiDownload,
  apiGet,
  apiPatch,
  apiPost,
  invalidateApiCacheByPrefix,
  invalidateMusicApiCaches,
} from '../../../lib/apiClient'
import { formatDateTime } from '../../../lib/dateUtils'
import { getApiErrorMessage, getErrorMessage } from '../../../lib/errorHandler'
import { updateImagePreference } from '../../../services/imageService'
import type {
  ApiSuccessResponse,
  CloudSyncAdminStats,
  ImageMapListItem,
  ImageMapReferenceDetail,
  ImageMapStats,
  ImagePreference,
  ImageSyncTask,
  VariantRebuildResponse,
} from '../../../types/api'
import { MediaPageHeader, NO_CACHE_OPTIONS, ReferenceBadgeList } from './mediaShared'

type StorageFilter = 'all' | 'local' | 's3' | 'external'
type IssueFilter = 'all' | 'missing-thumbnail' | 'missing-blurhash' | 'missing-local'

const STORAGE_STRATEGY_LABELS: Record<ImagePreference['strategy'], string> = {
  local: '本地服务器',
  s3: 'S3 图床',
  external: '外部图床',
}

const STORAGE_STRATEGY_OPTIONS = Object.entries(STORAGE_STRATEGY_LABELS) as Array<
  [ImagePreference['strategy'], string]
>

const S3_SYNC_PATH = '/api/config/image-sync'
const SYNC_STATUS_LABELS: Record<ImageSyncTask['status'], string> = {
  pending: '排队中',
  running: '同步中',
  completed: '已完成',
  failed: '任务失败',
  cancelled: '已取消',
}

function isSyncActive(task: ImageSyncTask | null) {
  return (
    task?.status === 'pending' ||
    task?.status === 'running' ||
    (task?.status === 'cancelled' && !task.completedAt)
  )
}

function invalidateMediaDisplay() {
  invalidateMusicApiCaches()
  for (const prefix of ['/api/galleries', '/api/events', '/api/videos']) {
    invalidateApiCacheByPrefix(prefix)
  }
}

const STORAGE_OPTIONS: ReadonlyArray<{ value: StorageFilter; label: string }> = [
  { value: 'all', label: '全部存储' },
  { value: 'local', label: '仅本地' },
  { value: 's3', label: 'S3' },
  { value: 'external', label: '外部图床' },
]

const ISSUE_OPTIONS: ReadonlyArray<{ value: IssueFilter; label: string }> = [
  { value: 'all', label: '全部状态' },
  { value: 'missing-thumbnail', label: '缺缩略图' },
  { value: 'missing-blurhash', label: '缺 Blurhash' },
  { value: 'missing-local', label: '原图缺失' },
]

function getStorageBadge(type?: string) {
  if (type === 's3') return <Badge variant="primary">S3</Badge>
  if (type === 'external') return <Badge variant="neutral">外部图床</Badge>
  return <Badge variant="neutral">本地</Badge>
}

export const AdminMediaLibrary: React.FC = () => {
  const dialog = useDialog()
  const { show } = useToast()
  const saveScroll = useScrollRestore()

  const [images, setImages] = useState<ImageMapListItem[]>([])
  const [imageTotal, setImageTotal] = useState<number | undefined>()
  const [stats, setStats] = useState<ImageMapStats | null>(null)
  const [cloudSync, setCloudSync] = useState<CloudSyncAdminStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<unknown | null>(null)

  const [searchInput, setSearchInput] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [storageFilter, setStorageFilter] = useState<StorageFilter>('all')
  const [issueFilter, setIssueFilter] = useState<IssueFilter>('all')

  const [editingImage, setEditingImage] = useState<ImageMapListItem | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)

  const [preferenceOpen, setPreferenceOpen] = useState(false)
  const [preference, setPreference] = useState<ImagePreference>({
    strategy: 'local',
    fallback: true,
  })
  const [savingPreference, setSavingPreference] = useState(false)

  const [batchToolsOpen, setBatchToolsOpen] = useState(false)
  const [batchBlurhashLoading, setBatchBlurhashLoading] = useState(false)
  const [batchS3Loading, setBatchS3Loading] = useState(false)
  const [s3Task, setS3Task] = useState<ImageSyncTask | null>(null)
  const [s3TaskError, setS3TaskError] = useState<string | null>(null)
  const [s3TaskId, setS3TaskId] = useState<string | undefined>()
  const [cancellingS3, setCancellingS3] = useState(false)

  const [importOpen, setImportOpen] = useState(false)
  const [importMode, setImportMode] = useState<'upsert' | 'update' | 'create'>('upsert')
  const [importText, setImportText] = useState('')
  const [importing, setImporting] = useState(false)

  const [referenceTargetId, setReferenceTargetId] = useState<string | null>(null)
  const [referenceDetail, setReferenceDetail] = useState<ImageMapReferenceDetail | null>(null)
  const [referenceLoading, setReferenceLoading] = useState(false)
  const [referenceError, setReferenceError] = useState<string | null>(null)

  const [blurhashLoadingId, setBlurhashLoadingId] = useState<string | null>(null)
  const [rebuildLoadingId, setRebuildLoadingId] = useState<string | null>(null)

  const pagination = useRoutedPagination({
    totalCount: imageTotal,
    defaultPageSize: 50,
    pageSizeOptions: [20, 50, 100],
    pageParam: 'page',
    pageSizeParam: 'pageSize',
    showPageSizeSelector: true,
  })
  const imageRequestIdRef = useRef(0)

  const fetchImages = useCallback(
    async (options?: { silent?: boolean }) => {
      const requestId = ++imageRequestIdRef.current
      const silent = options?.silent === true
      if (silent) saveScroll()
      else {
        setLoading(true)
        setLoadError(null)
      }
      try {
        const params: Record<string, string | number> = {
          page: pagination.page,
          limit: pagination.pageSize,
          checkLocal: '1',
        }
        if (appliedQuery) params.q = appliedQuery
        if (storageFilter !== 'all') params.storageType = storageFilter
        if (issueFilter !== 'all') params.issue = issueFilter

        const response = await apiGet<{ items: ImageMapListItem[]; total: number }>(
          '/api/image-maps',
          params,
          NO_CACHE_OPTIONS
        )
        if (requestId !== imageRequestIdRef.current) return
        setImages(response.items || [])
        setImageTotal(response.total || 0)
        setLoadError(null)
      } catch (error) {
        if (requestId !== imageRequestIdRef.current) return
        setLoadError(error)
        if (!silent) show(getErrorMessage(error, '获取图片列表失败'), { variant: 'error' })
      } finally {
        if (requestId === imageRequestIdRef.current) setLoading(false)
      }
    },
    [
      appliedQuery,
      issueFilter,
      pagination.page,
      pagination.pageSize,
      saveScroll,
      show,
      storageFilter,
    ]
  )

  const fetchMeta = useCallback(async () => {
    const [statsRes, prefRes, cloudRes] = await Promise.allSettled([
      apiGet<ImageMapStats>('/api/image-maps/stats', undefined, NO_CACHE_OPTIONS),
      apiGet<ImagePreference>('/api/config/image-preference', undefined, NO_CACHE_OPTIONS),
      apiGet<ApiSuccessResponse<CloudSyncAdminStats>>(
        '/api/admin/media/cloud-sync/stats',
        undefined,
        NO_CACHE_OPTIONS
      ),
    ])
    if (statsRes.status === 'fulfilled') setStats(statsRes.value)
    if (prefRes.status === 'fulfilled') setPreference(prefRes.value)
    if (cloudRes.status === 'fulfilled' && cloudRes.value.success) setCloudSync(cloudRes.value.data)
  }, [])

  const refreshAll = useCallback(async () => {
    invalidateApiCacheByPrefix('/api/image-maps')
    await Promise.all([fetchImages({ silent: true }), fetchMeta()])
  }, [fetchImages, fetchMeta])

  useEffect(() => {
    void fetchImages()
  }, [fetchImages])

  useEffect(() => {
    void fetchMeta()
  }, [fetchMeta])

  useEffect(() => {
    if (!batchToolsOpen) return
    const controller = new AbortController()
    let timer: number | undefined
    let activeTaskSeen = false
    const poll = async () => {
      try {
        const { task } = await apiGet<{ task: ImageSyncTask | null }>(
          S3_SYNC_PATH,
          s3TaskId ? { taskId: s3TaskId } : { strategy: 's3' },
          NO_CACHE_OPTIONS,
          controller.signal
        )
        if (controller.signal.aborted) return
        setS3Task(task)
        setS3TaskError(null)
        if (isSyncActive(task)) {
          activeTaskSeen = true
          timer = window.setTimeout(() => void poll(), 1500)
        } else if (task && (activeTaskSeen || s3TaskId)) {
          invalidateMediaDisplay()
          void refreshAll()
        }
      } catch (error) {
        if (controller.signal.aborted) return
        setS3TaskError(getErrorMessage(error, '获取 S3 迁移进度失败'))
        timer = window.setTimeout(() => void poll(), 4000)
      }
    }
    void poll()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [batchToolsOpen, refreshAll, s3TaskId])

  const handleSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    pagination.handlePageChange(1)
    setAppliedQuery(searchInput.trim())
  }

  const handleResetFilters = () => {
    setSearchInput('')
    setAppliedQuery('')
    setStorageFilter('all')
    setIssueFilter('all')
    pagination.handlePageChange(1)
  }

  const referenceRequestIdRef = useRef(0)

  const handleOpenReferences = async (imageId: string) => {
    const requestId = ++referenceRequestIdRef.current
    setReferenceTargetId(imageId)
    setReferenceDetail(null)
    setReferenceError(null)
    setReferenceLoading(true)
    try {
      const res = await apiGet<ApiSuccessResponse<ImageMapReferenceDetail>>(
        `/api/image-maps/${encodeURIComponent(imageId)}/references`,
        undefined,
        NO_CACHE_OPTIONS
      )
      if (requestId !== referenceRequestIdRef.current) return
      if (!res.success) throw new Error('获取图片引用失败')
      setReferenceDetail(res.data)
    } catch (error) {
      if (requestId !== referenceRequestIdRef.current) return
      setReferenceError(getErrorMessage(error, '加载图片引用失败'))
    } finally {
      if (requestId === referenceRequestIdRef.current) {
        setReferenceLoading(false)
      }
    }
  }

  const handleSingleRebuild = async (imageId: string) => {
    if (rebuildLoadingId) return
    setRebuildLoadingId(imageId)
    try {
      const res = await apiPost<VariantRebuildResponse>('/api/admin/media/variants/rebuild', {
        type: 'imageMap',
        scope: 'all',
        force: true,
        dryRun: false,
        targetId: imageId,
      })
      if (!res.success) throw new Error(res.error || '提交单图变体重建失败')
      const queued = res.summary?.queuedForRebuild ?? 0
      show(
        queued > 0
          ? '已将该图片加入高优先级变体重建队列'
          : '未能入队（可能缺少本地原图或已在处理中）',
        { variant: queued > 0 ? 'success' : 'warning' }
      )
      void refreshAll()
    } catch (error) {
      show(getErrorMessage(error, '提交变体重建失败'), { variant: 'error' })
    } finally {
      setRebuildLoadingId(null)
    }
  }

  const handleRefreshBlurhash = async (id: string) => {
    if (blurhashLoadingId) return
    setBlurhashLoadingId(id)
    try {
      const response = await apiPost<{ success: boolean; item: ImageMapListItem }>(
        `/api/image-maps/${id}/refresh-blurhash`,
        {}
      )
      if (response.success) {
        setImages((prev) => prev.map((img) => (img.id === id ? { ...img, ...response.item } : img)))
        show('Blurhash 生成成功', { variant: 'success' })
        void fetchMeta()
      }
    } catch (error) {
      show(getErrorMessage(error, '生成 Blurhash 失败'), { variant: 'error' })
    } finally {
      setBlurhashLoadingId(null)
    }
  }

  const handleBatchBlurhash = async () => {
    if (batchBlurhashLoading) return
    setBatchBlurhashLoading(true)
    try {
      const res = await apiPost<{
        success: boolean
        processed: number
        failed?: number
        skippedMissingSource?: number
        message?: string
      }>('/api/image-maps/refresh-all-blurhash?limit=100', {})
      show(
        res.message ||
          `Blurhash 补全完成：成功 ${res.processed} 张，失败 ${res.failed ?? 0} 张，缺原图跳过 ${res.skippedMissingSource ?? 0} 张`,
        { variant: (res.failed ?? 0) > 0 ? 'warning' : 'success' }
      )
      await refreshAll()
    } catch (error) {
      show(getErrorMessage(error, '批量补全 Blurhash 失败'), { variant: 'error' })
    } finally {
      setBatchBlurhashLoading(false)
    }
  }

  const handleBatchMigrateS3 = async () => {
    if (batchS3Loading || isSyncActive(s3Task)) return
    const confirmed = await dialog.confirm({
      title: '批量迁移本地图片至 S3',
      message:
        '后台将把尚未同步的原图、1080h 变体和音乐封面缩略图上传至 S3。可以关闭此窗口，任务将继续运行。',
      confirmText: '开始迁移',
      variant: 'warning',
    })
    if (!confirmed) return
    setBatchS3Loading(true)
    try {
      const { task } = await apiPost<{ task: Pick<ImageSyncTask, 'id'> }>(S3_SYNC_PATH, {
        strategy: 's3',
      })
      setS3TaskId(task.id)
    } catch (error) {
      show(getErrorMessage(error, '启动 S3 迁移失败'), { variant: 'error' })
    } finally {
      setBatchS3Loading(false)
    }
  }

  const handleCancelS3 = async () => {
    if (!s3Task || cancellingS3) return
    setCancellingS3(true)
    try {
      await apiDelete(`${S3_SYNC_PATH}/${encodeURIComponent(s3Task.id)}`)
    } catch (error) {
      show(getErrorMessage(error, '取消 S3 迁移失败'), { variant: 'error' })
    } finally {
      setCancellingS3(false)
    }
  }

  const handleExport = async (format: 'json' | 'csv') => {
    try {
      const response = await apiDownload(`/api/image-maps/export?format=${format}`)
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        throw new Error(getApiErrorMessage(data) || '导出失败')
      }
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `image-maps-${Date.now()}.${format}`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      show('图片记录导出成功', { variant: 'success' })
    } catch (error) {
      show(getErrorMessage(error, '导出失败'), { variant: 'error' })
    }
  }

  const handleImport = async () => {
    if (!importText.trim()) {
      show('请输入导入数据', { variant: 'error' })
      return
    }
    setImporting(true)
    try {
      let items: unknown[]
      try {
        const parsed = JSON.parse(importText)
        items = Array.isArray(parsed) ? parsed : (parsed?.items ?? [parsed])
      } catch {
        const rows = importText
          .trim()
          .split(/\r?\n/)
          .map((line) =>
            [...line.matchAll(/(?:^|,)[\t ]*(?:"((?:[^"]|"")*)"|([^",]*?))[\t ]*(?=,|$)/g)].map(
              ([, quoted, unquoted]) => quoted?.replaceAll('""', '"') ?? unquoted
            )
          )
        const columns =
          rows[0]?.[0] === 'id' && rows[0]?.[1] === 'md5'
            ? rows.shift()!
            : ['id', 'md5', 'localUrl', 's3Url', 'externalUrl', 'storageType', 's3Key']
        items = rows.map((row) =>
          Object.fromEntries(columns.map((name, index) => [name, row[index] || undefined]))
        )
      }
      const response = await apiPost<{ success: number; failed: number; errors: string[] }>(
        '/api/image-maps/import',
        { items, mode: importMode }
      )
      show(
        response.failed > 0
          ? `导入完成：成功 ${response.success} 条，失败 ${response.failed} 条`
          : `成功导入 ${response.success} 条记录`,
        { variant: response.failed > 0 ? 'warning' : 'success' }
      )
      setImportOpen(false)
      setImportText('')
      await refreshAll()
    } catch (error) {
      show(getErrorMessage(error, '导入失败'), { variant: 'error' })
    } finally {
      setImporting(false)
    }
  }

  const handleSaveEdit = async () => {
    if (!editingImage || savingEdit) return
    setSavingEdit(true)
    try {
      const response = await apiPatch<{ item: ImageMapListItem }>(
        `/api/image-maps/${editingImage.id}`,
        {
          localUrl: editingImage.localUrl || null,
          externalUrl: editingImage.externalUrl || null,
          s3Url: editingImage.s3Url || null,
          s3Key: editingImage.s3Key || null,
          storageType: editingImage.storageType,
        }
      )
      setImages((prev) =>
        prev.map((img) => (img.id === editingImage.id ? { ...img, ...response.item } : img))
      )
      setEditingImage(null)
      show('图片映射已更新', { variant: 'success' })
      void fetchMeta()
    } catch (error) {
      show(getErrorMessage(error, '更新失败'), { variant: 'error' })
    } finally {
      setSavingEdit(false)
    }
  }

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.confirm({
      title: '删除图片映射',
      message: '确定要删除这张图片映射吗？若仍存在业务引用或活跃资源，服务端将阻止删除。',
      confirmText: '确认删除',
      variant: 'danger',
    })
    if (!confirmed) return
    try {
      await apiDelete(`/api/image-maps/${id}`)
      show('已软删除该图片映射', { variant: 'success' })
      await refreshAll()
    } catch (error) {
      show(getErrorMessage(error, '删除失败'), { variant: 'error' })
    }
  }

  const handlePreferenceUpdate = async () => {
    if (savingPreference) return
    setSavingPreference(true)
    try {
      const result = await updateImagePreference(preference)
      setPreference(result.preference)
      invalidateMediaDisplay()
      setPreferenceOpen(false)
      show('图片加载策略已保存', { variant: 'success' })
    } catch (error) {
      show(getErrorMessage(error, '保存策略失败'), { variant: 'error' })
    } finally {
      setSavingPreference(false)
    }
  }

  const hasActiveFilters = Boolean(appliedQuery) || storageFilter !== 'all' || issueFilter !== 'all'

  if (useInitialListLoading(loading && images.length === 0 && !hasActiveFilters)) {
    return <PageSkeleton variant="admin" />
  }

  return (
    <div className="space-y-5">
      <MediaPageHeader
        icon={<Images size={24} />}
        title="图片资源库"
        description="按关键词、存储或异常状态检索全站图片，支持查看引用出处、单图重建变体与云同步批处理。"
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              type="button"
              leftIcon={<Settings size={15} />}
              onClick={() => setPreferenceOpen(true)}
            >
              加载策略
            </Button>
            <Button
              variant="secondary"
              size="sm"
              type="button"
              leftIcon={<Sparkles size={15} />}
              onClick={() => setBatchToolsOpen(true)}
            >
              批处理与导入导出
            </Button>
            <Button
              variant="secondary"
              size="sm"
              type="button"
              leftIcon={<RefreshCw size={15} className={loading ? 'animate-spin' : undefined} />}
              onClick={() => void refreshAll()}
            >
              刷新
            </Button>
          </>
        }
      />

      {stats && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          {[
            { label: '图片总数', value: stats.total, tone: 'text-text-primary' },
            { label: '仅本地', value: stats.stats.local, tone: 'text-brand-gold' },
            { label: '已上 S3', value: stats.stats.s3, tone: 'text-brand-gold' },
            { label: '外部图床', value: stats.stats.external, tone: 'text-brand-gold' },
            {
              label: '缺 Blurhash',
              value: stats.missingBlurhash ?? 0,
              tone: (stats.missingBlurhash ?? 0) > 0 ? 'theme-text-warning' : 'text-text-primary',
            },
            {
              label: '缺缩略图',
              value: stats.missingThumbnail ?? 0,
              tone: (stats.missingThumbnail ?? 0) > 0 ? 'theme-text-warning' : 'text-text-primary',
            },
          ].map((item) => (
            <Panel key={item.label} className="p-3.5">
              <span className="block text-[11px] text-text-muted">{item.label}</span>
              <p className={`mt-1 text-xl font-bold tabular-nums ${item.tone}`}>{item.value}</p>
            </Panel>
          ))}
        </div>
      )}

      {cloudSync && (
        <Panel className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="flex flex-wrap items-center gap-3 text-xs text-text-secondary">
            <span className="inline-flex items-center gap-1.5 font-semibold text-text-primary">
              <Cloud size={15} className="text-brand-gold" aria-hidden="true" />
              云同步与加载策略
            </span>
            <Badge variant={cloudSync.s3Enabled ? 'success' : 'neutral'}>
              S3 {cloudSync.s3Enabled ? '已启用' : '未启用'}
            </Badge>
            <Badge variant={cloudSync.lskyProAvailable ? 'success' : 'neutral'}>
              Lsky {cloudSync.lskyProAvailable ? '可用' : '未配置'}
            </Badge>
            <span>
              当前优先策略：
              <strong className="text-text-primary">
                {STORAGE_STRATEGY_LABELS[preference.strategy]}
              </strong>
              {preference.fallback ? '（开启自动回退）' : '（不回退）'}
            </span>
            <span>
              同步队列：{cloudSync.queueLength} 排队 / {cloudSync.processingCount} 处理中
            </span>
          </div>
          {cloudSync.s3Enabled && cloudSync.pendingS3Migration > 0 && (
            <Button variant="ghost" size="sm" type="button" onClick={() => setBatchToolsOpen(true)}>
              还有 {cloudSync.pendingS3Migration} 张原图待迁移 S3
            </Button>
          )}
        </Panel>
      )}

      <Panel className="space-y-4">
        <form
          onSubmit={handleSearchSubmit}
          className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto_auto_auto] lg:items-end"
        >
          <Field label="搜索图片" controlId="media-library-search">
            <div className="flex gap-2">
              <Input
                id="media-library-search"
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="输入 ID、MD5 或本地/S3/外部 URL 片段…"
              />
              <Button variant="secondary" type="submit" leftIcon={<Search size={15} />}>
                搜索
              </Button>
            </div>
          </Field>

          <Field label="存储类型" controlId="media-library-storage">
            <Select
              id="media-library-storage"
              value={storageFilter}
              onChange={(event) => {
                pagination.handlePageChange(1)
                setStorageFilter(event.target.value as StorageFilter)
              }}
            >
              {STORAGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="健康筛选" controlId="media-library-issue">
            <Select
              id="media-library-issue"
              value={issueFilter}
              onChange={(event) => {
                pagination.handlePageChange(1)
                setIssueFilter(event.target.value as IssueFilter)
              }}
            >
              {ISSUE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </Field>

          {hasActiveFilters && (
            <Button variant="ghost" size="sm" type="button" onClick={handleResetFilters}>
              清空筛选
            </Button>
          )}
        </form>

        {loadError && images.length > 0 && (
          <LoadErrorState
            className="py-4"
            error={loadError}
            description="列表可能不是最新数据。"
            onRetry={() => void fetchImages()}
          />
        )}

        {loadError && images.length === 0 ? (
          <LoadErrorState
            error={loadError}
            description="图片列表加载失败，请重试。"
            onRetry={() => void fetchImages()}
          />
        ) : loading && images.length === 0 ? (
          <div className="space-y-3" role="status" aria-label="图片加载中">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 rounded bg-surface-alt animate-pulse" />
            ))}
          </div>
        ) : images.length === 0 ? (
          <EmptyState
            className="py-12"
            icon={<FileText size={32} aria-hidden="true" />}
            title={hasActiveFilters ? '没有匹配当前筛选条件的图片' : '暂无图片记录'}
            description={
              hasActiveFilters
                ? '可以尝试调整关键词、存储类型或健康筛选条件。'
                : '上传图片后将自动汇总到此处。'
            }
            action={
              hasActiveFilters ? (
                <Button variant="secondary" size="sm" type="button" onClick={handleResetFilters}>
                  重置筛选
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-3">
            {images.map((image) => {
              const previewSrc = image.thumbnailUrl || image.localUrl || ''
              return (
                <div
                  key={image.id}
                  className="rounded border border-border p-4 transition-colors hover:bg-surface-alt/60"
                >
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex min-w-0 gap-4">
                      <div className="h-20 w-20 shrink-0 overflow-hidden rounded border border-border bg-surface-alt">
                        <SmartImage
                          src={previewSrc}
                          alt={image.id}
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <code className="rounded bg-surface-alt px-2 py-0.5 text-xs text-text-primary">
                            {image.id}
                          </code>
                          <code className="text-[11px] text-text-muted">
                            MD5 {image.md5.slice(0, 12)}
                          </code>
                          {getStorageBadge(image.storageType)}
                          {image.localFileMissing && <Badge variant="danger">本地原图缺失</Badge>}
                          {image.thumbnailFileMissing ? (
                            <Badge variant="warning">缺缩略图</Badge>
                          ) : image.variantStatus === 'failed' ? (
                            <Badge variant="danger">变体失败</Badge>
                          ) : image.variantStatus === 'completed' ? (
                            <Badge variant="success">变体正常</Badge>
                          ) : (
                            <Badge variant="neutral">待生成变体</Badge>
                          )}
                          {image.blurhash ? (
                            <Badge variant="primary">Blurhash</Badge>
                          ) : (
                            <Badge variant="neutral">无 Blurhash</Badge>
                          )}
                        </div>

                        <div className="space-y-1 text-xs">
                          {image.localUrl && (
                            <div className="flex items-center gap-1.5 text-text-secondary">
                              {image.localFileMissing ? (
                                <AlertTriangle
                                  size={13}
                                  className="shrink-0 theme-text-error"
                                  aria-hidden="true"
                                />
                              ) : (
                                <CheckCircle
                                  size={13}
                                  className="shrink-0 text-brand-gold"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="truncate">本地：{image.localUrl}</span>
                            </div>
                          )}
                          {image.s3Url && (
                            <div className="flex items-center gap-1.5 text-text-secondary">
                              <Cloud
                                size={13}
                                className="shrink-0 text-brand-gold"
                                aria-hidden="true"
                              />
                              <span className="truncate">S3：{image.s3Url}</span>
                            </div>
                          )}
                          {image.externalUrl && (
                            <div className="flex items-center gap-1.5 text-text-muted">
                              <ExternalLink size={13} className="shrink-0" aria-hidden="true" />
                              <span className="truncate">外部：{image.externalUrl}</span>
                            </div>
                          )}
                        </div>
                        <p className="text-[11px] text-text-muted">
                          创建于：{formatDateTime(image.createdAt)}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <Button
                        variant="secondary"
                        size="sm"
                        type="button"
                        leftIcon={<Link2 size={14} />}
                        onClick={() => void handleOpenReferences(image.id)}
                      >
                        查看引用
                      </Button>
                      <IconButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`重建 ${image.id} 变体`}
                        title="重建此图变体"
                        disabled={rebuildLoadingId !== null}
                        onClick={() => void handleSingleRebuild(image.id)}
                      >
                        {rebuildLoadingId === image.id ? (
                          <Loader2 size={16} className="animate-spin" />
                        ) : (
                          <Zap size={16} />
                        )}
                      </IconButton>
                      {!image.blurhash && (
                        <IconButton
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={`生成 ${image.id} Blurhash`}
                          title="生成 Blurhash"
                          disabled={blurhashLoadingId !== null}
                          onClick={() => void handleRefreshBlurhash(image.id)}
                        >
                          {blurhashLoadingId === image.id ? (
                            <Loader2 size={16} className="animate-spin" />
                          ) : (
                            <Sparkles size={16} />
                          )}
                        </IconButton>
                      )}
                      <IconButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`编辑 ${image.id}`}
                        title="编辑映射"
                        onClick={() => setEditingImage(image)}
                      >
                        <Edit2 size={16} />
                      </IconButton>
                      <IconButton
                        type="button"
                        variant="danger"
                        size="sm"
                        aria-label={`删除 ${image.id}`}
                        title="删除映射"
                        onClick={() => void handleDelete(image.id)}
                      >
                        <Trash2 size={16} />
                      </IconButton>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Panel>

      {pagination.hasMultiplePages && (
        <Pagination
          page={pagination.page}
          totalPages={pagination.totalPages}
          onPageChange={pagination.handlePageChange}
          pageSize={pagination.pageSize}
          onPageSizeChange={pagination.handlePageSizeChange}
          pageSizeOptions={[20, 50, 100]}
          showPageSizeSelector
        />
      )}

      {/* 引用溯源弹窗 */}
      <Dialog
        open={Boolean(referenceTargetId)}
        onOpenChange={(open) => {
          if (!open) {
            referenceRequestIdRef.current += 1
            setReferenceTargetId(null)
            setReferenceLoading(false)
          }
        }}
      >
        <DialogContent
          title="图片引用溯源"
          description={referenceTargetId ? `图片 ID：${referenceTargetId}` : undefined}
          maxWidthClassName="max-w-2xl"
        >
          {referenceLoading ? (
            <div className="flex items-center gap-2 py-8 text-sm text-text-muted">
              <Loader2 size={16} className="animate-spin" />
              正在查询全站引用位置…
            </div>
          ) : referenceError ? (
            <LoadErrorState
              description={referenceError}
              onRetry={() => referenceTargetId && void handleOpenReferences(referenceTargetId)}
            />
          ) : referenceDetail ? (
            <div className="space-y-4 text-xs">
              <div className="rounded border border-border bg-surface-alt p-3 space-y-1">
                <p>
                  <span className="text-text-muted">MD5：</span>
                  <code className="text-text-primary">{referenceDetail.md5}</code>
                </p>
                <p className="break-all">
                  <span className="text-text-muted">本地路径：</span>
                  <code className="text-text-primary">{referenceDetail.localUrl}</code>
                </p>
                {referenceDetail.thumbnailUrl && (
                  <p className="break-all">
                    <span className="text-text-muted">缩略图：</span>
                    <code className="text-text-primary">{referenceDetail.thumbnailUrl}</code>
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <h4 className="text-sm font-semibold text-text-primary">
                  业务引用位置（{referenceDetail.references.length} 处）
                </h4>
                <ReferenceBadgeList
                  references={referenceDetail.references}
                  emptyText="未发现任何公开或历史业务页面引用此图片，可在「清理与回收」中复核清理。"
                  maxVisible={30}
                />
              </div>

              <div className="space-y-2">
                <h4 className="text-sm font-semibold text-text-primary">
                  关联上传资源（{referenceDetail.mediaAssets.length} 条）
                </h4>
                {referenceDetail.mediaAssets.length === 0 ? (
                  <p className="text-text-muted">暂无活跃的 MediaAsset 绑定记录。</p>
                ) : (
                  <ul className="max-h-48 space-y-2 overflow-auto">
                    {referenceDetail.mediaAssets.map((asset) => (
                      <li
                        key={asset.id}
                        className="rounded border border-border bg-surface-alt p-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-text-primary">{asset.fileName}</span>
                          <Badge variant="neutral">{asset.status}</Badge>
                        </div>
                        <p className="mt-1 text-text-muted">
                          绑定 ID：<code>{asset.id}</code> · 创建于：
                          {formatDateTime(asset.createdAt)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {referenceDetail.references.length === 0 && (
                <div className="border-t border-border pt-3">
                  <LinkButton to="/admin/media/cleanup?tab=records" variant="secondary" size="sm">
                    前往清理与回收核查无用记录
                  </LinkButton>
                </div>
              )}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* 编辑映射弹窗 */}
      <Dialog
        open={Boolean(editingImage)}
        onOpenChange={(open) => {
          if (!open) setEditingImage(null)
        }}
      >
        <DialogContent
          title="编辑图片映射"
          description="若该图片仍被业务引用或有活跃资源绑定，服务端会禁止变更物理存储地址。"
          maxWidthClassName="max-w-xl"
        >
          {editingImage && (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="ID" controlId="edit-img-id">
                  <Input id="edit-img-id" value={editingImage.id} disabled className="font-mono" />
                </Field>
                <Field label="MD5" controlId="edit-img-md5">
                  <Input
                    id="edit-img-md5"
                    value={editingImage.md5}
                    disabled
                    className="font-mono"
                  />
                </Field>
              </div>
              <Field label="本地 URL" controlId="edit-img-local">
                <Input
                  id="edit-img-local"
                  value={editingImage.localUrl}
                  onChange={(e) => setEditingImage({ ...editingImage, localUrl: e.target.value })}
                />
              </Field>
              <Field label="S3 URL" controlId="edit-img-s3">
                <Input
                  id="edit-img-s3"
                  value={editingImage.s3Url || ''}
                  placeholder="https://cdn.example.com/..."
                  onChange={(e) =>
                    setEditingImage({ ...editingImage, s3Url: e.target.value, s3Key: null })
                  }
                />
              </Field>
              <Field label="S3 完整对象键" controlId="edit-img-s3-key">
                <Input
                  id="edit-img-s3-key"
                  value={editingImage.s3Key || ''}
                  placeholder="例如 public/image-maps/example.webp"
                  onChange={(e) => setEditingImage({ ...editingImage, s3Key: e.target.value })}
                />
              </Field>
              <Field label="外部图床 URL" controlId="edit-img-external">
                <Input
                  id="edit-img-external"
                  value={editingImage.externalUrl || ''}
                  placeholder="https://..."
                  onChange={(e) =>
                    setEditingImage({ ...editingImage, externalUrl: e.target.value })
                  }
                />
              </Field>
              <Field label="存储类型" controlId="edit-img-storage">
                <Select
                  id="edit-img-storage"
                  value={editingImage.storageType || 'local'}
                  onChange={(e) =>
                    setEditingImage({
                      ...editingImage,
                      storageType: e.target.value as 'local' | 's3' | 'external',
                    })
                  }
                >
                  {STORAGE_STRATEGY_OPTIONS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="secondary" type="button" onClick={() => setEditingImage(null)}>
                  取消
                </Button>
                <Button
                  variant="primary"
                  type="button"
                  loading={savingEdit}
                  loadingText="保存中…"
                  onClick={() => void handleSaveEdit()}
                >
                  保存修改
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 图片加载策略弹窗 */}
      <Dialog open={preferenceOpen} onOpenChange={setPreferenceOpen}>
        <DialogContent
          title="图片加载策略"
          description="配置全站前端渲染规范图片时的优先加载源与容错回退策略。"
          maxWidthClassName="max-w-md"
        >
          <div className="space-y-4">
            <Field
              label="优先加载来源"
              description="图片渲染时会优先使用选定存储类型的 URL。"
              controlId="pref-strategy"
            >
              <Select
                id="pref-strategy"
                value={preference.strategy}
                onChange={(e) =>
                  setPreference({
                    ...preference,
                    strategy: e.target.value as ImagePreference['strategy'],
                  })
                }
              >
                {STORAGE_STRATEGY_OPTIONS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Switch
              id="pref-fallback"
              checked={preference.fallback}
              onCheckedChange={(checked) => setPreference({ ...preference, fallback: checked })}
              label="启用自动回退备用地址"
            />
            <p className="text-xs text-text-muted">
              开启后，如果优先 URL 加载失败，前端会自动尝试其他可用地址。
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" type="button" onClick={() => setPreferenceOpen(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                type="button"
                loading={savingPreference}
                loadingText="保存中…"
                onClick={() => void handlePreferenceUpdate()}
              >
                保存策略
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 批处理与导入导出弹窗 */}
      <Dialog
        open={batchToolsOpen}
        onOpenChange={(open) => {
          setBatchToolsOpen(open)
          if (!open) setS3TaskId(undefined)
        }}
      >
        <DialogContent
          title="批处理与导入导出"
          description="执行批量 Blurhash 补全、S3 迁移或导出/导入图片映射表。"
          maxWidthClassName="max-w-xl"
        >
          <div className="space-y-4">
            <div className="rounded border border-border bg-surface-alt p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-text-primary">批量补全 Blurhash</h4>
                <Badge variant={(stats?.missingBlurhash ?? 0) > 0 ? 'warning' : 'success'}>
                  待补全 {stats?.missingBlurhash ?? 0} 张
                </Badge>
              </div>
              <p className="text-xs text-text-muted">
                为缺少模糊占位图（Blurhash）的本地图片批量生成占位哈希，每批最多 100 张。
              </p>
              <Button
                variant="secondary"
                size="sm"
                type="button"
                leftIcon={<Sparkles size={14} />}
                loading={batchBlurhashLoading}
                loadingText="生成中…"
                onClick={() => void handleBatchBlurhash()}
              >
                补全这一批（最多 100 张）
              </Button>
            </div>

            <div className="rounded border border-border bg-surface-alt p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-text-primary">批量迁移本地图片到 S3</h4>
                <Badge variant={cloudSync?.s3Enabled ? 'primary' : 'neutral'}>
                  {cloudSync?.s3Enabled
                    ? `待迁移原图 ${cloudSync.pendingS3Migration} 张`
                    : 'S3 未启用'}
                </Badge>
              </div>
              <p className="text-xs text-text-muted">
                在后台同步缺少 S3 副本的原图、1080h 变体和音乐封面缩略图。
              </p>
              <Button
                variant="secondary"
                size="sm"
                type="button"
                leftIcon={<Cloud size={14} />}
                loading={batchS3Loading}
                loadingText="正在启动…"
                disabled={!cloudSync?.s3Enabled || isSyncActive(s3Task)}
                onClick={() => void handleBatchMigrateS3()}
              >
                启动 S3 迁移
              </Button>
              {s3Task && (
                <div className="space-y-2">
                  <div
                    className="flex flex-wrap justify-between gap-2 text-sm text-text-primary"
                    aria-live="polite"
                  >
                    <span>
                      {s3Task.status === 'cancelled' && !s3Task.completedAt
                        ? '正在取消'
                        : SYNC_STATUS_LABELS[s3Task.status]}{' '}
                      · {s3Task.processed} / {s3Task.total}
                    </span>
                    <span>
                      成功 {s3Task.succeeded} · 失败 {s3Task.failed}
                    </span>
                  </div>
                  <div
                    className="h-1.5 overflow-hidden rounded-full bg-surface"
                    role="progressbar"
                    aria-label="S3 迁移进度"
                    aria-valuenow={s3Task.progress}
                  >
                    <div
                      className="h-full rounded-full bg-brand-gold transition-all"
                      style={{ width: `${s3Task.progress}%` }}
                    />
                  </div>
                  {s3Task.errors.length > 0 && (
                    <ul className="max-h-36 list-disc overflow-auto ps-5 text-xs text-text-muted">
                      {s3Task.errors.map((error, index) => (
                        <li key={index}>{error}</li>
                      ))}
                    </ul>
                  )}
                  {(s3Task.status === 'running' || s3Task.status === 'pending') && (
                    <Button
                      variant="secondary"
                      size="sm"
                      type="button"
                      loading={cancellingS3}
                      onClick={() => void handleCancelS3()}
                    >
                      取消迁移
                    </Button>
                  )}
                </div>
              )}
              {s3TaskError && (
                <p role="alert" className="text-xs text-text-muted">
                  {s3TaskError}
                </p>
              )}
            </div>

            <div className="rounded border border-border bg-surface-alt p-4 space-y-3">
              <h4 className="text-sm font-semibold text-text-primary">映射表导出与导入</h4>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  leftIcon={<Download size={14} />}
                  onClick={() => void handleExport('csv')}
                >
                  导出 CSV
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  leftIcon={<Download size={14} />}
                  onClick={() => void handleExport('json')}
                >
                  导出 JSON
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  type="button"
                  leftIcon={<Upload size={14} />}
                  onClick={() => {
                    setBatchToolsOpen(false)
                    setImportOpen(true)
                  }}
                >
                  批量导入映射
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* 批量导入弹窗 */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent
          title="批量导入图片映射"
          description="支持粘贴 JSON 数组或 CSV 行（id,md5,localUrl,s3Url,externalUrl,storageType,s3Key）。"
          maxWidthClassName="max-w-2xl"
        >
          <div className="space-y-4">
            <Field label="导入模式" controlId="import-mode">
              <SegmentedControl
                id="import-mode"
                value={importMode}
                options={[
                  { value: 'upsert', label: '智能更新（按 MD5）' },
                  { value: 'update', label: '仅更新已有 ID' },
                  { value: 'create', label: '仅创建新记录' },
                ]}
                onValueChange={(value) => {
                  if (value === 'upsert' || value === 'update' || value === 'create') {
                    setImportMode(value)
                  }
                }}
              />
            </Field>
            <Field label="导入数据（JSON 或 CSV）" controlId="import-data">
              <Textarea
                id="import-data"
                rows={10}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                className="font-mono text-xs"
                placeholder='[{"md5": "abc123...", "localUrl": "/uploads/...", "storageType": "local"}]'
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" type="button" onClick={() => setImportOpen(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                type="button"
                loading={importing}
                loadingText="导入中…"
                onClick={() => void handleImport()}
              >
                开始导入
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default AdminMediaLibrary
