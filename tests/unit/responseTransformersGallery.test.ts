import { describe, expect, it, vi, beforeEach } from 'vitest'

const mockImagePreference = vi.hoisted(() => vi.fn())
const mockImageMapFindMany = vi.hoisted(() => vi.fn())

vi.mock('../../src/server/services/imagePreference.service', () => ({
  getImagePreferenceCached: mockImagePreference,
}))

vi.mock('../../src/server/utils/config', () => ({
  prisma: {
    imageMap: {
      findMany: mockImageMapFindMany,
    },
  },
}))

describe('gallery response transformers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockImagePreference.mockResolvedValue({ strategy: 'local', fallback: true })
  })

  it('returns thumbnail status without using the original image as thumbnail fallback', async () => {
    const { toGalleryResponse } = await import('../../src/server/utils/response-transformers')

    mockImageMapFindMany.mockResolvedValue([
      {
        localUrl: '/uploads/galleries/test.jpg',
        externalUrl: null,
        s3Url: null,
        thumbnailUrl: null,
        variantStatus: 'processing',
      },
    ])

    const result = await toGalleryResponse({
      id: 'gallery-1',
      title: '测试图集',
      description: '',
      authorUid: 'user-1',
      authorName: '作者',
      tags: [],
      location: '',
      copyright: null,
      status: 'published',
      published: true,
      publishedAt: null,
      createdAt: new Date('2024-01-01T00:00:00.000Z'),
      updatedAt: new Date('2024-01-02T00:00:00.000Z'),
      images: [
        {
          id: 'image-1',
          url: '/uploads/galleries/test.jpg',
          name: 'test.jpg',
          sortOrder: 0,
          assetId: 'asset-1',
          asset: {
            id: 'asset-1',
            publicUrl: '/uploads/galleries/test.jpg',
            fileName: 'test.jpg',
            mimeType: 'image/jpeg',
            sizeBytes: 1024,
            status: 'ready',
            storageKey: 'galleries/test.jpg',
          },
        },
      ],
    })

    expect(result.images[0]).toMatchObject({
      url: '',
      originalUrl: '/uploads/galleries/test.jpg',
      thumbnailUrl: null,
      thumbnailStatus: 'processing',
    })
  })

  it('serves the external original and the local thumbnail when its S3 mirror is missing', async () => {
    const { toGalleryResponse } = await import('../../src/server/utils/response-transformers')

    mockImagePreference.mockResolvedValue({ strategy: 'external', fallback: true })
    mockImageMapFindMany.mockResolvedValue([
      {
        localUrl: '/uploads/galleries/test.jpg',
        externalUrl: 'https://cdn.example.com/test.jpg',
        s3Url: 'https://s3.example.com/test.jpg',
        thumbnailUrl: '/uploads/variants/test-thumb.webp',
        variantStatus: 'ready',
      },
    ])

    const result = await toGalleryResponse({
      id: 'gallery-1',
      title: '测试图集',
      description: '',
      authorUid: 'user-1',
      authorName: '作者',
      tags: [],
      location: '',
      copyright: null,
      status: 'published',
      published: true,
      publishedAt: null,
      createdAt: new Date('2024-01-01T00:00:00.000Z'),
      updatedAt: new Date('2024-01-02T00:00:00.000Z'),
      images: [
        {
          id: 'image-1',
          url: '/uploads/galleries/test.jpg',
          name: 'test.jpg',
          sortOrder: 0,
          assetId: 'asset-1',
          asset: {
            id: 'asset-1',
            publicUrl: '/uploads/galleries/test.jpg',
            fileName: 'test.jpg',
            mimeType: 'image/jpeg',
            sizeBytes: 1024,
            status: 'ready',
            storageKey: 'galleries/test.jpg',
          },
        },
      ],
    })

    expect(result.images[0]).toMatchObject({
      url: '/uploads/variants/test-thumb.webp',
      originalUrl: 'https://cdn.example.com/test.jpg',
      thumbnailUrl: '/uploads/variants/test-thumb.webp',
    })
  })

  it('uses the S3 original and 1080h variant without silently falling back when disabled', async () => {
    const { toGalleryResponse } = await import('../../src/server/utils/response-transformers')
    mockImagePreference.mockResolvedValue({ strategy: 's3', fallback: false })
    mockImageMapFindMany.mockResolvedValue([
      {
        id: 'map-1',
        localUrl: '/uploads/synced.jpg',
        s3Url: 'https://cdn.example.com/synced.jpg',
        externalUrl: null,
        thumbnailUrl: '/uploads/variants/synced.webp',
        thumbnailS3Url: 'https://cdn.example.com/synced.webp',
        variantStatus: 'completed',
      },
      {
        id: 'map-2',
        localUrl: '/uploads/local.jpg',
        s3Url: null,
        externalUrl: null,
        thumbnailUrl: '/uploads/variants/local.webp',
        thumbnailS3Url: null,
        variantStatus: 'completed',
      },
    ])
    const result = await toGalleryResponse({
      id: 'gallery-strict',
      title: '测试图集',
      description: '',
      authorUid: 'user-1',
      authorName: '作者',
      tags: [],
      location: '',
      copyright: null,
      status: 'published',
      published: true,
      publishedAt: null,
      createdAt: new Date('2024-01-01'),
      updatedAt: new Date('2024-01-02'),
      images: [
        { id: 'image-1', url: '/uploads/synced.jpg', name: 'synced.jpg', sortOrder: 0 },
        { id: 'image-2', url: '/uploads/local.jpg', name: 'local.jpg', sortOrder: 1 },
      ],
    })
    expect(result.images).toMatchObject([
      {
        originalUrl: 'https://cdn.example.com/synced.jpg',
        url: 'https://cdn.example.com/synced.webp',
        thumbnailUrl: 'https://cdn.example.com/synced.webp',
      },
      { originalUrl: '', url: '', thumbnailUrl: null },
    ])
  })

  it('serializes eventDate as string when provided', async () => {
    const { toGalleryResponse } = await import('../../src/server/utils/response-transformers')

    mockImageMapFindMany.mockResolvedValue([])

    const result = await toGalleryResponse({
      id: 'gallery-1',
      title: '测试图集',
      description: '',
      authorUid: 'user-1',
      authorName: '作者',
      tags: [],
      eventDate: '2024-06-15',
      location: '',
      copyright: null,
      status: 'published',
      published: true,
      publishedAt: null,
      createdAt: new Date('2024-01-01T00:00:00.000Z'),
      updatedAt: new Date('2024-01-02T00:00:00.000Z'),
      images: [],
    })

    expect(result.eventDate).toBe('2024-06-15')
  })

  it('serializes eventDate as null when not provided', async () => {
    const { toGalleryResponse } = await import('../../src/server/utils/response-transformers')

    mockImageMapFindMany.mockResolvedValue([])

    const result = await toGalleryResponse({
      id: 'gallery-1',
      title: '测试图集',
      description: '',
      authorUid: 'user-1',
      authorName: '作者',
      tags: [],
      location: '',
      copyright: null,
      status: 'published',
      published: true,
      publishedAt: null,
      createdAt: new Date('2024-01-01T00:00:00.000Z'),
      updatedAt: new Date('2024-01-02T00:00:00.000Z'),
      images: [],
    })

    expect(result.eventDate).toBeNull()
  })

  it('serializes eventDate as null when explicitly null', async () => {
    const { toGalleryResponse } = await import('../../src/server/utils/response-transformers')

    mockImageMapFindMany.mockResolvedValue([])

    const result = await toGalleryResponse({
      id: 'gallery-1',
      title: '测试图集',
      description: '',
      authorUid: 'user-1',
      authorName: '作者',
      tags: [],
      eventDate: null,
      location: '',
      copyright: null,
      status: 'published',
      published: true,
      publishedAt: null,
      createdAt: new Date('2024-01-01T00:00:00.000Z'),
      updatedAt: new Date('2024-01-02T00:00:00.000Z'),
      images: [],
    })

    expect(result.eventDate).toBeNull()
  })

  it('serializes related links and falls back to an empty list for non-array values', async () => {
    const { toGalleryResponse } = await import('../../src/server/utils/response-transformers')

    mockImageMapFindMany.mockResolvedValue([])

    const links = [{ label: '配套游记', url: '/events/259' }]
    const result = await toGalleryResponse({
      id: 'gallery-1',
      title: '测试图集',
      description: '',
      authorUid: 'user-1',
      authorName: '作者',
      tags: [],
      relatedLinks: links,
      location: '',
      copyright: null,
      status: 'published',
      published: true,
      publishedAt: null,
      createdAt: new Date('2024-01-01T00:00:00.000Z'),
      updatedAt: new Date('2024-01-02T00:00:00.000Z'),
      images: [],
    })
    const brokenResult = await toGalleryResponse({
      id: 'gallery-2',
      title: '脏数据图集',
      description: '',
      authorUid: 'user-1',
      authorName: '作者',
      tags: [],
      relatedLinks: 'not-a-list',
      location: '',
      copyright: null,
      status: 'published',
      published: true,
      publishedAt: null,
      createdAt: new Date('2024-01-01T00:00:00.000Z'),
      updatedAt: new Date('2024-01-02T00:00:00.000Z'),
      images: [],
    })

    expect(result.relatedLinks).toEqual(links)
    expect(brokenResult.relatedLinks).toEqual([])
  })
})
