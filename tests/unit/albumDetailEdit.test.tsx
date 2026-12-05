// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import userEvent from '@testing-library/user-event'

import AlbumDetail from '../../src/pages/AlbumDetail'
import { apiGet } from '../../src/lib/apiClient'
import { useAuth } from '../../src/context/AuthContext'
import { DialogProvider } from '../../src/components/Dialog'
const playAlbumTracks = vi.hoisted(() => vi.fn())

vi.mock('../../src/lib/apiClient', () => ({
  apiGet: vi.fn(),
  apiPatch: vi.fn(),
  invalidateMusicApiCaches: vi.fn(),
}))
vi.mock('../../src/context/AuthContext', () => ({
  useAuth: vi.fn(() => ({ user: null, isAdmin: false })),
}))
vi.mock('../../src/context/MusicContext', () => ({
  useMusic: () => ({ currentSong: null, playAlbumTracks }),
}))
vi.mock('../../src/components/Toast', () => ({ useToast: () => ({ show: vi.fn() }) }))
vi.mock('../../src/components/SmartBackLink', () => ({ SmartBackLink: () => null }))
vi.mock('../../src/components/SmartImage', () => ({ SmartImage: () => null }))
vi.mock('../../src/components/Lightbox', () => ({ Lightbox: () => null }))

const mockedUseAuth = vi.mocked(useAuth)
const mockedApiGet = vi.mocked(apiGet)

afterEach(() => mockedUseAuth.mockReturnValue({ user: null, isAdmin: false } as never))

const renderAlbum = (slug?: string) => {
  mockedApiGet.mockResolvedValue({
    album: { docId: 'album-db-id', slug, title: '测试专辑', artist: '歌手', cover: '', tracks: [] },
  })
  return render(
    <MemoryRouter initialEntries={['/album/456']}>
      <DialogProvider>
        <Routes>
          <Route path="/album/:albumId" element={<AlbumDetail />} />
        </Routes>
      </DialogProvider>
    </MemoryRouter>
  )
}
describe('AlbumDetail 曲目列表', () => {
  it('展示专辑标签并链接到对应筛选', async () => {
    mockedApiGet.mockResolvedValueOnce({
      album: {
        docId: 'album-db-id',
        slug: '456',
        title: '测试专辑',
        artist: '歌手',
        cover: '',
        tracks: [],
        tags: ['古风 & 民谣'],
      },
    } as never)
    renderAlbum('456')
    expect(await screen.findByRole('link', { name: '古风 & 民谣' })).toHaveAttribute(
      'href',
      '/music?tab=albums&albumTag=%E5%8F%A4%E9%A3%8E%20%26%20%E6%B0%91%E8%B0%A3'
    )
  })

  it('按 Disc 分组并保持播放顺序', async () => {
    mockedApiGet.mockResolvedValueOnce({
      album: {
        docId: 'album-db-id',
        title: '测试专辑',
        artist: '歌手',
        cover: '',
        discs: [{ disc: 1, name: '主碟' }],
        tracks: [
          { docId: 'c', title: '歌曲丙', artists: [], discNumber: 2, trackOrder: 4, audioUrl: 'c' },
          { docId: 'a', title: '歌曲甲', artists: [], discNumber: 1, trackOrder: 0, audioUrl: 'a' },
          { docId: 'b', title: '歌曲乙', artists: [], discNumber: 1, trackOrder: 0, audioUrl: 'b' },
        ].map((track) => ({ ...track, album: '测试专辑', cover: '' })),
      },
    } as never)
    renderAlbum('456')

    expect(await screen.findByRole('heading', { name: '主碟' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Disc 2' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /歌曲甲/ })).not.toHaveTextContent('测试专辑')
    await userEvent.setup().click(screen.getByRole('button', { name: '播放 歌曲丙' }))
    expect(playAlbumTracks).toHaveBeenCalledWith(
      'album-db-id',
      '测试专辑',
      expect.arrayContaining([expect.objectContaining({ docId: 'c' })]),
      2
    )
  })
})
