// @vitest-environment jsdom
import { fireEvent, screen, within, waitFor } from '@testing-library/react'
import { it, expect } from 'vitest'
import { createAppApi, closeAppApi, renderAppAt, readBody } from '../setup/localApp'
import type { EventItem } from '../../src/types/entities'
const event: EventItem = {
  id: 'evt-1',
  slug: '123',
  title: '后台活动',
  location: '',
  content: '',
  timeSlots: [],
  timeStatus: 'pending',
  ticketPrices: [],
  saleTimes: [],
  lineup: [],
  tags: [],
  externalLinks: [],
  relatedLinks: [],
  sortStart: null,
  sortEnd: null,
  coverAssetId: null,
  coverUrl: null,
  coverName: null,
  createdByUid: 'admin-1',
  createdByName: '管理员',
  updatedByUid: null,
  updatedByName: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  posters: [],
}

it('桌面列表用实际活动主键编辑，取消不写入，保存回原筛选', async () => {
  const api = await createAppApi()
  try {
    const record = { ...event }
    api.handlers.set('/api/admin/events', (_req, res) =>
      res.end(JSON.stringify({ data: [record], total: 1 }))
    )
    api.json('/api/admin/events/evt-1', { item: record })
    api.json('/api/events/tags', { tags: [] })
    api.handlers.set('/api/events/evt-1', async (req, res) => {
      record.title = (await readBody(req)).title
      res.end(JSON.stringify({ event: record }))
    })
    renderAppAt('/admin/events?includeDeleted=true')
    const row = (await screen.findByRole('link', { name: '后台活动' }, { timeout: 5000 })).closest(
      'tr'
    )!
    const edit = within(row).getByRole('button', { name: '编辑' })
    fireEvent.click(edit)
    await screen.findByDisplayValue('后台活动')
    expect(window.location.pathname + window.location.search).toBe(
      '/admin/events?includeDeleted=true'
    )
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(api.requests).not.toContain('/api/events/evt-1')
    fireEvent.click(edit)
    fireEvent.change(await screen.findByDisplayValue('后台活动'), {
      target: { value: '后台活动已更新' },
    })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByRole('link', { name: '后台活动已更新' })).toBeVisible()
    expect(window.location.pathname + window.location.search).toBe(
      '/admin/events?includeDeleted=true'
    )
  } finally {
    await closeAppApi(api)
  }
})

it('点击活动行克隆以当前活动为模板打开新增活动弹窗，并复用封面与海报创建新活动', async () => {
  const api = await createAppApi()
  try {
    const sourceEvent: EventItem = {
      ...event,
      id: 'evt-src',
      slug: '456',
      title: '巡演北京站',
      location: '北京展览馆剧场',
      content: '演出详细介绍',
      timeSlots: [{ type: 'date', start: '2026-10-01' }],
      timeStatus: null,
      ticketPrices: [{ description: 'VIP', price: 680 }],
      saleTimes: [{ time: '2026-09-01T12:00', note: '预售' }],
      lineup: ['黄诗扶'],
      tags: ['巡演', '现场'],
      externalLinks: [{ label: '大麦', url: 'https://example.com/damai' }],
      relatedLinks: [{ label: '歌单', url: 'https://example.com/setlist' }],
      coverAssetId: 'asset-cover-1',
      coverUrl: '/uploads/cover-1.jpg',
      coverThumbnailUrl: 'https://cdn.example.com/cover-1.webp',
      coverName: 'cover-1.jpg',
      posters: [
        {
          id: 'poster-1',
          assetId: 'asset-poster-1',
          url: '/uploads/poster-1.jpg',
          name: 'poster-1.jpg',
        },
      ],
    }
    const records: EventItem[] = [sourceEvent]
    let createdPayload: Record<string, unknown> | null = null

    api.handlers.set('/api/admin/events', (_req, res) =>
      res.end(JSON.stringify({ data: records, total: records.length }))
    )
    api.json('/api/admin/events/evt-src', { item: sourceEvent })
    api.json('/api/events/tags', { tags: ['巡演', '现场'] })
    api.handlers.set('/api/events', async (req, res) => {
      createdPayload = await readBody(req)
      const created: EventItem = {
        ...sourceEvent,
        id: 'evt-cloned',
        slug: '457',
        title: String(createdPayload.title || ''),
      }
      records.push(created)
      res.statusCode = 201
      res.end(JSON.stringify({ event: created }))
    })

    renderAppAt('/admin/events?includeDeleted=true')
    const row = (
      await screen.findByRole('link', { name: '巡演北京站' }, { timeout: 5000 })
    ).closest('tr')!
    const cloneButton = within(row).getByRole('button', { name: '克隆' })
    fireEvent.click(cloneButton)

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: '新增活动' })).toBeVisible()
    expect(await within(dialog).findByDisplayValue('巡演北京站')).toBeVisible()
    expect(within(dialog).getByDisplayValue('北京展览馆剧场')).toBeVisible()
    expect(within(dialog).getByDisplayValue('VIP')).toBeVisible()
    expect(within(dialog).getByDisplayValue('680')).toBeVisible()
    expect(within(dialog).getByDisplayValue('黄诗扶')).toBeVisible()
    expect(await within(dialog).findByAltText('封面')).toHaveAttribute(
      'src',
      sourceEvent.coverThumbnailUrl
    )
    expect(await within(dialog).findByAltText('poster-1.jpg')).toBeVisible()

    // 未做修改直接取消应直接关闭，不发起写请求
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(createdPayload).toBeNull()
    expect(api.requests).not.toContain('/api/events/evt-src')

    // 重新克隆、修改标题并保存，走 POST /api/events 创建新活动
    fireEvent.click(cloneButton)
    const reopenedDialog = await screen.findByRole('dialog')
    const titleInput = await within(reopenedDialog).findByDisplayValue('巡演北京站')
    fireEvent.change(titleInput, { target: { value: '巡演上海站' } })
    fireEvent.click(within(reopenedDialog).getByRole('button', { name: '保存' }))

    expect(await screen.findByRole('link', { name: '巡演上海站' })).toBeVisible()
    expect(screen.getByRole('link', { name: '巡演北京站' })).toBeVisible()
    expect(api.requests).not.toContain('/api/events/evt-src')
    expect(createdPayload).toMatchObject({
      title: '巡演上海站',
      location: '北京展览馆剧场',
      content: '演出详细介绍',
      timeSlots: [{ type: 'date', start: '2026-10-01' }],
      timeStatus: null,
      ticketPrices: [{ description: 'VIP', price: 680 }],
      saleTimes: [{ time: '2026-09-01T12:00', note: '预售' }],
      lineup: ['黄诗扶'],
      tags: ['巡演', '现场'],
      externalLinks: [{ label: '大麦', url: 'https://example.com/damai' }],
      relatedLinks: [{ label: '歌单', url: 'https://example.com/setlist' }],
      coverAssetId: 'asset-cover-1',
      posters: [{ assetId: 'asset-poster-1' }],
    })
    expect(window.location.pathname + window.location.search).toBe(
      '/admin/events?includeDeleted=true'
    )
  } finally {
    await closeAppApi(api)
  }
})
