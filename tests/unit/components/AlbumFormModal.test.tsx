// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createAppApi, closeAppApi, renderAppAt, readBody } from '../../setup/localApp'
import type { LocalApi } from '../../setup/localApi'
let api: LocalApi
const sources = ['123', '456'].map((id, index) => ({
  resourceType: 'album',
  platform: 'netease',
  sourceId: id,
  sourceUrl: `https://custom.example/${id}`,
  isPrimary: index === 0,
}))
let record: {
  docId: string
  slug: string
  title: string
  artist: string
  description: string
  releaseDate: string | null
  sources: typeof sources
}
let duplicates: unknown[]
beforeEach(async () => {
  api = await createAppApi()
  duplicates = []
  record = {
    docId: 'album-1',
    slug: '17',
    title: '旧专辑',
    artist: '黄诗扶',
    description: '',
    releaseDate: null,
    sources,
  }
  api.json('/api/admin/music', { data: [], total: 0 })
  api.json('/api/albums/tags', { tags: [] })
  api.handlers.set('/api/admin/albums', (_req, res) =>
    res.end(JSON.stringify({ data: [record], total: 1 }))
  )
  for (const path of ['/api/albums', '/api/albums/album-1'])
    api.handlers.set(path, async (req, res) => {
      Object.assign(record, await readBody(req))
      res.end(JSON.stringify({ album: record, duplicates }))
    })
})
afterEach(async () => closeAppApi(api))
const open = async (edit = false) => {
  renderAppAt('/admin/music?musicTab=albums')
  fireEvent.click(
    await screen.findByRole('button', { name: edit ? '编辑' : '添加专辑' }, { timeout: 5000 })
  )
  return screen.findByRole('textbox', { name: '专辑标题' }, { timeout: 5000 })
}
const fill = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } })
it('必填错误归于字段，更正后持久化去除首尾空白的信息并返回专辑列表', async () => {
  const title = await open()
  const create = screen.getByRole('button', { name: '创建' })
  fireEvent.click(create)
  expect(title).toHaveFocus()
  expect(title).toHaveAccessibleDescription('请输入专辑标题')
  fill(title, '  手动专辑  ')
  fireEvent.click(create)
  const artist = screen.getByRole('textbox', { name: '艺术家' })
  expect(artist).toHaveFocus()
  expect(artist).toHaveAccessibleDescription('请输入艺术家名称')
  expect(api.requests).not.toContain('/api/albums')
  fill(artist, ' 黄诗扶 ')
  fill(screen.getByLabelText('专辑简介'), ' 简介 ')
  fill(screen.getByLabelText('发行日期'), '2026-07-30')
  fireEvent.click(create)
  await waitFor(() => expect(screen.getByRole('link', { name: '手动专辑' })).toBeVisible())
  expect(window.location.search).toBe('?musicTab=albums')
  expect(record).toMatchObject({
    artist: '黄诗扶',
    description: '简介',
    releaseDate: '2026-07-30',
    sources: [],
  })
})
it.each([
  ['new', '知道了'],
  ['edit', 'Escape'],
] as const)('专辑 %s 的重复来源提示经 %s 返回；保留原有来源元数据', async (mode, exit) => {
  duplicates = [
    { platform: 'netease', sourceId: '123', album: { docId: 'other', title: '已有专辑' } },
  ]
  const edit = mode === 'edit'
  const title = await open(edit)
  fill(title, '共享来源专辑')
  if (!edit) fill(screen.getByRole('textbox', { name: '艺术家' }), '黄诗扶')
  fireEvent.click(screen.getByRole('button', { name: edit ? '保存' : '创建' }))
  const alert = await screen.findByRole('alertdialog', { name: '平台ID重复提醒' })
  expect(alert).toHaveTextContent('已被专辑「已有专辑」使用')
  expect(window.location.pathname + window.location.search).toBe('/admin/music?musicTab=albums')
  if (exit === '知道了') fireEvent.click(within(alert).getByRole('button', { name: '知道了' }))
  else {
    await waitFor(() => expect(within(alert).getByRole('button', { name: '知道了' })).toHaveFocus())
    await userEvent.keyboard('{Escape}')
  }
  await waitFor(() => expect(screen.getByRole('link', { name: '共享来源专辑' })).toBeVisible())
  expect(window.location.pathname + window.location.search).toBe('/admin/music?musicTab=albums')
  expect(record.sources).toEqual(edit ? sources : [])
})
