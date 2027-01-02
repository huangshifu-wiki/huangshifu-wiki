import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle,
  Cloud,
  Database,
  HardDrive,
  Images,
  Layers,
  LayoutGrid,
  RefreshCw,
  Trash2,
  Wrench,
} from '@/src/components/icons'
import type { LucideIcon } from '@/src/components/icons'
import { Badge, Button, LinkButton, LoadErrorState, Panel, Skeleton } from '@/src/components/ui'
import { apiGet } from '../../../lib/apiClient'
import { formatDateTime } from '../../../lib/dateUtils'
import { getErrorMessage } from '../../../lib/errorHandler'
import type { ApiSuccessResponse, MediaOverviewData } from '../../../types/api'
import {
  formatBytes,
  MediaPageHeader,
  NO_CACHE_OPTIONS,
  TONE_TEXT_CLASS,
  type MediaBadgeVariant,
} from './mediaShared'

interface TriageCardProps {
  title: string
  subtitle: string
  icon: LucideIcon
  status: { label: string; variant: MediaBadgeVariant }
  metrics: Array<{ label: string; value: React.ReactNode; tone?: MediaBadgeVariant }>
  actionTo: string
  actionLabel: string
  secondaryAction?: { to: string; label: string }
}

const TriageCard: React.FC<TriageCardProps> = ({
  title,
  subtitle,
  icon: Icon,
  status,
  metrics,
  actionTo,
  actionLabel,
  secondaryAction,
}) => (
  <Panel className="flex min-w-0 flex-col gap-4">
    <div className="flex items-start justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <Icon size={18} className="shrink-0 text-brand-gold" aria-hidden="true" />
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-text-primary">{title}</h2>
          <p className="text-xs text-text-muted">{subtitle}</p>
        </div>
      </div>
      <Badge variant={status.variant}>{status.label}</Badge>
    </div>

    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
      {metrics.map((metric) => (
        <div key={metric.label} className="rounded bg-surface-alt p-2.5">
          <span className="block text-[11px] text-text-muted">{metric.label}</span>
          <p
            className={`mt-1 text-base font-bold tabular-nums ${
              TONE_TEXT_CLASS[metric.tone ?? 'neutral']
            }`}
          >
            {metric.value}
          </p>
        </div>
      ))}
    </div>

    <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
      <LinkButton to={actionTo} variant="secondary" size="sm" rightIcon={<ArrowRight size={14} />}>
        {actionLabel}
      </LinkButton>
      {secondaryAction && (
        <LinkButton to={secondaryAction.to} variant="ghost" size="sm">
          {secondaryAction.label}
        </LinkButton>
      )}
    </div>
  </Panel>
)

export const AdminMediaOverview: React.FC = () => {
  const [data, setData] = useState<MediaOverviewData | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const requestIdRef = useRef(0)

  const fetchOverview = useCallback(async (options: { isRefresh?: boolean } = {}) => {
    const requestId = ++requestIdRef.current
    try {
      if (options.isRefresh) setRefreshing(true)
      else setLoading(true)
      const res = await apiGet<ApiSuccessResponse<MediaOverviewData>>(
        '/api/admin/media/overview',
        undefined,
        NO_CACHE_OPTIONS
      )
      if (requestId !== requestIdRef.current) return
      if (!res.success) throw new Error('获取媒体总览失败')
      setData(res.data)
      setLoadError(null)
    } catch (error) {
      if (requestId !== requestIdRef.current) return
      setLoadError(getErrorMessage(error, '加载媒体总览失败'))
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [])

  useEffect(() => {
    void fetchOverview()
  }, [fetchOverview])

  const aggregated = useMemo(() => {
    if (!data) return null
    const { imageMap, songCover, albumCover } = data.variants.byType
    const totalVariantItems = imageMap.total + songCover.total + albumCover.total
    const totalVariantMissing =
      imageMap.missingFile + songCover.missingFile + albumCover.missingFile
    const totalVariantFailed = imageMap.failed + songCover.failed + albumCover.failed
    const totalVariantPending = imageMap.pending + songCover.pending + albumCover.pending
    const totalVariantHealthy = Math.max(
      0,
      imageMap.completed + songCover.completed + albumCover.completed - totalVariantMissing
    )
    const orphanVariantTotal =
      data.cleanup.orphanVariantFiles + data.cleanup.orphanMusicCoverThumbnails
    const relationIssueTotal =
      data.relations.unboundMediaAssets +
      data.relations.legacyUrlOnlyRecords +
      data.relations.remoteCandidates
    const remoteCleanupCount =
      data.cleanup.s3ObjectsPendingManualCleanup + data.cleanup.externalObjectsPendingManualCleanup
    const cleanupAttentionCount =
      data.cleanup.cleanupCandidates +
      data.cleanup.totalOrphanFiles +
      data.cleanup.expiredUploadSessions +
      data.cleanup.retiredMediaReady +
      remoteCleanupCount
    return {
      totalVariantItems,
      totalVariantMissing,
      totalVariantFailed,
      totalVariantPending,
      totalVariantHealthy,
      orphanVariantTotal,
      relationIssueTotal,
      cleanupAttentionCount,
      remoteCleanupCount,
    }
  }, [data])

  const alertInfo = useMemo(() => {
    if (!data || !aggregated) return null
    const parts: string[] = []
    let primaryLink = { to: '/admin/media/repair', label: '前往数据修复' }

    if (data.integrity.total > 0) {
      const hint =
        data.integrity.repairableByMd5 > 0
          ? `（其中 ${data.integrity.repairableByMd5} 条可同 MD5 自动重连）`
          : ''
      parts.push(`发现 ${data.integrity.total} 条本地原图缺失${hint}`)
      primaryLink = { to: '/admin/media/repair', label: '前往诊断与自愈' }
    }

    const { totalVariantMissing, totalVariantFailed, relationIssueTotal } = aggregated
    if (totalVariantMissing > 0 || totalVariantFailed > 0) {
      parts.push(
        `变体存在 ${totalVariantMissing} 个文件缺失${totalVariantFailed > 0 ? `、${totalVariantFailed} 条失败` : ''}`
      )
      if (data.integrity.total === 0) {
        primaryLink = { to: '/admin/media/variants', label: '前往变体管理' }
      }
    }

    if (relationIssueTotal > 0) {
      parts.push(`${relationIssueTotal} 条历史关系或远程图片待整理`)
    }

    if (data.cleanup.totalOrphanFiles > 0) {
      parts.push(
        `${data.cleanup.totalOrphanFiles} 个磁盘孤儿文件（约 ${formatBytes(data.cleanup.totalOrphanBytes)}）`
      )
      if (
        data.integrity.total === 0 &&
        totalVariantMissing === 0 &&
        totalVariantFailed === 0 &&
        relationIssueTotal === 0
      ) {
        primaryLink = { to: '/admin/media/cleanup?tab=orphans', label: '前往清理与回收' }
      }
    }

    if (parts.length === 0) return null
    return { description: parts.join('；') + '。', primaryLink }
  }, [aggregated, data])

  if (loading && !data) {
    return (
      <div className="space-y-5">
        <h1 className="text-2xl font-bold tracking-[0.12em] text-text-primary">媒体总览</h1>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[1, 2, 3, 4].map((i) => (
            <Panel key={i} className="space-y-3">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-20 w-full" />
            </Panel>
          ))}
        </div>
      </div>
    )
  }

  if (loadError && !data) {
    return (
      <div className="space-y-5">
        <h1 className="text-2xl font-bold tracking-[0.12em] text-text-primary">媒体总览</h1>
        <LoadErrorState description={loadError} onRetry={() => void fetchOverview()} />
      </div>
    )
  }

  if (!data || !aggregated) return null

  const {
    totalVariantItems,
    totalVariantMissing,
    totalVariantFailed,
    totalVariantPending,
    totalVariantHealthy,
    orphanVariantTotal,
    relationIssueTotal,
    cleanupAttentionCount,
    remoteCleanupCount,
  } = aggregated

  return (
    <div className="space-y-5">
      <MediaPageHeader
        icon={<LayoutGrid size={24} />}
        title="媒体总览"
        description="一站式掌握图片完整性、变体状态、历史关系与空间回收健康度，并按维度直达处理。"
        actions={
          <Button
            variant="secondary"
            type="button"
            loading={refreshing}
            loadingText="体检中…"
            leftIcon={<RefreshCw size={16} />}
            onClick={() => void fetchOverview({ isRefresh: true })}
          >
            刷新体检
          </Button>
        }
      />

      {loadError && (
        <LoadErrorState
          className="py-4"
          description={loadError}
          onRetry={() => void fetchOverview({ isRefresh: true })}
        />
      )}

      {alertInfo ? (
        <Panel className="theme-status-warning" role="status">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                size={18}
                className="mt-0.5 shrink-0 theme-text-warning"
                aria-hidden="true"
              />
              <div className="text-sm">
                <p className="font-semibold text-text-primary">检测到需要关注的媒体健康问题</p>
                <p className="mt-0.5 text-xs leading-relaxed text-text-secondary">
                  {alertInfo.description}
                </p>
              </div>
            </div>
            <LinkButton
              to={alertInfo.primaryLink.to}
              variant="secondary"
              size="sm"
              rightIcon={<ArrowRight size={14} />}
            >
              {alertInfo.primaryLink.label}
            </LinkButton>
          </div>
        </Panel>
      ) : (
        <Panel className="theme-status-success" role="status">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <CheckCircle size={18} className="shrink-0 theme-text-success" aria-hidden="true" />
              <div className="text-sm">
                <p className="font-semibold text-text-primary">当前媒体存储与数据关系整体健康</p>
                <p className="mt-0.5 text-xs text-text-secondary">
                  未发现缺失原图、异常变体、待整理关系或孤儿垃圾文件。体检时间：
                  {formatDateTime(data.generatedAt)}
                </p>
              </div>
            </div>
          </div>
        </Panel>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <TriageCard
          title="文件与原图完整性"
          subtitle="检查数据库记录对应的本地原图是否可读，并识别可自动恢复项"
          icon={Wrench}
          status={
            data.integrity.total === 0
              ? { label: '全部可读', variant: 'success' }
              : data.integrity.repairableByMd5 > 0
                ? { label: `${data.integrity.repairableByMd5} 条可自动自愈`, variant: 'warning' }
                : { label: `${data.integrity.total} 条缺失`, variant: 'danger' }
          }
          metrics={[
            {
              label: '缺失原图总数',
              value: data.integrity.total,
              tone: data.integrity.total > 0 ? 'danger' : 'success',
            },
            {
              label: '同 MD5 可自愈',
              value: data.integrity.repairableByMd5,
              tone: data.integrity.repairableByMd5 > 0 ? 'primary' : 'neutral',
            },
            {
              label: '远端可回拉',
              value: data.integrity.recoverableFromRemote,
              tone: data.integrity.recoverableFromRemote > 0 ? 'warning' : 'neutral',
            },
          ]}
          actionTo="/admin/media/repair"
          actionLabel="前往原图诊断与自愈"
          secondaryAction={
            data.integrity.withResidualThumbnail > 0
              ? {
                  to: '/admin/media/repair',
                  label: `${data.integrity.withResidualThumbnail} 条含残留缩略图`,
                }
              : undefined
          }
        />

        <TriageCard
          title="变体与缩略图"
          subtitle="统一监控规范图片 1080h、歌曲封面与专辑封面 320px 缩略图"
          icon={Layers}
          status={
            totalVariantMissing > 0
              ? { label: `缺失 ${totalVariantMissing} 个文件`, variant: 'warning' }
              : totalVariantFailed > 0
                ? { label: `${totalVariantFailed} 条失败`, variant: 'danger' }
                : totalVariantPending > 0
                  ? { label: `${totalVariantPending} 条待处理`, variant: 'primary' }
                  : { label: '状态正常', variant: 'success' }
          }
          metrics={[
            {
              label: '正常可用 / 总数',
              value: `${totalVariantHealthy} / ${totalVariantItems}`,
              tone: 'success',
            },
            {
              label: '缺失 / 待生成',
              value: totalVariantMissing + totalVariantPending,
              tone: totalVariantMissing + totalVariantPending > 0 ? 'warning' : 'neutral',
            },
            {
              label: '生成失败',
              value: totalVariantFailed,
              tone: totalVariantFailed > 0 ? 'danger' : 'neutral',
            },
          ]}
          actionTo="/admin/media/variants"
          actionLabel="前往变体管理"
          secondaryAction={
            orphanVariantTotal > 0
              ? {
                  to: '/admin/media/cleanup?tab=orphans&scope=variants',
                  label: `清理 ${orphanVariantTotal} 个孤儿变体`,
                }
              : undefined
          }
        />

        <TriageCard
          title="数据关系与外链"
          subtitle="追踪尚未收敛到规范体系的上传资源、历史记录与远程图床地址"
          icon={Database}
          status={
            relationIssueTotal === 0
              ? { label: '关系清晰', variant: 'success' }
              : { label: `${relationIssueTotal} 条待整理`, variant: 'warning' }
          }
          metrics={[
            {
              label: '未绑定上传资源',
              value: data.relations.unboundMediaAssets,
              tone: data.relations.unboundMediaAssets > 0 ? 'warning' : 'neutral',
            },
            {
              label: '历史 URL-only',
              value: data.relations.legacyUrlOnlyRecords,
              tone: data.relations.legacyUrlOnlyRecords > 0 ? 'warning' : 'neutral',
            },
            {
              label: '远程外链候选',
              value: data.relations.remoteCandidates,
              tone: data.relations.remoteCandidates > 0 ? 'primary' : 'neutral',
            },
          ]}
          actionTo="/admin/media/repair#relations"
          actionLabel="前往关系与外链整理"
        />

        <TriageCard
          title="冗余与空间回收"
          subtitle="汇总可软清理数据库记录、磁盘孤儿原图/变体及待回收退役媒体"
          icon={Trash2}
          status={
            cleanupAttentionCount === 0
              ? { label: '无待清理项', variant: 'success' }
              : { label: `${cleanupAttentionCount} 项可处理`, variant: 'warning' }
          }
          metrics={[
            {
              label: '可软清理 DB 记录',
              value: data.cleanup.cleanupCandidates,
              tone: data.cleanup.cleanupCandidates > 0 ? 'warning' : 'neutral',
            },
            {
              label: '磁盘孤儿文件',
              value: `${data.cleanup.totalOrphanFiles}（${formatBytes(data.cleanup.totalOrphanBytes)}）`,
              tone: data.cleanup.totalOrphanFiles > 0 ? 'danger' : 'neutral',
            },
            {
              label: '退役 / 过期会话',
              value: `${data.cleanup.retiredMediaTotal} / ${data.cleanup.expiredUploadSessions}`,
              tone:
                data.cleanup.retiredMediaReady + data.cleanup.expiredUploadSessions > 0
                  ? 'warning'
                  : 'neutral',
            },
          ]}
          actionTo="/admin/media/cleanup"
          actionLabel="前往清理与回收"
          secondaryAction={
            remoteCleanupCount > 0
              ? {
                  to: '/admin/media/cleanup?tab=lifecycle',
                  label: `${remoteCleanupCount} 个远端对象待手动清理`,
                }
              : undefined
          }
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HardDrive size={18} className="text-brand-gold" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-text-primary">磁盘与上传目录占用</h2>
            </div>
            {data.disk ? (
              <Badge
                variant={
                  data.disk.status === 'healthy'
                    ? 'success'
                    : data.disk.status === 'warning'
                      ? 'warning'
                      : 'danger'
                }
              >
                {data.disk.status === 'healthy'
                  ? '健康'
                  : data.disk.status === 'warning'
                    ? '空间告警'
                    : '空间告急'}
              </Badge>
            ) : (
              <Badge variant="neutral">暂不可用</Badge>
            )}
          </div>

          {data.disk ? (
            <>
              <div>
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-semibold text-text-primary">
                    磁盘已用 {data.disk.usagePercent}%
                  </span>
                  <span className="text-text-muted">
                    可用 {data.disk.freeSpaceGB} GB / 总计 {data.disk.totalSpaceGB} GB
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-alt">
                  <div
                    className={`h-full rounded-full ${
                      data.disk.status === 'critical'
                        ? 'bg-[var(--color-error)]'
                        : data.disk.status === 'warning'
                          ? 'bg-[var(--color-warning)]'
                          : 'bg-brand-gold-dark'
                    }`}
                    style={{ width: `${Math.min(data.disk.usagePercent, 100)}%` }}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded bg-surface-alt p-2.5">
                  <span className="text-text-muted">上传目录总占用</span>
                  <p className="mt-1 font-semibold text-text-primary">
                    {data.disk.uploadsDir
                      ? `${data.disk.uploadsDir.totalSizeMB} MB（${data.disk.uploadsDir.fileCount} 文件）`
                      : '—'}
                  </p>
                </div>
                <div className="rounded bg-surface-alt p-2.5">
                  <span className="text-text-muted">图片变体占用</span>
                  <p className="mt-1 font-semibold text-text-primary">
                    {data.disk.variantsDir
                      ? `${data.disk.variantsDir.totalSizeMB} MB（${data.disk.variantsDir.fileCount} 文件）`
                      : '—'}
                  </p>
                </div>
              </div>
            </>
          ) : (
            <p className="text-xs text-text-muted">
              当前未能获取磁盘空间快照，请前往磁盘监控排查。
            </p>
          )}

          <div className="mt-auto border-t border-border pt-3">
            <LinkButton
              to="/admin/disk-monitor"
              variant="ghost"
              size="sm"
              rightIcon={<ArrowRight size={14} />}
            >
              前往磁盘监控与阈值配置
            </LinkButton>
          </div>
        </Panel>

        <Panel className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Images size={18} className="text-brand-gold" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-text-primary">图片资源库与云同步</h2>
            </div>
            <div className="flex items-center gap-1.5">
              <Badge variant={data.cloudSync.s3Enabled ? 'success' : 'neutral'}>
                S3 {data.cloudSync.s3Enabled ? '已启用' : '未启用'}
              </Badge>
              <Badge variant={data.cloudSync.lskyProAvailable ? 'success' : 'neutral'}>
                Lsky {data.cloudSync.lskyProAvailable ? '可用' : '未配置'}
              </Badge>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded bg-surface-alt p-2.5">
              <span className="text-[11px] text-text-muted">总图片</span>
              <p className="mt-1 text-base font-bold text-text-primary">{data.images.total}</p>
            </div>
            <div className="rounded bg-surface-alt p-2.5">
              <span className="text-[11px] text-text-muted">仅本地</span>
              <p className="mt-1 text-base font-bold text-brand-gold">{data.images.local}</p>
            </div>
            <div className="rounded bg-surface-alt p-2.5">
              <span className="text-[11px] text-text-muted">已上 S3</span>
              <p className="mt-1 text-base font-bold text-brand-gold">{data.images.s3}</p>
            </div>
            <div className="rounded bg-surface-alt p-2.5">
              <span className="text-[11px] text-text-muted">缺 Blurhash</span>
              <p
                className={`mt-1 text-base font-bold ${
                  data.images.missingBlurhash > 0 ? 'theme-text-warning' : 'text-text-primary'
                }`}
              >
                {data.images.missingBlurhash}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded bg-surface-alt px-3 py-2 text-xs text-text-muted">
            <span className="inline-flex items-center gap-1.5">
              <Cloud size={13} aria-hidden="true" />
              云同步队列：{data.cloudSync.queueLength} 排队 / {data.cloudSync.processingCount}{' '}
              处理中
            </span>
            <span>共享规范图片：{data.cleanup.sharedImageMaps}</span>
            <span>活跃上传会话：{data.cleanup.activeUploadSessions}</span>
          </div>

          <div className="mt-auto border-t border-border pt-3">
            <LinkButton
              to="/admin/media/library"
              variant="ghost"
              size="sm"
              rightIcon={<ArrowRight size={14} />}
            >
              前往图片资源库（筛选、引用溯源、Blurhash/S3 批处理）
            </LinkButton>
          </div>
        </Panel>
      </div>
    </div>
  )
}

export default AdminMediaOverview
