// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { closeAppApi, createAppApi, readBody, renderAppAt } from '../setup/localApp'
import type { LocalApi } from '../setup/localApi'

const adminWiki = '/admin/wiki?page=2&pageSize=20#results'
const existingWiki = {
  id: 'wiki-1',
  slug: 'existing-page',
  title: '已保存条目',
  content: '已保存正文',
  category: 'general',
  status: 'draft',
  tags: [],
  relations: [],
  authorUid: 'editor-1',
  lastEditorUid: 'editor-1',
}
let api: LocalApi
const currentUrl = () => window.location.pathname + window.location.search + window.location.hash
const fill = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } })

async function start(origin: string) {
  api = await createAppApi(origin.startsWith('/admin/') ? 'admin' : 'user')
  vi.stubGlobal('innerWidth', 360)
}
afterEach(async () => closeAppApi(api))

async function setupWiki(origin: string) {
  await start(origin)
  const pages: (typeof existingWiki)[] = []
  api.json('/api/wiki/categories', { categories: [{ id: 'general', name: '通用' }] })
  api.json('/api/wiki/tags', { tags: [] })
  api.handlers.set('/api/wiki', async (req, res) => {
    if (req.method === 'POST') {
      const page = { ...existingWiki, ...(await readBody(req)), slug: 'new-page' }
      pages.push(page)
      res.end(JSON.stringify({ page }))
    } else res.end(JSON.stringify({ pages, total: pages.length }))
  })
  api.handlers.set('/api/admin/wiki', (_req, res) =>
    res.end(JSON.stringify({ data: pages, total: 40 + pages.length }))
  )
  api.handlers.set('/api/wiki/new-page', (_req, res) => res.end(JSON.stringify({ page: pages[0] })))
  return pages
}

async function createWikiDraft(origin: string) {
  renderAppAt(origin)
  fireEvent.click(
    await screen.findByRole(
      'link',
      {
        name: origin === adminWiki ? '新增百科' : '创建页面',
      },
      { timeout: 5000 }
    )
  )
  const form = within(await screen.findByRole('dialog', { name: '创建新百科' }, { timeout: 5000 }))
  await form.findByRole('option', { name: '通用' })
  fill(form.getByRole('textbox', { name: /^标题/ }), '新条目')
  fill(await form.findByRole('textbox', { name: '内容 (Markdown)' }), '百科正文')
  fireEvent.click(form.getByRole('button', { name: '保存草稿' }))
  return form
}

const ticketListing = {
  id: 'ticket-1',
  slug: '1001',
  type: 'offer',
  eventId: null,
  customEventName: '巡演',
  eventName: '巡演',
  eventSlug: null,
  eventLocation: null,
  quantity: 1,
  ticketTier: '一层',
  seat: '',
  authorUid: 'editor-1',
  authorPublicId: null,
  authorName: '测试用户',
  status: 'draft',
  reviewNote: null,
  reviewedAt: null,
  isDeleted: false,
  deletedAt: null,
  deletedBy: null,
  deletionReason: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  description: '',
  contact: '微信：ticket-contact',
}

it.each([
  ['/wiki?category=general', '/wiki/new-page'],
  [adminWiki, adminWiki],
])('保存百科草稿后按 %s 来源导航，显示写入的条目', async (origin, destination) => {
  const pages = await setupWiki(origin)
  await createWikiDraft(origin)
  await waitFor(
    () => {
      expect(currentUrl()).toBe(destination)
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(
        screen.getByRole(origin === adminWiki ? 'link' : 'heading', { name: '新条目' })
      ).toBeVisible()
    },
    { timeout: 5000 }
  )
  expect(pages).toMatchObject([{ title: '新条目', content: '百科正文', status: 'draft' }])
})

it('后台创建百科保存失败，仍可在原表单继续编辑', async () => {
  const pages = await setupWiki(adminWiki)
  api.json('/api/wiki', { error: '保存失败' }, 503)
  const form = await createWikiDraft(adminWiki)
  expect(await form.findByRole('alert')).toHaveTextContent('保存失败')
  expect(form.getByRole('textbox', { name: /^标题/ })).toHaveValue('新条目')
  expect(form.getByRole('textbox', { name: '内容 (Markdown)' })).toHaveValue('百科正文')
  expect(currentUrl()).toBe('/wiki/new')
  expect(pages).toEqual([])
})

it('百科编辑读取失败时没有可提交的表单；重试后读到原条目', async () => {
  const path = '/wiki/existing-page/edit'
  await setupWiki(path)
  const detail = '/api/wiki/existing-page'
  api.json(detail, { error: '条目暂不可用' }, 503)
  renderAppAt(path)
  const editor = within(await screen.findByRole('dialog', { name: '编辑百科' }, { timeout: 5000 }))
  expect(await editor.findByRole('alert')).toHaveTextContent('条目暂不可用')
  expect(editor.queryByRole('button', { name: '保存草稿' })).toBeNull()
  expect(editor.queryByRole('textbox', { name: /^标题/ })).toBeNull()
  api.json(detail, { page: existingWiki })
  fireEvent.click(editor.getByRole('button', { name: '重新加载' }))
  expect(await editor.findByRole('textbox', { name: /^标题/ })).toHaveValue(existingWiki.title)
  expect(currentUrl()).toBe(path)
})

it.each([
  ['/tickets', '发布盘票'],
  ['/admin/ticket-listings', '新增盘票'],
])('从 %s 连续保存同一份盘票草稿，关闭后回到来源页码', async (base, entry) => {
  const origin = `${base}?page=2&pageSize=20`
  await start(origin)
  const records: (typeof ticketListing)[] = []
  api.json('/api/ticket-listings/events', { events: [] })
  api.handlers.set('/api/ticket-listings', async (req, res) => {
    if (req.method === 'POST') {
      const listing = { ...ticketListing, ...(await readBody(req)) }
      records.push(listing)
      res.end(JSON.stringify({ listing }))
    } else res.end(JSON.stringify({ listings: [], totalPages: 2 }))
  })
  api.handlers.set('/api/admin/ticket-listings', (_req, res) =>
    res.end(JSON.stringify({ data: records, total: 40 + records.length }))
  )
  api.handlers.set(`/api/ticket-listings/${ticketListing.slug}`, (_req, res) =>
    res.end(JSON.stringify({ listing: records[0] }))
  )
  api.handlers.set(`/api/ticket-listings/${ticketListing.id}`, async (req, res) => {
    if (req.method === 'PUT') Object.assign(records[0], await readBody(req))
    res.end(JSON.stringify({ listing: records[0] }))
  })
  renderAppAt(origin)
  fireEvent.click(await screen.findByRole('link', { name: entry }, { timeout: 5000 }))
  const create = within(await screen.findByRole('dialog', { name: '发布盘票' }, { timeout: 5000 }))
  fill(create.getByRole('combobox', { name: '活动来源' }), 'custom')
  fill(create.getByRole('textbox', { name: '自定义活动名称' }), '巡演')
  fill(create.getByRole('textbox', { name: '票档' }), '一层')
  fill(create.getByRole('textbox', { name: '联系方式' }), '站内联系')
  fireEvent.click(create.getByRole('button', { name: '保存草稿' }))
  const edit = within(await screen.findByRole('dialog', { name: '编辑盘票' }, { timeout: 5000 }))
  expect(await edit.findByRole('textbox', { name: '自定义活动名称' })).toHaveValue('巡演')
  expect(currentUrl()).toBe(`/tickets/${ticketListing.slug}/edit`)
  fill(edit.getByRole('textbox', { name: '联系方式' }), '新联系方式')
  fireEvent.click(edit.getByRole('button', { name: '保存草稿' }))
  await waitFor(() => {
    expect(records).toMatchObject([
      { customEventName: '巡演', contact: '新联系方式', status: 'draft' },
    ])
    expect(edit.getByRole('button', { name: '取消' })).toBeEnabled()
  })
  fireEvent.click(edit.getByRole('button', { name: '取消' }))
  await waitFor(() => {
    expect(currentUrl()).toBe(origin)
    expect(screen.queryByRole('dialog')).toBeNull()
    if (base === '/admin/ticket-listings')
      expect(screen.getByRole('link', { name: '巡演' })).toHaveAttribute('href', '/tickets/1001')
    else expect(screen.queryByRole('link', { name: '巡演' })).toBeNull()
  })
})
