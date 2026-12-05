import '../setup/tests-setup'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DialogProvider } from '../../src/components/Dialog'
import { ToastProvider } from '../../src/components/Toast'
import { clearApiCache } from '../../src/lib/apiClient'
import AdminBackups from '../../src/pages/Admin/AdminBackups'
import { AdminMusicPage } from '../../src/pages/Admin/AdminMusicPage'
import { AdminReviews } from '../../src/pages/Admin/AdminReviews'
import Tickets from '../../src/pages/Tickets'
import { deferred } from '../setup/deferred'
import { createLocalApi, type LocalApi } from '../setup/localApi'

let api: LocalApi

beforeEach(async () => {
  clearApiCache()
  api = await createLocalApi()
  vi.stubGlobal('fetch', api.fetch)
})

afterEach(async () => {
  cleanup()
  await api.close()
  vi.unstubAllGlobals()
  clearApiCache()
})

it.each([
  {
    path: '/tickets',
    page: <Tickets />,
    endpoint: '/api/ticket-listings',
    response: { listings: [], totalPages: 1 },
    query: 'q',
    heading: '盘票',
    action: '搜索',
    empty: '暂无符合条件的盘票信息',
  },
  {
    path: '/admin/reviews',
    page: <AdminReviews />,
    endpoint: '/api/admin/review-queue',
    response: { items: [], total: 0 },
    query: 'type',
    heading: '审核队列',
    action: '百科待审',
    empty: '当前没有待审核内容',
  },
])('$heading 从空结果发起请求时保留操作控件', async (scenario) => {
  const { path, page, endpoint, response, query, heading, action, empty } = scenario
  const request = deferred<() => void>()
  let delayed = false
  api.json('/api/ticket-listings/events', { events: [] })
  api.handlers.set(endpoint, (req, res) => {
    const value = new URL(req.url!, 'http://localhost').searchParams.get(query)
    const send = () => res.end(JSON.stringify(response))
    if (value && value !== 'all' && !delayed) {
      delayed = true
      request.resolve(send)
    } else send()
  })
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={`${path}/*`} element={page} />
      </Routes>
    </MemoryRouter>
  )

  await screen.findByText(empty)
  const user = userEvent.setup()
  const title = screen.getByRole('heading', { name: heading })
  const button = screen.getByRole('button', { name: action })
  if (query === 'q') await user.type(screen.getByRole('searchbox', { name: '关键词' }), '现场')
  await user.click(button)

  const send = await request.promise
  expect(screen.getByRole('heading', { name: heading })).toBe(title)
  expect(screen.getByRole('button', { name: action })).toBe(button)
  expect(button).toHaveFocus()
  expect(screen.queryByRole('status', { name: '加载中' })).not.toBeInTheDocument()
  expect(screen.queryByText(empty)).not.toBeInTheDocument()
  if (query === 'type') {
    await user.click(screen.getByRole('button', { name: '刷新队列' }))
    await screen.findByText(empty)
    send()
  } else {
    send()
    await screen.findByText(empty)
  }
})

it.each([
  { tab: 'songs', endpoint: '/api/admin/music', empty: '暂无歌曲' },
  { tab: 'albums', endpoint: '/api/admin/albums', empty: '暂无专辑' },
])('$empty 时新筛选接管正在刷新中的列表', async ({ tab, endpoint, empty }) => {
  const refreshing = deferred<void>()
  const cancelled = deferred<void>()
  let refresh = false
  api.json('/api/admin/music', { data: [], total: 0 })
  api.json('/api/admin/albums', { data: [], total: 0 })
  api.handlers.set(endpoint, (req, res) => {
    const query = new URL(req.url!, 'http://localhost').searchParams.get('q')
    if (query) {
      res.end(JSON.stringify({ data: [{ docId: 'filtered', title: '筛选结果' }], total: 1 }))
    } else if (refresh) {
      res.once('close', () => cancelled.resolve())
      refreshing.resolve()
    } else {
      res.end(JSON.stringify({ data: [], total: 0 }))
    }
  })
  render(
    <MemoryRouter initialEntries={[`/admin/music?musicTab=${tab}`]}>
      <DialogProvider>
        <ToastProvider>
          <AdminMusicPage />
        </ToastProvider>
      </DialogProvider>
    </MemoryRouter>
  )

  await screen.findByText(empty)
  const user = userEvent.setup()
  refresh = true
  await user.click(screen.getByRole('button', { name: '刷新' }))
  await refreshing.promise
  expect(screen.getByRole('status')).toHaveTextContent('列表加载中')
  expect(screen.queryByText(empty)).not.toBeInTheDocument()

  await user.type(screen.getByRole('textbox', { name: '关键词' }), '现场{Enter}')
  expect(await screen.findByText('筛选结果')).toBeInTheDocument()
  await cancelled.promise
  expect(screen.queryByText('列表加载中')).not.toBeInTheDocument()
})

it('创建成功后取消早先的备份列表刷新', async () => {
  const endpoint = '/api/admin/backup/list'
  api.json(endpoint, { backups: [] })
  api.json('/api/admin/backup/create', {
    backup: {
      filename: 'created.zip',
      createdAt: '2026-01-01T00:00:00Z',
      sizeFormatted: '1 KB',
    },
  })
  render(
    <ToastProvider>
      <AdminBackups />
    </ToastProvider>
  )
  await screen.findByText('暂无备份记录')

  const started = deferred<void>()
  const cancelled = deferred<void>()
  api.handlers.set(endpoint, (_req, res) => {
    res.once('close', () => cancelled.resolve())
    started.resolve()
  })
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: '刷新' }))
  await started.promise
  await user.click(screen.getByRole('button', { name: '创建备份' }))
  const panel = screen.getByRole('dialog', { name: '创建备份' })
  await user.click(within(panel).getByRole('button', { name: '创建备份' }))

  await screen.findByText('created.zip')
  await cancelled.promise
  expect(screen.queryByText('暂无备份记录')).not.toBeInTheDocument()
})

it('删除请求在专辑页完成后更新歌曲计数', async () => {
  const deletion = deferred<() => void>()
  let deleted = false
  api.handlers.set('/api/admin/music', (_req, res) => {
    const data = deleted ? [] : [{ docId: 'song', title: '待删除歌曲' }]
    res.end(JSON.stringify({ data, total: data.length }))
  })
  api.json('/api/admin/albums', { data: [], total: 0 })
  api.handlers.set('/api/admin/music/song', (_req, res) => {
    deletion.resolve(() => {
      deleted = true
      res.end(JSON.stringify({ ok: true }))
    })
  })
  render(
    <MemoryRouter initialEntries={['/admin/music']}>
      <DialogProvider>
        <ToastProvider>
          <AdminMusicPage />
        </ToastProvider>
      </DialogProvider>
    </MemoryRouter>
  )
  await screen.findByText('待删除歌曲')
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: '删除' }))
  const dialog = screen.getByRole('alertdialog')
  await user.click(within(dialog).getByRole('button', { name: '删除' }))
  const finish = await deletion.promise
  await user.click(screen.getByRole('button', { name: '专辑 (0)' }))
  await screen.findByText('暂无专辑')
  expect(screen.getByRole('button', { name: '歌曲 (1)' })).toBeInTheDocument()
  finish()
  await screen.findByRole('button', { name: '歌曲 (0)' })
  expect(screen.getByText('暂无专辑')).toBeInTheDocument()
})
