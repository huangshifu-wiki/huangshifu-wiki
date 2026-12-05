// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createAppApi, closeAppApi, renderAppAt, readBody } from '../setup/localApp'
import type { LocalApi } from '../setup/localApi'
let api: LocalApi
const category = {
  id: 'music',
  name: '音乐',
  description: '分类描述',
  order: 1,
  requiresAdminEdit: false,
}
beforeEach(async () => {
  api = await createAppApi()
  for (const tab of ['sections', 'announcements', 'wiki-categories'])
    api.json(`/api/admin/${tab}`, { data: [], total: 0 })
  api.json('/api/wiki/categories', { categories: [category] })
})
afterEach(async () => closeAppApi(api))
it.each([
  ['sections', '新增版块', '名称'],
  ['wiki-categories', '新增百科分类', '分类 ID'],
  ['announcements', '新增公告', '公告内容'],
])('%s 新建可取消且不写入', async (tab, title, field) => {
  vi.stubGlobal('innerWidth', 767)
  renderAppAt(`/admin/${tab}`)
  fireEvent.click(await screen.findByRole('button', { name: '新增' }, { timeout: 5000 }))
  const modal = await screen.findByRole('dialog', { name: title })
  expect(within(modal).getByRole('textbox', { name: field })).toHaveValue('')
  expect(window.location.pathname).toBe(`/admin/${tab}`)
  fireEvent.click(within(modal).getByRole('button', { name: '取消' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(api.requests).not.toContain(
    tab === 'announcements' ? '/api/announcements' : '/api/sections'
  )
  expect(window.location.pathname).toBe(`/admin/${tab}`)
})
it('取消离开保留版块草稿，放弃不写入，创建失败后可以再次保存', async () => {
  renderAppAt('/admin/sections')
  const create = await screen.findByRole('button', { name: '新增' }, { timeout: 5000 })
  fireEvent.click(create)
  let name = await screen.findByLabelText('名称')
  fireEvent.change(name, { target: { value: '新板块' } })
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  let discard = await screen.findByRole('alertdialog', { name: '放弃修改？' })
  fireEvent.click(within(discard).getByRole('button', { name: '取消' }))
  expect(await screen.findByLabelText('名称')).toHaveValue('新板块')
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  discard = await screen.findByRole('alertdialog', { name: '放弃修改？' })
  fireEvent.click(within(discard).getByRole('button', { name: '放弃修改' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(api.requests).not.toContain('/api/sections')
  fireEvent.click(create)
  name = await screen.findByLabelText('名称')
  expect(name).toHaveValue('')
  fireEvent.change(name, { target: { value: '保留失败输入' } })
  api.json('/api/sections', { error: '网络暂不可用' }, 503)
  fireEvent.click(screen.getByRole('button', { name: '创建' }))
  expect(await screen.findByText('网络暂不可用')).toBeVisible()
  expect(name).toHaveValue('保留失败输入')
  api.handlers.set('/api/sections', async (req, res) => {
    const section = { ...(await readBody(req)), id: 'new' }
    api.json('/api/admin/sections', { data: [section], total: 1 })
    res.end(JSON.stringify({ section }))
  })
  fireEvent.click(screen.getByRole('button', { name: '创建' }))
  expect(await screen.findByText('保留失败输入')).toBeVisible()
  expect(window.location.pathname).toBe('/admin/sections')
})
it('分类按 ID 读取，失败保留可修改名称，保存后刷新原记录', async () => {
  api.json('/api/admin/wiki-categories', { data: [category], total: 1 })
  renderAppAt('/admin/wiki-categories')
  const row = (await screen.findByText('音乐', {}, { timeout: 5000 })).closest('tr')!
  fireEvent.click(within(row).getByRole('button', { name: '编辑' }))
  const name = await screen.findByDisplayValue('音乐')
  expect(window.location.pathname).toBe('/admin/wiki-categories')
  fireEvent.change(name, { target: { value: '新分类' } })
  api.json('/api/admin/wiki-categories/music', { error: '分类写入冲突' }, 409)
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(await screen.findByText('分类写入冲突')).toBeVisible()
  expect(name).toHaveValue('新分类')
  api.handlers.set('/api/admin/wiki-categories/music', async (req, res) => {
    const updated = { ...category, ...(await readBody(req)) }
    api.json('/api/admin/wiki-categories', { data: [updated], total: 1 })
    res.end('{}')
  })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(await screen.findByText('新分类')).toBeVisible()
  expect(window.location.pathname).toBe('/admin/wiki-categories')
})
it('手机新增公告按系统后退处理未保存内容，取消确认仍可继续填写', async () => {
  vi.stubGlobal('innerWidth', 360)
  renderAppAt('/admin/announcements')
  const create = await screen.findByRole('button', { name: '新增' }, { timeout: 5000 })
  create.focus()
  fireEvent.click(create)
  const content = await screen.findByRole('textbox', { name: '公告内容' })
  fireEvent.change(content, { target: { value: '尚未发布' } })
  await act(async () => window.history.back())
  fireEvent.click(await screen.findByRole('button', { name: '留在本页' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(content).toHaveValue('尚未发布')
  const originKey = window.history.state.key
  await act(async () => {
    const moved = new Promise<void>((resolve) =>
      window.addEventListener('popstate', () => resolve(), { once: true })
    )
    window.history.forward()
    await moved
  })
  await waitFor(() => expect(window.history.state.key).toBe(originKey))
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(content).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  fireEvent.click(await screen.findByRole('button', { name: '放弃修改' }))
  expect(await screen.findByRole('heading', { name: '公告管理' })).toBeVisible()
  expect(screen.queryByRole('dialog')).toBeNull()
  await waitFor(() => expect(create).toHaveFocus())
  expect(api.requests).not.toContain('/api/announcements')
})
