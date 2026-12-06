import React, { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle,
  Cloud,
  Database,
  Download,
  Images,
  Layers,
  RefreshCw,
  RotateCcw,
  Search,
  Wrench,
  Zap,
} from '@/src/components/icons'
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  LinkButton,
  LoadErrorState,
  Panel,
  SegmentedControl,
  Select,
  Skeleton,
} from '@/src/components/ui'
import { useDialog } from '../../../components/Dialog'
import { SmartImage } from '../../../components/SmartImage'
import { useToast } from '../../../components/Toast'
import { apiGet, apiPost } from '../../../lib/apiClient'
import { getErrorMessage } from '../../../lib/errorHandler'
import type {
  ApiSuccessResponse,
  MediaMaintenanceBatchResult,
  MediaMaintenanceMode,
  MediaMaintenanceType,
  MediaRelationCounts,
  MissingOriginalDiagnosisItem,
  MissingOriginalDiagnosisResult,
  MissingOriginalRepairResult,
} from '../../../types/api'
import {
  BatchExecutionReceipt,
  formatBytes,
  getBatchDetailStatusLabel,
  getBatchDetailStatusVariant,
  MAINTENANCE_TYPE_LABELS,
  MediaPageHeader,
  NO_CACHE_OPTIONS,
  parseBatchSize,
  ReceiptMetric,
  ReferenceBadgeList,
  type MediaBadgeVariant,
} from './mediaShared'

type RelationOperation = 'reconcile' | 'bind-legacy' | 'localize'

interface RelationOperationMeta {
  value: RelationOperation
  label: string
  badgeLabel: string
  badgeVariant: MediaBadgeVariant
  purpose: string
  willDo: string
  willNotDo: string
}

const RELATION_OPERATIONS: readonly RelationOperationMeta[] = [
  {
    value: 'reconcile',
    label: '规范化媒体关系',
    badgeLabel: '结构收敛',
    badgeVariant: 'primary',
    purpose: '将未绑定或路径分散的上传资源重新关联至按 MD5 识别的规范图片，并安全收敛旧 URL。',
    willDo:
      '核对本地文件、MD5、MediaAsset 与 ImageMap 关系；执行时会更新关系与旧引用，并补入缺失缩略图队列。',
    willNotDo: '不会按文件名或外观猜测合并图片；无法读取或发生并发冲突的记录会安全跳过并报告。',
  },
  {
    value: 'bind-legacy',
    label: '绑定历史媒体',
    badgeLabel: '历史补齐',
    badgeVariant: 'warning',
    purpose: '为仅有 URL、缺少结构化资产绑定的历史图库、活动、歌曲与专辑封面补齐媒体关系。',
    willDo: '优先复用已有规范关系和可读本地文件；绑定成功后自动按目标去重补入缩略图任务。',
    willNotDo: '不会把归属不明确的文件强行分配给任意用户，也不会把外部图床链接当成本站文件。',
  },
  {
    value: 'localize',
    label: '本地化远程图片',
    badgeLabel: '外链入库',
    badgeVariant: 'neutral',
    purpose: '将仍指向外部 HTTP(S) 地址的业务图片下载至本站，纳入统一存储与缩略图体系。',
    willDo: '下载并校验图片合法性，创建或复用规范图片与逻辑绑定，更新原业务引用并生成缩略图。',
    willNotDo: '预览模式不会发起下载；单条下载失败不会中断整批，也不会写入虚假地址。',
  },
]

const STRATEGY_BADGE: Record<
  MissingOriginalDiagnosisItem['repairStrategy'],
  { label: string; variant: MediaBadgeVariant }
> = {
  md5_relink: { label: '可同 MD5 自动重连', variant: 'success' },
  remote_restore: { label: '可从远端回拉', variant: 'primary' },
  unrecoverable: { label: '无法自动恢复', variant: 'danger' },
}

const isMaintenanceType = (value: string): value is MediaMaintenanceType =>
  value === 'all' || value === 'gallery' || value === 'song' || value === 'album'

export const AdminMediaRepair: React.FC = () => {
  const dialog = useDialog()
  const { show } = useToast()

  // 工作台 1：缺失原图诊断与自愈
  const [diagnosis, setDiagnosis] = useState<MissingOriginalDiagnosisResult | null>(null)
  const [diagnosisLoading, setDiagnosisLoading] = useState(true)
  const [diagnosisError, setDiagnosisError] = useState<string | null>(null)
  const [repairingKey, setRepairingKey] = useState<string | null>(null)
  const [repairReceipt, setRepairReceipt] = useState<MissingOriginalRepairResult | null>(null)

  // 关系待处理计数（用于工作台 2 的任务角标）
  const [relationCounts, setRelationCounts] = useState<MediaRelationCounts | null>(null)

  // 工作台 2：关系与外链整理
  const [selectedOp, setSelectedOp] = useState<RelationOperation>('reconcile')
  const [localizeType, setLocalizeType] = useState<MediaMaintenanceType>('all')
  const [batchSize, setBatchSize] = useState('100')
  const [cursors, setCursors] = useState<Record<string, string | null>>({})
  const [results, setResults] = useState<Record<string, MediaMaintenanceBatchResult>>({})
  const [runningMode, setRunningMode] = useState<MediaMaintenanceMode | null>(null)
  const [opError, setOpError] = useState<string | null>(null)

  const parsedBatchSize = parseBatchSize(batchSize)

  const loadDiagnosisAndCounts = useCallback(async () => {
    setDiagnosisLoading(true)
    setDiagnosisError(null)
    try {
      const diagRes = await apiGet<ApiSuccessResponse<MissingOriginalDiagnosisResult>>(
        '/api/admin/media/missing-originals',
        undefined,
        NO_CACHE_OPTIONS
      )
      if (!diagRes.success) throw new Error('缺失原图诊断失败')
      setDiagnosis(diagRes.data)
      if (diagRes.data.relationCounts) {
        setRelationCounts(diagRes.data.relationCounts)
      }
    } catch (error) {
      setDiagnosisError(getErrorMessage(error, '加载原图诊断失败'))
    } finally {
      setDiagnosisLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadDiagnosisAndCounts()
  }, [loadDiagnosisAndCounts])

  const runMissingOriginalRepair = async (options: {
    mode: 'dry-run' | 'apply'
    strategy: 'auto' | 'md5-relink' | 'remote-restore'
    targetIds?: string[]
    key: string
  }) => {
    if (repairingKey) return
    if (options.mode === 'apply') {
      const scopeDesc = options.targetIds?.length
        ? `选中的 ${options.targetIds.length} 条缺失原图记录`
        : '所有支持自动修复的缺失原图记录'
      const confirmed = await dialog.confirm({
        title: '确认执行缺失原图自愈',
        message: `将对${scopeDesc}执行安全修复（实时校验 MD5 一致后才写入路径或回拉文件，绝不张冠李戴）。确认继续吗？`,
        confirmText: '确认修复',
        variant: 'warning',
      })
      if (!confirmed) return
    }

    setRepairingKey(options.key)
    try {
      const res = await apiPost<ApiSuccessResponse<MissingOriginalRepairResult>>(
        '/api/admin/media/missing-originals/repair',
        {
          mode: options.mode,
          strategy: options.strategy,
          ...(options.targetIds?.length ? { targetIds: options.targetIds } : {}),
        }
      )
      if (!res.success) throw new Error('原图自愈请求失败')
      setRepairReceipt(res.data)
      show(
        options.mode === 'dry-run'
          ? `预览完成：预计修复 ${res.data.processed} 条，跳过 ${res.data.skipped} 条`
          : `修复完成：成功 ${res.data.processed} 条，跳过 ${res.data.skipped} 条，失败 ${res.data.failed} 条`,
        { variant: res.data.failed > 0 ? 'warning' : 'success' }
      )
      if (options.mode === 'apply' && res.data.processed > 0) {
        await loadDiagnosisAndCounts()
      }
    } catch (error) {
      show(getErrorMessage(error, '缺失原图自愈失败'), { variant: 'error' })
    } finally {
      setRepairingKey(null)
    }
  }

  const activeOpMeta =
    RELATION_OPERATIONS.find((item) => item.value === selectedOp) ?? RELATION_OPERATIONS[0]
  const opScopeType: MediaMaintenanceType = selectedOp === 'localize' ? localizeType : 'all'
  const cursorKey = `${selectedOp}:${opScopeType}`
  const currentCursor = cursors[cursorKey] ?? null
  const currentResult = results[cursorKey]

  const runRelationBatch = async (mode: MediaMaintenanceMode) => {
    if (runningMode) return
    if (mode === 'apply') {
      const confirmed = await dialog.confirm({
        title: `确认执行：${activeOpMeta.label}`,
        message: `${activeOpMeta.purpose}\n\n会做什么：${activeOpMeta.willDo}\n\n本操作将按当前批次（最多 ${parsedBatchSize} 条）修改媒体数据，确认继续吗？`,
        confirmText: '确认执行本批',
        variant: 'warning',
      })
      if (!confirmed) return
    }

    setRunningMode(mode)
    setOpError(null)
    try {
      const res = await apiPost<ApiSuccessResponse<MediaMaintenanceBatchResult>>(
        `/api/admin/media/repair/${selectedOp}`,
        {
          mode,
          batchSize: parsedBatchSize,
          type: opScopeType,
          cursor: currentCursor || undefined,
        }
      )
      if (!res.success) throw new Error(`${activeOpMeta.label}失败`)
      setResults((prev) => ({ ...prev, [cursorKey]: res.data }))
      // 仅在执行模式或明确有下一页时推进游标，预览不意外跳过用户想执行的同一批
      if (mode === 'apply') {
        setCursors((prev) => ({
          ...prev,
          [cursorKey]: res.data.hasMore ? res.data.nextCursor : null,
        }))
        void loadDiagnosisAndCounts()
      }
      show(
        `${mode === 'apply' ? '执行' : '预览'}完成：处理 ${res.data.processed} 条，跳过 ${res.data.skipped} 条，失败 ${res.data.failed} 条`,
        { variant: res.data.failed > 0 ? 'warning' : 'success' }
      )
    } catch (error) {
      const message = getErrorMessage(error, `${activeOpMeta.label}失败`)
      setOpError(message)
      show(message, { variant: 'error' })
    } finally {
      setRunningMode(null)
    }
  }

  const handleResetCursor = () => {
    setCursors((prev) => ({ ...prev, [cursorKey]: null }))
    setResults((prev) => {
      const next = { ...prev }
      delete next[cursorKey]
      return next
    })
  }

  const autoRepairableCount =
    (diagnosis?.summary.repairableByMd5 ?? 0) + (diagnosis?.summary.recoverableFromRemote ?? 0)

  const getOpCountLabel = (op: RelationOperation) => {
    if (!relationCounts) return ''
    if (op === 'reconcile') return `（${relationCounts.unboundMediaAssets}）`
    if (op === 'bind-legacy') return `（${relationCounts.legacyUrlOnlyRecords}）`
    return `（${relationCounts.remoteCandidates}）`
  }

  return (
    <div className="space-y-6">
      <MediaPageHeader
        icon={<Wrench size={24} />}
        title="数据修复"
        description="诊断并自愈本地原图路径失配，以及按批次整理历史媒体关系与外部远程图片。"
        actions={
          <Button
            variant="secondary"
            type="button"
            loading={diagnosisLoading}
            loadingText="诊断中…"
            leftIcon={<RefreshCw size={16} />}
            onClick={() => void loadDiagnosisAndCounts()}
          >
            重新诊断
          </Button>
        }
      />

      {/* 工作台 1：缺失原图诊断与自愈 */}
      <Panel className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertTriangle
              size={18}
              className="mt-0.5 shrink-0 text-brand-gold"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-base font-semibold text-text-primary">缺失原图诊断与自愈</h2>
              <p className="mt-0.5 text-xs text-text-muted">
                检测数据库记录指向的本地原图是否丢失，自动查找磁盘同 MD5
                原图或云端备份，并定位受影响的业务页面。
              </p>
            </div>
          </div>
          {diagnosis && autoRepairableCount > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                type="button"
                leftIcon={<Search size={14} />}
                loading={repairingKey === 'all:dry-run'}
                disabled={repairingKey !== null}
                onClick={() =>
                  void runMissingOriginalRepair({
                    mode: 'dry-run',
                    strategy: 'auto',
                    key: 'all:dry-run',
                  })
                }
              >
                预览自动修复（{autoRepairableCount}）
              </Button>
              <Button
                variant="primary"
                size="sm"
                type="button"
                leftIcon={<Zap size={14} />}
                loading={repairingKey === 'all:apply'}
                disabled={repairingKey !== null}
                onClick={() =>
                  void runMissingOriginalRepair({
                    mode: 'apply',
                    strategy: 'auto',
                    key: 'all:apply',
                  })
                }
              >
                一键执行自动修复
              </Button>
            </div>
          )}
        </div>

        {diagnosisLoading && !diagnosis ? (
          <div className="space-y-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : diagnosisError ? (
          <LoadErrorState
            description={diagnosisError}
            onRetry={() => void loadDiagnosisAndCounts()}
          />
        ) : diagnosis && diagnosis.summary.total === 0 ? (
          <div className="flex items-center gap-2.5 rounded border border-border theme-status-success px-4 py-3 text-sm">
            <CheckCircle size={18} className="shrink-0 theme-text-success" aria-hidden="true" />
            <span className="text-text-primary">
              所有规范图片与上传资源的本地原图均可正常读取，无需自愈。
            </span>
          </div>
        ) : diagnosis ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              <ReceiptMetric label="缺失总数" value={diagnosis.summary.total} variant="danger" />
              <ReceiptMetric
                label="同 MD5 可重连"
                value={diagnosis.summary.repairableByMd5}
                variant={diagnosis.summary.repairableByMd5 > 0 ? 'success' : 'neutral'}
              />
              <ReceiptMetric
                label="远端可回拉"
                value={diagnosis.summary.recoverableFromRemote}
                variant={diagnosis.summary.recoverableFromRemote > 0 ? 'primary' : 'neutral'}
              />
              <ReceiptMetric
                label="无法自动恢复"
                value={diagnosis.summary.unrecoverable}
                variant={diagnosis.summary.unrecoverable > 0 ? 'warning' : 'neutral'}
              />
              <ReceiptMetric
                label="含残留缩略图"
                value={diagnosis.summary.withResidualThumbnail}
                variant="neutral"
              />
            </div>

            <div className="space-y-3">
              {diagnosis.items.map((item) => {
                const badge = STRATEGY_BADGE[item.repairStrategy]
                const itemKey = `single:${item.id}`
                return (
                  <div
                    key={`${item.recordType}:${item.id}`}
                    className="rounded border border-border bg-surface-alt p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 gap-3">
                        {item.residualThumbnail && (
                          <div className="h-16 w-16 shrink-0 overflow-hidden rounded border border-border bg-surface">
                            <SmartImage
                              src={item.residualThumbnail.url}
                              alt={item.id}
                              className="h-full w-full object-cover"
                            />
                          </div>
                        )}
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={badge.variant}>{badge.label}</Badge>
                            <Badge variant="neutral">
                              {item.recordType === 'imageMap' ? '规范图片' : '未绑定资源'}
                            </Badge>
                            <code className="text-xs text-text-primary">{item.id}</code>
                            {item.md5 && (
                              <code className="text-[11px] text-text-muted">
                                MD5 {item.md5.slice(0, 12)}
                              </code>
                            )}
                          </div>
                          <p className="break-all text-xs text-text-muted">
                            缺失的预期路径：
                            <code className="text-text-secondary">{item.expectedLocalUrl}</code>
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {item.recordType === 'imageMap' && item.matchedLocalCandidate && (
                          <Button
                            variant="primary"
                            size="sm"
                            type="button"
                            leftIcon={<Wrench size={14} />}
                            loading={repairingKey === itemKey}
                            disabled={repairingKey !== null}
                            onClick={() =>
                              void runMissingOriginalRepair({
                                mode: 'apply',
                                strategy: 'md5-relink',
                                targetIds: [item.id],
                                key: itemKey,
                              })
                            }
                          >
                            一键重连原图
                          </Button>
                        )}
                        {item.recordType === 'imageMap' &&
                          !item.matchedLocalCandidate &&
                          item.remoteFallback && (
                            <Button
                              variant="primary"
                              size="sm"
                              type="button"
                              leftIcon={<Cloud size={14} />}
                              loading={repairingKey === itemKey}
                              disabled={repairingKey !== null}
                              onClick={() =>
                                void runMissingOriginalRepair({
                                  mode: 'apply',
                                  strategy: 'remote-restore',
                                  targetIds: [item.id],
                                  key: itemKey,
                                })
                              }
                            >
                              从{item.remoteFallback.source === 's3' ? ' S3 ' : '外链'}回拉原图
                            </Button>
                          )}
                        {item.residualThumbnail && (
                          <a
                            href={item.residualThumbnail.url}
                            download
                            className="inline-flex items-center gap-1.5 rounded border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-text-primary transition-colors hover:border-brand-gold hover:text-brand-gold"
                          >
                            <Download size={13} aria-hidden="true" />
                            下载残留缩略图（{formatBytes(item.residualThumbnail.sizeBytes)}）
                          </a>
                        )}
                        {item.repairStrategy === 'unrecoverable' && item.canSoftCleanup && (
                          <LinkButton
                            to="/admin/media/cleanup?tab=records"
                            variant="secondary"
                            size="sm"
                          >
                            前往软清理
                          </LinkButton>
                        )}
                      </div>
                    </div>

                    {item.matchedLocalCandidate && (
                      <div className="rounded border border-border bg-surface px-3 py-2 text-xs text-text-secondary">
                        <span className="font-medium theme-text-success">
                          已定位磁盘同 MD5 完好文件
                          {item.matchedLocalCandidate.fromReference
                            ? '（来自业务引用）'
                            : '（来自上传目录）'}
                          ：
                        </span>
                        <code className="break-all text-text-primary">
                          {item.matchedLocalCandidate.publicUrl}
                        </code>
                        <span className="ml-2 text-text-muted">
                          （{formatBytes(item.matchedLocalCandidate.sizeBytes)}）
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="shrink-0 text-text-muted">业务引用出处：</span>
                      <ReferenceBadgeList
                        references={item.references}
                        emptyText="无业务页面引用（可前往「清理与回收」软清理）"
                      />
                    </div>
                  </div>
                )
              })}
            </div>

            {repairReceipt && (
              <div
                className={`rounded border border-border p-4 space-y-3 ${
                  repairReceipt.mode === 'apply' ? 'theme-status-success' : 'bg-surface-alt'
                }`}
                role="status"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-text-primary">
                    {repairReceipt.mode === 'apply'
                      ? '缺失原图自愈执行结果'
                      : '缺失原图自愈预览结果（未修改数据）'}
                  </p>
                  <span className="text-xs text-text-muted">
                    扫描 {repairReceipt.scanned} · 处理 {repairReceipt.processed} · 跳过{' '}
                    {repairReceipt.skipped} · 失败 {repairReceipt.failed}
                  </span>
                </div>
                {repairReceipt.details.length > 0 && (
                  <ul className="max-h-48 space-y-1.5 overflow-auto text-xs text-text-secondary">
                    {repairReceipt.details.map((detail) => (
                      <li key={detail.id} className="flex flex-wrap items-center gap-2">
                        <Badge variant={getBatchDetailStatusVariant(detail.status)}>
                          {getBatchDetailStatusLabel(detail.status)}
                        </Badge>
                        <code className="text-text-primary">{detail.id}</code>
                        <span className="text-text-muted">{detail.reason}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        ) : null}
      </Panel>

      {/* 工作台 2：数据关系与外链整理（与变体管理同风格的分步工作台） */}
      <div id="relations" className="scroll-mt-20">
        <Panel className="space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              <Layers size={18} className="mt-0.5 shrink-0 text-brand-gold" aria-hidden="true" />
              <div>
                <h2 className="text-base font-semibold text-text-primary">
                  数据关系与外链整理工作台
                </h2>
                <p className="mt-0.5 text-xs text-text-muted">
                  按步骤选择整理任务并确认影响范围；缩略图缺失修复已统一收口至「变体管理」。
                </p>
              </div>
            </div>
            <Badge variant={activeOpMeta.badgeVariant}>{activeOpMeta.badgeLabel}</Badge>
          </div>

          {opError && (
            <div className="rounded border border-border theme-status-error p-3 text-xs theme-text-error">
              {opError}
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-text-secondary">
              <Badge variant="primary">1</Badge>
              <span>选择整理任务</span>
            </div>
            <SegmentedControl
              aria-label="选择整理任务"
              value={selectedOp}
              options={RELATION_OPERATIONS.map((op) => ({
                value: op.value,
                label: `${op.label}${getOpCountLabel(op.value)}`,
                disabled: runningMode !== null,
              }))}
              onValueChange={(value) => {
                if (value === 'reconcile' || value === 'bind-legacy' || value === 'localize') {
                  setSelectedOp(value)
                  setOpError(null)
                }
              }}
            />
          </div>

          <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-text-secondary">
              <Badge variant="primary">2</Badge>
              <span>确认说明与批次参数</span>
            </div>
            <div className="rounded border border-border bg-surface-alt p-3.5 text-xs leading-relaxed space-y-3">
              <p className="text-text-primary">{activeOpMeta.purpose}</p>
              <div className="grid gap-3 border-t border-border pt-3 md:grid-cols-2">
                <div>
                  <p className="font-semibold text-text-primary">会做什么</p>
                  <p className="mt-1 text-text-muted">{activeOpMeta.willDo}</p>
                </div>
                <div>
                  <p className="font-semibold text-text-primary">不会做什么</p>
                  <p className="mt-1 text-text-muted">{activeOpMeta.willNotDo}</p>
                </div>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <Field
                label="每批处理数量"
                description="范围 1–100，默认 100；单次批次越小等待越短。"
                controlId="repair-batch-size"
              >
                <Input
                  id="repair-batch-size"
                  type="number"
                  min={1}
                  max={100}
                  value={batchSize}
                  disabled={runningMode !== null}
                  onChange={(event) => setBatchSize(event.target.value)}
                />
              </Field>

              {selectedOp === 'localize' ? (
                <Field
                  label="远程图片处理范围"
                  description="不同范围的游标相互独立。"
                  controlId="repair-localize-type"
                >
                  <Select
                    id="repair-localize-type"
                    value={localizeType}
                    disabled={runningMode !== null}
                    onChange={(event) => {
                      if (isMaintenanceType(event.target.value)) {
                        setLocalizeType(event.target.value)
                      }
                    }}
                  >
                    {(['all', 'gallery', 'song', 'album'] as const).map((type) => (
                      <option key={type} value={type}>
                        {MAINTENANCE_TYPE_LABELS[type]}
                        {relationCounts
                          ? `（${
                              type === 'all'
                                ? relationCounts.remoteCandidates
                                : relationCounts.remoteByType[type]
                            }）`
                          : ''}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : (
                <div className="flex items-end">
                  <div className="flex w-full items-center justify-between rounded border border-border bg-surface-alt px-3.5 py-2.5 text-xs">
                    <span className="flex items-center gap-1.5 text-text-muted">
                      {selectedOp === 'reconcile' ? (
                        <Database size={14} aria-hidden="true" />
                      ) : (
                        <Images size={14} aria-hidden="true" />
                      )}
                      游标状态：
                      {currentCursor ? '已记录断点，将从下一批继续' : '从头开始（第 1 批）'}
                    </span>
                    {currentCursor && (
                      <Button
                        variant="ghost"
                        size="sm"
                        type="button"
                        leftIcon={<RotateCcw size={13} />}
                        onClick={handleResetCursor}
                      >
                        重置游标
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-text-secondary">
              <Badge variant="primary">3</Badge>
              <span>预览影响或提交执行</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="secondary"
                type="button"
                leftIcon={<Search size={14} />}
                loading={runningMode === 'dry-run'}
                loadingText="正在预览…"
                disabled={runningMode !== null}
                onClick={() => void runRelationBatch('dry-run')}
              >
                {currentCursor ? '仅预览下一批' : '仅预览本批'}
              </Button>
              <Button
                variant="primary"
                type="button"
                leftIcon={<Zap size={14} />}
                loading={runningMode === 'apply'}
                loadingText="正在执行…"
                disabled={runningMode !== null}
                onClick={() => void runRelationBatch('apply')}
              >
                {currentCursor ? '执行下一批' : '执行本批'}
              </Button>
              {selectedOp === 'localize' && currentCursor && (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  leftIcon={<RotateCcw size={13} />}
                  onClick={handleResetCursor}
                >
                  重置游标
                </Button>
              )}
              <LinkButton to="/admin/media/variants" variant="ghost" size="sm">
                修复缩略图请前往「变体管理」
              </LinkButton>
            </div>
          </div>

          {currentResult ? (
            <BatchExecutionReceipt result={currentResult} />
          ) : (
            <EmptyState
              className="rounded border border-border bg-surface-alt py-6"
              icon={<Search size={24} aria-hidden="true" />}
              title={`尚未运行「${activeOpMeta.label}」`}
              description="建议先点击「仅预览本批」核对待处理记录，确认无误后再点击「执行本批」。"
            />
          )}
        </Panel>
      </div>
    </div>
  )
}

export default AdminMediaRepair
