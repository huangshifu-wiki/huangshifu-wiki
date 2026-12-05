// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createAppApi, closeAppApi, renderAppAt, readBody } from '../setup/localApp'
import { deferred } from '../setup/deferred'
import type { LocalApi } from '../setup/localApi'
const base = '/wiki/test-wiki/branches',
  resource = '/api/wiki/branches/b1',
  list = '/api/wiki/test-wiki/branches'
const page = {
  slug: 'test-wiki',
  title: '测试百科',
  category: 'history',
  tags: [],
  content: '百科页面正文',
}
const original = {
  ...page,
  id: 'v1',
  title: '服务器已保存标题',
  content: '服务器已保存正文',
  editorUid: 'editor-1',
  editorName: '编辑',
  createdAt: '2026-01-02T00:00:00Z',
}
let api: LocalApi,
  exists: boolean,
  failSave: boolean,
  status: string,
  pr: string | null,
  revisions: (typeof original)[]
const branch = () => ({
  id: 'b1',
  editorUid: 'editor-1',
  editorName: '编辑',
  pageSlug: page.slug,
  status,
  updatedAt: original.createdAt,
})
const detail = () => ({ branch: branch(), latestRevision: revisions[0] })
const editTitle = () => screen.findByRole('textbox', { name: '标题' }, { timeout: 5000 })
const fill = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } })
async function editFromSummary() {
  const button = await screen.findByRole('button', { name: '编辑分支' }, { timeout: 5000 })
  await waitFor(() => expect(button).toBeEnabled())
  fireEvent.click(button)
  return editTitle()
}
beforeEach(async () => {
  api = await createAppApi()
  vi.stubGlobal('innerWidth', 360)
  exists = true
  failSave = false
  status = 'draft'
  pr = null
  revisions = [original]
  api.json('/api/wiki/test-wiki', { page })
  api.json('/api/wiki/categories', {
    categories: [{ id: 'history', name: '历史', requiresAdminEdit: false }],
  })
  api.json('/api/wiki/tags', { tags: [] })
  api.handlers.set(list, (req, res) => {
    if (req.method === 'POST') exists = true
    res.end(
      JSON.stringify(
        req.method === 'POST' ? { branch: branch() } : { branches: exists ? [branch()] : [] }
      )
    )
  })
  api.handlers.set(resource, (_req, res) => res.end(JSON.stringify(detail())))
  api.handlers.set(resource + '/revisions', async (req, res) => {
    if (req.method === 'POST') {
      if (failSave) {
        res.statusCode = 409
        res.end(JSON.stringify({ error: '版本冲突，请重试' }))
        return
      }
      revisions.unshift({ ...original, ...(await readBody(req)), id: `v${revisions.length + 1}` })
    }
    res.end(JSON.stringify({ revision: revisions[0], revisions }))
  })
  api.handlers.set('/api/wiki/pull-requests/list', (_req, res) =>
    res.end(
      JSON.stringify({
        pullRequests: pr ? [{ id: 'pr1', branchId: 'b1', title: pr, status: 'open' }] : [],
      })
    )
  )
  api.handlers.set(resource + '/pull-request', async (req, res) => {
    pr = (await readBody(req)).title
    status = 'pending_review'
    res.end('{}')
  })
  api.handlers.set(resource + '/resolve-conflict', async (req, res) => {
    const data = await readBody(req)
    status = 'pending_review'
    revisions.unshift({ ...original, ...data, id: 'resolved' })
    res.end('{}')
  })
})
afterEach(async () => closeAppApi(api))
it('版本保存失败后保留修改；成功后回原工作区读到新版本', async () => {
  renderAppAt(base)
  const title = await editFromSummary()
  expect(title).toHaveValue(original.title)
  expect(window.location.pathname).toBe(base + '/edit')
  fill(title, '新标题')
  fill(screen.getByRole('textbox', { name: '内容' }), '修订正文')
  failSave = true
  fireEvent.click(screen.getByRole('button', { name: '保存分支版本' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('版本冲突，请重试')
  expect(title).toHaveValue('新标题')
  failSave = false
  fireEvent.click(screen.getByRole('button', { name: '保存分支版本' }))
  await waitFor(() => {
    expect(revisions[0]).toMatchObject({
      title: '新标题',
      content: '修订正文',
      category: 'history',
    })
    expect(screen.getByRole('button', { name: '取消' })).toBeEnabled()
  })
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(await screen.findByRole('heading', { name: '协作分支：测试百科' })).toBeVisible()
  await waitFor(() =>
    expect(
      within(screen.getByRole('region', { name: '分支修订历史' })).getByText('新标题')
    ).toBeVisible()
  )
  expect(window.location.pathname).toBe(base)
})
it('刷新或退出脏分支必须确认；保留后仍可编辑，放弃后重开读取服务器版本', async () => {
  renderAppAt(base)
  const title = await editFromSummary()
  fill(title, '未保存正文标题')
  fireEvent.click(screen.getByRole('button', { name: '刷新分支' }))
  let alert = await screen.findByRole('alertdialog')
  fireEvent.click(within(alert).getByRole('button', { name: '取消' }))
  await waitFor(() => expect(title).toHaveValue('未保存正文标题'))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  alert = await screen.findByRole('alertdialog')
  fireEvent.click(within(alert).getByRole('button', { name: '留在本页' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(title).toHaveValue('未保存正文标题')
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  fireEvent.click(await screen.findByRole('button', { name: '离开' }))
  await screen.findByRole('button', { name: '编辑分支' })
  await act(async () => window.history.forward())
  expect(await editTitle()).toHaveValue(original.title)
  expect(revisions).toEqual([original])
})
it.each(['draft', 'conflict'] as const)(
  '%s 分支提交审核后，原工作区展示同一个 PR 且不能重复提交',
  async (initialStatus) => {
    status = initialStatus
    const title = '分支合并请求'
    if (initialStatus === 'conflict') pr = title
    renderAppAt(base)
    await editFromSummary()
    if (initialStatus === 'conflict') {
      fill(screen.getByRole('textbox', { name: '内容' }), '已合并正文')
      fireEvent.click(screen.getByRole('button', { name: '解决冲突并重开 PR' }))
    } else {
      fill(screen.getByRole('textbox', { name: 'PR 标题' }), title)
      fireEvent.click(screen.getByRole('button', { name: '创建 PR' }))
    }
    await waitFor(() => {
      expect(status).toBe('pending_review')
      if (initialStatus === 'conflict') expect(revisions[0].content).toBe('已合并正文')
      expect(screen.getByRole('button', { name: '取消' })).toBeEnabled()
      expect(screen.getByText('当前已有一个进行中的 PR，请从工作区概要查看进度。')).toBeVisible()
      expect(screen.queryByRole('button', { name: '解决冲突并重开 PR' })).toBeNull()
      expect(screen.queryByRole('button', { name: '创建 PR' })).toBeNull()
    })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(await screen.findByRole('link', { name: `查看 PR：${title}` })).toHaveAttribute(
      'href',
      '/wiki/test-wiki/prs/pr1'
    )
  }
)
it.each([200, 503])(
  '无分支直达不会创建；用户主动创建并完成详情读取（%i）才可编辑',
  async (code) => {
    exists = false
    const started = deferred<() => void>()
    api.handlers.set(resource, (_req, res) =>
      started.resolve(() => {
        api.handlers.set(resource, (_req, next) => next.end(JSON.stringify(detail())))
        res.statusCode = code
        res.end(JSON.stringify(code === 200 ? detail() : { error: '分支详情暂不可用' }))
      })
    )
    renderAppAt(base + '/edit')
    const create = await screen.findByRole('button', { name: '创建我的分支' }, { timeout: 5000 })
    expect(window.location.pathname).toBe(base)
    expect(exists).toBe(false)
    fireEvent.click(create)
    const respond = await started.promise
    expect(exists).toBe(true)
    expect(screen.queryByRole('textbox', { name: '标题' })).toBeNull()
    respond()
    if (code === 200) {
      expect(await editTitle()).toHaveValue(original.title)
      expect(window.location.pathname).toBe(base + '/edit')
    } else {
      expect(await screen.findByRole('alert')).toHaveTextContent('分支详情暂不可用')
      expect(screen.queryByRole('dialog')).toBeNull()
    }
  }
)
