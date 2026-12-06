import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle, ExternalLink, HelpCircle, Search, ShieldCheck } from '@/src/components/icons'
import { Badge, Button, Dialog, DialogContent } from '@/src/components/ui'
import type {
  MediaHealthReference,
  MediaMaintenanceBatchResult,
  MediaMaintenanceType,
} from '../../../types/api'

export type MediaBadgeVariant = 'neutral' | 'primary' | 'danger' | 'warning' | 'success'

export const NO_CACHE_OPTIONS = { staleTime: 0, swr: false } as const

export const MAINTENANCE_TYPE_LABELS: Record<MediaMaintenanceType, string> = {
  all: '全部类型',
  gallery: '图库图片',
  song: '歌曲封面',
  album: '专辑封面',
}

/**
 * 将字节数格式化为易读单位
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / 1024 ** unitIndex
  return `${value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`
}

export function getBatchDetailStatusLabel(status: string): string {
  if (status === 'processed') return '已处理'
  if (status === 'skipped') return '已跳过'
  if (status === 'failed') return '失败'
  return '未分类'
}

export function getBatchDetailStatusVariant(status: string): MediaBadgeVariant {
  if (status === 'processed') return 'success'
  if (status === 'skipped') return 'warning'
  if (status === 'failed') return 'danger'
  return 'neutral'
}

/**
 * 展示人类可读的业务引用出处（支持直接跳转到对应前台页面）
 */
export const ReferenceBadgeList: React.FC<{
  references: MediaHealthReference[]
  emptyText?: string
  maxVisible?: number
}> = ({ references, emptyText = '未发现业务引用', maxVisible = 6 }) => {
  if (references.length === 0) {
    return <span className="text-xs text-text-muted">{emptyText}</span>
  }

  const visible = references.slice(0, maxVisible)
  const remaining = references.length - visible.length

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {visible.map((ref, index) => {
        const label =
          ref.displayLabel ||
          (ref.id ? `${ref.sourceLabel || ref.source} #${ref.id.slice(0, 8)}` : ref.source)
        const key = `${ref.source}-${ref.id || ''}-${ref.field}-${index}`
        if (ref.linkPath) {
          return (
            <Link
              key={key}
              to={ref.linkPath}
              className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-0.5 text-xs text-text-primary transition-colors hover:border-brand-gold hover:text-brand-gold"
            >
              <span>{label}</span>
              <ExternalLink size={11} className="shrink-0 opacity-70" aria-hidden="true" />
            </Link>
          )
        }
        return (
          <Badge key={key} variant="neutral">
            {label}
          </Badge>
        )
      })}
      {remaining > 0 && <Badge variant="neutral">+{remaining} 处引用</Badge>}
    </div>
  )
}

export const TONE_TEXT_CLASS: Record<MediaBadgeVariant, string> = {
  danger: 'theme-text-error',
  warning: 'theme-text-warning',
  success: 'theme-text-success',
  primary: 'text-brand-gold',
  neutral: 'text-text-primary',
}

/**
 * 解析 1–100 范围内的批次大小输入
 */
export function parseBatchSize(value: string, fallback = 100): number {
  const num = Number(value)
  return Number.isInteger(num) && num >= 1 && num <= 100 ? num : fallback
}

/**
 * 媒体管理子页面统一页头布局
 */
export const MediaPageHeader: React.FC<{
  icon: React.ReactNode
  title: string
  description: string
  actions?: React.ReactNode
  showGlossary?: boolean
}> = ({ icon, title, description, actions, showGlossary = true }) => (
  <div className="flex flex-wrap items-start justify-between gap-4">
    <div>
      <h1 className="flex items-center gap-2 font-serif text-2xl font-bold text-text-primary">
        <span className="text-brand-gold" aria-hidden="true">
          {icon}
        </span>
        {title}
      </h1>
      <p className="mt-1 text-sm text-text-secondary">{description}</p>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {showGlossary && <MediaGlossaryButton />}
      {actions}
    </div>
  </div>
)

/**
 * 统一的结果指标小卡片
 */
export const ReceiptMetric: React.FC<{
  label: string
  value: React.ReactNode
  variant?: MediaBadgeVariant
}> = ({ label, value, variant = 'neutral' }) => (
  <div className="rounded bg-surface p-3">
    <span className="block text-[11px] text-text-muted">{label}</span>
    <p className={`mt-1 text-base font-semibold ${TONE_TEXT_CLASS[variant]}`}>{value}</p>
  </div>
)

/**
 * 批次执行/预览回执面板（数据修复与清理共用）
 */
export const BatchExecutionReceipt: React.FC<{
  result: MediaMaintenanceBatchResult
  title?: string
  processedLabel?: string
  extraMetric?: { label: string; value: React.ReactNode }
}> = ({ result, title, processedLabel = '已处理', extraMetric }) => {
  const isApply = result.mode === 'apply'
  const statusVariant: MediaBadgeVariant =
    result.failed > 0 ? 'danger' : result.hasMore ? 'primary' : 'success'

  return (
    <div
      className={`space-y-4 rounded border border-border p-4 ${
        isApply ? 'theme-status-success' : 'bg-surface-alt'
      }`}
      role="status"
      aria-live="polite"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {isApply ? (
            <CheckCircle size={16} className="theme-text-success" aria-hidden="true" />
          ) : (
            <Search size={16} className="text-brand-gold" aria-hidden="true" />
          )}
          <p className="text-sm font-semibold text-text-primary">
            {title || (isApply ? '本批已执行' : '预览结果（未修改数据）')}
          </p>
          <Badge variant={isApply ? 'success' : 'neutral'}>{isApply ? '执行' : '仅预览'}</Badge>
          <Badge variant={statusVariant}>{result.hasMore ? '还有下一批' : '已到末尾'}</Badge>
        </div>
        <span className="text-xs text-text-muted">
          范围：{MAINTENANCE_TYPE_LABELS[result.type]} · 本批扫描 {result.scanned} 条
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-6">
        <ReceiptMetric label={processedLabel} value={result.processed} variant="success" />
        <ReceiptMetric
          label="已跳过"
          value={result.skipped}
          variant={result.skipped > 0 ? 'warning' : 'neutral'}
        />
        <ReceiptMetric
          label="失败"
          value={result.failed}
          variant={result.failed > 0 ? 'danger' : 'neutral'}
        />
        {result.conflicts !== undefined && (
          <ReceiptMetric
            label="并发冲突"
            value={result.conflicts}
            variant={result.conflicts > 0 ? 'warning' : 'neutral'}
          />
        )}
        {result.queued !== undefined && (
          <ReceiptMetric label="入队缩略图" value={result.queued} variant="primary" />
        )}
        {result.skippedMissingSource !== undefined && result.skippedMissingSource > 0 && (
          <ReceiptMetric label="缺少原图" value={result.skippedMissingSource} variant="warning" />
        )}
        {extraMetric && <ReceiptMetric label={extraMetric.label} value={extraMetric.value} />}
      </div>

      <details className="rounded border border-border bg-surface p-3">
        <summary className="cursor-pointer text-xs font-medium text-text-primary">
          查看本批明细（{result.details.length} 条）
        </summary>
        {result.details.length === 0 ? (
          <p className="mt-2.5 text-xs text-text-muted">本批没有需要逐条说明的记录。</p>
        ) : (
          <ul className="mt-2.5 max-h-60 space-y-2 overflow-auto text-xs text-text-secondary">
            {result.details.map((detail, index) => (
              <li
                key={`${detail.id}-${detail.status}-${index}`}
                className="min-w-0 border-t border-border pt-2 first:border-0 first:pt-0"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={getBatchDetailStatusVariant(detail.status)}>
                    {getBatchDetailStatusLabel(detail.status)}
                  </Badge>
                  {detail.type && (
                    <span className="text-text-muted">{MAINTENANCE_TYPE_LABELS[detail.type]}</span>
                  )}
                  <code className="break-all text-[11px] text-text-primary">{detail.id}</code>
                </div>
                {detail.reason && (
                  <p className="mt-1 break-all text-text-muted">说明：{detail.reason}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </details>
    </div>
  )
}

/**
 * 媒体管理通用术语与安全流程说明弹窗（按需唤起，不占用首屏空间）
 */
export const MediaGlossaryButton: React.FC = () => {
  const [open, setOpen] = useState(false)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        variant="ghost"
        size="sm"
        type="button"
        leftIcon={<HelpCircle size={15} />}
        onClick={() => setOpen(true)}
      >
        概念与安全说明
      </Button>
      <DialogContent
        title="媒体管理概念与安全流程"
        description="了解系统如何组织图片、缩略图以及为何所有维护与清理均要求先预览后执行。"
        maxWidthClassName="max-w-2xl"
      >
        <div className="space-y-5 text-xs leading-relaxed text-text-secondary">
          <div className="rounded border border-border bg-surface-alt p-3.5">
            <div className="flex items-center gap-2 font-semibold text-text-primary">
              <ShieldCheck size={15} className="text-brand-gold" aria-hidden="true" />
              <span>推荐运维顺序</span>
            </div>
            <ol className="mt-2 list-decimal space-y-1.5 pl-4">
              <li>
                先在 <strong>媒体总览</strong> 查看全站体检结果，定位具体异常维度。
              </li>
              <li>
                原图缺失、旧 URL 或外链问题前往 <strong>数据修复</strong>（先预览再执行）。
              </li>
              <li>
                缩略图缺失或失败统一在 <strong>变体管理</strong> 按资源类型预览并重建。
              </li>
              <li>
                确认业务数据健康后，再前往 <strong>清理与回收</strong>{' '}
                按风险从低到高清理无用记录、孤儿文件与退役媒体。
              </li>
            </ol>
          </div>

          <dl className="grid gap-3 md:grid-cols-2">
            <div className="rounded border border-border p-3">
              <dt className="font-semibold text-text-primary">规范图片（ImageMap）</dt>
              <dd className="mt-1 text-text-muted">
                按文件内容 MD5 唯一去重后的物理图片记录，可同时维护本地、S3
                与外部图床地址，并被多个业务页面共享。
              </dd>
            </div>
            <div className="rounded border border-border p-3">
              <dt className="font-semibold text-text-primary">上传资源（MediaAsset）</dt>
              <dd className="mt-1 text-text-muted">
                用户上传后产生的逻辑使用权记录，通常绑定到某条规范图片，不代表磁盘上又复制了一份额外文件。
              </dd>
            </div>
            <div className="rounded border border-border p-3">
              <dt className="font-semibold text-text-primary">图片变体与封面缩略图</dt>
              <dd className="mt-1 text-text-muted">
                后台异步生成的 WebP 预览图（规范图片 1080h、歌曲与专辑封面
                320px）。重建时采用安全覆盖，不会修改原图。
              </dd>
            </div>
            <div className="rounded border border-border p-3">
              <dt className="font-semibold text-text-primary">孤儿文件与退役回收</dt>
              <dd className="mt-1 text-text-muted">
                数据库软清理后的图片会进入退役宽限期等待自动回收；磁盘孤儿文件删除仅对超级管理员开放，并做实时引用与
                SHA-256 二次校验。
              </dd>
            </div>
          </dl>
        </div>
      </DialogContent>
    </Dialog>
  )
}
