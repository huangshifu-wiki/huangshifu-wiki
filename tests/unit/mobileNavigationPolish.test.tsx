import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { closeAppApi, createAppApi, renderAppAt } from '../setup/localApp'
import type { LocalApi } from '../setup/localApi'
import { viewport } from '../setup/viewport'

let api: LocalApi
let restoreViewport: () => void

beforeEach(async () => {
  api = await createAppApi('user')
  restoreViewport = viewport(360).restore
})

afterEach(async () => {
  restoreViewport()
  await closeAppApi(api)
})

it('底栏首页展示原首屏，更多不展示音乐导览入口', async () => {
  api.json('/api/albums', { albums: [] })
  api.json('/api/galleries', { galleries: [] })
  api.json('/api/events', { events: [] })
  api.json('/api/music', { songs: [] })
  renderAppAt('/')
  const home = await screen.findByRole('region', { name: '黄诗扶' })
  expect(within(home).getByRole('link', { name: '浏览图集' })).toBeVisible()
  expect(within(home).queryByRole('img')).toBeNull()

  await userEvent.click(screen.getByRole('link', { name: '更多' }))
  expect(await screen.findByRole('heading', { name: '更多' })).toBeVisible()
  expect(screen.queryByRole('link', { name: '音乐导览' })).not.toBeInTheDocument()
})

it('直接打开音乐导览仍可看到专辑封面并返回更多', async () => {
  api.json('/api/albums', {
    albums: [{ docId: 'a1', slug: '17', title: '听风', cover: '/album.jpg' }],
  })
  api.json('/api/galleries', { galleries: [] })
  api.json('/api/events', { events: [] })
  api.json('/api/music', { songs: [] })
  renderAppAt('/discover')
  const guide = await screen.findByRole('region', { name: '黄诗扶' })
  expect(await within(guide).findByRole('img', { name: '听风' })).toHaveAttribute(
    'src',
    '/album.jpg'
  )
  await userEvent.click(screen.getByRole('link', { name: '返回更多' }))
  expect(await screen.findByRole('heading', { name: '更多' })).toBeVisible()
})

it('设置内容页切换类别后，返回键跳过类别历史并回到设置目录', async () => {
  api.json('/api/users/12/posts', { posts: [], total: 0 })
  api.json('/api/users/12/comments', { comments: [], total: 0 })
  renderAppAt('/settings')
  const directory = await screen.findByRole('navigation', { name: '设置分类' })
  await userEvent.click(within(directory).getByRole('link', { name: '内容管理' }))
  expect(await screen.findByRole('heading', { level: 1, name: '内容管理' })).toBeVisible()
  const comments = within(screen.getByRole('group', { name: '内容类别' })).getByRole('link', {
    name: '评论',
  })
  await userEvent.click(comments)
  expect(window.location.search).toBe('?tab=comments')
  expect(comments).toHaveAttribute('aria-current', 'page')
  await userEvent.click(screen.getByRole('link', { name: '返回设置' }))
  expect(await screen.findByRole('navigation', { name: '设置分类' })).toBeVisible()
  expect(window.location.pathname).toBe('/settings')
  expect(window.location.search).toBe('')
})

it('手机曲目切换为卡片后简洁展示并可独立播放与进入详情', async () => {
  const song = {
    docId: 'song-1',
    slug: '17',
    title: '春日',
    artists: ['黄诗扶', '另一位共同演唱的歌手'],
    releaseDate: '2026-11-29',
    cover: '/song-cover.jpg',
    coverThumbnail: '/song-thumb.jpg',
    audioUrl: '/song.mp3',
  }
  api.json('/api/users/me', { user: { preferences: { viewModes: { music: 'list' } } } })
  api.json('/api/music', { songs: [song], total: 1 })
  api.json('/api/music/tags', { tags: [] })
  api.json('/api/albums', { albums: [], total: 0 })
  api.json('/api/music/17', { song })
  renderAppAt('/music')

  const row = within(await screen.findByRole('link', { name: /^春日 - 黄诗扶/ }))
  expect(row.getByText('2026-11-29')).toBeVisible()
  const cover = await row.findByAltText('')
  expect(cover).toHaveAttribute('src', '/song-thumb.jpg')
  await userEvent.click(screen.getByRole('button', { name: '播放 春日' }))
  expect(screen.getByRole('button', { name: '暂停 春日' })).toBeVisible()
  expect(window.location.pathname).toBe('/music')
  const modes = screen.getByRole('button', { name: '展示方式' })
  await userEvent.click(modes)
  await userEvent.click(screen.getByRole('menuitemradio', { name: '卡片模式' }))
  await userEvent.click(modes)
  expect(
    await screen.findByRole('menuitemradio', { name: '卡片模式', checked: true })
  ).toBeVisible()
  await userEvent.keyboard('{Escape}')
  const pause = screen.getByRole('button', { name: '暂停 春日' })
  await userEvent.click(pause)
  expect(screen.getByRole('button', { name: '播放 春日' })).toBeVisible()
  expect(screen.queryByRole('button', { name: '收藏 春日' })).not.toBeInTheDocument()
  expect(screen.queryByText('2026-11-29')).not.toBeInTheDocument()
  await userEvent.click(cover)
  expect(window.location.pathname).toBe('/music/17')
  expect(await screen.findByRole('heading', { name: '春日', level: 1 })).toBeVisible()
})

it.each(['放大镜', '回车'])('手机搜索可用%s提交关键词', async (method) => {
  const page = { items: [], page: 1, total: 0, totalPages: 1, limit: 20, hasMore: false }
  api.json('/api/search', {
    wiki: page,
    posts: page,
    galleries: page,
    music: page,
    albums: page,
    lyrics: page,
    videos: page,
  })
  api.json('/api/search/suggest', { suggestions: [] })
  renderAppAt('/search')
  const search = await screen.findByRole('searchbox')
  await userEvent.type(search, '春日')
  if (method === '放大镜') await userEvent.click(screen.getByRole('button', { name: '提交搜索' }))
  else await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(api.requests).toContain('/api/search'))
  expect(new URLSearchParams(window.location.search).get('q')).toBe('春日')
})
