import { describe, expect, it, vi } from 'vitest'
import {
  enrichMediaReferenceGroups,
  enrichMediaReferences,
} from '../../../src/server/services/mediaReferenceResolver.service'

function createMockPrisma() {
  return {
    eventPoster: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'ep-1',
          sortOrder: 2,
          name: 'poster.webp',
          event: { id: 'ev-1', title: '夏歌行音乐会', slug: 'summer-concert' },
        },
      ]),
    },
    event: { findMany: vi.fn().mockResolvedValue([]) },
    galleryImage: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'gi-1',
          sortOrder: 0,
          gallery: { id: 'gal-1', title: '现场返图', slug: 'live-photos' },
        },
      ]),
    },
    songCover: {
      findMany: vi
        .fn()
        .mockResolvedValue([
          { id: 'sc-1', songDocId: 'song-01', song: { docId: 'song-01', title: '九万字' } },
        ]),
    },
    albumCover: { findMany: vi.fn().mockResolvedValue([]) },
    wikiPage: {
      findMany: vi.fn().mockResolvedValue([{ id: 'wp-1', title: '黄诗扶', slug: 'huangshifu' }]),
    },
    wikiRevision: { findMany: vi.fn().mockResolvedValue([]) },
    wikiPullRequest: { findMany: vi.fn().mockResolvedValue([]) },
    wikiPullRequestComment: { findMany: vi.fn().mockResolvedValue([]) },
    post: { findMany: vi.fn().mockResolvedValue([]) },
    postComment: { findMany: vi.fn().mockResolvedValue([]) },
    video: { findMany: vi.fn().mockResolvedValue([]) },
    user: {
      findMany: vi
        .fn()
        .mockResolvedValue([{ uid: 'u-1', displayName: '淼畔', publicId: 'miaopan' }]),
    },
    announcement: { findMany: vi.fn().mockResolvedValue([]) },
    wikiImageEmbedding: { findMany: vi.fn().mockResolvedValue([]) },
    postImageEmbedding: { findMany: vi.fn().mockResolvedValue([]) },
  }
}

describe('mediaReferenceResolver.service', () => {
  it('enriches references with human-readable titles, route links and deduplication', async () => {
    const prisma = createMockPrisma()
    const refs = await enrichMediaReferences(prisma as never, [
      { source: 'EventPoster', id: 'ep-1', field: 'assetId', value: 'asset-1' },
      { source: 'EventPoster', id: 'ep-1', field: 'assetId', value: 'asset-1' },
      { source: 'GalleryImage', id: 'gi-1', field: 'url', value: '/uploads/a.jpg' },
      { source: 'SongCover', id: 'sc-1', field: 'storageKey', value: 'cover.jpg' },
      { source: 'WikiPage', id: 'wp-1', field: 'content', value: '/uploads/a.jpg' },
      { source: 'User', id: 'u-1', field: 'photoURL', value: '/uploads/avatar.jpg' },
    ])

    expect(refs).toHaveLength(5)
    expect(refs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: 'EventPoster',
          displayLabel: '活动海报 · 夏歌行音乐会（第 3 张）',
          linkPath: '/events/summer-concert',
        }),
        expect.objectContaining({
          source: 'GalleryImage',
          displayLabel: '图集 · 现场返图（第 1 张）',
          linkPath: '/gallery/live-photos',
        }),
        expect.objectContaining({
          source: 'SongCover',
          displayLabel: '歌曲封面 · 九万字',
          linkPath: '/music/song-01',
        }),
        expect.objectContaining({
          source: 'WikiPage',
          displayLabel: '百科 · 黄诗扶',
          linkPath: '/wiki/huangshifu',
        }),
        expect.objectContaining({
          source: 'User',
          displayLabel: '用户头像 · 淼畔',
          linkPath: '/users/miaopan',
        }),
      ])
    )
  })

  it('enrichMediaReferenceGroups preserves shared entity references across separate records', async () => {
    const prisma = createMockPrisma()
    const [groupA, groupB] = await enrichMediaReferenceGroups(prisma as never, [
      [
        { source: 'WikiPage', id: 'wp-1', field: 'content', value: '/uploads/a.jpg' },
        { source: 'WikiPage', id: 'wp-1', field: 'content', value: '/uploads/a.jpg' },
      ],
      [{ source: 'WikiPage', id: 'wp-1', field: 'content', value: '/uploads/b.jpg' }],
    ])

    expect(groupA).toHaveLength(1)
    expect(groupB).toHaveLength(1)
    expect(groupA[0].displayLabel).toBe('百科 · 黄诗扶')
    expect(groupB[0].displayLabel).toBe('百科 · 黄诗扶')
    expect(groupB[0].value).toBe('/uploads/b.jpg')
    expect(prisma.wikiPage.findMany).toHaveBeenCalledTimes(1)
  })
})
