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
