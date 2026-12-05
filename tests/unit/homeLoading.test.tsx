import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DefaultHome } from '../../src/pages/home/DefaultHome'
import { MusicProvider } from '../../src/context/MusicContext'
import { clearApiCache } from '../../src/lib/apiClient'
import { createLocalApi, type LocalApi } from '../setup/localApi'
import { deferred } from '../setup/deferred'

let api: LocalApi

beforeEach(async () => {
  clearApiCache()
  api = await createLocalApi()
  vi.stubGlobal('fetch', api.fetch)
  api.json('/api/events', { events: [] })
  api.json('/api/music', { songs: [] })
  api.json('/api/albums', { albums: [] })
  api.json('/api/galleries', { galleries: [] })
})
afterEach(async () => {
  cleanup()
  await api.close()
  vi.unstubAllGlobals()
  clearApiCache()
})

function renderHome(explore = false) {
  return render(
    <StrictMode>
      <MemoryRouter>
        <MusicProvider>
          <Routes>
            <Route path="/" element={<DefaultHome explore={explore} />} />
            <Route path="/music" element={<h1>音乐作品</h1>} />
          </Routes>
        </MusicProvider>
      </MemoryRouter>
    </StrictMode>
  )
}

describe('首页分区加载', () => {
  it.each([
    ['/api/galleries', '暂无已发布图集', '暂无曲目'],
    ['/api/music', '暂无曲目', '暂无已发布图集'],
  ])('%s 延迟时其他区域独立显示', async (path, pending, ready) => {
    const gate = deferred<void>()
    api.handlers.set(path, async (_req, res) => {
      await gate.promise
      res.end(JSON.stringify(path === '/api/music' ? { songs: [] } : { galleries: [] }))
    })
    renderHome()
    expect(await screen.findByText('暂无活动')).toBeVisible()
    expect(await screen.findByText(ready)).toBeVisible()
    expect(screen.queryByText(pending)).not.toBeInTheDocument()
    await act(async () => {
      gate.resolve()
      await gate.promise
    })
    expect(await screen.findByText(pending)).toBeVisible()
  })

  it('图集失败后只重试图集，其他未完成请求仍能提交', async () => {
    const gate = deferred<void>()
    api.handlers.set('/api/music', async (_req, res) => {
      await gate.promise
      res.end(JSON.stringify({ songs: [] }))
    })
    api.json('/api/galleries', { error: '暂不可用' }, 503)
    renderHome()
    expect(await screen.findByText('图集暂时无法加载。')).toBeVisible()
    expect(await screen.findByText('暂无活动')).toBeVisible()
    api.json('/api/galleries', { galleries: [] })
    await userEvent.click(screen.getByRole('button', { name: '重新加载' }))
    expect(await screen.findByText('暂无已发布图集')).toBeVisible()
    await act(async () => {
      gate.resolve()
      await gate.promise
    })
    expect(await screen.findByText('暂无曲目')).toBeVisible()
    expect(screen.getByText('暂无专辑')).toBeVisible()
    expect(api.requests.filter((path) => path !== '/api/galleries').sort()).toEqual([
      '/api/albums',
      '/api/events',
      '/api/music',
    ])
  })

  it('卸载后的旧请求不覆盖重新挂载的页面', async () => {
    const gate = deferred<void>()
    api.handlers.set('/api/events', async (_req, res) => {
      await gate.promise
      res.end(
        JSON.stringify({ events: [{ id: 'old', slug: 'old', title: '旧活动', timeSlots: [] }] })
      )
    })
    const first = renderHome()
    await waitFor(() => expect(api.requests).toContain('/api/events'))
    first.unmount()
    clearApiCache()
    api.json('/api/events', {
      events: [{ id: 'new', slug: 'new', title: '新活动', timeSlots: [] }],
    })
    renderHome()
    expect(await screen.findByText('新活动')).toBeVisible()
    await act(async () => {
      gate.resolve()
      await gate.promise
    })
    expect(screen.getByText('新活动')).toBeVisible()
    expect(screen.queryByText('旧活动')).not.toBeInTheDocument()
  })
})

it('新近曲目支持暂停、继续和切歌，无音源曲目不能误播下一首', async () => {
  const user = userEvent.setup()
  api.json('/api/music', {
    songs: ['春日', '听风', '尾声'].map((title, i) => ({
      docId: `song-${i}`,
      title,
      artists: ['黄诗扶'],
      audioUrl: i < 2 ? `/${i}.mp3` : '',
    })),
  })
  renderHome()
  await user.click(await screen.findByRole('button', { name: '播放 春日' }))
  await user.click(screen.getByRole('button', { name: '暂停 春日' }))
  await user.click(screen.getByRole('button', { name: '播放 春日' }))
  expect(screen.getByRole('button', { name: '暂停 春日' })).toBeEnabled()
  await user.click(screen.getByRole('button', { name: '播放 听风' }))
  expect(screen.getByRole('button', { name: '播放 春日' })).toBeVisible()
  expect(screen.getByRole('button', { name: '暂停 听风' })).toBeVisible()
  expect(screen.getByRole('button', { name: '尾声 暂无可播放音源' })).toBeDisabled()
})

it.each(['封面迟到', '没有封面', '没有专辑', '请求失败'])(
  '音乐导览在%s时仍能探索音乐',
  async (scenario) => {
    const ready = deferred<void>()
    api.handlers.set('/api/albums', async (_req, res) => {
      await ready.promise
      if (scenario === '请求失败') res.statusCode = 503
      const albums =
        scenario === '没有专辑'
          ? []
          : [
              {
                docId: 'a1',
                slug: '17',
                title: '听风',
                artist: '黄诗扶',
                cover: scenario === '封面迟到' ? '/cover.jpg' : '',
                coverThumbnail: scenario === '封面迟到' ? '/cover-thumb.jpg' : '',
              },
            ]
      res.end(JSON.stringify(scenario === '请求失败' ? { error: '暂不可用' } : { albums }))
    })
    renderHome(true)
    const hero = within(screen.getByRole('region', { name: '黄诗扶' }))
    expect(hero.getByText('专辑封面')).toBeVisible()
    expect(hero.getByRole('link', { name: '探索音乐' })).toBeVisible()
    await act(async () => ready.resolve())
    if (scenario === '封面迟到') {
      const cover = await hero.findByAltText('听风')
      expect(cover).toHaveAttribute('src', '/cover.jpg')
      expect(cover).toHaveAttribute('loading', 'eager')
      expect(cover).toHaveAttribute('fetchpriority', 'high')
      fireEvent.error(cover)
    } else if (scenario === '请求失败')
      expect(await screen.findByText('专辑暂时无法加载。')).toBeVisible()
    else
      expect(await screen.findByText(scenario === '没有专辑' ? '暂无专辑' : '听风')).toBeVisible()
    expect(hero.getByText('专辑封面')).toBeVisible()
    expect(await screen.findByText('暂无活动')).toBeVisible()
    await userEvent.click(hero.getByRole('link', { name: '探索音乐' }))
    expect(screen.getByRole('heading', { name: '音乐作品' })).toBeVisible()
  }
)
