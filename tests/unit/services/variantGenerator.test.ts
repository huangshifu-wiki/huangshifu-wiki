/**
 * VariantGenerator 单元测试
 *
 * 注意：不 mock 'fs'（vitest 对 node 内置模块的 mock 工厂 hoisting 不可靠），
 * 改用真实临时文件 + sharp mock 真实写出输出文件的方式验证生成流程。
 */

import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import path from 'path'
import os from 'os'
import fs from 'fs'
import sharp from 'sharp'
import { prisma } from '../../../src/server/prisma'
import { runtimeConfigService } from '../../../src/server/services/runtimeConfig.service'

// sharp 行为开关：hangMetadata = true 时 metadata 挂起，直到 releaseHang 被调用（模拟卡死任务）
const sharpState = vi.hoisted(() => ({
  hangMetadata: false,
  releaseHang: null as (() => void) | null,
}))

// Mock prisma 模块
vi.mock('../../../src/server/prisma', () => ({
  prisma: {
    siteConfig: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({}),
    },
    imageMap: {
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    songCover: {
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue({ thumbnailUrl: null }),
      count: vi.fn().mockResolvedValue(0),
    },
    albumCover: {
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue({ thumbnailUrl: null }),
    },
  },
}))

// Mock sharp 模块：toFile 真实写出文件，保证后续真实 fs.stat 可读
vi.mock('sharp', async () => {
  const realFs = await import('fs')
  const realPath = await import('path')

  const mockSharp = {
    clone: vi.fn().mockReturnThis(),
    resize: vi.fn().mockReturnThis(),
    webp: vi.fn().mockReturnThis(),
    toFile: vi.fn(async (outputPath: string) => {
      await realFs.promises.mkdir(realPath.dirname(outputPath), { recursive: true })
      await realFs.promises.writeFile(outputPath, 'fake-image-bytes')
      return { width: 400, height: 300 }
    }),
    metadata: vi.fn().mockImplementation(() => {
      if (sharpState.hangMetadata) {
        // 项目 tsconfig lib 为 ES2022，无 Promise.withResolvers，用 executor 形式存 resolver
        return new Promise<void>((resolve) => {
          sharpState.releaseHang = resolve
        })
      }
      return Promise.resolve({ width: 1920, height: 1080, format: 'jpeg' })
    }),
  }

  const mockSharpModule = vi.fn(() => mockSharp) as ReturnType<typeof vi.fn> &
    Record<string, unknown>
  // sharpSafe 顶层会调用 sharp.cache / sharp.concurrency，mock 需模拟真实模块表面
  mockSharpModule.cache = vi.fn()
  mockSharpModule.concurrency = vi.fn()

  return {
    default: mockSharpModule,
  }
})

const TEST_UPLOADS_DIR = path.join(os.tmpdir(), 'huangshifu-variant-test-uploads')

describe('VariantGenerator - 初始化与配置', () => {
  let VariantGenerator: any

  beforeEach(async () => {
    await runtimeConfigService.init()
    await runtimeConfigService.updateConfig({
      variantMaxConcurrent: 3,
      variantTaskTimeoutMs: 30000,
      variantQueueMaxWaitMs: 300000,
      variantSharpMemoryLimitMb: 512,
      variantMaxRetries: 3,
    })
    process.env.UPLOADS_PATH = TEST_UPLOADS_DIR

    const module = await import('../../../src/server/services/variantGenerator')
    VariantGenerator = module.VariantGenerator

    vi.clearAllMocks()
  })

  it('应该使用默认配置正确初始化', async () => {
    const generator = new VariantGenerator()

    const stats = generator.getQueueStats()
    expect(stats).toBeDefined()
  })

  it('恢复待处理任务时应对三张表查询 pending/processing 记录', async () => {
    new VariantGenerator()

    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(prisma.imageMap.findMany).toHaveBeenCalledWith({
      where: {
        deletedAt: null,
        OR: [
          { variantStatus: { in: ['pending', 'processing'] } },
          { variantStatus: 'completed', thumbnailUrl: null },
        ],
      },
      select: {
        id: true,
        localUrl: true,
        thumbnailUrl: true,
        mediaAssets: {
          where: { status: { in: ['uploaded', 'ready'] } },
          select: { storageKey: true, publicUrl: true },
          orderBy: { id: 'asc' },
        },
      },
      orderBy: { id: 'asc' },
      take: 100,
    })
    expect(prisma.songCover.findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { variantStatus: { in: ['pending', 'processing'] } },
          { variantStatus: 'completed', thumbnailUrl: null },
        ],
      },
      orderBy: { id: 'asc' },
      take: 100,
    })
    expect(prisma.albumCover.findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { variantStatus: { in: ['pending', 'processing'] } },
          { variantStatus: 'completed', thumbnailUrl: null },
        ],
      },
      orderBy: { id: 'asc' },
      take: 100,
    })
  })
})

describe('VariantGenerator - 队列管理', () => {
  let generator: any

  beforeEach(async () => {
    await runtimeConfigService.init()
    await runtimeConfigService.updateConfig({
      variantMaxConcurrent: 2,
      variantTaskTimeoutMs: 1000,
    })
    process.env.UPLOADS_PATH = TEST_UPLOADS_DIR
    const module = await import('../../../src/server/services/variantGenerator')
    const VariantGenerator = module.VariantGenerator
    // autoStart: false —— 不启动真实 interval、不触发 recover，避免悬挂任务泄漏到后续用例
    generator = new VariantGenerator({ autoStart: false })

    vi.clearAllMocks()
  })

  afterEach(() => {
    generator?.stop()
  })

  it('应该能够入队变体生成任务', async () => {
    const task = {
      targetType: 'imageMap' as const,
      targetId: 'test-1',
      localFilePath: '/uploads/original/test.png',
      priority: 'normal' as const,
    }

    await generator.enqueue(task)

    // 源文件不存在 → 任务应被标记 failed（等待确定性的完成信号，不用固定睡眠）
    await vi.waitFor(() => {
      expect(prisma.imageMap.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'test-1' }),
          data: { variantStatus: 'failed' },
        })
      )
    })
  })

  it('高优先级任务应该插入队首', async () => {
    const module = await import('../../../src/server/services/variantGenerator')
    const VariantGenerator = module.VariantGenerator
    const queuedOnlyGenerator = new VariantGenerator({
      autoStart: false,
      processOnEnqueue: false,
    })

    await queuedOnlyGenerator.enqueue({
      targetType: 'imageMap',
      targetId: 'normal-1',
      localFilePath: '/uploads/normal.png',
      priority: 'normal',
    })
    await queuedOnlyGenerator.enqueue({
      targetType: 'imageMap',
      targetId: 'high-1',
      localFilePath: '/uploads/high.png',
      priority: 'high',
    })

    const queue: Array<{ targetId: string }> = (queuedOnlyGenerator as any).queue
    expect(queue.map((task) => task.targetId)).toEqual(['high-1', 'normal-1'])
  })

  it('getMaxConcurrent 应该返回正确的并发数', () => {
    const maxConcurrent = generator.getMaxConcurrent()
    expect(maxConcurrent).toBe(2)
  })

  it('重复 targetType+targetId 已在处理中时不应重复入队', async () => {
    sharpState.hangMetadata = true
    try {
      const task = {
        targetType: 'imageMap' as const,
        targetId: 'duplicate-1',
        localFilePath: path.join(TEST_UPLOADS_DIR, 'original/duplicate.png'),
        priority: 'normal' as const,
      }

      await Promise.all([generator.enqueue(task), generator.enqueue(task)])

      expect(generator.getQueueStats()).toMatchObject({
        queueLength: 0,
        processingCount: 1,
      })
      expect(generator.getProcessingIds().has('imageMap:duplicate-1')).toBe(true)
    } finally {
      // 释放挂起的 metadata 让任务正常收尾，避免超时重试定时器泄漏到后续用例
      sharpState.releaseHang?.()
      sharpState.hangMetadata = false
      sharpState.releaseHang = null
      await vi.waitFor(() => {
        expect(generator.getProcessingIds().size).toBe(0)
      })
      generator.stop()
    }
  })

  it('同一目标重复入队（仍在队列中）时应自动跳过', async () => {
    const module = await import('../../../src/server/services/variantGenerator')
    const VariantGenerator = module.VariantGenerator
    const queuedOnlyGenerator = new VariantGenerator({
      autoStart: false,
      processOnEnqueue: false,
    })

    const task = {
      targetType: 'songCover' as const,
      targetId: 'queued-only-1',
      localFilePath: path.join(TEST_UPLOADS_DIR, 'music-covers/songs/queued-only.png'),
      priority: 'normal' as const,
    }

    await queuedOnlyGenerator.enqueue(task)
    await queuedOnlyGenerator.enqueue(task)

    expect(queuedOnlyGenerator.getQueueStats()).toMatchObject({
      queueLength: 1,
      processingCount: 0,
    })
  })
  it('upgrades an existing queued task when maintenance claims its row', async () => {
    const module = await import('../../../src/server/services/variantGenerator')
    const VariantGenerator = module.VariantGenerator
    const queuedOnlyGenerator = new VariantGenerator({ autoStart: false, processOnEnqueue: false })
    try {
      const task = {
        targetType: 'imageMap' as const,
        targetId: 'upgrade-claim',
        localFilePath: '/tmp/upgrade-claim.jpg',
        priority: 'low' as const,
      }
      expect(await queuedOnlyGenerator.enqueue(task)).toBe(true)
      expect(await queuedOnlyGenerator.enqueueClaimed(task)).toBe(false)
      const queue = (
        queuedOnlyGenerator as unknown as {
          queue: Array<{ databaseClaimed?: boolean }>
        }
      ).queue
      expect(queue).toHaveLength(1)
      expect(queue[0].databaseClaimed).toBe(true)
    } finally {
      queuedOnlyGenerator.stop()
    }
  })

  it('禁用入队即处理时只应保留队列任务', async () => {
    const module = await import('../../../src/server/services/variantGenerator')
    const VariantGenerator = module.VariantGenerator
    const queuedOnlyGenerator = new VariantGenerator({
      autoStart: false,
      processOnEnqueue: false,
    })

    await queuedOnlyGenerator.enqueue({
      targetType: 'imageMap',
      targetId: 'queued-only-1',
      localFilePath: path.join(TEST_UPLOADS_DIR, 'original/queued-only.png'),
      priority: 'normal',
    })

    expect(queuedOnlyGenerator.getQueueStats()).toMatchObject({
      queueLength: 1,
      processingCount: 0,
    })
    expect(sharp).not.toHaveBeenCalled()
    expect(prisma.imageMap.updateMany).not.toHaveBeenCalled()
  })
  it('clears processing when a claimed task exceeds queue wait', async () => {
    const module = await import('../../../src/server/services/variantGenerator')
    const VariantGenerator = module.VariantGenerator
    const queuedOnlyGenerator = new VariantGenerator({ autoStart: false, processOnEnqueue: false })
    try {
      await queuedOnlyGenerator.enqueueClaimed({
        targetType: 'imageMap',
        targetId: 'claimed-timeout',
        localFilePath: '/tmp/claimed-timeout.jpg',
        priority: 'normal',
      })
      const internals = queuedOnlyGenerator as unknown as {
        queue: Array<{ createdAt: Date }>
        processNext: () => void
      }
      internals.queue[0].createdAt = new Date(0)
      internals.processNext()
      await vi.waitFor(() => {
        expect(prisma.imageMap.updateMany).toHaveBeenCalledWith({
          where: { id: 'claimed-timeout', variantStatus: { in: ['pending', 'processing'] } },
          data: { variantStatus: 'failed' },
        })
      })
    } finally {
      queuedOnlyGenerator.stop()
    }
  })

  it('clears processing when a claimed task source disappears', async () => {
    const module = await import('../../../src/server/services/variantGenerator')
    const VariantGenerator = module.VariantGenerator
    const queuedOnlyGenerator = new VariantGenerator({ autoStart: false, processOnEnqueue: false })
    try {
      await queuedOnlyGenerator.enqueueClaimed({
        targetType: 'imageMap',
        targetId: 'claimed-missing-source',
        localFilePath: path.join(TEST_UPLOADS_DIR, 'missing/claimed.jpg'),
        priority: 'normal',
      })
      const internals = queuedOnlyGenerator as unknown as { processNext: () => void }
      internals.processNext()
      await vi.waitFor(() => {
        expect(prisma.imageMap.updateMany).toHaveBeenCalledWith({
          where: { id: 'claimed-missing-source', variantStatus: { in: ['pending', 'processing'] } },
          data: { variantStatus: 'failed' },
        })
      })
    } finally {
      queuedOnlyGenerator.stop()
    }
  })
})

describe('VariantGenerator - 任务处理（按类型分发）', () => {
  let generator: any

  beforeEach(async () => {
    process.env.UPLOADS_PATH = TEST_UPLOADS_DIR
    // 准备真实源文件
    fs.mkdirSync(path.join(TEST_UPLOADS_DIR, 'music-covers/songs'), { recursive: true })
    fs.mkdirSync(path.join(TEST_UPLOADS_DIR, 'music-covers/albums'), { recursive: true })
    fs.mkdirSync(path.join(TEST_UPLOADS_DIR, 'original'), { recursive: true })
    fs.writeFileSync(path.join(TEST_UPLOADS_DIR, 'music-covers/songs/cover.jpg'), 'cover-src')
    fs.writeFileSync(path.join(TEST_UPLOADS_DIR, 'music-covers/albums/cover.jpg'), 'cover-src')
    fs.writeFileSync(path.join(TEST_UPLOADS_DIR, 'original.png'), 'src')

    const module = await import('../../../src/server/services/variantGenerator')
    const VariantGenerator = module.VariantGenerator
    generator = new VariantGenerator({ autoStart: false })

    vi.clearAllMocks()
  })
  it('imageMap 任务完成后应写入 thumbnailUrl 和 completed 状态', async () => {
    await generator.enqueue({
      targetType: 'imageMap',
      targetId: 'im-1',
      localFilePath: path.join(TEST_UPLOADS_DIR, 'original.png'),
      priority: 'normal',
    })

    await vi.waitFor(() => {
      expect(prisma.imageMap.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'im-1',
            variantStatus: 'processing',
          }),
          data: expect.objectContaining({
            thumbnailUrl: expect.any(String),
            variantStatus: 'completed',
          }),
        })
      )
    })
  })

  it('songCover 任务完成后应写入缩略图、completed 状态和时间戳', async () => {
    await generator.enqueue({
      targetType: 'songCover',
      targetId: 'song-cover-1',
      localFilePath: path.join(TEST_UPLOADS_DIR, 'music-covers/songs/cover.jpg'),
      priority: 'normal',
    })

    await vi.waitFor(() => {
      expect(prisma.songCover.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'song-cover-1',
            thumbnailUrl: null,
            variantStatus: 'processing',
          }),
          data: expect.objectContaining({
            thumbnailUrl: expect.any(String),
            variantStatus: 'completed',
          }),
        })
      )
    })
  })

  it('albumCover 任务完成后应写入缩略图、completed 状态和时间戳', async () => {
    await generator.enqueue({
      targetType: 'albumCover',
      targetId: 'album-cover-1',
      localFilePath: path.join(TEST_UPLOADS_DIR, 'music-covers/albums/cover.jpg'),
      priority: 'normal',
    })

    await vi.waitFor(() => {
      expect(prisma.albumCover.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ variantStatus: 'completed' }),
        })
      )
    })
  })

  it('封面任务源文件缺失时应标记 failed 并记录 lastError', async () => {
    await generator.enqueue({
      targetType: 'songCover',
      targetId: 'song-cover-missing',
      localFilePath: path.join(TEST_UPLOADS_DIR, 'missing/cover.jpg'),
      priority: 'normal',
    })

    await vi.waitFor(() => {
      expect(prisma.songCover.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'song-cover-missing',
          OR: [{ variantStatus: 'pending' }, { variantStatus: 'completed', thumbnailUrl: null }],
        },
        data: { variantStatus: 'failed', lastError: 'Source file missing' },
      })
    })
  })
})

describe('VariantGenerator - 恢复未完成任务', () => {
  let generator: any

  beforeEach(async () => {
    process.env.UPLOADS_PATH = TEST_UPLOADS_DIR
    fs.mkdirSync(path.join(TEST_UPLOADS_DIR, 'original'), { recursive: true })
    fs.mkdirSync(path.join(TEST_UPLOADS_DIR, 'music-covers/songs'), { recursive: true })
    fs.mkdirSync(path.join(TEST_UPLOADS_DIR, 'music-covers/albums'), { recursive: true })
    fs.writeFileSync(path.join(TEST_UPLOADS_DIR, 'original/im1.jpg'), 'src')
    fs.writeFileSync(path.join(TEST_UPLOADS_DIR, 'music-covers/songs/sc1.jpg'), 'src')
    fs.writeFileSync(path.join(TEST_UPLOADS_DIR, 'music-covers/albums/ac1.jpg'), 'src')

    const module = await import('../../../src/server/services/variantGenerator')
    const VariantGenerator = module.VariantGenerator
    generator = new VariantGenerator({ autoStart: false, processOnEnqueue: false })

    vi.clearAllMocks()
  })

  it('recoverPendingTasks 应按类型解析路径并入队', async () => {
    ;(prisma.imageMap.findMany as any).mockResolvedValueOnce([
      { id: 'im-1', localUrl: '/uploads/original/im1.jpg' },
    ])
    ;(prisma.songCover.findMany as any).mockResolvedValueOnce([
      { id: 'sc-1', storageKey: 'music-covers/songs/sc1.jpg' },
    ])
    ;(prisma.albumCover.findMany as any).mockResolvedValueOnce([
      { id: 'ac-1', storageKey: 'music-covers/albums/ac1.jpg' },
    ])

    const enqueueSpy = vi.spyOn(generator, 'enqueue').mockResolvedValue(undefined)

    await generator.recoverPendingTasks()

    expect(enqueueSpy).toHaveBeenCalledWith({
      targetType: 'imageMap',
      targetId: 'im-1',
      localFilePath: path.join(TEST_UPLOADS_DIR, 'original/im1.jpg'),
      priority: 'low',
    })
    expect(enqueueSpy).toHaveBeenCalledWith({
      targetType: 'songCover',
      targetId: 'sc-1',
      localFilePath: path.join(TEST_UPLOADS_DIR, 'music-covers/songs/sc1.jpg'),
      priority: 'low',
    })
    expect(enqueueSpy).toHaveBeenCalledWith({
      targetType: 'albumCover',
      targetId: 'ac-1',
      localFilePath: path.join(TEST_UPLOADS_DIR, 'music-covers/albums/ac1.jpg'),
      priority: 'low',
    })
  })

  it('recover 时源文件缺失的封面应标记 failed 并记录 lastError', async () => {
    ;(prisma.songCover.findMany as any).mockResolvedValueOnce([
      { id: 'sc-missing', storageKey: 'missing/cover.jpg' },
    ])

    const enqueueSpy = vi.spyOn(generator, 'enqueue')

    await generator.recoverPendingTasks()

    expect(enqueueSpy).not.toHaveBeenCalled()
    expect(prisma.songCover.updateMany).toHaveBeenCalledWith({
      where: { id: 'sc-missing', variantStatus: { in: ['pending', 'processing'] } },
      data: { variantStatus: 'failed', lastError: 'Source file missing' },
    })
  })
})

describe('VariantGenerator - 统计信息', () => {
  let generator: any

  beforeEach(async () => {
    process.env.UPLOADS_PATH = TEST_UPLOADS_DIR
    const module = await import('../../../src/server/services/variantGenerator')
    const VariantGenerator = module.VariantGenerator
    generator = new VariantGenerator({ autoStart: false })
  })

  it('getQueueStats 应该返回完整的统计信息', () => {
    const stats = generator.getQueueStats()

    expect(stats).toHaveProperty('queueLength')
    expect(stats).toHaveProperty('processingCount')
    expect(stats).toHaveProperty('completedToday')
    expect(stats).toHaveProperty('failedToday')
    expect(stats).toHaveProperty('averageProcessingTime')
    expect(stats).toHaveProperty('timeoutCount')

    expect(typeof stats.queueLength).toBe('number')
    expect(typeof stats.processingCount).toBe('number')
    expect(typeof stats.completedToday).toBe('number')
    expect(typeof stats.failedToday).toBe('number')
    expect(typeof stats.averageProcessingTime).toBe('number')
    expect(typeof stats.timeoutCount).toBe('number')
  })
})

describe('VariantGenerator - URL 转换工具', () => {
  let generator: any

  beforeEach(async () => {
    process.env.UPLOADS_PATH = TEST_UPLOADS_DIR
    const module = await import('../../../src/server/services/variantGenerator')
    const VariantGenerator = module.VariantGenerator
    generator = new VariantGenerator({ autoStart: false })
  })

  it('urlToAbsolutePath 应该将相对路径转换为绝对路径', () => {
    const url = '/uploads/original/test-image.png'
    const absolutePath = generator.urlToAbsolutePath(url)

    // 使用平台无关的断言（Windows 上 path.join 返回反斜杠）
    expect(absolutePath).toContain('uploads')

    // 将路径规范化为正斜杠进行断言
    const normalizedPath = absolutePath.replace(/\\/g, '/')
    expect(normalizedPath).toContain('original/test-image.png')

    // 验证路径已正确规范化（无重复分隔符）
    expect(normalizedPath).not.toContain('//')
  })
})

afterAll(() => {
  fs.rmSync(TEST_UPLOADS_DIR, { recursive: true, force: true })
})

describe('VariantGenerator - 历史缺失缩略图', () => {
  it('completed 且 thumbnailUrl 为空时完成 pending 到 completed 的真实链路', async () => {
    await runtimeConfigService.init()
    await runtimeConfigService.updateConfig({
      variantMaxConcurrent: 1,
      variantTaskTimeoutMs: 30000,
      variantQueueMaxWaitMs: 300000,
      variantMaxRetries: 0,
      variantSharpMemoryLimitMb: 512,
    })
    process.env.UPLOADS_PATH = TEST_UPLOADS_DIR
    // 该测试需在设置 UPLOADS_PATH 后加载模块，验证运行时路径配置。
    const module = await import('../../../src/server/services/variantGenerator')
    const generator = new module.VariantGenerator({ autoStart: false })
    const sourcePath = path.join(TEST_UPLOADS_DIR, 'legacy-source.jpg')
    await fs.promises.mkdir(TEST_UPLOADS_DIR, { recursive: true })
    await fs.promises.writeFile(sourcePath, 'source')

    const getStateUpdates = () =>
      vi.mocked(prisma.imageMap.updateMany).mock.calls.map(([args]) => ({
        variantStatus:
          typeof args.data.variantStatus === 'string' ? args.data.variantStatus : undefined,
        thumbnailUrl:
          typeof args.data.thumbnailUrl === 'string' || args.data.thumbnailUrl === null
            ? args.data.thumbnailUrl
            : undefined,
      }))

    await generator.enqueue({
      targetType: 'imageMap',
      targetId: 'legacy-map',
      localFilePath: sourcePath,
      priority: 'normal',
    })

    await vi.waitFor(() => {
      expect(getStateUpdates()).toEqual(
        expect.arrayContaining([
          { variantStatus: 'processing', thumbnailUrl: undefined },
          expect.objectContaining({ variantStatus: 'completed', thumbnailUrl: expect.any(String) }),
        ])
      )
    })
    expect(
      await fs.promises.access(path.join(TEST_UPLOADS_DIR, 'variants', 'legacy-map', '1080h.webp'))
    ).toBeUndefined()
    generator.stop()
  })

  it('overwrite=true 时允许覆盖重建已有 thumbnailUrl 的 ImageMap，且采用原子替换', async () => {
    await runtimeConfigService.init()
    await runtimeConfigService.updateConfig({
      variantMaxConcurrent: 1,
      variantTaskTimeoutMs: 30000,
      variantQueueMaxWaitMs: 300000,
      variantMaxRetries: 0,
      variantSharpMemoryLimitMb: 512,
    })
    process.env.UPLOADS_PATH = TEST_UPLOADS_DIR
    const module = await import('../../../src/server/services/variantGenerator')
    const generator = new module.VariantGenerator({ autoStart: false })
    const sourcePath = path.join(TEST_UPLOADS_DIR, 'overwrite-source.jpg')
    const targetVariantPath = path.join(TEST_UPLOADS_DIR, 'variants', 'overwrite-map', '1080h.webp')
    await fs.promises.mkdir(path.dirname(targetVariantPath), { recursive: true })
    await fs.promises.writeFile(sourcePath, 'source')
    await fs.promises.writeFile(targetVariantPath, 'old-variant-bytes')
    vi.clearAllMocks()

    await generator.enqueue({
      targetType: 'imageMap',
      targetId: 'overwrite-map',
      localFilePath: sourcePath,
      priority: 'low',
      overwrite: true,
    })

    await vi.waitFor(() => {
      expect(prisma.imageMap.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'overwrite-map',
            deletedAt: null,
            variantStatus: 'processing',
          },
          data: {
            thumbnailUrl: '/uploads/variants/overwrite-map/1080h.webp',
            variantStatus: 'completed',
          },
        })
      )
    })

    // 确认正式变体已被原子替换为新内容，且无残留临时文件
    expect(await fs.promises.readFile(targetVariantPath, 'utf8')).toBe('fake-image-bytes')
    const dirEntries = await fs.promises.readdir(path.dirname(targetVariantPath))
    expect(dirEntries).toEqual(['1080h.webp'])
    generator.stop()
  })

  it('overwrite=true 生成中途失败时不得删除原有的完好变体文件', async () => {
    await runtimeConfigService.init()
    await runtimeConfigService.updateConfig({
      variantMaxConcurrent: 1,
      variantTaskTimeoutMs: 30000,
      variantQueueMaxWaitMs: 300000,
      variantMaxRetries: 0,
      variantSharpMemoryLimitMb: 512,
    })
    process.env.UPLOADS_PATH = TEST_UPLOADS_DIR
    const module = await import('../../../src/server/services/variantGenerator')
    const generator = new module.VariantGenerator({ autoStart: false })
    const sourcePath = path.join(TEST_UPLOADS_DIR, 'overwrite-fail-source.jpg')
    const targetVariantPath = path.join(
      TEST_UPLOADS_DIR,
      'variants',
      'overwrite-fail-map',
      '1080h.webp'
    )
    await fs.promises.mkdir(path.dirname(targetVariantPath), { recursive: true })
    await fs.promises.writeFile(sourcePath, 'source')
    await fs.promises.writeFile(targetVariantPath, 'intact-old-variant')
    vi.clearAllMocks()

    // 模拟 sharp 在写入阶段抛错
    const sharpInstance = (sharp as unknown as () => { toFile: ReturnType<typeof vi.fn> })()
    sharpInstance.toFile.mockRejectedValueOnce(new Error('sharp encode failed'))

    await generator.enqueue({
      targetType: 'imageMap',
      targetId: 'overwrite-fail-map',
      localFilePath: sourcePath,
      priority: 'low',
      overwrite: true,
    })

    await vi.waitFor(() => {
      expect(prisma.imageMap.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'overwrite-fail-map', variantStatus: { in: ['pending', 'processing'] } },
          data: { variantStatus: 'failed' },
        })
      )
    })

    // 原有完好变体文件必须保留
    expect(await fs.promises.readFile(targetVariantPath, 'utf8')).toBe('intact-old-variant')
    generator.stop()
  })

  it('overwrite=true 重建 songCover 成功后会更新 DB 并清理旧封面缩略图', async () => {
    await runtimeConfigService.init()
    await runtimeConfigService.updateConfig({
      variantMaxConcurrent: 1,
      variantTaskTimeoutMs: 30000,
      variantQueueMaxWaitMs: 300000,
      variantMaxRetries: 0,
      variantSharpMemoryLimitMb: 512,
    })
    process.env.UPLOADS_PATH = TEST_UPLOADS_DIR
    const module = await import('../../../src/server/services/variantGenerator')
    const generator = new module.VariantGenerator({ autoStart: false })
    const sourcePath = path.join(TEST_UPLOADS_DIR, 'cover-source.jpg')
    const oldThumbPath = path.join(TEST_UPLOADS_DIR, 'music-covers', 'thumbnails', 'old-thumb.webp')
    await fs.promises.mkdir(path.dirname(oldThumbPath), { recursive: true })
    await fs.promises.writeFile(sourcePath, 'source')
    await fs.promises.writeFile(oldThumbPath, 'old-cover-thumb')
    vi.clearAllMocks()
    vi.mocked(prisma.songCover.findUnique).mockResolvedValueOnce({
      thumbnailUrl: '/uploads/music-covers/thumbnails/old-thumb.webp',
    } as never)

    await generator.enqueue({
      targetType: 'songCover',
      targetId: 'cover-overwrite-1',
      localFilePath: sourcePath,
      priority: 'low',
      overwrite: true,
    })

    await vi.waitFor(() => {
      expect(prisma.songCover.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'cover-overwrite-1', variantStatus: 'processing' },
          data: expect.objectContaining({
            variantStatus: 'completed',
            thumbnailUrl: expect.stringMatching(/^\/uploads\/music-covers\/thumbnails\//),
          }),
        })
      )
    })
    // 确认旧封面缩略图文件已被真实清理
    await vi.waitFor(async () => {
      await expect(fs.promises.access(oldThumbPath)).rejects.toThrow()
    })
    generator.stop()
  })

  it('songCover 为 completed 且 thumbnailUrl 为空时无需 overwrite 也可正常生成', async () => {
    await runtimeConfigService.init()
    await runtimeConfigService.updateConfig({
      variantMaxConcurrent: 1,
      variantTaskTimeoutMs: 30000,
      variantQueueMaxWaitMs: 300000,
      variantMaxRetries: 0,
      variantSharpMemoryLimitMb: 512,
    })
    process.env.UPLOADS_PATH = TEST_UPLOADS_DIR
    const module = await import('../../../src/server/services/variantGenerator')
    const generator = new module.VariantGenerator({ autoStart: false })
    const sourcePath = path.join(TEST_UPLOADS_DIR, 'cover-null-thumb.jpg')
    await fs.promises.mkdir(TEST_UPLOADS_DIR, { recursive: true })
    await fs.promises.writeFile(sourcePath, 'source')
    vi.clearAllMocks()

    await generator.enqueue({
      targetType: 'songCover',
      targetId: 'cover-completed-null',
      localFilePath: sourcePath,
      priority: 'low',
    })

    await vi.waitFor(() => {
      expect(prisma.songCover.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'cover-completed-null',
            thumbnailUrl: null,
            variantStatus: { in: ['pending', 'failed', 'completed'] },
          },
          data: { variantStatus: 'processing' },
        })
      )
    })
    generator.stop()
  })

  it('skipQueueWaitTimeout 豁免队列等待超时，普通任务超时会计入 timeoutCount 与 failedToday', async () => {
    await runtimeConfigService.init()
    await runtimeConfigService.updateConfig({
      variantMaxConcurrent: 1,
      variantTaskTimeoutMs: 30000,
      variantQueueMaxWaitMs: 1000,
      variantMaxRetries: 0,
      variantSharpMemoryLimitMb: 512,
    })
    process.env.UPLOADS_PATH = TEST_UPLOADS_DIR
    const module = await import('../../../src/server/services/variantGenerator')
    const generator = new module.VariantGenerator({ autoStart: false, processOnEnqueue: false })
    const sourcePath = path.join(TEST_UPLOADS_DIR, 'wait-timeout-source.jpg')
    await fs.promises.mkdir(TEST_UPLOADS_DIR, { recursive: true })
    await fs.promises.writeFile(sourcePath, 'source')
    vi.clearAllMocks()

    await generator.enqueue({
      targetType: 'imageMap',
      targetId: 'normal-wait-timeout',
      localFilePath: sourcePath,
      priority: 'normal',
    })
    await generator.enqueue({
      targetType: 'imageMap',
      targetId: 'bulk-wait-exempt',
      localFilePath: sourcePath,
      priority: 'low',
      skipQueueWaitTimeout: true,
    })

    // 将两个任务的 createdAt 人为回拨 10 秒模拟长时间排队
    const internalQueue = (generator as unknown as { queue: Array<{ createdAt: Date }> }).queue
    for (const item of internalQueue) {
      item.createdAt = new Date(Date.now() - 10_000)
    }

    ;(generator as unknown as { processNext: () => void }).processNext()

    await vi.waitFor(() => {
      const stats = generator.getQueueStats()
      expect(stats.timeoutCount).toBe(1)
      expect(stats.failedToday).toBe(1)
      expect(stats.completedToday).toBe(1)
    })
    generator.stop()
  })
})
