// @vitest-environment jsdom
import React, { useEffect } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { GlobalMusicPlayer } from '../../../src/components/GlobalMusicPlayer'
import { MusicProvider, useMusic } from '../../../src/context/MusicContext'
import App from '../../../src/App'
import { ToastProvider } from '../../../src/components/Toast'
import { clearApiCache } from '../../../src/lib/apiClient'
import { resetAuthStateForTests } from '../../../src/lib/auth'
import { createLocalApi, type LocalApi } from '../../setup/localApi'
let api: LocalApi
beforeEach(async () => {
  clearApiCache()
  api = await createLocalApi()
  vi.stubGlobal('fetch', api.fetch)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
})
afterEach(async () => {
  cleanup()
  await api.close()
  clearApiCache()
  resetAuthStateForTests()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

type TestSong = {
  docId?: string
  title: string
  artists: string[]
  album: string
  cover: string
  coverThumbnail?: string
  audioUrl: string
  playUrl?: string
  playable?: boolean
}

const Harness = ({ song }: { song: TestSong }) => {
  const { setCurrentSong } = useMusic()

  useEffect(() => {
    setCurrentSong(song)
  }, [song, setCurrentSong])

  return <GlobalMusicPlayer />
}

describe('GlobalMusicPlayer cover display', () => {
  it('renders the 无封面 fallback when the current song has no cover', () => {
    api.json('/api/music/s1/play-url', { playUrl: 'https://example.com/a.mp3' })

    render(
      <MusicProvider>
        <Harness
          song={{
            docId: 's1',
            title: '无封面歌',
            artists: ['歌手A'],
            album: '',
            cover: '',
            coverThumbnail: '',
            audioUrl: 'https://example.com/a.mp3',
            playUrl: '',
          }}
        />
      </MusicProvider>
    )

    expect(screen.getByText('无封面')).toBeInTheDocument()
    expect(screen.queryByAltText('无封面歌 封面')).not.toBeInTheDocument()
  })

  it('renders the cover image when the current song has a cover', async () => {
    api.json('/api/music/s2/play-url', { playUrl: 'https://example.com/a.mp3' })

    render(
      <MusicProvider>
        <Harness
          song={{
            docId: 's2',
            title: '有封面歌',
            artists: ['歌手B'],
            album: '',
            cover: 'https://example.com/cover.jpg',
            audioUrl: 'https://example.com/a.mp3',
            playUrl: '',
          }}
        />
      </MusicProvider>
    )

    const image = await screen.findByAltText('有封面歌 封面')
    expect(image).toHaveAttribute('src', 'https://example.com/cover.jpg')
  })

  it('播放状态 disabled 时不回退备用地址播放，并提示该歌曲暂不可播放', async () => {
    api.json('/api/music/s3/play-url', {
      playUrl: '',
      mode: 'disabled',
      playable: false,
    })

    const { container } = render(
      <MusicProvider>
        <Harness
          song={{
            docId: 's3',
            title: '禁用歌',
            artists: ['歌手C'],
            album: '',
            cover: '',
            audioUrl: 'https://example.com/fallback.mp3',
            playUrl: 'https://example.com/play.mp3',
          }}
        />
      </MusicProvider>
    )

    await waitFor(() => {
      expect(screen.getByText('该歌曲暂不可播放')).toBeInTheDocument()
    })
    expect(container.querySelector('audio')?.getAttribute('src')).toBeNull()
  })
})

it('手机播放中进入及退出图集工作区后，音频、进度和播放控制仍可用', async () => {
  vi.stubGlobal('innerWidth', 767)
  window.history.replaceState(null, '', '/')
  const song = {
    docId: 's4',
    slug: '17',
    title: '山鬼',
    artists: ['黄诗扶'],
    album: '',
    cover: '',
    audioUrl: '/track.mp3',
    playable: true,
  }
  api.json('/api/music/s4/play-url', { playUrl: '/track.mp3' })
  api.json('/api/music', { songs: [song] })
  api.json('/api/setup/status', { initialized: true, requiresSetup: false })
  api.json('/api/announcements/latest', { announcement: null })
  api.json('/api/auth/me', {
    user: { uid: 'writer', publicId: '12', displayName: '作者', role: 'user' },
  })
  api.json('/api/users/me', { profile: {} })
  api.json('/api/config/gallery-access', { adminOnly: false })
  api.json('/api/galleries', { galleries: [], totalPages: 1 })
  api.json('/api/galleries/tags', { tags: [] })
  api.json('/api/events', { events: [] })
  api.json('/api/albums', { albums: [] })
  api.json('/api/config/features', {})
  const { container } = render(
    <ToastProvider>
      <App />
    </ToastProvider>
  )
  fireEvent.click(await screen.findByRole('button', { name: '播放 山鬼' }, { timeout: 5000 }))
  const audio = container.querySelector('audio')!
  await waitFor(() => expect(audio).toHaveAttribute('src', '/track.mp3'))
  Object.defineProperty(audio, 'duration', { value: 180 })
  fireEvent.loadedMetadata(audio)
  audio.currentTime = 37
  fireEvent.timeUpdate(audio)
  const showControls = () => fireEvent.click(screen.getByRole('button', { name: '播放控制' }))
  showControls()
  const panel = await screen.findByRole('dialog', { name: '播放控制' })
  expect(within(panel).getByRole('slider', { name: '播放进度' })).toHaveValue('37')
  fireEvent.click(within(panel).getByRole('button', { name: '关闭' }))
  await waitFor(() => expect(panel).not.toBeInTheDocument())
  fireEvent.click(
    within(screen.getByRole('navigation', { name: '底部导航' })).getByRole('link', { name: '画廊' })
  )
  fireEvent.click(await screen.findByRole('link', { name: '上传图集' }))
  await screen.findByRole('dialog', { name: '上传新图集' })
  expect(screen.queryByRole('button', { name: '播放控制' })).toBeNull()
  expect(container.querySelector('audio')).toBe(audio)
  await act(async () => window.history.back())
  await screen.findByRole('button', { name: '播放控制' })
  showControls()
  expect(screen.getByRole('slider', { name: '播放进度' })).toHaveValue('37')
  expect(screen.getByRole('button', { name: '暂停' })).toBeVisible()
  expect(audio.currentTime).toBe(37)
})
