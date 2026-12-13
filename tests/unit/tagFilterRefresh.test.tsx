import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearApiCache } from '../../src/lib/apiClient'
import { resetAuthStateForTests } from '../../src/lib/auth'
import { writeStoredPreferences } from '../../src/lib/theme'
import Events from '../../src/pages/Events'
import Gallery from '../../src/pages/Gallery'
import Music from '../../src/pages/Music'
import Videos from '../../src/pages/Videos'
import { deferred } from '../setup/deferred'
import type { LocalApi } from '../setup/localApi'
import { createTagFilterApi, filterResponse, renderTagFilterPage } from '../setup/tagFilterPage'

let api: LocalApi

beforeEach(async () => {
  clearApiCache()
  resetAuthStateForTests()
  localStorage.clear()
  api = await createTagFilterApi()
  vi.stubGlobal('fetch', api.fetch)
})

afterEach(async () => {
  cleanup()
  await api.close()
  vi.unstubAllGlobals()
  clearApiCache()
  resetAuthStateForTests()
  localStorage.clear()
})

async function openMobileFilters() {
  const user = userEvent.setup()
  const trigger = screen.getByRole('button', { name: '筛选' })
  await user.click(trigger)
  const panel = within(document.getElementById(trigger.getAttribute('aria-controls')!)!)
  return { user, trigger, panel }
}

const cases = [
  {
    Page: Events,
    entry: '/events?tag=旧标签',
    resource: 'events',
    listLoadMode: 'pagination',
    refresh: '游记刷新中',
    empty: '暂无活动',
    item: '游记',
  },
  {
    Page: Videos,
    entry: '/videos?tag=旧标签',
    resource: 'videos',
    listLoadMode: 'pagination',
    refresh: '视频刷新中',
    empty: '暂无视频',
    item: '视频',
  },
  {
    Page: Music,
    entry: '/music?tag=旧标签',
    resource: 'music',
    listLoadMode: 'pagination',
    refresh: '音乐刷新中',
    empty: '暂无音乐，快去添加吧',
    item: '歌曲',
  },
  {
    Page: Music,
    entry: '/music?tab=albums&albumTag=旧标签',
    resource: 'albums',
    listLoadMode: 'incremental',
    refresh: '音乐刷新中',
    empty: '暂无专辑，快去创建吧',
    item: '专辑',
  },
  {
    Page: Gallery,
    entry: '/gallery?tag=旧标签',
    resource: 'galleries',
    listLoadMode: 'pagination',
    refresh: '图集刷新中',
    empty: '当前筛选条件下暂无图集',
    item: '图集',
  },
  {
    Page: Gallery,
    entry: '/gallery?tag=旧标签',
    resource: 'galleries',
    listLoadMode: 'incremental',
    refresh: '图集刷新中',
    empty: '当前筛选条件下暂无图集',
    item: '图集',
  },
] as const

it.each(cases)(
  '$item 从空结果和非空结果应用标签时保留页面与操作焦点',
  async ({ Page, entry, resource, listLoadMode, refresh, empty, item }) => {
    const cleared = deferred<() => void>()
    const filtered = deferred<() => void>()
    api.handlers.set(`/api/${resource}`, (req, res) => {
      const url = new URL(req.url!, 'http://localhost')
      const tag = url.searchParams.get('tag')
      const send = () => res.end(JSON.stringify(filterResponse(resource, url.href)))
      if (tag === '旧标签') send()
      else (tag === null ? cleared : filtered).resolve(send)
    })

    writeStoredPreferences({ listLoadMode })
    renderTagFilterPage(<Page />, entry)
    await screen.findByText(listLoadMode, { selector: 'output' }, { timeout: 5000 })
    await screen.findByText(empty)
    const heading = screen.getByRole('heading', { level: 1 })
    const { user, trigger, panel } = await openMobileFilters()

    await user.click(panel.getByRole('button', { name: '清空标签' }))
    const sendCleared = await cleared.promise
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
    await user.click(panel.getByRole('button', { name: '完成' }))
    expect(screen.getByRole('heading', { level: 1 })).toBe(heading)
    expect(screen.getByRole('button', { name: '筛选' })).toBe(trigger)
    expect(trigger).toHaveFocus()
    expect(screen.getByRole('status', { name: refresh })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: '加载中' })).not.toBeInTheDocument()
    expect(screen.queryByText(empty)).not.toBeInTheDocument()
    sendCleared()
    await screen.findByText(`${item}D`)

    await user.click(trigger)
    const nextPanel = within(screen.getByRole('dialog', { name: '筛选' }))
    const tag = await nextPanel.findByRole('button', { name: '古风' })
    await user.click(tag)
    const sendFiltered = await filtered.promise
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(tag).toHaveFocus()
    expect(tag).toHaveAttribute('aria-pressed', 'true')
    await user.click(nextPanel.getByRole('button', { name: '完成' }))
    expect(trigger).toHaveFocus()
    expect(screen.getByText(`${item}D`)).toBeInTheDocument()
    sendFiltered()
    await waitFor(() => {
      expect(screen.getByText(`${item}A`)).toBeInTheDocument()
      expect(screen.getByText(`${item}C`)).toBeInTheDocument()
      expect(screen.queryByText(`${item}B`)).not.toBeInTheDocument()
      expect(screen.queryByText(`${item}D`)).not.toBeInTheDocument()
      expect(screen.queryByRole('status', { name: refresh })).not.toBeInTheDocument()
    })
  }
)

it('增量专辑筛选失败后在原列表内重试，不显示中间空态', async () => {
  const retry = deferred<() => void>()
  const { entry, empty, refresh } = cases[3]
  let fail = true
  api.handlers.set('/api/albums', (req, res) => {
    const url = new URL(req.url!, 'http://localhost')
    const send = () => res.end(JSON.stringify(filterResponse('albums', url.href)))
    if (url.searchParams.has('tag')) {
      send()
    } else if (fail) {
      fail = false
      res.statusCode = 503
      res.end(JSON.stringify({ error: '专辑暂不可用' }))
    } else {
      retry.resolve(send)
    }
  })

  writeStoredPreferences({ listLoadMode: 'incremental' })
  renderTagFilterPage(<Music />, entry)
  await screen.findByText('incremental', { selector: 'output' }, { timeout: 5000 })
  await screen.findByText(empty)
  const { user, trigger, panel } = await openMobileFilters()

  await user.click(panel.getByRole('button', { name: '清空标签' }))
  await user.click(panel.getByRole('button', { name: '完成' }))
  const error = await screen.findByRole('alert')
  expect(error).toHaveTextContent('加载失败')
  expect(trigger).toHaveFocus()
  expect(screen.queryByText(empty)).not.toBeInTheDocument()

  await user.click(within(error).getByRole('button', { name: '重新加载' }))
  const sendRetry = await retry.promise
  expect(screen.getByRole('button', { name: '筛选' })).toBe(trigger)
  expect(screen.getByRole('status', { name: refresh })).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.queryByText(empty)).not.toBeInTheDocument()
  sendRetry()
  expect(await screen.findByText('专辑D')).toBeInTheDocument()
  expect(screen.queryByRole('status', { name: refresh })).not.toBeInTheDocument()
})
