// @vitest-environment jsdom
import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAppApi, closeAppApi, renderAppAt, readBody } from '../setup/localApp'
import type { LocalApi } from '../setup/localApi'
import type { GalleryItem } from '../../src/types/entities'
let api: LocalApi
let saved: GalleryItem
const galleryFixture = {
  id: 'gallery-1',
  slug: '1024',
  title: '春日图集',
  description: '',
  authorUid: 'user-1',
  authorName: '作者',
  tags: [],
  relatedLinks: [{ label: '配套游记', url: '/events/259' }],
  eventDate: null,
  locationCode: null,
  locationName: null,
  locationDetail: null,
  copyright: null,
  status: 'draft',
  published: false,
  publishedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  images: [
    {
      id: 'image-1',
      assetId: 'asset-1',
      url: '/uploads/image-1.jpg',
      thumbnailUrl: '/uploads/image-1-thumb.webp',
      thumbnailStatus: 'completed',
      name: 'image-1.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 1024,
    },
  ],
} as unknown as GalleryItem

const labelInputs = () => screen.getAllByLabelText('相关链接名称')
const urlInputs = () => screen.getAllByLabelText('相关链接地址')

describe('GalleryEdit 相关链接', () => {
  beforeEach(async () => {
    api = await createAppApi('user')
    saved = { ...galleryFixture, authorUid: 'editor-1' }
    api.json('/api/config/gallery-access', { adminOnly: false })
    api.json('/api/galleries/tags', { tags: [] })
    api.json('/api/galleries', { galleries: [] })
    api.json('/api/galleries/gallery-1/comments', { comments: [] })
    api.handlers.set('/api/galleries/1024', (_req, res) =>
      res.end(JSON.stringify({ gallery: saved }))
    )
    api.handlers.set('/api/galleries/gallery-1', async (req, res) => {
      saved = { ...saved, ...(await readBody(req)) }
      res.end(JSON.stringify({ gallery: saved }))
    })
  })
  afterEach(async () => closeAppApi(api))
  const renderPage = async () => {
    renderAppAt('/gallery/1024/edit')
    await screen.findByDisplayValue('春日图集', {}, { timeout: 5000 })
  }
  it('回填已有链接，新增空白行并在保存时丢弃', async () => {
    await renderPage()
    expect(labelInputs()[0]).toHaveValue('配套游记')
    expect(urlInputs()[0]).toHaveValue('/events/259')

    fireEvent.click(screen.getByLabelText('添加相关链接'))
    fireEvent.click(screen.getByLabelText('添加相关链接'))
    expect(labelInputs()).toHaveLength(3)

    fireEvent.change(labelInputs()[1], { target: { value: '  新图集  ' } })
    fireEvent.change(urlInputs()[1], { target: { value: ' /gallery/2048 ' } })

    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))

    expect(await screen.findByRole('link', { name: '新图集' })).toHaveAttribute(
      'href',
      '/gallery/2048'
    )
    expect(saved.relatedLinks).toEqual([
      { label: '配套游记', url: '/events/259' },
      { label: '新图集', url: '/gallery/2048' },
    ])
  })

  it('拦截站外协议地址，不发出保存请求', async () => {
    await renderPage()

    fireEvent.click(screen.getByLabelText('添加相关链接'))
    fireEvent.change(labelInputs()[1], { target: { value: '奖励' } })
    fireEvent.change(urlInputs()[1], { target: { value: 'javascript:alert(1)' } })

    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))

    const group = screen.getByRole('group', { name: '相关链接' })
    expect(within(group).getByRole('alert')).toHaveTextContent(/相关链接地址必须是/)
    expect(group).toHaveAccessibleDescription(/相关链接地址必须是/)
    expect(api.requests).not.toContain('/api/galleries/gallery-1')
  })
})
