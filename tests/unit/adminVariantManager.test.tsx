// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeAppApi, createAppApi, readBody, renderAppAt } from '../setup/localApp'
import type { LocalApi } from '../setup/localApi'

let api: LocalApi

const defaultVariantStats = {
  queueLength: 0,
  processingCount: 0,
  completedToday: 12,
  failedToday: 0,
  averageProcessingTime: 185,
  timeoutCount: 0,
  byType: {
    imageMap: { total: 186, completed: 186, failed: 0, pending: 0, missingFile: 3 },
    songCover: { total: 40, completed: 40, failed: 0, pending: 0, missingFile: 0 },
    albumCover: { total: 12, completed: 11, failed: 1, pending: 0, missingFile: 0 },
  },
}

const defaultCleanupStats = {
  totalImages: 186,
  completedVariants: 186,
  failedVariants: 0,
  pendingOrProcessing: 0,
  missingVariantFiles: 3,
  estimatedOrphanedDirectories: 2,
}

beforeEach(async () => {
  api = await createAppApi()
  api.json('/api/admin/variants/stats', { success: true, data: defaultVariantStats })
  api.json('/api/admin/cleanup/stats', { success: true, data: defaultCleanupStats })
})

afterEach(async () => closeAppApi(api))

describe('AdminVariantManager', () => {
  it('展示本地文件缺失告警与各类型健康统计，支持无副作用预览影响范围', async () => {
    const receivedBodies: Array<Record<string, unknown>> = []
    api.handlers.set('/api/admin/rebuild-all-variants', async (req, res) => {
      const body = await readBody(req)
      receivedBodies.push(body)
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({
          success: true,
          jobId: 'dry-run-1',
          status: 'completed',
          summary: {
            totalScanned: 3,
            queuedForRebuild: 3,
            skipped: 0,
            errors: 0,
            breakdown: { dbMissing: 0, missingFile: 3, failed: 0, forceOverwrite: 0 },
          },
        })
      )
    })

    renderAppAt('/admin/variant-manager')

    // 应展示本地文件缺失的告警与卡片标识
    expect(await screen.findByText('检测到需要关注的变体异常', {}, { timeout: 5000 })).toBeVisible()
    expect(screen.getByText('缺失 3 个文件')).toBeVisible()
    expect(screen.getByText('1 条失败')).toBeVisible()

    // 点击预览影响范围：不弹确认框、发送 dryRun=true 且 force=false
    fireEvent.click(screen.getByRole('button', { name: '预览影响范围' }))

    expect(await screen.findByText('预览结果（未入队）')).toBeVisible()
    expect(receivedBodies).toHaveLength(1)
    expect(receivedBodies[0]).toEqual({
      type: 'imageMap',
      scope: 'missing',
      batchSize: 100,
      dryRun: true,
      force: false,
    })
  })

  it('选择强制全部重建并确认执行时必须附带 force=true 与所选目标类型', async () => {
    const receivedBodies: Array<Record<string, unknown>> = []
    api.handlers.set('/api/admin/rebuild-all-variants', async (req, res) => {
      const body = await readBody(req)
      receivedBodies.push(body)
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({
          success: true,
          jobId: 'rebuild-1',
          status: 'queued',
          estimatedTimeSeconds: 20,
          summary: {
            totalScanned: 52,
            queuedForRebuild: 52,
            skipped: 0,
            errors: 0,
            breakdown: { dbMissing: 0, missingFile: 0, failed: 0, forceOverwrite: 52 },
          },
        })
      )
    })

    renderAppAt('/admin/variant-manager')

    await screen.findByText('批量重建工作台', {}, { timeout: 5000 })

    // 切换目标类型为全部资源，策略为强制全部重建
    fireEvent.click(screen.getByRole('button', { name: '全部资源' }))
    fireEvent.click(screen.getByRole('button', { name: '强制全部重建' }))

    fireEvent.click(screen.getByRole('button', { name: '执行强制全部重建' }))

    const confirmDialog = await screen.findByRole('alertdialog', { name: '确认强制全部重建' })
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '确认强制重建' }))

    await waitFor(() => expect(screen.getByText('重建任务已提交')).toBeVisible())
    expect(receivedBodies).toHaveLength(1)
    expect(receivedBodies[0]).toEqual({
      type: 'all',
      scope: 'all',
      batchSize: 100,
      dryRun: false,
      force: true,
    })
  })
})
