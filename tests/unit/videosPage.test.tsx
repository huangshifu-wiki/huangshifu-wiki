// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../../src/components/ui'
import { apiGet } from '../../src/lib/apiClient'
import { NotFoundError, ServerError } from '../../src/lib/errorHandler'
import More from '../../src/pages/More'
import Videos from '../../src/pages/Videos'
import type { VideoItem } from '../../src/types/entities'

vi.mock('../../src/lib/apiClient', () => ({
  apiGet: vi.fn(),
}))

vi.mock('../../src/context/UserPreferencesContext', () => ({
  useUserPreferences: () => ({
    getScopedViewMode: () => 'large',
    setScopedViewMode: vi.fn(),
  }),
}))

const mockedApiGet = vi.mocked(apiGet)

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
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={initialEntries}>
        <Routes>
          <Route path="/more" element={<More />} />
          <Route path="/videos" element={<Videos />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>
  )
}

describe('Videos 页面与更多入口', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedApiGet.mockImplementation(async (url, params) => {
      if (url === '/api/videos/platforms') {
        return { platforms: ['B站', '微博'] }
      }
      if (url === '/api/videos/tags') {
        return { tags: ['现场', '直播'] }
      }
      if (url === '/api/videos/video-1') return { video: baseVideos[0] }
      if (url === '/api/videos/video-2') {
        return { video: baseVideos[1] }
      }
      if (url === '/api/videos/missing-id') {
        throw new NotFoundError()
      }
      if (url === '/api/videos') {
        const query = params as Record<string, unknown> | undefined
        const filtered = query?.platform
          ? baseVideos.filter((v) => v.platforms.some(({ label }) => label === query.platform))
          : baseVideos
        return {
          videos: filtered,
          total: filtered.length,
          page: 1,
          limit: 12,
          totalPages: 1,
          hasMore: false,
        }
      }
      return {}
    })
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

    const select = screen.getByLabelText('筛选平台')
    fireEvent.change(select, { target: { value: '微博' } })

    await waitFor(() => {
      expect(screen.queryByText('春日音乐会现场')).not.toBeInTheDocument()
    })
    expect(screen.getByText('微博直播切片')).toBeInTheDocument()

    const sortButton = screen.getByRole('button', { name: /时间倒序/ })
    fireEvent.click(sortButton)

    await waitFor(() => {
      expect(mockedApiGet).toHaveBeenCalledWith(
        '/api/videos',
        expect.objectContaining({ platform: '微博', sortOrder: 'asc' })
      )
    })
  })

  it('点击视频卡片弹出详情，展示公开备注与各平台外链', async () => {
    renderWithRoutes(['/videos'])
    const cardButton = await screen.findByRole('button', { name: /春日音乐会现场/ })
    cardButton.focus()
    fireEvent.click(cardButton)

    expect(await screen.findByText('含多机位切换说明')).toBeInTheDocument()
    const watchLink = screen.getByRole('link', { name: 'B站' })
    expect(watchLink).toHaveAttribute('href', 'https://www.bilibili.com/video/BV1xx411c7mD')
    expect(watchLink).toHaveAttribute('target', '_blank')
    expect(screen.getByRole('link', { name: 'YouTube' })).toHaveAttribute(
      'href',
      'https://www.youtube.com/watch?v=example'
    )
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(cardButton).toHaveFocus())
  })

  it('携带 ?videoId= 深链接时自动拉取并打开详情弹窗；不存在时提示错误', async () => {
    mockedApiGet.mockImplementation(async (url) => {
      if (url === '/api/videos/platforms') return { platforms: ['B站'] }
      if (url === '/api/videos/tags') return { tags: [] }
      if (url === '/api/videos') {
        return {
          videos: [baseVideos[0]],
          total: 1,
          page: 1,
          limit: 12,
          totalPages: 1,
          hasMore: false,
        }
      }
      if (url === '/api/videos/video-2') return { video: baseVideos[1] }
      if (url === '/api/videos/missing-id') throw new NotFoundError()
      return {}
    })

    const { unmount } = renderWithRoutes(['/videos?videoId=video-2'])
    expect(await screen.findByText('无原链接仅存档')).toBeInTheDocument()
    unmount()

    renderWithRoutes(['/videos?videoId=missing-id'])
    expect(await screen.findByText('视频不存在或已删除')).toBeInTheDocument()
  })

  it('详情临时失败后可用原深链接重试', async () => {
    const implementation = mockedApiGet.getMockImplementation()!
    let shouldFail = true
    mockedApiGet.mockImplementation(async (url, ...args) => {
      if (url === '/api/videos/video-2' && shouldFail) {
        shouldFail = false
        throw new ServerError('视频暂时无法加载')
      }
      return implementation(url, ...args)
    })
    renderWithRoutes(['/videos?videoId=video-2'])
    fireEvent.click(await screen.findByRole('button', { name: '重新加载' }))
    expect(await screen.findByRole('dialog', { name: '微博直播切片' })).toBeInTheDocument()
  })
})
