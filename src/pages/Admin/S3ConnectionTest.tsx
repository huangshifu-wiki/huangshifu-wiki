import { useState } from 'react'
import { Button } from '@/src/components/ui'
import { apiPost } from '../../lib/apiClient'
import { getErrorMessage } from '../../lib/errorHandler'
import type { S3ConnectionConfig, S3ConnectionResult } from '../../server/s3/s3Service'

const STEP_LABELS = {
  headBucket: '访问存储桶',
  putObject: '写入测试对象',
  headObject: '读取对象元数据',
  publicRead: '验证公网可读',
  deleteObject: '删除测试对象',
} satisfies Record<keyof S3ConnectionResult['steps'], string>

const STEP_STATUS = {
  passed: { label: '通过', className: 'theme-text-success' },
  failed: { label: '失败', className: 'theme-text-error' },
  skipped: { label: '跳过', className: 'text-text-secondary' },
}

export function S3ConnectionTest({
  config,
  credentialsDirty,
  disabled,
}: {
  config: S3ConnectionConfig
  credentialsDirty: boolean
  disabled: boolean
}) {
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<S3ConnectionResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  const runTest = async () => {
    setTesting(true)
    setResult(null)
    setError(null)
    try {
      const response = await apiPost<{ success: true; data: S3ConnectionResult }>(
        '/api/admin/s3/test',
        config
      )
      setResult(response.data)
    } catch (err) {
      setError(getErrorMessage(err, 'S3 连接测试失败'))
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="space-y-3 border-t border-border pt-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button
          variant="secondary"
          disabled={disabled || credentialsDirty}
          loading={testing}
          onClick={runTest}
        >
          测试 S3 连接
        </Button>
        <p className="text-xs text-text-secondary">
          {credentialsDirty
            ? '请先保存服务凭证，再发起测试。'
            : '使用当前表单和已保存的 S3 凭证测试，不保存配置。填了公网访问 URL 时也会检查公网读取。'}
        </p>
      </div>
      <div aria-live="polite">
        {testing && <p className="text-sm text-text-secondary">正在测试 S3 连接…</p>}
        {error && <p className="text-sm theme-text-error">{error}</p>}
        {result && (
          <div className="space-y-2 text-sm">
            <p className={result.success ? 'theme-text-success' : 'theme-text-error'}>
              {result.success ? 'S3 连接测试通过' : 'S3 连接测试未通过'}
            </p>
            <ol aria-label="S3 诊断步骤" className="list-decimal space-y-1 pl-5">
              {Object.entries(STEP_LABELS).map(([step, label]) => {
                const { status, message, statusCode } =
                  result.steps[step as keyof S3ConnectionResult['steps']]
                const state = STEP_STATUS[status]
                return (
                  <li key={step}>
                    {label}：<span className={state.className}>{state.label}</span>
                    {statusCode !== undefined && <span> · HTTP {statusCode}</span>}
                    {message && <span className="text-text-secondary"> · {message}</span>}
                  </li>
                )
              })}
            </ol>
          </div>
        )}
      </div>
    </div>
  )
}
