import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  BarChart3,
  CheckCircle,
  Clock,
  Disc3,
  Image,
  Layers,
  Loader2,
  Music,
  RefreshCw,
  Search,
  Trash2,
  XCircle,
  Zap,
} from '@/src/components/icons'
import type { LucideIcon } from '@/src/components/icons'
import {
  Badge,
  Button,
  LinkButton,
  LoadErrorState,
  Panel,
  SegmentedControl,
  Skeleton,
} from '@/src/components/ui'
import { useDialog } from '../../../components/Dialog'
import { useToast } from '../../../components/Toast'
import { apiGet, apiPost } from '../../../lib/apiClient'
import { getErrorMessage } from '../../../lib/errorHandler'
import { useRouteActive } from '../../../lib/routeActivity'
import type {
  VariantRebuildResponse,
  VariantRebuildScope,
  VariantRebuildTargetType,
  VariantStats,
  VariantTypeStats,
} from '../../../types/api'
import { MediaPageHeader, NO_CACHE_OPTIONS, type MediaBadgeVariant } from './mediaShared'

type SingleResourceType = Exclude<VariantRebuildTargetType, 'all'>

interface ScopeOption {
  value: VariantRebuildScope
  label: string
  badgeLabel: string
  badgeVariant: MediaBadgeVariant
  willDo: string
  willNotDo: string
}

interface ResourceCardMeta {
  key: SingleResourceType
  title: string
  subtitle: string
  icon: LucideIcon
}

interface RebuildExecutionResult {
  mode: 'dry-run' | 'apply'
  targetType: VariantRebuildTargetType
  scope: VariantRebuildScope
  response: VariantRebuildResponse
}

const RESOURCE_CARDS: readonly ResourceCardMeta[] = [
  { key: 'imageMap', title: '图片变体', subtitle: '规范图片 · 1080h WebP', icon: Image },
  { key: 'songCover', title: '歌曲封面', subtitle: '歌曲封面 · 320px WebP', icon: Music },
  { key: 'albumCover', title: '专辑封面', subtitle: '专辑封面 · 320px WebP', icon: Disc3 },
]

const TARGET_TYPE_OPTIONS: ReadonlyArray<{ value: VariantRebuildTargetType; label: string }> = [
  { value: 'imageMap', label: '图片变体 (1080h)' },
  { value: 'songCover', label: '歌曲封面 (320px)' },
  { value: 'albumCover', label: '专辑封面 (320px)' },
  { value: 'all', label: '全部资源' },
]

const SCOPE_OPTIONS: readonly ScopeOption[] = [
  {
    value: 'missing',
    label: '补全缺失',
    badgeLabel: '推荐',
    badgeVariant: 'primary',
    willDo:
      '扫描待处理/未生成缩略图的记录，同时检测数据库标为已完成但本地磁盘文件缺失的变体并重新生成。',
    willNotDo: '不会覆盖磁盘上完好存在的本地变体，也不会把外链或 S3 缩略图误判为缺失。',
  },
  {
    value: 'failed',
    label: '重试失败',
    badgeLabel: '定向重试',
    badgeVariant: 'warning',
    willDo: '重新尝试处理状态为 failed 的记录（含此前覆盖重建失败的记录）。',
    willNotDo: '不会触碰已完成或正在处理中的记录。',
  },
  {
    value: 'all',
    label: '强制全部重建',
    badgeLabel: '高风险',
    badgeVariant: 'danger',
    willDo:
      '自动附带强制覆盖标记，重新处理除 processing 外的所有记录；图片采用临时文件原子替换，封面成功后清理旧缩略图。',
    willNotDo: '不会修改原图文件；中途失败不会破坏原有的完好变体。',
  },
]

const getTargetTypeLabel = (type: VariantRebuildTargetType) =>
  TARGET_TYPE_OPTIONS.find((item) => item.value === type)?.label ?? type

const getScopeOption = (scope: VariantRebuildScope) =>
  SCOPE_OPTIONS.find((item) => item.value === scope) ?? SCOPE_OPTIONS[0]

const POLL_INTERVAL_ACTIVE_MS = 3000
const POLL_INTERVAL_IDLE_MS = 30000

const TypeHealthCard: React.FC<{
  meta: ResourceCardMeta
  stats: VariantTypeStats
  orphanNotice?: { label: string; count: number }
  onQuickPreview: (scope: VariantRebuildScope) => void
  disabled?: boolean
}> = ({ meta, stats, orphanNotice, onQuickPreview, disabled }) => {
  const Icon = meta.icon
  const missingFile = stats.missingFile ?? 0
  const healthyCount = Math.max(0, stats.completed - missingFile)
  const statusBadge: { label: string; variant: MediaBadgeVariant } =
    missingFile > 0
      ? { label: `缺失 ${missingFile} 个文件`, variant: 'warning' }
      : stats.failed > 0
        ? { label: `${stats.failed} 条失败`, variant: 'danger' }
        : stats.pending > 0
          ? { label: `${stats.pending} 条待处理`, variant: 'primary' }
          : { label: '状态正常', variant: 'success' }

  const metrics = [
    { label: '总数', value: stats.total, valueClass: 'text-text-primary' },
    { label: '正常可用', value: healthyCount, valueClass: 'theme-text-success' },
    {
      label: '文件缺失',
      value: missingFile,
      valueClass: missingFile > 0 ? 'theme-text-warning' : 'text-text-primary',
      boxClass: missingFile > 0 ? 'theme-status-warning border border-border' : 'bg-surface-alt',
    },
    {
      label: '待处理',
      value: stats.pending,
      valueClass: stats.pending > 0 ? 'theme-text-warning' : 'text-text-primary',
    },
    {
      label: '失败数',
      value: stats.failed,
      valueClass: stats.failed > 0 ? 'theme-text-error' : 'text-text-primary',
    },
  ]

  const hasMissingOrPending = missingFile > 0 || stats.pending > 0
  const hasFooter = hasMissingOrPending || stats.failed > 0 || (orphanNotice?.count ?? 0) > 0

  return (
    <Panel className="flex min-w-0 flex-col gap-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Icon size={18} className="shrink-0 text-brand-gold" aria-hidden="true" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-text-primary">{meta.title}</h3>
            <p className="text-xs text-text-muted">{meta.subtitle}</p>
          </div>
        </div>
        <Badge variant={statusBadge.variant}>{statusBadge.label}</Badge>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        {metrics.map((metric) => (
          <div
            key={metric.label}
            className={`rounded p-2.5 ${metric.boxClass ?? 'bg-surface-alt'}`}
          >
            <span className="block text-[11px] text-text-muted">{metric.label}</span>
            <p className={`mt-1 text-base font-bold ${metric.valueClass}`}>{metric.value}</p>
          </div>
        ))}
      </div>

      {hasFooter && (
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {hasMissingOrPending && (
              <Button
                variant="secondary"
                size="sm"
                type="button"
                disabled={disabled}
                onClick={() => onQuickPreview('missing')}
              >
                预览补全缺失
              </Button>
            )}
            {stats.failed > 0 && (
              <Button
                variant="secondary"
                size="sm"
                type="button"
                disabled={disabled}
                onClick={() => onQuickPreview('failed')}
              >
                重试失败项
              </Button>
            )}
          </div>
          {orphanNotice && orphanNotice.count > 0 && (
            <LinkButton
              to="/admin/media/cleanup?tab=orphans&scope=variants"
              variant="ghost"
              size="sm"
              leftIcon={<Trash2 size={13} />}
            >
              {orphanNotice.label}：{orphanNotice.count}（去清理）
            </LinkButton>
          )}
        </div>
      )}
    </Panel>
  )
}

export const AdminMediaVariants: React.FC = () => {
  const active = useRouteActive()
  const dialog = useDialog()
  const { show } = useToast()
  const workbenchRef = useRef<HTMLDivElement | null>(null)
  const statsRequestIdRef = useRef(0)

  const [variantStats, setVariantStats] = useState<VariantStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [targetType, setTargetType] = useState<VariantRebuildTargetType>('imageMap')
  const [rebuildScope, setRebuildScope] = useState<VariantRebuildScope>('missing')
  const [submittingMode, setSubmittingMode] = useState<'dry-run' | 'apply' | null>(null)
  const [executionResult, setExecutionResult] = useState<RebuildExecutionResult | null>(null)

  const fetchStats = useCallback(async (options: { silent?: boolean } = {}) => {
    const requestId = ++statsRequestIdRef.current
    try {
      if (!options.silent) setLoading(true)
      const statsData = await apiGet<{ success: boolean; data: VariantStats }>(
        '/api/admin/media/variants/stats',
        options.silent ? { includeOrphans: '0' } : undefined,
        NO_CACHE_OPTIONS
      )
      if (requestId !== statsRequestIdRef.current) return
      if (!statsData.success) {
        throw new Error('获取变体统计失败')
      }
      setVariantStats((prev) =>
        options.silent && prev
          ? {
              ...statsData.data,
              orphanVariantDirectories: prev.orphanVariantDirectories,
              orphanVariantFiles: prev.orphanVariantFiles,
              orphanMusicCoverThumbnails: prev.orphanMusicCoverThumbnails,
            }
          : statsData.data
      )
      setLoadError(null)
    } catch (err) {
      if (requestId !== statsRequestIdRef.current) return
      if (!options.silent) {
        setLoadError(getErrorMessage(err, '获取变体状态失败'))
      }
    } finally {
      if (!options.silent && requestId === statsRequestIdRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    void fetchStats()
  }, [fetchStats])

  const isQueueBusy = Boolean(
    variantStats && (variantStats.queueLength > 0 || variantStats.processingCount > 0)
  )

  useEffect(() => {
    if (!active) return
    const intervalMs = isQueueBusy ? POLL_INTERVAL_ACTIVE_MS : POLL_INTERVAL_IDLE_MS
    const interval = setInterval(() => {
      if (document.hidden) return
      void fetchStats({ silent: true })
    }, intervalMs)
    return () => clearInterval(interval)
  }, [active, isQueueBusy, fetchStats])

  const selectedScopeInfo = getScopeOption(rebuildScope)

  const alertSummary = useMemo(() => {
    if (!variantStats?.byType) return null
    const entries = RESOURCE_CARDS.map((card) => ({
      key: card.key,
      title: card.title,
      stats: variantStats.byType[card.key],
    }))

    const missingEntries = entries.filter((item) => (item.stats.missingFile ?? 0) > 0)
    const failedEntries = entries.filter((item) => item.stats.failed > 0)
    if (missingEntries.length === 0 && failedEntries.length === 0) return null

    const totalFailed = failedEntries.reduce((sum, item) => sum + item.stats.failed, 0)
    const totalPending = entries.reduce((sum, item) => sum + item.stats.pending, 0)
    const parts = missingEntries.map(
      (item) => `${item.title}缺失 ${item.stats.missingFile} 个本地文件`
    )
    if (totalFailed > 0) parts.push(`另有 ${totalFailed} 条生成失败记录`)
    if (totalPending > 0) parts.push(`${totalPending} 条待处理`)

    const focusEntries = missingEntries.length > 0 ? missingEntries : failedEntries
    const recommendedType: VariantRebuildTargetType =
      focusEntries.length > 1 ? 'all' : focusEntries[0].key
    const recommendedScope: VariantRebuildScope = missingEntries.length > 0 ? 'missing' : 'failed'

    return { description: parts.join('，'), recommendedType, recommendedScope }
  }, [variantStats])

  const runRebuild = useCallback(
    async (
      mode: 'dry-run' | 'apply',
      override?: { targetType?: VariantRebuildTargetType; scope?: VariantRebuildScope }
    ) => {
      const effectiveType = override?.targetType ?? targetType
      const effectiveScope = override?.scope ?? rebuildScope
      const force = effectiveScope === 'all'

      if (mode === 'apply') {
        const previewMatched =
          executionResult?.mode === 'dry-run' &&
          executionResult.targetType === effectiveType &&
          executionResult.scope === effectiveScope
            ? executionResult.response.summary?.totalScanned
            : undefined
        const previewHint =
          typeof previewMatched === 'number' ? `（最近预览匹配 ${previewMatched} 条记录）` : ''
        const typeLabel = getTargetTypeLabel(effectiveType)
        const scopeLabel = getScopeOption(effectiveScope).label
        const message =
          effectiveScope === 'all'
            ? `确定对「${typeLabel}」执行「强制全部重建」吗？${previewHint}\n\n该操作会附带 force=true 强制覆盖重建所有非处理中记录，耗时较长且会占用磁盘 I/O 与 CPU。`
            : `确定对「${typeLabel}」执行「${scopeLabel}」吗？${previewHint}`

        const confirmed = await dialog.confirm({
          title: effectiveScope === 'all' ? '确认强制全部重建' : '确认提交变体重建任务',
          message,
          confirmText: effectiveScope === 'all' ? '确认强制重建' : '提交执行',
          variant: effectiveScope === 'all' ? 'danger' : 'warning',
        })
        if (!confirmed) return
      }

      try {
        setSubmittingMode(mode)
        const response = await apiPost<VariantRebuildResponse>(
          '/api/admin/media/variants/rebuild',
          {
            type: effectiveType,
            scope: effectiveScope,
            batchSize: 100,
            dryRun: mode === 'dry-run',
            force,
          }
        )
        if (!response.success) {
          throw new Error(response.error || (mode === 'dry-run' ? '预览失败' : '提交重建任务失败'))
        }
        setExecutionResult({ mode, targetType: effectiveType, scope: effectiveScope, response })

        if (mode === 'dry-run') {
          const scanned = response.summary?.totalScanned ?? 0
          show(
            scanned > 0
              ? `预览完成：共匹配 ${scanned} 条待处理记录`
              : '预览完成：当前无需重建的记录',
            { variant: 'success' }
          )
        } else {
          const queued = response.summary?.queuedForRebuild ?? 0
          show(
            queued > 0 ? `已入队 ${queued} 条变体重建任务` : '执行完成：当前没有需要入队的记录',
            { variant: 'success' }
          )
          void fetchStats({ silent: true })
        }
      } catch (err) {
        show(getErrorMessage(err, mode === 'dry-run' ? '预览失败' : '重建任务提交失败'), {
          variant: 'error',
        })
      } finally {
        setSubmittingMode(null)
      }
    },
    [dialog, executionResult, fetchStats, rebuildScope, show, targetType]
  )

  const handleQuickPreview = (
    nextType: VariantRebuildTargetType,
    nextScope: VariantRebuildScope
  ) => {
    setTargetType(nextType)
    setRebuildScope(nextScope)
    setExecutionResult(null)
    workbenchRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    void runRebuild('dry-run', { targetType: nextType, scope: nextScope })
  }

  if (loadError && !variantStats && !loading) {
    return (
      <LoadErrorState className="py-10" description={loadError} onRetry={() => void fetchStats()} />
    )
  }

  if (loading && !variantStats) {
    return (
      <div className="space-y-5">
        <h1 className="text-2xl font-bold tracking-[0.12em] text-text-primary">变体管理</h1>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <Panel key={i} className="space-y-3">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-16 w-full" />
            </Panel>
          ))}
        </div>
      </div>
    )
  }

  const queueBadge: { label: string; variant: MediaBadgeVariant } = !variantStats
    ? { label: '未知', variant: 'neutral' }
    : variantStats.processingCount > 0
      ? { label: `处理中（${variantStats.processingCount}）`, variant: 'primary' }
      : variantStats.queueLength > 0
        ? { label: `排队中（${variantStats.queueLength}）`, variant: 'warning' }
        : variantStats.failedToday > 0
          ? { label: `今日失败 ${variantStats.failedToday}`, variant: 'danger' }
          : { label: '运行空闲', variant: 'success' }

  const isBusySubmitting = submittingMode !== null
  const orphanVariantDirs = variantStats?.orphanVariantDirectories ?? 0
  const orphanCoverThumbs = variantStats?.orphanMusicCoverThumbnails ?? 0
  const totalOrphanVariants = orphanVariantDirs + orphanCoverThumbs

  return (
    <div className="space-y-5">
      <MediaPageHeader
        icon={<Layers size={24} />}
        title="变体管理"
        description="统一监控图片 1080h 变体与音乐封面缩略图队列，检测本地缺失文件并按需预览或批量重建。"
        actions={
          <>
            {totalOrphanVariants > 0 && (
              <LinkButton
                to="/admin/media/cleanup?tab=orphans&scope=variants"
                variant="secondary"
                size="sm"
                leftIcon={<Trash2 size={14} />}
              >
                清理孤儿变体（{totalOrphanVariants}）
              </LinkButton>
            )}
            <Button
              variant="secondary"
              type="button"
              onClick={() => void fetchStats()}
              disabled={loading || isBusySubmitting}
              leftIcon={<RefreshCw size={16} className={loading ? 'animate-spin' : ''} />}
            >
              刷新
            </Button>
          </>
        }
      />

      {loadError && (
        <LoadErrorState
          className="py-5"
          description={loadError}
          onRetry={() => void fetchStats()}
        />
      )}

      {alertSummary && (
        <Panel className="theme-status-warning" role="status">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                size={18}
                className="mt-0.5 shrink-0 theme-text-warning"
                aria-hidden="true"
              />
              <div className="text-sm">
                <p className="font-semibold text-text-primary">检测到需要关注的变体异常</p>
                <p className="mt-0.5 text-xs leading-relaxed text-text-secondary">
                  {alertSummary.description}。建议先预览影响范围再提交补全。
                </p>
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              type="button"
              disabled={isBusySubmitting}
              leftIcon={<Search size={14} />}
              onClick={() =>
                handleQuickPreview(alertSummary.recommendedType, alertSummary.recommendedScope)
              }
            >
              立即预览受影响项
            </Button>
          </div>
        </Panel>
      )}

      {variantStats && (
        <Panel className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 size={16} className="text-text-muted" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-text-primary">生成队列状态</h2>
              <Badge variant={queueBadge.variant}>{queueBadge.label}</Badge>
            </div>
            <span className="text-xs text-text-muted">
              {isQueueBusy ? '队列活跃：每 3 秒自动刷新' : '空闲状态：每 30 秒自动刷新'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            {[
              {
                label: '等待处理',
                value: variantStats.queueLength,
                icon: Clock,
                color: 'text-text-primary',
              },
              {
                label: '正在处理',
                value: variantStats.processingCount,
                icon: Loader2,
                color: 'text-brand-gold',
              },
              {
                label: '今日完成',
                value: variantStats.completedToday,
                icon: CheckCircle,
                color: 'theme-text-success',
              },
              {
                label: '今日失败',
                value: variantStats.failedToday,
                icon: XCircle,
                color: variantStats.failedToday > 0 ? 'theme-text-error' : 'text-text-primary',
              },
              {
                label: '超时次数',
                value: variantStats.timeoutCount,
                icon: AlertTriangle,
                color: variantStats.timeoutCount > 0 ? 'theme-text-warning' : 'text-text-primary',
              },
              {
                label: '平均耗时',
                value: `${variantStats.averageProcessingTime}ms`,
                icon: Clock,
                color: 'text-text-secondary',
              },
            ].map((item) => {
              const Icon = item.icon
              return (
                <div key={item.label} className="rounded bg-surface-alt p-3">
                  <div className="mb-1 flex items-center gap-1.5">
                    <Icon size={12} className="text-text-muted" aria-hidden="true" />
                    <span className="text-[11px] text-text-muted">{item.label}</span>
                  </div>
                  <p className={`text-lg font-bold ${item.color}`}>{item.value}</p>
                </div>
              )
            })}
          </div>
        </Panel>
      )}

      {variantStats?.byType && (
        <section className="space-y-3" aria-label="变体健康概览">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-text-secondary">各类型变体健康概览</h2>
            <span className="text-xs text-text-muted">
              “文件缺失”表示数据库记录已完成，但本地磁盘缺少对应 WebP 文件（外链/S3 不计入）
            </span>
          </div>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            {RESOURCE_CARDS.map((card) => (
              <TypeHealthCard
                key={card.key}
                meta={card}
                stats={variantStats.byType[card.key]}
                orphanNotice={
                  card.key === 'imageMap'
                    ? { label: '孤儿变体目录', count: orphanVariantDirs }
                    : card.key === 'songCover' && orphanCoverThumbs > 0
                      ? { label: '孤立封面缩略图', count: orphanCoverThumbs }
                      : undefined
                }
                disabled={isBusySubmitting}
                onQuickPreview={(scope) => handleQuickPreview(card.key, scope)}
              />
            ))}
          </div>
        </section>
      )}

      <div ref={workbenchRef}>
        <Panel className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              <Zap size={18} className="mt-0.5 shrink-0 text-brand-gold" aria-hidden="true" />
              <div>
                <h2 className="text-base font-semibold text-text-primary">批量重建工作台</h2>
                <p className="mt-0.5 text-xs text-text-muted">
                  按步骤选择目标资源与重建策略，建议先「预览影响范围」确认数量后再提交执行。
                </p>
              </div>
            </div>
            <Badge variant={selectedScopeInfo.badgeVariant}>{selectedScopeInfo.badgeLabel}</Badge>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-text-secondary">
              <Badge variant="primary">1</Badge>
              <span>选择目标资源</span>
            </div>
            <SegmentedControl
              aria-label="选择目标资源"
              value={targetType}
              options={TARGET_TYPE_OPTIONS.map((opt) => ({ ...opt, disabled: isBusySubmitting }))}
              onValueChange={(value) => {
                const matched = TARGET_TYPE_OPTIONS.find((opt) => opt.value === value)
                if (matched) {
                  setTargetType(matched.value)
                  setExecutionResult(null)
                }
              }}
            />
          </div>

          <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-text-secondary">
              <Badge variant="primary">2</Badge>
              <span>选择重建策略</span>
            </div>
            <SegmentedControl
              aria-label="选择重建策略"
              value={rebuildScope}
              options={SCOPE_OPTIONS.map((opt) => ({
                value: opt.value,
                label: opt.label,
                disabled: isBusySubmitting,
              }))}
              onValueChange={(value) => {
                const matched = SCOPE_OPTIONS.find((opt) => opt.value === value)
                if (matched) {
                  setRebuildScope(matched.value)
                  setExecutionResult(null)
                }
              }}
            />
            <div className="grid gap-3 rounded border border-border bg-surface-alt p-3.5 text-xs leading-relaxed md:grid-cols-2">
              <div>
                <p className="font-semibold text-text-primary">会做什么</p>
                <p className="mt-1 text-text-muted">{selectedScopeInfo.willDo}</p>
              </div>
              <div>
                <p className="font-semibold text-text-primary">不会做什么</p>
                <p className="mt-1 text-text-muted">{selectedScopeInfo.willNotDo}</p>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-text-secondary">
              <Badge variant="primary">3</Badge>
              <span>预览影响范围或提交执行</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="secondary"
                type="button"
                leftIcon={<Search size={14} />}
                loading={submittingMode === 'dry-run'}
                loadingText="正在预览…"
                disabled={isBusySubmitting}
                onClick={() => void runRebuild('dry-run')}
              >
                预览影响范围
              </Button>
              <Button
                variant={rebuildScope === 'all' ? 'danger' : 'primary'}
                type="button"
                leftIcon={<Zap size={14} />}
                loading={submittingMode === 'apply'}
                loadingText="正在提交…"
                disabled={isBusySubmitting}
                onClick={() => void runRebuild('apply')}
              >
                {rebuildScope === 'all' ? '执行强制全部重建' : '开始执行重建'}
              </Button>
              <span className="text-xs text-text-muted">
                当前配置：{getTargetTypeLabel(targetType)} · {selectedScopeInfo.label}
                {rebuildScope === 'all' ? '（force=true）' : ''}
              </span>
            </div>
          </div>

          {executionResult && executionResult.response.summary && (
            <div
              className={`rounded border border-border p-4 ${
                executionResult.mode === 'dry-run' ? 'bg-surface-alt' : 'theme-status-success'
              }`}
              role="status"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {executionResult.mode === 'dry-run' ? (
                    <Search size={16} className="text-brand-gold" aria-hidden="true" />
                  ) : (
                    <CheckCircle size={16} className="theme-text-success" aria-hidden="true" />
                  )}
                  <p className="text-sm font-semibold text-text-primary">
                    {executionResult.mode === 'dry-run' ? '预览结果（未入队）' : '重建任务已提交'}
                  </p>
                  <Badge variant={executionResult.mode === 'dry-run' ? 'neutral' : 'success'}>
                    {getTargetTypeLabel(executionResult.targetType)} ·{' '}
                    {getScopeOption(executionResult.scope).label}
                  </Badge>
                </div>
                {typeof executionResult.response.estimatedTimeSeconds === 'number' && (
                  <span className="text-xs text-text-muted">
                    预计耗时约 {executionResult.response.estimatedTimeSeconds} 秒
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
                {[
                  { label: '扫描匹配总数', value: executionResult.response.summary.totalScanned },
                  {
                    label: executionResult.mode === 'dry-run' ? '预计入队' : '实际入队',
                    value: executionResult.response.summary.queuedForRebuild,
                  },
                  { label: '跳过数量', value: executionResult.response.summary.skipped },
                  {
                    label: '错误数量',
                    value: executionResult.response.summary.errors,
                    valueClass:
                      executionResult.response.summary.errors > 0
                        ? 'theme-text-error'
                        : 'text-text-primary',
                  },
                ].map((metric) => (
                  <div key={metric.label}>
                    <span className="text-xs text-text-muted">{metric.label}</span>
                    <p className={`font-semibold ${metric.valueClass ?? 'text-text-primary'}`}>
                      {metric.value}
                    </p>
                  </div>
                ))}
              </div>

              {executionResult.mode === 'dry-run' && (
                <p className="mt-2 text-xs text-text-muted">
                  注：预览仅统计匹配记录，不校验原图文件可读性；实际执行时找不到原图的记录会自动跳过。
                </p>
              )}

              {executionResult.response.summary.breakdown && (
                <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 border-t border-border pt-3 text-xs text-text-muted">
                  {[
                    {
                      label: 'DB 待生成',
                      value: executionResult.response.summary.breakdown.dbMissing,
                    },
                    {
                      label: '本地文件缺失',
                      value: executionResult.response.summary.breakdown.missingFile,
                    },
                    {
                      label: '失败重试',
                      value: executionResult.response.summary.breakdown.failed,
                    },
                    {
                      label: '强制覆盖',
                      value: executionResult.response.summary.breakdown.forceOverwrite,
                    },
                  ].map((item) => (
                    <span key={item.label}>
                      {item.label}：<strong className="text-text-primary">{item.value}</strong>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </Panel>
      </div>
    </div>
  )
}

export default AdminMediaVariants
