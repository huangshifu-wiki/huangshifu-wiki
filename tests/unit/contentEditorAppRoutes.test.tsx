// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { createAppApi, closeAppApi, renderAppAt, readBody } from '../setup/localApp'
import type { LocalApi } from '../setup/localApi'
let api: LocalApi
const contentRow = {
  id: 'internal-content-id',
  slug: '1001',
  title: '正常内容',
  category: 'general',
  section: 'general',
  content: '已保存正文',
  tags: [],
  relations: [],
  authorUid: 'other-user',
  status: 'draft',
  type: 'offer',
  customEventName: '巡演',
  eventName: '巡演',
  quantity: 1,
  ticketTier: '一层',
  seat: '',
  description: '',
  contact: '微信：ticket-contact',
  isDeleted: false,
  deletedAt: null,
}

beforeEach(async () => {
  api = await createAppApi()
  for (const tab of ['events', 'wiki', 'posts', 'galleries', 'ticket-listings'])
    api.json(`/api/admin/${tab}`, {
      data: [
        contentRow,
        { ...contentRow, id: 'deleted', slug: '1002', isDeleted: true },
        { ...contentRow, id: 'missing', slug: undefined },
      ],
      total: 41,
    })
  api.json('/api/config/gallery-access', { adminOnly: false })
  api.json('/api/galleries', { galleries: [], total: 41, totalPages: 3 })
  api.json('/api/galleries/tags', { tags: [] })
  api.json('/api/wiki/categories', { categories: [{ id: 'general', name: '通用' }] })
  api.json('/api/wiki/1001', { page: contentRow })
  api.json('/api/wiki/tags', { tags: [] })
  api.json('/api/posts/1001', { post: contentRow })
  api.json('/api/sections', { sections: [{ id: 'general', name: '通用' }] })
  api.json('/api/ticket-listings/1001', { listing: contentRow })
  api.json('/api/galleries/1001', { gallery: { ...contentRow, relatedLinks: [], images: [] } })
})
afterEach(async () => closeAppApi(api))
it.each([true, false])('手机图集新建，站内来源：%s；取消返回正确页码', async (fromList) => {
  vi.stubGlobal('innerWidth', 767)
  renderAppAt(fromList ? '/gallery?page=2' : '/gallery/new')
  if (fromList)
    fireEvent.click(await screen.findByRole('link', { name: '上传图集' }, { timeout: 5000 }))
  const editor = await screen.findByRole('dialog', { name: '上传新图集' }, { timeout: 5000 })
  expect(screen.queryByRole('navigation', { name: '底部导航' })).toBeNull()
  expect(window.location.pathname).toBe('/gallery/new')
  fireEvent.click(within(editor).getByRole('button', { name: '取消' }))
  await screen.findByRole('heading', { name: '画廊' })
  expect(window.location.pathname + window.location.search).toBe(
    fromList ? '/gallery?page=2' : '/gallery'
  )
  expect(
    within(screen.getByRole('navigation', { name: '底部导航' })).getByRole('link', {
      name: '画廊',
      current: 'page',
    })
  ).toBeVisible()
})
it.each(['返回按钮', '系统后退'])(
  'Markdown 全屏经%s返回时保留正文、选区、滚动和触发焦点',
  async (exit) => {
    vi.stubGlobal('innerWidth', 360)
    renderAppAt('/gallery/new')
    const trigger = await screen.findByRole('button', { name: '全屏编辑' }, { timeout: 5000 })
    trigger.focus()
    fireEvent.click(trigger)
    const task = await screen.findByRole('dialog', { name: '图集描述' })
    const input = within(task).getByRole<HTMLTextAreaElement>('textbox', { name: '图集描述' })
    const draft = '第一段\n第二段\n第三段'
    fireEvent.change(input, { target: { value: draft } })
    input.setSelectionRange(4, 7)
    input.scrollTop = 32
    if (exit === '返回按钮') fireEvent.click(within(task).getByRole('button', { name: '返回' }))
    else await act(async () => window.history.back())
    const parent = await screen.findByRole('dialog', { name: '上传新图集' })
    const restored = within(parent).getByRole<HTMLTextAreaElement>('textbox', { name: '图集描述' })
    expect(restored).toHaveValue(draft)
    expect([restored.selectionStart, restored.selectionEnd, restored.scrollTop]).toEqual([4, 7, 32])
    await waitFor(() => expect(trigger).toHaveFocus())
  }
)
it('从详情编辑图集，保存后读取同一图集的新标题', async () => {
  const gallery = {
    ...contentRow,
    images: [
      {
        id: 'i',
        assetId: 'a',
        url: '/i.jpg',
        thumbnailUrl: '/i.webp',
        thumbnailStatus: 'completed',
      },
    ],
    relatedLinks: [],
    published: true,
    status: 'published',
    authorName: '作者',
    createdAt: '2026-01-02',
    updatedAt: '2026-01-02',
  }
  api.handlers.set('/api/galleries/1001', (_req, res) => res.end(JSON.stringify({ gallery })))
  api.handlers.set(`/api/galleries/${contentRow.id}`, async (req, res) => {
    gallery.title = (await readBody(req)).title
    res.end(JSON.stringify({ gallery }))
  })
  api.json(`/api/galleries/${contentRow.id}/comments`, { comments: [] })
  renderAppAt('/gallery/1001')
  await screen.findByRole('heading', { name: '正常内容' }, { timeout: 5000 })
  fireEvent.click(screen.getByRole('link', { name: /编辑/ }))
  const input = await screen.findByDisplayValue('正常内容')
  fireEvent.change(input, { target: { value: '新图集标题' } })
  fireEvent.click(screen.getByRole('button', { name: '发布' }))
  expect(await screen.findByRole('heading', { name: '新图集标题' })).toBeVisible()
  expect(window.location.pathname).toBe('/gallery/1001')
})
it.each([
  ['/admin', '仪表盘'],
  ['/admin/events', '活动管理'],
  ['/admin/wiki', '百科管理'],
])('直接打开 %s 显示对应页面', async (path, title) => {
  renderAppAt(path)
  expect(await screen.findByRole('heading', { name: title }, { timeout: 5000 })).toBeVisible()
  expect(screen.queryByRole('dialog')).toBeNull()
})
it.each([
  ['wiki', '百科管理', '新增百科', '/wiki', '创建新百科', '编辑百科'],
  ['posts', '帖子管理', '新增帖子', '/forum', '发布新帖子', '编辑帖子'],
  ['galleries', '图集管理', '新增图集', '/gallery', '上传新图集', '编辑图集'],
  ['ticket-listings', '盘票管理', '新增盘票', '/tickets', '发布盘票', '编辑盘票'],
])(
  '%s：新建与编辑取消后保留筛选、分页和锚点',
  async (tab, heading, createLabel, path, createTitle, editTitle) => {
    const origin = `/admin/${tab}?page=2&pageSize=20#results`
    renderAppAt(origin)
    await screen.findByRole('heading', { name: heading }, { timeout: 5000 })
    const edit = await screen.findByRole('link', { name: '编辑' })
    expect(screen.getAllByRole('link', { name: '编辑' })).toHaveLength(1)
    for (const [entry, title, suffix] of [
      [createLabel, createTitle, '/new'],
      ['编辑', editTitle, '/1001/edit'],
    ]) {
      fireEvent.click(entry === '编辑' ? edit : screen.getByRole('link', { name: entry }))
      const modal = await screen.findByRole('dialog', { name: title }, { timeout: 5000 })
      expect(window.location.pathname).toBe(path + suffix)
      fireEvent.click(within(modal).getByRole('button', { name: '取消' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(window.location.pathname + window.location.search + window.location.hash).toBe(origin)
    }
  }
)
it('普通账号直达后台新建仍可从拒绝页返回', async () => {
  api.json('/api/auth/me', { user: { uid: 'user', publicId: '13', role: 'user' } })
  renderAppAt('/admin/events/new')
  const panel = await screen.findByRole('dialog', { name: '访问受限' }, { timeout: 5000 })
  fireEvent.click(within(panel).getByRole('button', { name: '取消' }))
  expect(await screen.findByText('当前账号没有权限访问此页面。')).toBeVisible()
  expect(window.location.pathname).toBe('/admin/events')
})
it.each(['直达新建', '从保留的列表进入新建'])('%s：保存后管理列表显示创建的活动', async (entry) => {
  const events: (typeof contentRow)[] = []
  api.handlers.set('/api/admin/events', (_req, res) =>
    res.end(JSON.stringify({ data: events, total: events.length }))
  )
  api.handlers.set('/api/events', async (req, res) => {
    const event = { ...contentRow, ...(await readBody(req)) }
    events.push(event)
    res.end(JSON.stringify({ event }))
  })
  api.json('/api/events/tags', { tags: [] })
  const origin = '/admin/events?includeDeleted=true'
  if (entry === '直达新建') renderAppAt('/admin/events/new')
  else {
    renderAppAt(origin)
    fireEvent.click(await screen.findByRole('link', { name: '新增活动' }))
  }
  const title = await screen.findByPlaceholderText('活动标题', {}, { timeout: 5000 })
  fireEvent.change(title, { target: { value: '新活动' } })
  fireEvent.change(screen.getByLabelText('时间状态'), { target: { value: 'pending' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(
    () => {
      expect(window.location.pathname).toBe('/admin/events')
      const link = screen.getByRole('link', { name: '新活动' })
      expect(link).toBeVisible()
      expect(link).toHaveAttribute('href', `/events/${contentRow.slug}`)
    },
    { timeout: 5000 }
  )
  if (entry !== '直达新建') expect(window.location.pathname + window.location.search).toBe(origin)
  expect(events).toMatchObject([{ title: '新活动', timeStatus: 'pending' }])
})
