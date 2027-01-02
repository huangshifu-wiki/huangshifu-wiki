import { useState } from 'react'
import { apiGet, apiPost, apiPut } from '../../lib/apiClient'
import { getErrorMessage } from '../../lib/errorHandler'
import { useDialog } from '../../components/Dialog'
import { useToast } from '../../components/Toast'
import { Select, Input, Button, Checkbox } from '@/src/components/ui'
import { SectionHeading } from '../../components/admin/AdminSection'
import type { LinkMapping, ReplaceResult } from '../../lib/markdownLinkReplacer'

type WikiStorage = 'local' | 's3' | 'external'

interface LinkPreview {
  slug: string
  title: string
  preview: ReplaceResult
}

interface ScanResult {
  totalPages: number
  localLinkCount: number
  externalLinkCount: number
  s3LinkCount: number
  unknownLinkCount: number
  details: Array<{
    slug: string
    title: string
    distribution: {
      localLinks: string[]
      externalLinks: string[]
      s3Links: string[]
      unknownLinks: string[]
    }
  }>
}

interface UpdateResult {
  totalPages: number
  successCount: number
  failCount: number
  skipCount: number
  executionTime: number
  results: Array<{
    slug: string
    title: string
    success: boolean
    error?: string
    replaceResult?: {
      replaced: boolean
      replaceCount: number
      replacements: Array<{ oldUrl: string; newUrl: string; type: string }>
    }
  }>
}

export default function AdminMarkdownLinks() {
  const dialog = useDialog()
  const { show } = useToast()
  const [scanResult, setScanResult] = useState<ScanResult | null>(null)
  const [scanning, setScanning] = useState(false)

  const [mappings, setMappings] = useState<LinkMapping[]>([
    { oldUrl: '', newUrl: '', useRegex: false },
  ])
  const [previewResult, setPreviewResult] = useState<LinkPreview[] | null>(null)
  const [previewing, setPreviewing] = useState(false)

  const [updateOutcome, setUpdateOutcome] = useState<{
    result: UpdateResult
    dryRun: boolean
  } | null>(null)
  const updateResult = updateOutcome?.result
  const [updating, setUpdating] = useState(false)
  const [dryRun, setDryRun] = useState(true)

  const [fromStorage, setFromStorage] = useState<WikiStorage>('local')
  const [toStorage, setToStorage] = useState<WikiStorage>('s3')
  const [storageConfig, setStorageConfig] = useState({
    localBaseUrl: '/uploads/',
    s3BaseUrl: '',
    externalBaseUrl: '',
  })

  const handleScan = async () => {
    setScanning(true)
    try {
      const result = await apiGet<ScanResult>('/api/admin/wiki-links/scan')
      setScanResult(result)
      show('扫描完成', { variant: 'success' })
    } catch (error) {
      show(getErrorMessage(error, '扫描失败'), { variant: 'error' })
    } finally {
      setScanning(false)
    }
  }

  const handlePreview = async () => {
    const valid = mappings.filter((m) => m.oldUrl && m.newUrl)
    if (valid.length === 0) {
      show('请至少填写一个链接映射', { variant: 'error' })
      return
    }
    setPreviewing(true)
    try {
      const result = await apiPut<LinkPreview[]>('/api/admin/wiki-links/preview', {
        mappings: valid,
      })
      setPreviewResult(result)
      show('预览完成', { variant: 'success' })
    } catch (error) {
      show(getErrorMessage(error, '预览失败'), { variant: 'error' })
    } finally {
      setPreviewing(false)
    }
  }

  const handleUpdate = async () => {
    const valid = mappings.filter((m) => m.oldUrl && m.newUrl)
    if (valid.length === 0) {
      show('请至少填写一个链接映射', { variant: 'error' })
      return
    }
    if (!dryRun) {
      const confirmed = await dialog.confirm({
        title: '执行实际更新',
        message: '确定要执行实际更新吗？此操作将修改 Wiki 页面内容。',
        confirmText: '更新',
        variant: 'warning',
      })
      if (!confirmed) return
    }
    setUpdating(true)
    try {
      const result = await apiPost<UpdateResult>('/api/admin/wiki-links/update', {
        mappings: valid,
        dryRun,
      })
      setUpdateOutcome({ result, dryRun })
      show(dryRun ? '预览更新完成' : '更新完成', { variant: 'success' })
    } catch (error) {
      show(getErrorMessage(error, '更新失败'), { variant: 'error' })
    } finally {
      setUpdating(false)
    }
  }

  const handleSwitchStorage = async () => {
    if (fromStorage === toStorage) {
      show('源存储和目标存储不能相同', { variant: 'error' })
      return
    }
    if (!dryRun) {
      const confirmed = await dialog.confirm({
        title: '切换存储策略',
        message: '确定要执行存储策略切换吗？此操作将修改 Wiki 页面内容。',
        confirmText: '切换',
        variant: 'warning',
      })
      if (!confirmed) return
    }
    setUpdating(true)
    try {
      const result = await apiPost<UpdateResult>('/api/admin/wiki-links/switch-storage', {
        fromStorage,
        toStorage,
        config: storageConfig,
        dryRun,
      })
      setUpdateOutcome({ result, dryRun })
      show(dryRun ? '预览切换完成' : '切换完成', { variant: 'success' })
    } catch (error) {
      show(getErrorMessage(error, '切换失败'), { variant: 'error' })
    } finally {
      setUpdating(false)
    }
  }

  const handleSyncWithImageMap = async () => {
    if (!dryRun) {
      const confirmed = await dialog.confirm({
        title: '同步 ImageMap',
        message: '确定要将已登记的链接更新到所选目标存储吗？此操作将修改 Wiki 页面内容。',
        confirmText: '同步',
        variant: 'warning',
      })
      if (!confirmed) return
    }
    setUpdating(true)
    try {
      const { message, result } = await apiPost<{ message: string; result: UpdateResult | null }>(
        '/api/admin/wiki-links/sync-with-imagemap',
        { targetStorage: toStorage, dryRun }
      )
      setUpdateOutcome(result ? { result, dryRun } : null)
      show(message, { variant: 'success' })
    } catch (error) {
      show(getErrorMessage(error, '同步失败'), { variant: 'error' })
    } finally {
      setUpdating(false)
    }
  }

  const addMapping = () => setMappings([...mappings, { oldUrl: '', newUrl: '', useRegex: false }])
  const removeMapping = (index: number) => setMappings(mappings.filter((_, i) => i !== index))
  const updateMapping = (index: number, field: keyof LinkMapping, value: string | boolean) => {
    const next = [...mappings]
    next[index] = { ...next[index], [field]: value }
    setMappings(next)
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold text-text-primary tracking-[0.12em]">
          Markdown 链接批量更新
        </h2>
        <p className="text-sm text-text-muted mt-1">
          扫描和批量更新 Wiki 页面中的资源链接，支持存储策略切换。
        </p>
      </div>

      {/* 链接分布扫描 */}
      <div className="space-y-4">
        <SectionHeading title="链接分布扫描" />
        <Button variant="primary" type="button" onClick={handleScan} disabled={scanning}>
          {scanning ? '扫描中...' : '开始扫描'}
        </Button>
        {scanResult && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <div className="text-2xl font-bold text-text-primary">{scanResult.totalPages}</div>
              <div className="text-xs text-text-muted">Wiki 页面</div>
            </div>
            <div>
              <div className="text-2xl font-bold text-brand-gold">{scanResult.localLinkCount}</div>
              <div className="text-xs text-text-muted">本地链接</div>
            </div>
            <div>
              <div className="text-2xl font-bold text-brand-gold">{scanResult.s3LinkCount}</div>
              <div className="text-xs text-text-muted">S3 链接</div>
            </div>
            <div>
              <div className="text-2xl font-bold text-brand-gold">
                {scanResult.externalLinkCount}
              </div>
              <div className="text-xs text-text-muted">外部链接</div>
            </div>
          </div>
        )}
      </div>

      {/* 存储策略切换 */}
      <div className="space-y-4">
        <SectionHeading title="存储策略切换" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label
              className="block text-sm font-medium text-text-secondary mb-1"
              htmlFor="wiki-link-source"
            >
              源存储
            </label>
            <Select
              id="wiki-link-source"
              value={fromStorage}
              onChange={(e) => setFromStorage(e.target.value as WikiStorage)}
              className="border-border"
            >
              <option value="local">本地存储</option>
              <option value="s3">S3 存储</option>
              <option value="external">外部图床</option>
            </Select>
          </div>
          <div>
            <label
              className="block text-sm font-medium text-text-secondary mb-1"
              htmlFor="wiki-link-target"
            >
              目标存储
            </label>
            <Select
              id="wiki-link-target"
              value={toStorage}
              onChange={(e) => setToStorage(e.target.value as WikiStorage)}
              className="border-border"
            >
              <option value="local">本地存储</option>
              <option value="s3">S3 存储</option>
              <option value="external">外部图床</option>
            </Select>
          </div>
          <div className="flex items-end">
            <Checkbox
              checked={dryRun}
              onCheckedChange={(checked) => setDryRun(checked === true)}
              label={<span className="text-text-secondary">预览模式（不实际修改）</span>}
            />
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-medium text-text-secondary mb-1">
              本地基础 URL
            </label>
            <Input
              type="text"
              value={storageConfig.localBaseUrl}
              onChange={(e) => setStorageConfig({ ...storageConfig, localBaseUrl: e.target.value })}
              className="border-border"
              placeholder="/uploads/"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-text-secondary mb-1">
              S3 基础 URL
            </label>
            <Input
              type="text"
              value={storageConfig.s3BaseUrl}
              onChange={(e) => setStorageConfig({ ...storageConfig, s3BaseUrl: e.target.value })}
              className="border-border"
              placeholder="留空时识别系统配置的 S3/CDN"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-text-secondary mb-1">
              外部图床基础 URL
            </label>
            <Input
              type="text"
              value={storageConfig.externalBaseUrl}
              onChange={(e) =>
                setStorageConfig({ ...storageConfig, externalBaseUrl: e.target.value })
              }
              className="border-border"
              placeholder="https://external.com/"
            />
          </div>
        </div>
        <div className="flex gap-2">
          <Button
            variant="primary"
            type="button"
            onClick={handleSwitchStorage}
            disabled={updating || fromStorage === toStorage}
          >
            {updating ? '处理中...' : dryRun ? '预览切换' : '执行切换'}
          </Button>
          <Button
            variant="secondary"
            type="button"
            onClick={handleSyncWithImageMap}
            disabled={updating}
          >
            {dryRun ? '预览 ImageMap 同步' : '同步 ImageMap'}
          </Button>
        </div>
        <p className="text-sm text-text-muted">
          切换仅更新所选源存储的链接。同步不限制来源，只更新目标存储中已有登记地址的资源。
          这两项操作均不上传文件。
        </p>
      </div>

      {/* 自定义链接映射 */}
      <div className="space-y-4">
        <SectionHeading title="自定义链接映射" />
        {mappings.map((mapping, index) => (
          <div key={index} className="flex gap-2 mb-2 items-start">
            <Input
              type="text"
              value={mapping.oldUrl}
              onChange={(e) => updateMapping(index, 'oldUrl', e.target.value)}
              className="flex-1 border-border"
              placeholder="原始链接"
            />
            <Input
              type="text"
              value={mapping.newUrl}
              onChange={(e) => updateMapping(index, 'newUrl', e.target.value)}
              className="flex-1 border-border"
              placeholder="新链接"
            />
            <div className="px-3 py-2">
              <Checkbox
                checked={mapping.useRegex}
                onCheckedChange={(checked) => updateMapping(index, 'useRegex', checked === true)}
                label={<span className="text-text-secondary">正则</span>}
              />
            </div>
            <Button
              variant="danger"
              onClick={() => removeMapping(index)}
              disabled={mappings.length === 1}
            >
              删除
            </Button>
          </div>
        ))}
        <Button variant="primary" type="button" onClick={addMapping}>
          + 添加映射
        </Button>
        <div className="flex gap-2">
          <Button variant="secondary" type="button" onClick={handlePreview} disabled={previewing}>
            {previewing ? '预览中...' : '预览效果'}
          </Button>
          <Button variant="primary" type="button" onClick={handleUpdate} disabled={updating}>
            {updating ? '更新中...' : dryRun ? '预览更新' : '执行更新'}
          </Button>
        </div>
      </div>

      {/* 预览结果 */}
      {previewResult && previewResult.length > 0 && (
        <div className="space-y-4">
          <SectionHeading title="预览结果" />
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {previewResult.map((item) => (
              <div key={item.slug} className="border-b border-border pb-2 last:border-0">
                <div className="font-medium text-sm text-text-primary">{item.title}</div>
                <div className="text-xs text-text-muted">{item.slug}</div>
                {item.preview.replaced ? (
                  <div className="mt-2 text-sm">
                    <span className="theme-text-success text-xs">
                      将替换 {item.preview.replaceCount} 处
                    </span>
                    <ul className="mt-1 space-y-1">
                      {item.preview.replacements.map((r, i) => (
                        <li key={i} className="text-xs text-text-secondary">
                          {r.type}: {r.oldUrl} → {r.newUrl}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <div className="mt-2 text-xs text-text-muted">无变化</div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 更新结果 */}
      {updateResult && updateOutcome && (
        <div className="space-y-4">
          <SectionHeading title={updateOutcome.dryRun ? '预览更新结果' : '更新结果'} />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <div className="text-2xl font-bold text-text-primary">{updateResult.totalPages}</div>
              <div className="text-xs text-text-muted">处理页面</div>
            </div>
            <div>
              <div className="text-2xl font-bold theme-text-success">
                {updateResult.successCount}
              </div>
              <div className="text-xs text-text-muted">成功</div>
            </div>
            <div>
              <div className="text-2xl font-bold text-brand-gold">{updateResult.skipCount}</div>
              <div className="text-xs text-text-muted">跳过</div>
            </div>
            <div>
              <div className="text-2xl font-bold theme-text-error">{updateResult.failCount}</div>
              <div className="text-xs text-text-muted">失败</div>
            </div>
          </div>
          <div className="text-sm text-text-muted">执行时间: {updateResult.executionTime}ms</div>
          {updateResult.results.map(({ slug, title, replaceResult }) =>
            replaceResult?.replaced ? (
              <details key={slug} className="text-sm text-text-secondary">
                <summary className="cursor-pointer">
                  {title}：{replaceResult.replaceCount} 处
                </summary>
                <ul className="mt-1 space-y-1 break-all">
                  {replaceResult.replacements.map(({ oldUrl, newUrl }, index) => (
                    <li key={index}>
                      {oldUrl} → {newUrl}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null
          )}
          {updateResult.results.some((r) => !r.success) && (
            <div>
              <h4 className="font-medium theme-text-error text-sm mb-2">失败详情</h4>
              <div className="space-y-1 max-h-48 overflow-y-auto">
                {updateResult.results
                  .filter((r) => !r.success)
                  .map((r) => (
                    <div key={r.slug} className="text-sm theme-text-error">
                      {r.title} ({r.slug}): {r.error}
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
