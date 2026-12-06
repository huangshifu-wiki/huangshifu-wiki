// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../../src/components/ui'
import { clearApiCache } from '../../src/lib/apiClient'
import { createLocalApi, type LocalApi } from '../setup/localApi'
import More from '../../src/pages/More'
import Videos from '../../src/pages/Videos'
import type { VideoItem } from '../../src/types/entities'

let api: LocalApi

const baseVideos: VideoItem[] = [
  {
    id: 'video-1',
    title: '春日音乐会现场',
    platforms: [
      { label: 'B站', url: 'https://www.bilibili.com/video/BV1xx411c7mD' },
      { label: 'YouTube', url: 'https://www.youtube.com/watch?v=example' },
    ],
    videoTime: '2025-05-01T19:30',
    description: '高清现场片段整理',
    note: '含多机位切换说明',
    tags: ['现场', '音乐会'],
    coverAssetId: null,
    coverUrl: null,
    coverName: null,
    coverThumbnailUrl: null,
    coverThumbnailStatus: null,
    createdByUid: 'admin-1',
    createdByName: '管理员',
    updatedByUid: null,
    updatedByName: null,
    createdAt: '2025-05-01T10:00:00.000Z',
    updatedAt: '2025-05-01T10:00:00.000Z',
  },
  {
    id: 'video-2',
    title: '微博直播切片',
    platforms: [{ label: '微博', url: '' }],
    videoTime: '2025-04-20',
    description: '晚间闲聊切片',
    note: '无原链接仅存档',
    tags: ['直播'],
    coverAssetId: null,
    coverUrl: null,
    coverName: null,
    coverThumbnailUrl: null,
    coverThumbnailStatus: null,
    createdByUid: 'admin-1',
    createdByName: '管理员',
    updatedByUid: null,
    updatedByName: null,
    createdAt: '2025-04-20T10:00:00.000Z',
    updatedAt: '2025-04-20T10:00:00.000Z',
  },
]

function renderWithRoutes(initialEntries: string[]) {
  window.history.replaceState(null, '', initialEntries[0])
  return render(
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/more" element={<More />} />
          <Route path="/videos" element={<Videos />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  )
}

describe('Videos 页面与更多入口', () => {
  beforeEach(async () => {
    clearApiCache()
    api = await createLocalApi()
    vi.stubGlobal('fetch', api.fetch)
    api.json('/api/videos/platforms', { platforms: ['B站', '微博'] })
    api.json('/api/videos/tags', { tags: ['现场', '直播'] })
    for (const video of baseVideos) api.json(`/api/videos/${video.id}`, { video })
    api.json('/api/videos/missing-id', { error: '视频不存在或已删除' }, 404)
    api.handlers.set('/api/videos', (req, res) => {
      const query = new URL(req.url!, 'http://localhost').searchParams
      const platform = query.get('platform')
      const videos = baseVideos.filter(
        (v) => !platform || v.platforms.some((p) => p.label === platform)
      )
      res.end(
        JSON.stringify({
          videos,
          total: videos.length,
          page: 1,
          limit: 12,
          totalPages: 3,
          hasMore: true,
        })
      )
    })
  })
  afterEach(async () => {
    cleanup()
    await api.close()
    vi.unstubAllGlobals()
    clearApiCache()
    window.history.replaceState(null, '', '/')
  })

  it('从「更多」页面点击「视频」进入视频列表页并展示视频', async () => {
    renderWithRoutes(['/more'])
    const videoEntry = screen.getByRole('link', { name: '视频' })
    expect(videoEntry).toHaveAttribute('href', '/videos')

    fireEvent.click(videoEntry)

    expect(await screen.findByText('春日音乐会现场')).toBeInTheDocument()
    expect(screen.getByText('微博直播切片')).toBeInTheDocument()
  })

  it('支持按平台筛选与时间排序切换', async () => {
    renderWithRoutes(['/videos'])
    expect(await screen.findByText('春日音乐会现场')).toBeInTheDocument()

    const platformGroup = screen.getByRole('group', { name: '筛选平台' })
    const weiboButton = within(platformGroup).getByRole('button', { name: '微博' })
    fireEvent.click(weiboButton)

    await waitFor(() => {
      expect(screen.queryByText('春日音乐会现场')).not.toBeInTheDocument()
    })
    expect(screen.getByText('微博直播切片')).toBeInTheDocument()

    const sortButton = screen.getByRole('button', { name: /时间倒序/ })
    fireEvent.click(sortButton)

    await waitFor(() => {
      expect(new URLSearchParams(window.location.search).get('sortOrder')).toBe('asc')
      expect(weiboButton).toHaveAttribute('aria-pressed', 'true')
    })
  })

  it('点击视频卡片弹出详情，展示简介、备注与各平台外链，卡片本身保持简洁不展示简介', async () => {
    renderWithRoutes(['/videos?platform=B站&page=2'])
    const cardButton = await screen.findByRole('button', { name: /春日音乐会现场/ })
    // 列表卡片只展示日期，不展示星期几、具体时间与冗长简介
    expect(cardButton).toHaveTextContent('2025-05-01')
    expect(cardButton).not.toHaveTextContent(/周四|19:30|高清现场片段整理/)
    cardButton.focus()
    fireEvent.click(cardButton)

    expect(await screen.findByText('含多机位切换说明')).toBeInTheDocument()
    expect(screen.getByText('高清现场片段整理')).toBeInTheDocument()
    // 详情弹窗展示日期与时间，但不展示星期几
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('2025-05-01 19:30')
    expect(dialog).not.toHaveTextContent(/周四/)
    const watchLink = screen.getByRole('link', { name: 'B站' })
    expect(watchLink).toHaveAttribute('href', 'https://www.bilibili.com/video/BV1xx411c7mD')
    expect(watchLink).toHaveAttribute('target', '_blank')
    expect(screen.getByRole('link', { name: 'YouTube' })).toHaveAttribute(
      'href',
      'https://www.youtube.com/watch?v=example'
    )
    await act(async () => window.history.back())
    await waitFor(() => expect(cardButton).toHaveFocus())
    expect(new URLSearchParams(window.location.search).get('page')).toBe('2')
    expect(screen.getByRole('button', { name: 'B站', pressed: true })).toBeInTheDocument()
  })

  it('在详情弹窗点击标签会关闭弹窗并按该标签筛选，筛选无结果时可一键重置', async () => {
    renderWithRoutes(['/videos'])
    fireEvent.click(await screen.findByRole('button', { name: /春日音乐会现场/ }))
    const tagButton = await screen.findByRole('button', { name: '#现场' })
    fireEvent.click(tagButton)

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(new URLSearchParams(window.location.search).getAll('tag')).toEqual(['现场'])
    })

    // 切到不存在匹配项的平台，验证空状态重置按钮
    api.json('/api/videos', { videos: [], total: 0, page: 1, limit: 12, totalPages: 1 })
    fireEvent.click(screen.getByRole('button', { name: '微博' }))
    const resetButton = await screen.findByRole('button', { name: '重置筛选' })
    fireEvent.click(resetButton)

    await waitFor(() => {
      expect(window.location.search).toBe('')
    })
  })

  it('携带 ?videoId= 深链接时自动拉取并打开详情弹窗；不存在时提示错误', async () => {
    api.json('/api/videos', { videos: [baseVideos[0]], page: 1, totalPages: 3 })
    const { unmount } = renderWithRoutes(['/videos?videoId=video-2'])
    expect(await screen.findByText('无原链接仅存档')).toBeInTheDocument()
    unmount()

    renderWithRoutes(['/videos?platform=live&videoId=missing-id'])
    expect(await screen.findByText('视频不存在或已删除')).toBeInTheDocument()
    expect(window.location.search).toBe('?platform=live')
  })

  it('详情临时失败后可用原深链接重试', async () => {
    api.json('/api/videos/video-2', { error: '视频暂时无法加载' }, 503)
    renderWithRoutes(['/videos?videoId=video-2'])
    const retry = await screen.findByRole('button', { name: '重新加载' })
    expect(window.location.search).toBe('?videoId=video-2')
    api.json('/api/videos/video-2', { video: baseVideos[1] })
    fireEvent.click(retry)
    expect(await screen.findByRole('dialog', { name: '微博直播切片' })).toBeInTheDocument()
  })

  it.each([404, 503])('详情返回 %i 后关闭，回到原条目和视频按钮', async (status) => {
    api.json('/api/videos/video-1', { error: '视频暂时无法加载' }, status)
    renderWithRoutes(['/more'])
    fireEvent.click(screen.getByRole('link', { name: '视频' }))
    const card = await screen.findByRole('button', { name: /春日音乐会现场/ })
    card.focus()
    fireEvent.click(card)

    if (status === 404) {
      expect(await screen.findByText('视频不存在或已删除')).toBeVisible()
    } else {
      const retry = await screen.findByRole('button', { name: '重新加载' })
      retry.focus()
      fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    }
    await waitFor(() => {
      expect(window.location.search).toBe('')
      expect(card).toHaveFocus()
    })
    await act(async () => window.history.back())
    await waitFor(() => expect(window.location.pathname).toBe('/more'))
  })
})
