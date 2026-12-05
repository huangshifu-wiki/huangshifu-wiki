import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  chunkArray,
  findMissingLocalVariantIds,
  findMissingLocalVariantIdsForModel,
  invalidateMissingLocalVariantCache,
  isLocalUploadRelativeUrl,
  isLocalVariantFileMissing,
  mapWithConcurrency,
  resolveLocalVariantFilePath,
  resolveReadableImageMapSource,
} from '../../../src/server/services/variantIntegrity'

const tempDirs: string[] = []

async function createTempDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'variant-integrity-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

describe('variantIntegrity', () => {
  it('只将相对 /uploads/ 路径识别为本地变体 URL，忽略外链与 S3 URL', () => {
    expect(isLocalUploadRelativeUrl('/uploads/variants/a/1080h.webp')).toBe(true)
    expect(isLocalUploadRelativeUrl('https://cdn.example.com/uploads/variants/a/1080h.webp')).toBe(
      false
    )
    expect(isLocalUploadRelativeUrl('https://s3.example.com/bucket/a.webp')).toBe(false)
    expect(isLocalUploadRelativeUrl(null)).toBe(false)
  })

  it('拦截越界路径穿越并返回 null / 视为缺失', async () => {
    const dir = await createTempDir()
    expect(resolveLocalVariantFilePath('/uploads/../../etc/passwd', dir)).toBeNull()
    expect(await isLocalVariantFileMissing('/uploads/../../etc/passwd', dir)).toBe(true)
  })

  it('准确区分存在的本地变体、缺失的本地变体与外部 URL', async () => {
    const dir = await createTempDir()
    const existingPath = path.join(dir, 'variants', 'map-ok', '1080h.webp')
    await fs.mkdir(path.dirname(existingPath), { recursive: true })
    await fs.writeFile(existingPath, 'webp-bytes')

    expect(await isLocalVariantFileMissing('/uploads/variants/map-ok/1080h.webp', dir)).toBe(false)
    expect(await isLocalVariantFileMissing('/uploads/variants/map-miss/1080h.webp', dir)).toBe(true)
    expect(await isLocalVariantFileMissing(null, dir)).toBe(true)
    expect(
      await isLocalVariantFileMissing('https://cdn.example.com/uploads/variants/x/1080h.webp', dir)
    ).toBe(false)
  })

  it('findMissingLocalVariantIds 并发筛选缺失本地文件的记录并跳过外链', async () => {
    const dir = await createTempDir()
    const okPath = path.join(dir, 'variants', 'ok-1', '1080h.webp')
    await fs.mkdir(path.dirname(okPath), { recursive: true })
    await fs.writeFile(okPath, 'webp-bytes')

    const missing = await findMissingLocalVariantIds(
      [
        { id: 'ok-1', thumbnailUrl: '/uploads/variants/ok-1/1080h.webp' },
        { id: 'miss-1', thumbnailUrl: '/uploads/variants/miss-1/1080h.webp' },
        { id: 'miss-2', thumbnailUrl: '/uploads/music-covers/thumbnails/2026/11/missing.webp' },
        { id: 'remote-1', thumbnailUrl: 'https://cdn.example.com/uploads/variants/r/1080h.webp' },
        { id: 'null-1', thumbnailUrl: null },
      ],
      dir,
      2
    )

    expect([...missing].sort()).toEqual(['miss-1', 'miss-2'])
  })

  it('resolveReadableImageMapSource 在主 localUrl 缺失时回退到已绑定 MediaAsset', async () => {
    const dir = await createTempDir()
    const fallbackPath = path.join(dir, 'fallback-claim.jpg')
    await fs.writeFile(fallbackPath, 'img-bytes')

    const resolved = await resolveReadableImageMapSource(
      {
        localUrl: '/uploads/not-exists.jpg',
        mediaAssets: [{ storageKey: 'fallback-claim.jpg', publicUrl: null }],
      },
      dir
    )

    expect(resolved).toBe(fallbackPath)
  })

  it('chunkArray 与 mapWithConcurrency 保持正确分块与输出顺序', async () => {
    expect(chunkArray([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
    expect(chunkArray([], 2)).toEqual([])

    const results = await mapWithConcurrency([3, 1, 2], 2, async (n) => {
      await new Promise((resolve) => setTimeout(resolve, n * 5))
      return n * 10
    })
    expect(results).toEqual([30, 10, 20])
  })

  it('findMissingLocalVariantIdsForModel 支持短 TTL 缓存并可按模型失效', async () => {
    const dir = await createTempDir()
    const findMany = vi
      .fn()
      .mockResolvedValue([
        { id: 'miss-cached', thumbnailUrl: '/uploads/variants/miss-cached/1080h.webp' },
      ])
    const client = { imageMap: { findMany } } as never

    const first = await findMissingLocalVariantIdsForModel('imageMap', client, dir, {
      cacheTtlMs: 15_000,
    })
    const second = await findMissingLocalVariantIdsForModel('imageMap', client, dir, {
      cacheTtlMs: 15_000,
    })
    expect([...first]).toEqual(['miss-cached'])
    expect([...second]).toEqual(['miss-cached'])
    expect(findMany).toHaveBeenCalledTimes(1)

    invalidateMissingLocalVariantCache('imageMap')
    await findMissingLocalVariantIdsForModel('imageMap', client, dir, { cacheTtlMs: 15_000 })
    expect(findMany).toHaveBeenCalledTimes(2)
    invalidateMissingLocalVariantCache()
  })
})
