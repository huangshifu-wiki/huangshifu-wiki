// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeAppApi, createAppApi, readBody, renderAppAt } from '../setup/localApp'
import type { LocalApi } from '../setup/localApi'

let api: LocalApi

const mockOverview = {
  generatedAt: '2026-12-06T07:00:00.000Z',
  images: {
    total: 187,
    local: 185,
    s3: 2,
    external: 0,
    missingBlurhash: 5,
    missingThumbnail: 0,
    pendingS3Migration: 185,
  },
  cloudSync: {
    queueLength: 0,
    processingCount: 0,
    completedToday: 0,
    failedToday: 0,
    averageProcessingTime: 0,
    lskyProAvailable: false,
    s3Enabled: false,
    pendingS3Migration: 185,
  },
  variants: {
    queueLength: 0,
    processingCount: 0,
    completedToday: 10,
    failedToday: 0,
    averageProcessingTime: 120,
    timeoutCount: 0,
    byType: {
      imageMap: { total: 187, completed: 187, failed: 0, pending: 0, missingFile: 0 },
      songCover: { total: 183, completed: 183, failed: 0, pending: 0, missingFile: 0 },
      albumCover: { total: 12, completed: 12, failed: 0, pending: 0, missingFile: 0 },
    },
    orphanVariantDirectories: 2,
    orphanVariantFiles: 2,
    orphanMusicCoverThumbnails: 0,
  },
  integrity: {
    total: 1,
    repairableByMd5: 1,
    recoverableFromRemote: 0,
    unrecoverable: 0,
    withResidualThumbnail: 1,
  },
  relations: {
    unboundMediaAssets: 0,
    legacyUrlOnlyRecords: 2,
    remoteCandidates: 1,
    remoteByType: { gallery: 1, song: 0, album: 0, other: 0 },
  },
  cleanup: {
    unusedMediaAssets: 0,
    unusedImageMaps: 1,
    cleanupCandidates: 1,
    blockedRecords: 0,
    activeUploadSessions: 0,
    sharedImageMaps: 3,
    orphanOriginalFiles: 0,
    orphanOriginalBytes: 0,
    orphanVariantDirectories: 2,
    orphanVariantFiles: 2,
    orphanVariantBytes: 58000,
    orphanMusicCoverThumbnails: 0,
    orphanMusicCoverThumbnailBytes: 0,
    totalOrphanFiles: 2,
    totalOrphanBytes: 58000,
    expiredUploadSessions: 0,
    retiredMediaTotal: 0,
    retiredMediaReady: 0,
    retiredMediaInGrace: 0,
    externalObjectsPendingManualCleanup: 0,
    s3ObjectsPendingManualCleanup: 0,
  },
  disk: {
    status: 'healthy',
    totalSpaceGB: 500,
    freeSpaceGB: 320,
    usedSpaceGB: 180,
    usagePercent: 36,
    uploadsDir: { fileCount: 300, totalSizeMB: 260 },
    variantsDir: { fileCount: 188, totalSizeMB: 20 },
  },
}

beforeEach(async () => {
  api = await createAppApi()
  api.json('/api/admin/media/overview', { success: true, data: mockOverview })
})

afterEach(async () => closeAppApi(api))

describe('Admin Media Management Suite', () => {
  it('媒体总览自动加载体检快照并展示分诊卡片与磁盘监控入口', async () => {
    renderAppAt('/admin/media')

    expect(
      await screen.findByText('检测到需要关注的媒体健康问题', {}, { timeout: 5000 })
    ).toBeVisible()
    expect(screen.getByText('1 条可自动自愈')).toBeVisible()
    expect(screen.getByRole('link', { name: /前往原图诊断与自愈/ })).toHaveAttribute(
      'href',
      '/admin/media/repair'
    )
    expect(screen.getByRole('link', { name: /前往磁盘监控与阈值配置/ })).toHaveAttribute(
      'href',
      '/admin/disk-monitor'
    )
    // 侧边栏存在独立的「媒体管理」分组
    expect(screen.getByRole('button', { name: '媒体管理' })).toBeVisible()
  })

  it('图片资源库支持查看单图业务引用溯源弹窗', async () => {
    api.json('/api/image-maps', {
      items: [
        {
          id: 'img-poster-1',
          md5: '4835bfe9f198af6dff3483bb569af149',
          localUrl: '/uploads/ba62e7b0.webp',
          thumbnailUrl: '/uploads/variants/img-poster-1/1080h.webp',
          storageType: 'local',
          variantStatus: 'completed',
          blurhash: null,
          localFileMissing: false,
          thumbnailFileMissing: false,
          createdAt: '2026-07-05T11:54:46.222Z',
        },
      ],
      total: 1,
    })
    api.json('/api/image-maps/stats', {
      total: 1,
      stats: { local: 1, s3: 0, external: 0 },
      missingBlurhash: 1,
      missingThumbnail: 0,
      pendingS3Migration: 1,
    })
    api.json('/api/config/image-preference', { strategy: 'local', fallback: true })
    api.json('/api/admin/media/cloud-sync/stats', { success: true, data: mockOverview.cloudSync })
    api.json('/api/image-maps/img-poster-1/references', {
      success: true,
      data: {
        imageMapId: 'img-poster-1',
        md5: '4835bfe9f198af6dff3483bb569af149',
        localUrl: '/uploads/ba62e7b0.webp',
        s3Url: null,
        externalUrl: null,
        thumbnailUrl: '/uploads/variants/img-poster-1/1080h.webp',
        mediaAssets: [],
        references: [
          {
            source: 'EventPoster',
            id: 'poster-1',
            field: 'assetId',
            value: 'asset-1',
            sourceLabel: '活动海报',
            entityTitle: '锦风绣韵·夏歌行国风音乐会',
            displayLabel: '活动海报 · 锦风绣韵·夏歌行国风音乐会（第 4 张）',
            linkPath: '/events/2',
          },
        ],
      },
    })

    renderAppAt('/admin/media/library')

    expect(await screen.findByText('img-poster-1', {}, { timeout: 5000 })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '查看引用' }))

    expect(
      await screen.findByRole('link', { name: /活动海报 · 锦风绣韵·夏歌行国风音乐会（第 4 张）/ })
    ).toHaveAttribute('href', '/events/2')
  })

  it('数据修复页展示缺失原图同 MD5 候选并支持关系整理独立预览', async () => {
    const repairRequests: Array<Record<string, unknown>> = []
    api.json('/api/admin/media/missing-originals', {
      success: true,
      data: {
        generatedAt: '2026-12-06T07:00:00.000Z',
        summary: mockOverview.integrity,
        relationCounts: mockOverview.relations,
        items: [
          {
            recordType: 'imageMap',
            id: '1783252486210_pctnd10mo',
            md5: '4835bfe9f198af6dff3483bb569af149',
            expectedLocalUrl: '/uploads/ba38fb1c.webp',
            expectedStorageKey: 'ba38fb1c.webp',
            repairStrategy: 'md5_relink',
            matchedLocalCandidate: {
              storageKey: 'ba62e7b0.webp',
              publicUrl: '/uploads/ba62e7b0.webp',
              sizeBytes: 121698,
              fromReference: true,
            },
            residualThumbnail: {
              url: '/uploads/variants/1783252486210_pctnd10mo/1080h.webp',
              sizeBytes: 145000,
            },
            references: [
              {
                source: 'EventPoster',
                id: 'poster-1',
                field: 'assetId',
                value: 'asset-1',
                sourceLabel: '活动海报',
                entityTitle: '锦风绣韵·夏歌行国风音乐会',
                displayLabel: '活动海报 · 锦风绣韵·夏歌行国风音乐会（第 4 张）',
                linkPath: '/events/2',
              },
            ],
            canSoftCleanup: false,
          },
        ],
      },
    })
    api.handlers.set('/api/admin/media/repair/reconcile', async (req, res) => {
      const body = await readBody(req)
      repairRequests.push(body)
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({
          success: true,
          data: {
            operation: 'reconcile',
            mode: 'dry-run',
            type: 'all',
            scanned: 3,
            processed: 2,
            skipped: 1,
            failed: 0,
            nextCursor: null,
            hasMore: false,
            details: [],
          },
        })
      )
    })

    renderAppAt('/admin/media/repair')

    expect(
      await screen.findByText(
        '活动海报 · 锦风绣韵·夏歌行国风音乐会（第 4 张）',
        {},
        { timeout: 5000 }
      )
    ).toBeVisible()
    expect(screen.getByText('/uploads/ba62e7b0.webp')).toBeVisible()
    expect(screen.getByRole('button', { name: '一键重连原图' })).toBeVisible()

    // 关系工作台点击“仅预览本批”不会弹窗确认，直接发送 mode=dry-run
    fireEvent.click(screen.getByRole('button', { name: '仅预览本批' }))
    expect(await screen.findByText('预览结果（未修改数据）')).toBeVisible()
    expect(repairRequests).toHaveLength(1)
    expect(repairRequests[0]).toMatchObject({ mode: 'dry-run', batchSize: 100, type: 'all' })
  })

  it('清理与回收页支持按孤儿变体范围预览并逐条勾选删除子集', async () => {
    // 切换为超级管理员身份以允许删除孤儿文件
    api.json('/api/auth/me', {
      user: {
        uid: 'super-1',
        displayName: '超管',
        email: 'super@example.com',
        role: 'super_admin',
        status: 'active',
        emailVerified: true,
      },
    })
    const deleteBodies: Array<Record<string, unknown>> = []
    api.handlers.set('/api/admin/media/cleanup/orphans/preview', async (_req, res) => {
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({
          success: true,
          data: {
            operation: 'orphans/preview',
            mode: 'dry-run',
            type: 'all',
            scanned: 2,
            processed: 2,
            skipped: 0,
            failed: 0,
            nextCursor: null,
            hasMore: false,
            details: [],
            previewToken: 'token-abc',
            storageKeys: ['variants/dir-1/1080h.webp', 'variants/dir-2/1080h.webp'],
            entries: [
              {
                storageKey: 'variants/dir-1/1080h.webp',
                kind: 'variant',
                previewUrl: '/uploads/variants/dir-1/1080h.webp',
                sizeBytes: 20480,
                mtimeMs: Date.now() - 7200_000,
                sha256: 'a'.repeat(64),
              },
              {
                storageKey: 'variants/dir-2/1080h.webp',
                kind: 'variant',
                previewUrl: '/uploads/variants/dir-2/1080h.webp',
                sizeBytes: 30720,
                mtimeMs: Date.now() - 7200_000,
                sha256: 'b'.repeat(64),
              },
            ],
            totalBytes: 51200,
            scope: 'variants',
          },
        })
      )
    })
    api.handlers.set('/api/admin/media/cleanup/orphans/delete', async (req, res) => {
      const body = await readBody(req)
      deleteBodies.push(body)
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({
          success: true,
          data: {
            operation: 'orphans/delete',
            mode: 'apply',
            type: 'all',
            scanned: 2,
            processed: 1,
            skipped: 0,
            failed: 0,
            nextCursor: null,
            hasMore: false,
            details: [{ id: 'variants/dir-1/1080h.webp', status: 'processed' }],
            deletedBytes: 20480,
            deletedKeys: ['variants/dir-1/1080h.webp'],
          },
        })
      )
    })

    renderAppAt('/admin/media/cleanup?tab=orphans&scope=variants')

    const previewBtn = await screen.findByRole('button', { name: '开始预览' }, { timeout: 5000 })
    fireEvent.click(previewBtn)

    expect(await screen.findByText('variants/dir-1/1080h.webp')).toBeVisible()

    // 取消勾选第 2 个，只删第 1 个
    fireEvent.click(
      screen.getByRole('checkbox', { name: '选择孤儿文件 variants/dir-2/1080h.webp' })
    )
    fireEvent.click(screen.getByRole('button', { name: /删除已选文件（1/ }))

    const confirmDialog = await screen.findByRole('alertdialog', { name: '确认物理删除孤儿文件' })
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '确认删除文件' }))

    await waitFor(() => expect(screen.getByText('孤儿文件删除结果')).toBeVisible())
    expect(deleteBodies).toEqual([
      {
        previewToken: 'token-abc',
        storageKeys: ['variants/dir-1/1080h.webp'],
      },
    ])
  })
})
