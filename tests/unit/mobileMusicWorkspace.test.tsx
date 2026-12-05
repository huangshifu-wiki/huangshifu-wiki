// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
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

async function prepare() {
  api = await createLocalApi()
  vi.stubGlobal('fetch', api.fetch)
  const original = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((q) =>
    q === '(min-width: 48rem)' ? { ...original(q), matches: false } : original(q)
  )
  api.json('/api/auth/me', {
    user: { uid: 'editor', publicId: '12', displayName: '编辑', role: 'admin' },
  })
  api.json('/api/setup/status', { initialized: true, requiresSetup: false })
  api.json('/api/users/me', { profile: {} })
  api.json('/api/notifications', { notifications: [], unreadCount: 0 })
  api.json('/api/admin/review-queue/count', { count: 0 })
  api.json('/api/config/features', {})
  api.json('/api/events/tags', { tags: [] })
  window.history.replaceState(null, '', '/admin/music')
}

it.each([false, true])('保存作品后保留勾选和旧行；刷新失败：%s', async (fail) => {
  await prepare()
  const song = {
    docId: 'db-song',
    slug: '17',
    title: '春日',
    artists: ['黄诗扶'],
    album: '',
    cover: '',
    audioUrl: '',
    lyric: '已保存的歌词',
  }
  let saved = false
  let resume: () => void
  const pause = new Promise<void>((resolve) => {
    resume = resolve
  })
  api.handlers.set('/api/admin/music', async (_req, res) => {
    if (saved) await pause
    if (saved && fail) {
      res.statusCode = 503
      res.end(JSON.stringify({ error: '作品列表刷新失败' }))
      return
    }
    res.end(JSON.stringify({ data: [song], total: 1 }))
  })
  api.json('/api/admin/albums', { data: [], total: 0 })
  api.json('/api/music/17', { song })
  api.json('/api/music/tags', { tags: [] })
  api.handlers.set('/api/music/db-song', async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    song.title = JSON.parse(Buffer.concat(chunks).toString()).title
    saved = true
    res.end('{}')
  })
  render(
    <ToastProvider>
      <App />
    </ToastProvider>
  )
  fireEvent.click(await screen.findByRole('checkbox', { name: '选择 春日' }, { timeout: 5000 }))
  fireEvent.click(screen.getByRole('button', { name: '编辑' }))
  fireEvent.change(await screen.findByPlaceholderText('歌曲名称'), { target: { value: '秋声' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(await screen.findByRole('link', { name: '春日' })).toBeVisible()
  expect(screen.getByRole('checkbox', { name: '选择 春日' })).toBeChecked()
  await act(async () => resume())
  if (fail) {
    expect(await screen.findByText('作品列表刷新失败')).toBeVisible()
    expect(screen.getByRole('link', { name: '春日' })).toBeVisible()
  } else {
    expect(await screen.findByRole('link', { name: '秋声' })).toBeVisible()
    expect(screen.getByRole('checkbox', { name: '选择 秋声' })).toBeChecked()
  }
  expect(window.location.pathname).toBe('/admin/music')
})
