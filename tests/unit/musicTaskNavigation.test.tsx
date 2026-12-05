// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createAppApi, closeAppApi, renderAppAt, readBody } from '../setup/localApp'
import type { LocalApi } from '../setup/localApi'
let api: LocalApi
async function prepare(kind: 'song' | 'album', admin = true, slug: string | undefined = '17') {
  api = await createAppApi(admin ? 'admin' : 'user')
  const song = kind === 'song'
  const path = song ? '/music/17' : '/album/17'
  const endpoint = song ? '/api/music' : '/api/albums'
  const record = {
    docId: 'db-key',
    slug,
    title: '山海',
    artist: '黄诗扶',
    artists: ['黄诗扶'],
    album: '山海',
    audioUrl: '',
    cover: '',
    sources: [],
    tags: ['古风'],
    updatedAt: '2026-01-01T00:00:00Z',
    tracks: [
      { docId: 's1', title: '序', trackOrder: 0, discNumber: 1, artists: [] },
      { docId: 's2', title: '终', trackOrder: 1, discNumber: 1, artists: [] },
    ],
  }
  api.handlers.set(`${endpoint}/17`, (_req, res) => res.end(JSON.stringify({ [kind]: record })))
  api.handlers.set(`${endpoint}/db-key`, async (req, res) => {
    Object.assign(record, await readBody(req))
    res.end('{}')
  })
  api.json('/api/music/db-key/posts', { posts: [] })
  api.json('/api/music/tags', { tags: ['现场'] })
  api.json('/api/albums/tags', { tags: ['现场'] })
  api.json('/api/admin/music', { data: [], total: 0 })
  api.json('/api/admin/albums', { data: [record], total: 1 })
  return { path, record }
}
afterEach(async () => closeAppApi(api))
it.each(['song', 'album'] as const)(
  '%s 按公开编号编辑，保存标题和已有标签后返回同一详情',
  async (kind) => {
    const { path } = await prepare(kind, true)
    renderAppAt(path)
    const edit = await screen.findByRole('button', { name: '编辑' }, { timeout: 5000 })
    fireEvent.click(edit)
    const title = await screen.findByPlaceholderText(kind === 'song' ? '歌曲名称' : '专辑名称')
    expect(title).toHaveValue('山海')
    expect(window.location.pathname).toBe(`/admin/music/${kind}s/17/edit`)
    expect(await screen.findByRole('button', { name: '删除标签：古风' })).toBeVisible()
    fireEvent.change(title, { target: { value: '山海之间' } })
    const tag = screen.getByPlaceholderText('输入标签后按回车添加')
    fireEvent.change(tag, { target: { value: '现场' } })
    fireEvent.keyDown(tag, { key: 'Enter' })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByRole('heading', { name: '山海之间' })).toBeVisible()
    expect(screen.getByRole('link', { name: '古风' })).toBeVisible()
    expect(screen.getByRole('link', { name: '现场' })).toBeVisible()
    expect(window.location.pathname).toBe(path)
  }
)
it.each(['song', 'album'] as const)('%s 普通用户看不到作品及曲序编辑入口', async (kind) => {
  const { path } = await prepare(kind, false)
  renderAppAt(path)
  await screen.findByRole('heading', { name: '山海' }, { timeout: 5000 })
  expect(screen.queryByRole('button', { name: '编辑' })).toBeNull()
  expect(screen.queryByRole('button', { name: '管理' })).toBeNull()
})
it('手机访客可阅读歌曲，主动收藏才去登录并带回原查询和锚点', async () => {
  vi.stubGlobal('innerWidth', 360)
  const { path } = await prepare('song')
  api.json('/api/auth/me', { user: null })
  api.json('/api/users/me', { profile: null })
  const origin = `${path}?from=music#lyrics`
  renderAppAt(origin)
  expect(await screen.findByRole('heading', { name: '山海' }, { timeout: 5000 })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '收藏' }))
  expect(await screen.findByRole('textbox', { name: '邮箱' })).toBeVisible()
  expect(window.location.pathname).toBe('/login')
  expect(new URLSearchParams(window.location.search).get('redirect')).toBe(origin)
  expect(api.requests).not.toContain('/api/favorites')
})
it('曲序保留实际草稿，取消放弃后仍可编辑；确认离开时不写入', async () => {
  vi.stubGlobal('innerWidth', 767)
  const { path, record } = await prepare('album')
  delete record.slug
  renderAppAt(path)
  fireEvent.click(await screen.findByRole('button', { name: '管理' }, { timeout: 5000 }))
  const editor = await screen.findByRole('main', { name: '管理曲目' })
  fireEvent.click(await within(editor).findByRole('button', { name: '将《终》上移' }))
  fireEvent.click(within(editor).getByRole('button', { name: '关闭' }))
  fireEvent.click(await screen.findByRole('button', { name: '留在本页' }))
  expect(await screen.findByRole('button', { name: '将《终》上移' })).toBeDisabled()
  fireEvent.click(within(editor).getByRole('button', { name: '关闭' }))
  fireEvent.click(await screen.findByRole('button', { name: '离开' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(await screen.findByRole('heading', { name: '山海' })).toBeVisible()
  expect(window.location.pathname).toBe(path)
  expect(api.requests).not.toContain('/api/albums/db-key/tracks/reorder')
})
