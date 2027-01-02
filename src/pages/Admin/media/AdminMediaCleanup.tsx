import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  CheckCircle,
  Clock,
  Copy,
  Database,
  ExternalLink,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
} from '@/src/components/icons'
import {
  Badge,
  Button,
  Checkbox,
  EmptyState,
  Field,
  Input,
  LoadErrorState,
  Panel,
  SegmentedControl,
  Skeleton,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/src/components/ui'
import { useDialog } from '../../../components/Dialog'
import { SmartImage } from '../../../components/SmartImage'
import { useToast } from '../../../components/Toast'
import { useAuth } from '../../../context/AuthContext'
import { apiGet, apiPost } from '../../../lib/apiClient'
import { copyToClipboard } from '../../../lib/copyLink'
import { formatDateTime } from '../../../lib/dateUtils'
import { getErrorMessage } from '../../../lib/errorHandler'
import type {
  ApiSuccessResponse,
  MediaHealthBlockReason,
  MediaHealthCleanupApiResponse,
  MediaHealthCleanupTarget,
  MediaHealthRecordType,
  MediaHealthReference,
  MediaHealthScanMode,
  MediaHealthScanResponse,
  MediaHealthScanResult,
  MediaLifecycleOverview,
  MediaLifecycleRunResponse,
  MediaMaintenanceOrphanDelete,
  MediaMaintenanceOrphanPreview,
  MediaOrphanKind,
  MediaOrphanScope,
} from '../../../types/api'
import {
  BatchExecutionReceipt,
  formatBytes,
  MediaPageHeader,
  NO_CACHE_OPTIONS,
  parseBatchSize,
  ReceiptMetric,
  ReferenceBadgeList,
  type MediaBadgeVariant,
} from './mediaShared'

type CleanupTab = 'records' | 'orphans' | 'lifecycle'
type RecordListFilter = 'all' | 'cleanable' | 'blocked'

type MergedHealthRecord = {
  recordType: MediaHealthRecordType
  id: string
  label: string
  storageKey?: string
  localUrl?: string
  canCleanup: boolean
  blockedReasons: MediaHealthBlockReason[]
  kinds: Array<'missing' | 'unused'>
  references: MediaHealthReference[]
}

const BLOCK_REASON_LABELS: Record<MediaHealthBlockReason, string> = {
  referenced: '仍有业务引用',
  shared_image_map: '共享规范图片',
  processing: '变体正在处理',
  not_found: '记录不存在',
  already_deleted: '已删除',
  active_upload_session: '上传会话进行中',
}

const ORPHAN_KIND_META: Record<MediaOrphanKind, { label: string; variant: MediaBadgeVariant }> = {
  original: { label: '孤儿原图', variant: 'danger' },
  variant: { label: '孤儿图片变体', variant: 'warning' },
  'music-cover-thumbnail': { label: '孤立封面缩略图', variant: 'warning' },
}

const recordKey = (recordType: MediaHealthRecordType, id: string) => `${recordType}:${id}`

function mergeHealthRecords(scan: MediaHealthScanResult | null): MergedHealthRecord[] {
  if (!scan) return []
  const map = new Map<string, MergedHealthRecord>()
  const upsert = (item: MergedHealthRecord) => {
    const key = recordKey(item.recordType, item.id)
    const existing = map.get(key)
    if (!existing) {
      map.set(key, item)
      return
    }
    map.set(key, {
      ...existing,
      label: existing.label || item.label,
      storageKey: existing.storageKey || item.storageKey,
      localUrl: existing.localUrl || item.localUrl,
      canCleanup: existing.canCleanup && item.canCleanup,
      blockedReasons: [...new Set([...existing.blockedReasons, ...item.blockedReasons])],
      kinds: [...new Set([...existing.kinds, ...item.kinds])],
      references: existing.references.length > 0 ? existing.references : item.references,
    })
  }

  for (const item of scan.missingLocalFiles) {
    upsert({
      recordType: item.recordType,
      id: item.id,
      label: item.label,
      storageKey: item.storageKey,
      canCleanup: item.canCleanup,
      blockedReasons: item.blockedReasons,
      kinds: ['missing'],
      references: item.references,
    })
  }

  for (const item of scan.unusedMediaRecords) {
    upsert({
      recordType: item.recordType,
      id: item.id,
      label: item.label,
      storageKey: item.storageKey,
      localUrl: item.localUrl,
      canCleanup: item.canCleanup,
      blockedReasons: item.blockedReasons,
      kinds: ['unused'],
      references: [],
    })
  }

  return [...map.values()]
}

function isCleanupTab(value: string | null): value is CleanupTab {
  return value === 'records' || value === 'orphans' || value === 'lifecycle'
}

function isOrphanScope(value: string | null): value is MediaOrphanScope {
  return value === 'all' || value === 'originals' || value === 'variants'
}

export const AdminMediaCleanup: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams()
  const { profile } = useAuth()
  const dialog = useDialog()
  const { show } = useToast()

  const isSuperAdmin = profile?.role === 'super_admin'
  const tabParam = searchParams.get('tab')
  const activeTab: CleanupTab = isCleanupTab(tabParam) ? tabParam : 'records'

  // Tab 1：无用数据库记录软清理
  const [recordMode, setRecordMode] = useState<MediaHealthScanMode>('strict')
  const [recordFilter, setRecordFilter] = useState<RecordListFilter>('all')
  const [recordScan, setRecordScan] = useState<MediaHealthScanResult | null>(null)
  const [recordLoading, setRecordLoading] = useState(false)
  const [recordError, setRecordError] = useState<string | null>(null)
  const [selectedRecordKeys, setSelectedRecordKeys] = useState<string[]>([])
  const [recordCleaning, setRecordCleaning] = useState(false)

  // Tab 2：磁盘孤儿文件清理
  const initialScopeParam = searchParams.get('scope')
  const [orphanScope, setOrphanScope] = useState<MediaOrphanScope>(
    isOrphanScope(initialScopeParam) ? initialScopeParam : 'all'
  )
  const [orphanAge, setOrphanAge] = useState('1')
  const [orphanBatchSize, setOrphanBatchSize] = useState('100')
  const [orphanCursor, setOrphanCursor] = useState<string | null>(null)
  const [orphanPreview, setOrphanPreview] = useState<MediaMaintenanceOrphanPreview | null>(null)
  const [selectedOrphanKeys, setSelectedOrphanKeys] = useState<string[]>([])
  const [orphanDeleteResult, setOrphanDeleteResult] = useState<MediaMaintenanceOrphanDelete | null>(
    null
  )
  const [orphanBusy, setOrphanBusy] = useState<'preview' | 'delete' | null>(null)
  const [orphanError, setOrphanError] = useState<string | null>(null)

  // Tab 3：生命周期回收
  const [lifecycle, setLifecycle] = useState<MediaLifecycleOverview | null>(null)
  const [lifecycleLoading, setLifecycleLoading] = useState(false)
  const [lifecycleError, setLifecycleError] = useState<string | null>(null)
  const [includeGracePeriod, setIncludeGracePeriod] = useState(false)
  const [lifecycleRunning, setLifecycleRunning] = useState(false)
  const [lifecycleRunResult, setLifecycleRunResult] = useState<MediaLifecycleRunResponse | null>(
    null
  )

  const handleTabChange = (next: string) => {
    if (!isCleanupTab(next)) return
    const nextParams = new URLSearchParams(searchParams)
    nextParams.set('tab', next)
    setSearchParams(nextParams, { replace: true })
  }

  // URL 中携带 scope 参数变化时同步孤儿范围
  useEffect(() => {
    const paramScope = searchParams.get('scope')
    if (isOrphanScope(paramScope)) {
      setOrphanScope(paramScope)
    }
  }, [searchParams])

  // ---------------- Tab 1 逻辑 ----------------
  const recordRequestIdRef = useRef(0)
  const scanRecords = useCallback(
    async (mode: MediaHealthScanMode = recordMode) => {
      const requestId = ++recordRequestIdRef.current
      setRecordLoading(true)
      setRecordError(null)
      try {
        const res = await apiGet<MediaHealthScanResponse>(
          '/api/admin/media/cleanup/records',
          { mode, limit: 500 },
          NO_CACHE_OPTIONS
        )
        if (requestId !== recordRequestIdRef.current) return
        setRecordScan(res.data)
        setSelectedRecordKeys([])
      } catch (error) {
        if (requestId !== recordRequestIdRef.current) return
        setRecordError(getErrorMessage(error, '扫描数据库媒体记录失败'))
      } finally {
        if (requestId === recordRequestIdRef.current) {
          setRecordLoading(false)
        }
      }
    },
    [recordMode]
  )

  useEffect(() => {
    if (activeTab === 'records' && !recordScan && !recordLoading && !recordError) {
      void scanRecords(recordMode)
    }
  }, [activeTab, recordError, recordLoading, recordMode, recordScan, scanRecords])

  const mergedRecords = useMemo(() => mergeHealthRecords(recordScan), [recordScan])
  const filteredRecords = useMemo(() => {
    if (recordFilter === 'cleanable') return mergedRecords.filter((item) => item.canCleanup)
    if (recordFilter === 'blocked') return mergedRecords.filter((item) => !item.canCleanup)
    return mergedRecords
  }, [mergedRecords, recordFilter])

  const cleanableRecordKeys = useMemo(
    () =>
      mergedRecords
        .filter((item) => item.canCleanup)
        .map((item) => recordKey(item.recordType, item.id)),
    [mergedRecords]
  )
  const selectedRecordSet = useMemo(() => new Set(selectedRecordKeys), [selectedRecordKeys])

  const toggleRecordKey = (item: MergedHealthRecord, checked: boolean) => {
    if (!item.canCleanup) return
    const key = recordKey(item.recordType, item.id)
    setSelectedRecordKeys((prev) =>
      checked ? (prev.includes(key) ? prev : [...prev, key]) : prev.filter((k) => k !== key)
    )
  }

  const maxSelectableCleanable = Math.min(cleanableRecordKeys.length, 100)
  const isAllCleanableSelected =
    maxSelectableCleanable > 0 && selectedRecordKeys.length === maxSelectableCleanable

  const handleSelectAllCleanable = () => {
    if (isAllCleanableSelected) {
      setSelectedRecordKeys([])
    } else {
      setSelectedRecordKeys(cleanableRecordKeys.slice(0, 100))
    }
  }

  const handleCleanupRecords = async () => {
    const targets: MediaHealthCleanupTarget[] = mergedRecords
      .filter((item) => selectedRecordSet.has(recordKey(item.recordType, item.id)))
      .map((item) => ({ recordType: item.recordType, id: item.id }))
    if (targets.length === 0) return

    const confirmed = await dialog.confirm({
      title: '确认软清理媒体数据库记录',
      message: `将软清理选中的 ${targets.length} 条无用/异常记录（不硬删数据库行，物理文件将在宽限期后由生命周期回收）。服务端会在清理前再次校验引用。确认继续吗？`,
      confirmText: '确认软清理',
      variant: 'warning',
    })
    if (!confirmed) return

    setRecordCleaning(true)
    try {
      const res = await apiPost<MediaHealthCleanupApiResponse>('/api/admin/media/cleanup/records', {
        mode: recordMode,
        targets,
      })
      show(`软清理完成：已清理 ${res.data.cleaned} 条，跳过 ${res.data.skipped} 条`, {
        variant: res.data.skipped > 0 ? 'warning' : 'success',
      })
      await scanRecords(recordMode)
    } catch (error) {
      show(getErrorMessage(error, '软清理失败'), { variant: 'error' })
    } finally {
      setRecordCleaning(false)
    }
  }

  // ---------------- Tab 2 逻辑 ----------------
  useEffect(() => {
    setOrphanCursor(null)
    setOrphanPreview(null)
    setSelectedOrphanKeys([])
    setOrphanDeleteResult(null)
    setOrphanError(null)
  }, [orphanScope, orphanAge])

  const parsedOrphanBatchSize = parseBatchSize(orphanBatchSize)

  const previewOrphans = async (options: { reset?: boolean } = {}) => {
    if (orphanBusy) return
    setOrphanBusy('preview')
    setOrphanError(null)
    const effectiveCursor = options.reset ? undefined : orphanCursor || undefined
    try {
      const res = await apiPost<ApiSuccessResponse<MediaMaintenanceOrphanPreview>>(
        '/api/admin/media/cleanup/orphans/preview',
        {
          cursor: effectiveCursor,
          batchSize: parsedOrphanBatchSize,
          olderThanHours: Number(orphanAge) >= 0 ? Number(orphanAge) : 1,
          scope: orphanScope,
        }
      )
      if (!res.success) throw new Error('预览磁盘孤儿文件失败')
      setOrphanPreview(res.data)
      setSelectedOrphanKeys(res.data.storageKeys)
      setOrphanCursor(res.data.hasMore ? res.data.nextCursor : null)
      setOrphanDeleteResult(null)
      show(
        `预览完成：发现 ${res.data.entries.length} 个候选孤儿文件，共 ${formatBytes(res.data.totalBytes)}`,
        { variant: 'success' }
      )
    } catch (error) {
      const msg = getErrorMessage(error, '预览磁盘孤儿文件失败')
      setOrphanError(msg)
      show(msg, { variant: 'error' })
    } finally {
      setOrphanBusy(null)
    }
  }

  const selectedOrphanSet = useMemo(() => new Set(selectedOrphanKeys), [selectedOrphanKeys])
  const selectedOrphanBytes = useMemo(() => {
    if (!orphanPreview) return 0
    return orphanPreview.entries
      .filter((entry) => selectedOrphanSet.has(entry.storageKey))
      .reduce((sum, entry) => sum + entry.sizeBytes, 0)
  }, [orphanPreview, selectedOrphanSet])

  const toggleOrphanKey = (key: string, checked: boolean) => {
    setSelectedOrphanKeys((prev) =>
      checked ? (prev.includes(key) ? prev : [...prev, key]) : prev.filter((item) => item !== key)
    )
  }

  const handleDeleteSelectedOrphans = async () => {
    if (!orphanPreview || selectedOrphanKeys.length === 0 || !isSuperAdmin || orphanBusy) return
    const confirmed = await dialog.confirm({
      title: '确认物理删除孤儿文件',
      message: `将永久删除已勾选的 ${selectedOrphanKeys.length} 个文件（约 ${formatBytes(selectedOrphanBytes)}）。\n\n服务端删除前会再次校验实时引用、文件年龄、大小、修改时间、SHA-256 及变体生成锁；如有变化会自动跳过。确认继续吗？`,
      confirmText: '确认删除文件',
      variant: 'danger',
    })
    if (!confirmed) return

    setOrphanBusy('delete')
    setOrphanError(null)
    try {
      const res = await apiPost<ApiSuccessResponse<MediaMaintenanceOrphanDelete>>(
        '/api/admin/media/cleanup/orphans/delete',
        {
          previewToken: orphanPreview.previewToken,
          storageKeys: selectedOrphanKeys,
        }
      )
      if (!res.success) throw new Error('孤儿文件删除失败')
      setOrphanDeleteResult(res.data)
      setOrphanPreview(null)
      setSelectedOrphanKeys([])
      show(
        `删除完成：已删 ${res.data.processed} 个（释放 ${formatBytes(res.data.deletedBytes)}），跳过 ${res.data.skipped} 个`,
        { variant: res.data.failed > 0 ? 'warning' : 'success' }
      )
    } catch (error) {
      const msg = getErrorMessage(error, '删除孤儿文件失败')
      setOrphanError(msg)
      show(msg, { variant: 'error' })
    } finally {
      setOrphanBusy(null)
    }
  }

  // ---------------- Tab 3 逻辑 ----------------
  const lifecycleRequestIdRef = useRef(0)
  const fetchLifecycle = useCallback(async () => {
    const requestId = ++lifecycleRequestIdRef.current
    setLifecycleLoading(true)
    setLifecycleError(null)
    try {
      const res = await apiGet<ApiSuccessResponse<MediaLifecycleOverview>>(
        '/api/admin/media/cleanup/lifecycle',
        undefined,
        NO_CACHE_OPTIONS
      )
      if (requestId !== lifecycleRequestIdRef.current) return
      if (!res.success) throw new Error('加载生命周期回收清单失败')
      setLifecycle(res.data)
    } catch (error) {
      if (requestId !== lifecycleRequestIdRef.current) return
      setLifecycleError(getErrorMessage(error, '加载生命周期回收清单失败'))
    } finally {
      if (requestId === lifecycleRequestIdRef.current) {
        setLifecycleLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (activeTab === 'lifecycle' && !lifecycle && !lifecycleLoading && !lifecycleError) {
      void fetchLifecycle()
    }
  }, [activeTab, fetchLifecycle, lifecycle, lifecycleError, lifecycleLoading])

  const handleRunLifecycle = async (target: 'expired-sessions' | 'retired-media' | 'all') => {
    if (!isSuperAdmin || lifecycleRunning) return
    const targetLabel =
      target === 'expired-sessions'
        ? '清理已过期上传会话'
        : target === 'retired-media'
          ? includeGracePeriod
            ? '回收全部无引用退役媒体（含宽限期内）'
            : '回收已过宽限期的退役媒体'
          : '执行全部生命周期回收'

    const confirmed = await dialog.confirm({
      title: `确认${targetLabel}`,
      message: includeGracePeriod
        ? '你勾选了「包含宽限期内的退役媒体」，将立即回收所有已确认无业务引用的退役物理文件与数据库行。确认继续吗？'
        : '服务端将严格校验实时业务引用与处理中锁后执行回收。确认继续吗？',
      confirmText: '确认执行',
      variant: includeGracePeriod ? 'danger' : 'warning',
    })
    if (!confirmed) return

    setLifecycleRunning(true)
    try {
      const res = await apiPost<ApiSuccessResponse<MediaLifecycleRunResponse>>(
        '/api/admin/media/cleanup/lifecycle/run',
        { target, includeGracePeriod }
      )
      if (!res.success) throw new Error('执行回收失败')
      setLifecycleRunResult(res.data)
      const pendingS3 = res.data.retiredMedia?.s3ObjectsPendingManualCleanup.length ?? 0
      show(
        pendingS3 > 0
          ? `本地回收已结束，${pendingS3} 个 S3 对象待人工处理`
          : '生命周期回收已执行完成',
        { variant: pendingS3 > 0 ? 'warning' : 'success' }
      )
      await fetchLifecycle()
    } catch (error) {
      show(getErrorMessage(error, '生命周期回收失败'), { variant: 'error' })
    } finally {
      setLifecycleRunning(false)
    }
  }

  const handleCopyS3Objects = async () => {
    if (!lifecycle || lifecycle.s3ObjectsPendingManualCleanup.length === 0) return
    const text = lifecycle.s3ObjectsPendingManualCleanup.map((item) => item.object).join('\n')
    if (await copyToClipboard(text)) {
      show('已复制当前清单中的 S3 对象', { variant: 'success' })
    } else {
      show('复制失败，请手动选中复制', { variant: 'error' })
    }
  }

  const handleCopyExternalUrls = async () => {
    if (!lifecycle || lifecycle.externalObjectsPendingManualCleanup.length === 0) return
    const text = lifecycle.externalObjectsPendingManualCleanup.map((item) => item.url).join('\n')
    const copied = await copyToClipboard(text)
    if (copied) {
      show(`已复制 ${lifecycle.externalObjectsPendingManualCleanup.length} 条外部图床链接`, {
        variant: 'success',
      })
    } else {
      show('复制失败，请手动选中复制', { variant: 'error' })
    }
  }

  return (
    <div className="space-y-5">
      <MediaPageHeader
        icon={<Trash2 size={24} />}
        title="清理与回收"
        description="按风险从低到高分层清理：无用数据库记录软清理 → 磁盘孤儿原图与孤儿变体清理 → 生命周期回收。"
      />

      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <TabsList>
          <TabsTrigger value="records">1. 无用数据库记录（软清理）</TabsTrigger>
          <TabsTrigger value="orphans">2. 磁盘孤儿文件（原图 + 变体）</TabsTrigger>
          <TabsTrigger value="lifecycle">3. 生命周期回收与远端清理</TabsTrigger>
        </TabsList>

        {/* Tab 1：无用数据库记录软清理 */}
        <TabsContent value="records" className="space-y-4">
          <Panel className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <Database
                  size={18}
                  className="mt-0.5 shrink-0 text-brand-gold"
                  aria-hidden="true"
                />
                <div>
                  <h2 className="text-base font-semibold text-text-primary">
                    无用与异常数据库记录
                  </h2>
                  <p className="mt-0.5 text-xs text-text-muted">
                    仅执行软清理（标记删除并进入退役宽限期），不直接删除磁盘文件；仍有引用的记录将被自动保护。
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <SegmentedControl
                  aria-label="扫描严格度"
                  value={recordMode}
                  options={[
                    { value: 'strict', label: '严格模式（含历史修订）' },
                    { value: 'business', label: '业务内容模式' },
                  ]}
                  onValueChange={(value) => {
                    if (value === 'strict' || value === 'business') {
                      setRecordMode(value)
                      void scanRecords(value)
                    }
                  }}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  loading={recordLoading}
                  loadingText="扫描中…"
                  leftIcon={<RefreshCw size={14} />}
                  onClick={() => void scanRecords(recordMode)}
                >
                  重新扫描
                </Button>
              </div>
            </div>

            {recordError ? (
              <LoadErrorState
                description={recordError}
                onRetry={() => void scanRecords(recordMode)}
              />
            ) : recordLoading && !recordScan ? (
              <div className="space-y-3">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-28 w-full" />
              </div>
            ) : recordScan ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                  <ReceiptMetric
                    label="缺失本地原图"
                    value={recordScan.summary.missingLocalFiles}
                    variant={recordScan.summary.missingLocalFiles > 0 ? 'danger' : 'neutral'}
                  />
                  <ReceiptMetric
                    label="未用上传资源"
                    value={recordScan.summary.unusedMediaAssets}
                  />
                  <ReceiptMetric label="未用图片映射" value={recordScan.summary.unusedImageMaps} />
                  <ReceiptMetric
                    label="可安全软清理"
                    value={recordScan.summary.cleanupCandidates}
                    variant={recordScan.summary.cleanupCandidates > 0 ? 'warning' : 'success'}
                  />
                  <ReceiptMetric label="受保护阻止" value={recordScan.summary.blockedRecords} />
                </div>

                {mergedRecords.length === 0 ? (
                  <EmptyState
                    className="rounded border border-border theme-status-success py-8"
                    icon={
                      <CheckCircle size={28} className="theme-text-success" aria-hidden="true" />
                    }
                    title="未发现异常或无用的媒体数据库记录"
                    description="当前模式下所有图片映射与上传资源均正常被业务使用。"
                  />
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <SegmentedControl
                        aria-label="筛选记录状态"
                        value={recordFilter}
                        options={[
                          { value: 'all', label: `全部（${mergedRecords.length}）` },
                          {
                            value: 'cleanable',
                            label: `仅可清理（${cleanableRecordKeys.length}）`,
                          },
                          {
                            value: 'blocked',
                            label: `受保护阻止（${mergedRecords.length - cleanableRecordKeys.length}）`,
                          },
                        ]}
                        onValueChange={(value) => {
                          if (value === 'all' || value === 'cleanable' || value === 'blocked') {
                            setRecordFilter(value)
                          }
                        }}
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        {cleanableRecordKeys.length > 0 && (
                          <Button
                            variant="ghost"
                            size="sm"
                            type="button"
                            onClick={handleSelectAllCleanable}
                          >
                            {isAllCleanableSelected ? '取消全选' : `全选可清理项（最多 100 条）`}
                          </Button>
                        )}
                        <Button
                          variant="danger"
                          size="sm"
                          type="button"
                          leftIcon={<Trash2 size={14} />}
                          loading={recordCleaning}
                          loadingText="清理中…"
                          disabled={selectedRecordKeys.length === 0 || recordCleaning}
                          onClick={() => void handleCleanupRecords()}
                        >
                          软清理已选（{selectedRecordKeys.length}）
                        </Button>
                      </div>
                    </div>

                    <div className="max-h-[460px] divide-y divide-border overflow-y-auto rounded border border-border">
                      {filteredRecords.slice(0, 120).map((item) => {
                        const key = recordKey(item.recordType, item.id)
                        const checked = selectedRecordSet.has(key)
                        return (
                          <div
                            key={key}
                            className={`flex items-start gap-3 p-3.5 transition-colors ${
                              item.canCleanup ? 'hover:bg-surface-alt/60' : 'opacity-75'
                            }`}
                          >
                            <Checkbox
                              checked={checked}
                              disabled={!item.canCleanup}
                              onCheckedChange={(val) => toggleRecordKey(item, val === true)}
                              className="mt-1"
                              aria-label={`选择 ${item.label}`}
                            />
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="break-all text-sm font-medium text-text-primary">
                                  {item.label}
                                </span>
                                {item.kinds.map((kind) => (
                                  <Badge
                                    key={kind}
                                    variant={kind === 'missing' ? 'danger' : 'warning'}
                                  >
                                    {kind === 'missing' ? '缺失本地文件' : '无业务引用'}
                                  </Badge>
                                ))}
                                <Badge variant="neutral">
                                  {item.recordType === 'mediaAsset' ? '上传资源' : '规范图片'}
                                </Badge>
                              </div>
                              <p className="break-all text-xs text-text-muted">
                                路径/ID：<code>{item.storageKey || item.localUrl || item.id}</code>
                              </p>
                              {!item.canCleanup && item.blockedReasons.length > 0 && (
                                <p className="text-xs theme-text-warning">
                                  受保护原因：
                                  {item.blockedReasons
                                    .map((reason) => BLOCK_REASON_LABELS[reason] || reason)
                                    .join('、')}
                                </p>
                              )}
                              {item.references.length > 0 && (
                                <ReferenceBadgeList references={item.references} />
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}
              </div>
            ) : null}
          </Panel>
        </TabsContent>

        {/* Tab 2：磁盘孤儿文件清理（原图 + 孤儿变体 + 封面缩略图） */}
        <TabsContent value="orphans" className="space-y-4">
          <Panel className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <HardDrive
                  size={18}
                  className="mt-0.5 shrink-0 text-brand-gold"
                  aria-hidden="true"
                />
                <div>
                  <h2 className="text-base font-semibold text-text-primary">
                    磁盘孤儿文件安全清理
                  </h2>
                  <p className="mt-0.5 text-xs text-text-muted">
                    涵盖未被引用的孤儿原图、孤儿图片变体目录与孤立音乐封面缩略图。两阶段令牌校验，可逐条勾选删除。
                  </p>
                </div>
              </div>
              <Badge variant={isSuperAdmin ? 'warning' : 'neutral'}>
                {isSuperAdmin ? '超级管理员：可预览并删除' : '普通管理员：仅可预览'}
              </Badge>
            </div>

            <div
              className="rounded border border-border theme-status-warning p-3.5 text-xs leading-relaxed"
              role="note"
            >
              <div className="flex items-start gap-2">
                <ShieldCheck
                  size={16}
                  className="mt-0.5 shrink-0 theme-text-warning"
                  aria-hidden="true"
                />
                <div className="space-y-1 text-text-secondary">
                  <p className="font-semibold text-text-primary">两阶段安全防护</p>
                  <p>
                    预览不会删除任何文件；删除时服务端会重新校验实时引用、文件年龄、大小、修改时间、SHA-256
                    指纹和变体生成锁，预览后被重新引用的文件会自动跳过。
                  </p>
                </div>
              </div>
            </div>

            {orphanError && (
              <div className="rounded border border-border theme-status-error p-3 text-xs theme-text-error">
                {orphanError}
              </div>
            )}

            <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <Field label="扫描范围" controlId="orphan-scope">
                <SegmentedControl
                  id="orphan-scope"
                  aria-label="孤儿文件扫描范围"
                  value={orphanScope}
                  options={[
                    { value: 'all', label: '全部孤儿', disabled: orphanBusy !== null },
                    { value: 'originals', label: '仅孤儿原图', disabled: orphanBusy !== null },
                    {
                      value: 'variants',
                      label: '仅孤儿变体（含封面缩略图）',
                      disabled: orphanBusy !== null,
                    },
                  ]}
                  onValueChange={(value) => {
                    if (isOrphanScope(value)) setOrphanScope(value)
                  }}
                />
              </Field>
              <Field
                label="最小存在小时数"
                description="默认 1 小时，避开刚上传文件"
                controlId="orphan-age-hours"
              >
                <Input
                  id="orphan-age-hours"
                  type="number"
                  min={0}
                  max={8760}
                  value={orphanAge}
                  disabled={orphanBusy !== null}
                  onChange={(event) => setOrphanAge(event.target.value)}
                />
              </Field>
              <Field label="每批数量" description="1–100" controlId="orphan-batch-size">
                <Input
                  id="orphan-batch-size"
                  type="number"
                  min={1}
                  max={100}
                  value={orphanBatchSize}
                  disabled={orphanBusy !== null}
                  onChange={(event) => setOrphanBatchSize(event.target.value)}
                />
              </Field>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                variant="secondary"
                type="button"
                leftIcon={<Search size={15} />}
                loading={orphanBusy === 'preview'}
                loadingText="预览扫描中…"
                disabled={orphanBusy !== null}
                onClick={() => void previewOrphans()}
              >
                {orphanCursor ? '预览下一批' : '开始预览'}
              </Button>
              {(orphanCursor || orphanPreview) && (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  leftIcon={<RotateCcw size={14} />}
                  disabled={orphanBusy !== null}
                  onClick={() => void previewOrphans({ reset: true })}
                >
                  从头重新预览
                </Button>
              )}
              <Button
                variant="danger"
                type="button"
                leftIcon={<Trash2 size={15} />}
                loading={orphanBusy === 'delete'}
                loadingText="校验并删除中…"
                disabled={
                  !isSuperAdmin ||
                  !orphanPreview ||
                  selectedOrphanKeys.length === 0 ||
                  orphanBusy !== null
                }
                onClick={() => void handleDeleteSelectedOrphans()}
              >
                删除已选文件（{selectedOrphanKeys.length} · {formatBytes(selectedOrphanBytes)}）
              </Button>
            </div>

            {orphanPreview ? (
              <div className="space-y-3 rounded border border-border bg-surface-alt p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-text-primary">当前预览批次</h3>
                    <Badge variant="warning">
                      本批 {orphanPreview.entries.length} 个 ·{' '}
                      {formatBytes(orphanPreview.totalBytes)}
                    </Badge>
                    <Badge variant="neutral">
                      {orphanPreview.hasMore ? '还有下一批' : '已到末尾'}
                    </Badge>
                  </div>
                  {orphanPreview.entries.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      onClick={() =>
                        setSelectedOrphanKeys(
                          selectedOrphanKeys.length === orphanPreview.entries.length
                            ? []
                            : orphanPreview.storageKeys
                        )
                      }
                    >
                      {selectedOrphanKeys.length === orphanPreview.entries.length
                        ? '取消全选'
                        : '全选本批'}
                    </Button>
                  )}
                </div>

                {orphanPreview.entries.length === 0 ? (
                  <EmptyState
                    className="py-6"
                    icon={
                      <CheckCircle size={26} className="theme-text-success" aria-hidden="true" />
                    }
                    title="当前范围内没有疑似孤儿文件"
                    description="可以尝试切换范围或调小最小存在小时数再检查。"
                  />
                ) : (
                  <ul className="max-h-[420px] space-y-2 overflow-y-auto">
                    {orphanPreview.entries.map((entry) => {
                      const checked = selectedOrphanSet.has(entry.storageKey)
                      const ageHours = Math.max(0, (Date.now() - entry.mtimeMs) / 3_600_000)
                      const kindMeta = ORPHAN_KIND_META[entry.kind]
                      return (
                        <li
                          key={entry.storageKey}
                          className="flex items-start gap-3 rounded border border-border bg-surface p-3"
                        >
                          <Checkbox
                            checked={checked}
                            disabled={!isSuperAdmin}
                            onCheckedChange={(val) =>
                              toggleOrphanKey(entry.storageKey, val === true)
                            }
                            className="mt-1"
                            aria-label={`选择孤儿文件 ${entry.storageKey}`}
                          />
                          <a
                            href={entry.previewUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="h-12 w-12 shrink-0 overflow-hidden rounded border border-border bg-surface-alt"
                            title="新窗口打开查看文件"
                          >
                            <SmartImage
                              src={entry.previewUrl}
                              alt={entry.storageKey}
                              className="h-full w-full object-cover"
                            />
                          </a>
                          <div className="min-w-0 flex-1 space-y-1 text-xs">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant={kindMeta.variant}>{kindMeta.label}</Badge>
                              <code className="break-all text-[11px] text-text-primary">
                                {entry.storageKey}
                              </code>
                            </div>
                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-text-muted">
                              <span>大小：{formatBytes(entry.sizeBytes)}</span>
                              <span>存在时长：{ageHours.toFixed(1)} 小时</span>
                              <span>
                                SHA-256：<code>{entry.sha256.slice(0, 12)}…</code>
                              </span>
                            </div>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            ) : (
              <EmptyState
                className="rounded border border-border bg-surface-alt py-8"
                icon={<Search size={28} aria-hidden="true" />}
                title="尚未预览磁盘孤儿文件"
                description="选择范围并点击「开始预览」，可看到每个孤儿文件的缩略预览并自由勾选删除。"
              />
            )}

            {orphanDeleteResult && (
              <BatchExecutionReceipt
                result={orphanDeleteResult}
                title="孤儿文件删除结果"
                processedLabel="已删除"
                extraMetric={{
                  label: '释放空间',
                  value: formatBytes(orphanDeleteResult.deletedBytes),
                }}
              />
            )}
          </Panel>
        </TabsContent>

        {/* Tab 3：生命周期回收（退役媒体、过期会话与外部图床待清理） */}
        <TabsContent value="lifecycle" className="space-y-4">
          <Panel className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <Clock size={18} className="mt-0.5 shrink-0 text-brand-gold" aria-hidden="true" />
                <div>
                  <h2 className="text-base font-semibold text-text-primary">
                    生命周期回收与外链待清理清单
                  </h2>
                  <p className="mt-0.5 text-xs text-text-muted">
                    查看系统定时任务待回收的过期上传会话、退役规范图片及需在第三方图床手动删除的外链记录。
                  </p>
                </div>
              </div>
              <Button
                variant="secondary"
                size="sm"
                type="button"
                loading={lifecycleLoading}
                loadingText="刷新中…"
                leftIcon={<RefreshCw size={14} />}
                onClick={() => void fetchLifecycle()}
              >
                刷新清单
              </Button>
            </div>

            {lifecycleError ? (
              <LoadErrorState description={lifecycleError} onRetry={() => void fetchLifecycle()} />
            ) : lifecycleLoading && !lifecycle ? (
              <Skeleton className="h-32 w-full" />
            ) : lifecycle ? (
              <div className="space-y-5">
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                  <ReceiptMetric
                    label="过期上传会话"
                    value={lifecycle.summary.expiredUploadSessions}
                    variant={lifecycle.summary.expiredUploadSessions > 0 ? 'warning' : 'neutral'}
                  />
                  <ReceiptMetric label="退役媒体总数" value={lifecycle.summary.retiredMediaTotal} />
                  <ReceiptMetric
                    label="已到期可回收"
                    value={lifecycle.summary.retiredMediaReady}
                    variant={lifecycle.summary.retiredMediaReady > 0 ? 'warning' : 'success'}
                  />
                  <ReceiptMetric label="宽限期内" value={lifecycle.summary.retiredMediaInGrace} />
                  <ReceiptMetric
                    label="外链待手动清理"
                    value={lifecycle.summary.externalObjectsPendingManualCleanup}
                    variant={
                      lifecycle.summary.externalObjectsPendingManualCleanup > 0
                        ? 'primary'
                        : 'neutral'
                    }
                  />
                  <ReceiptMetric
                    label="S3 待人工处理"
                    value={lifecycle.summary.s3ObjectsPendingManualCleanup}
                    variant={
                      lifecycle.summary.s3ObjectsPendingManualCleanup > 0 ? 'warning' : 'neutral'
                    }
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-border bg-surface-alt p-4">
                  <div className="space-y-1.5">
                    <Switch
                      id="lifecycle-include-grace"
                      label="手动回收时包含宽限期内的无引用退役媒体"
                      checked={includeGracePeriod}
                      onCheckedChange={setIncludeGracePeriod}
                      disabled={!isSuperAdmin || lifecycleRunning}
                    />
                    <p className="text-xs text-text-muted">
                      默认只回收已过宽限期的记录；即使勾选，服务端仍会严格复查业务引用和变体生成锁。
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      type="button"
                      disabled={
                        !isSuperAdmin ||
                        lifecycleRunning ||
                        lifecycle.summary.expiredUploadSessions === 0
                      }
                      loading={lifecycleRunning}
                      onClick={() => void handleRunLifecycle('expired-sessions')}
                    >
                      清理过期会话
                    </Button>
                    <Button
                      variant={includeGracePeriod ? 'danger' : 'primary'}
                      size="sm"
                      type="button"
                      disabled={
                        !isSuperAdmin ||
                        lifecycleRunning ||
                        (lifecycle.summary.s3ObjectsPendingManualCleanup === 0 &&
                          (includeGracePeriod
                            ? lifecycle.summary.retiredMediaTotal === 0
                            : lifecycle.summary.retiredMediaReady === 0))
                      }
                      loading={lifecycleRunning}
                      onClick={() => void handleRunLifecycle('retired-media')}
                    >
                      {lifecycle.summary.s3ObjectsPendingManualCleanup > 0 &&
                      lifecycle.summary.retiredMediaTotal === 0
                        ? '重试 S3 回收'
                        : includeGracePeriod
                          ? '立即回收全部退役媒体'
                          : '回收已到期退役媒体'}
                    </Button>
                  </div>
                </div>

                {!isSuperAdmin && (
                  <p className="text-xs text-text-muted">
                    提示：仅超级管理员可手动触发物理生命周期回收；系统后台也会按配置的清理间隔自动执行。
                  </p>
                )}

                {lifecycleRunResult && (
                  <div
                    className="rounded border border-border theme-status-success p-4 text-xs space-y-2"
                    role="status"
                  >
                    <p className="font-semibold text-text-primary">本次手动回收执行结果</p>
                    <div className="flex flex-wrap gap-4 text-text-secondary">
                      {lifecycleRunResult.expiredSessions && (
                        <span>
                          过期会话：成功 {lifecycleRunResult.expiredSessions.succeeded} / 失败{' '}
                          {lifecycleRunResult.expiredSessions.failed}
                        </span>
                      )}
                      {lifecycleRunResult.retiredMedia && (
                        <span>
                          退役媒体：成功 {lifecycleRunResult.retiredMedia.succeeded} / 跳过{' '}
                          {lifecycleRunResult.retiredMedia.skipped} / 失败{' '}
                          {lifecycleRunResult.retiredMedia.failed} / S3 待人工处理{' '}
                          {lifecycleRunResult.retiredMedia.s3ObjectsPendingManualCleanup.length}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="rounded border border-border p-4 space-y-3">
                    <h3 className="text-sm font-semibold text-text-primary">
                      待回收退役媒体（{lifecycle.retiredMedia.length}）
                    </h3>
                    {lifecycle.retiredMedia.length === 0 ? (
                      <p className="text-xs text-text-muted">当前没有标记退役的图片记录。</p>
                    ) : (
                      <ul className="max-h-60 space-y-2 overflow-y-auto text-xs">
                        {lifecycle.retiredMedia.map((item) => (
                          <li
                            key={item.id}
                            className="rounded border border-border bg-surface-alt p-2.5 space-y-1"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <code className="text-text-primary">{item.id}</code>
                              <Badge variant={item.readyForGc ? 'warning' : 'neutral'}>
                                {item.readyForGc ? '已到期可回收' : '宽限期内'}
                              </Badge>
                            </div>
                            <p className="break-all text-text-muted">{item.localUrl}</p>
                            <p className="text-[11px] text-text-muted">
                              到期时间：{formatDateTime(item.retiredAt)}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="rounded border border-border p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-text-primary">
                        待人工清理的外部图床对象（
                        {lifecycle.externalObjectsPendingManualCleanup.length}）
                      </h3>
                      {lifecycle.externalObjectsPendingManualCleanup.length > 0 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          type="button"
                          leftIcon={<Copy size={13} />}
                          onClick={() => void handleCopyExternalUrls()}
                        >
                          复制全部 URL
                        </Button>
                      )}
                    </div>
                    {lifecycle.externalObjectsPendingManualCleanup.length === 0 ? (
                      <p className="text-xs text-text-muted">
                        没有滞留的外部图床链接。系统不会自动删除第三方图床上的文件，需人工清理时会汇总在此。
                      </p>
                    ) : (
                      <ul className="max-h-60 space-y-2 overflow-y-auto text-xs">
                        {lifecycle.externalObjectsPendingManualCleanup.map((item) => (
                          <li
                            key={item.id}
                            className="rounded border border-border bg-surface-alt p-2.5 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <code className="text-text-muted">{item.id}</code>
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-brand-gold hover:underline"
                              >
                                打开链接 <ExternalLink size={12} />
                              </a>
                            </div>
                            <p className="break-all text-text-primary">{item.url}</p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                {lifecycle.s3ObjectsPendingManualCleanup.length > 0 && (
                  <div className="rounded border border-border p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-text-primary">
                        待人工处理的 S3 对象（{lifecycle.summary.s3ObjectsPendingManualCleanup}）
                      </h3>
                      <Button
                        variant="ghost"
                        size="sm"
                        type="button"
                        leftIcon={<Copy size={13} />}
                        onClick={() => void handleCopyS3Objects()}
                      >
                        复制清单
                      </Button>
                    </div>
                    <p className="text-xs text-text-muted">
                      本地文件已回收。请检查 S3 配置后重试，或前往对应存储桶人工清理。
                    </p>
                    <ul className="max-h-60 space-y-2 overflow-y-auto text-xs">
                      {lifecycle.s3ObjectsPendingManualCleanup.map(({ id, object }) => (
                        <li
                          key={id}
                          className="break-all rounded border border-border bg-surface-alt p-2.5"
                        >
                          <code>{object}</code>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {lifecycle.expiredUploadSessions.length > 0 && (
                  <div className="rounded border border-border p-4 space-y-2">
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
                      <AlertTriangle size={15} className="theme-text-warning" aria-hidden="true" />
                      已过期上传会话（{lifecycle.expiredUploadSessions.length}）
                    </h3>
                    <ul className="max-h-48 space-y-1.5 overflow-y-auto text-xs text-text-muted">
                      {lifecycle.expiredUploadSessions.map((session) => (
                        <li
                          key={session.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded bg-surface-alt px-3 py-2"
                        >
                          <span>
                            会话 <code className="text-text-primary">{session.id}</code> · 文件数{' '}
                            {session.uploadedFiles}
                          </span>
                          <span>过期于 {formatDateTime(session.expiresAt)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : null}
          </Panel>
        </TabsContent>
      </Tabs>
    </div>
  )
}

export default AdminMediaCleanup
