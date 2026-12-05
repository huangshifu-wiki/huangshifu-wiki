// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import App from '../../src/App'
import { ToastProvider } from '../../src/components/Toast'
import { clearApiCache } from '../../src/lib/apiClient'
import { resetAuthStateForTests } from '../../src/lib/auth'
import { createLocalApi, type LocalApi } from '../setup/localApi'

let api: LocalApi
afterEach(async () => {
  cleanup()
  await api.close()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  clearApiCache()
  resetAuthStateForTests()
  window.history.replaceState(null, '', '/')
})

async function mount(path: string, role: 'user' | 'admin' = 'admin') {
  api = await createLocalApi()
  vi.stubGlobal('fetch', api.fetch)
  const original = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((q) =>
    q === '(min-width: 48rem)' ? { ...original(q), matches: false } : original(q)
  )
  const event = {
    id: 'event-17',
    slug: '17',
    title: '春日演出',
    timeSlots: [],
    timeStatus: 'pending',
    ticketPrices: [],
    saleTimes: [],
    lineup: [],
    externalLinks: [],
    relatedLinks: [],
    posters: [],
  }
  api.json('/api/auth/me', { user: { uid: 'editor', publicId: '12', displayName: '编辑', role } })
  api.json('/api/setup/status', { initialized: true, requiresSetup: false })
  api.json('/api/users/me', { profile: {} })
  api.json('/api/notifications', { notifications: [], unreadCount: 0 })
  api.json('/api/admin/review-queue/count', { count: 0 })
  api.json('/api/config/features', {})
  api.json('/api/events/tags', { tags: [] })
  api.json('/api/admin/events/event-17', { item: event })
  api.handlers.set('/api/admin/events', (_req, res) =>
    res.end(JSON.stringify({ data: [event], total: 1 }))
  )
  api.json('/api/events/event-17', { error: '保存暂不可用' }, 503)
  window.history.replaceState(null, '', path)
  render(
    <ToastProvider>
      <App />
    </ToastProvider>
  )
  return event
}

it('手机活动编辑保存失败时保留草稿，重试后仍在原筛选列表', async () => {
  const event = await mount('/admin/events?includeDeleted=true')
  fireEvent.click(await screen.findByRole('button', { name: '编辑' }, { timeout: 5000 }))
  const input = await screen.findByDisplayValue('春日演出')
  fireEvent.change(input, { target: { value: '秋日专场' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(await screen.findByText('保存暂不可用')).toBeVisible()
  expect(input).toHaveValue('秋日专场')
  api.handlers.set('/api/events/event-17', async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    event.title = JSON.parse(Buffer.concat(chunks).toString()).title
    res.end(JSON.stringify({ event }))
  })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(await screen.findByRole('link', { name: '秋日专场' })).toBeVisible()
  expect(window.location.pathname + window.location.search).toBe(
    '/admin/events?includeDeleted=true'
  )
})

it('冷启动编辑可保留修改，确认放弃后回管理列表', async () => {
  await mount('/admin/events/event-17/edit')
  const input = await screen.findByDisplayValue('春日演出')
  fireEvent.change(input, { target: { value: '未提交的标题' } })
  fireEvent.click(screen.getAllByRole('button', { name: '取消' }).at(-1)!)
  await screen.findByRole('button', { name: '留在本页' })
  await act(async () => window.history.back())
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(screen.getByDisplayValue('未提交的标题')).toBeVisible()
  fireEvent.click(screen.getAllByRole('button', { name: '取消' }).at(-1)!)
  fireEvent.click(await screen.findByRole('button', { name: '离开' }))
  expect(await screen.findByRole('link', { name: '春日演出' })).toBeVisible()
  expect(window.location.pathname).toBe('/admin/events')
})
it('普通账号直达活动编辑不能读取记录或提交', async () => {
  await mount('/admin/events/event-17/edit', 'user')
  expect(await screen.findByRole('dialog', { name: '访问受限' })).toBeVisible()
  expect(screen.queryByRole('button', { name: '保存' })).toBeNull()
  expect(api.requests).not.toContain('/api/admin/events/event-17')
})

it('手机后台从侧栏打开授权的栏目，导航不会跳到目录页', async () => {
  await mount('/admin/events')
  await screen.findByRole('link', { name: '春日演出' }, { timeout: 5000 })
  fireEvent.click(screen.getByRole('button', { name: '打开管理菜单' }))
  expect(screen.getByRole('button', { name: '关闭管理菜单' })).toBeVisible()
  expect(screen.queryByRole('link', { name: '数据库备份' })).toBeNull()
  fireEvent.click(screen.getByRole('link', { name: '活动管理' }))
  expect(screen.getByRole('button', { name: '打开管理菜单' })).toBeVisible()
  expect(screen.getByRole('link', { name: '春日演出' })).toBeVisible()
  expect(window.location.pathname).toBe('/admin/events')
})
