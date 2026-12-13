import React from 'react'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Gallery from '../../src/pages/Gallery'
import { clearApiCache } from '../../src/lib/apiClient'
import { resetAuthStateForTests } from '../../src/lib/auth'
import { writeStoredPreferences } from '../../src/lib/theme'
import {
  createTagFilterApi,
  filterResponse,
  filterRows,
  renderTagFilterPage,
} from '../setup/tagFilterPage'
import type { LocalApi } from '../setup/localApi'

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

describe('画廊多标签筛选', () => {
  it.each(['pagination', 'incremental'] as const)(
    '%s 模式支持并集、交集与清空',
    async (loadMode) => {
      writeStoredPreferences({ listLoadMode: loadMode })
      renderTagFilterPage(<Gallery />, '/gallery')
      await waitFor(() => expect(screen.getByTestId('preferences')).toHaveTextContent(loadMode))
      expect(await screen.findByText('图集D')).toBeInTheDocument()

      const user = userEvent.setup()
      const aside = within(screen.getByRole('complementary'))
      await user.click(await aside.findByRole('button', { name: '古风' }))
      await waitFor(() => expect(screen.queryByText('图集B')).not.toBeInTheDocument())
      expect(await screen.findByText('图集A')).toBeInTheDocument()
      expect(screen.getByText('图集C')).toBeInTheDocument()

      await user.click(aside.getByRole('button', { name: '现场' }))
      expect(await screen.findByText('图集B')).toBeInTheDocument()
      expect(screen.queryByText('图集D')).not.toBeInTheDocument()

      await user.click(aside.getByRole('button', { name: '交集' }))
      await waitFor(() => expect(screen.queryByText('图集A')).not.toBeInTheDocument())
      expect(screen.queryByText('图集B')).not.toBeInTheDocument()
      expect(screen.getByText('图集C')).toBeInTheDocument()
      expect(screen.getByTestId('location')).toHaveTextContent('tagMode=all')

      await user.click(aside.getByRole('button', { name: '清空标签' }))
      expect(await screen.findByText('图集D')).toBeInTheDocument()
      expect(screen.getByTestId('location')).toHaveTextContent('/gallery')
      expect(screen.getByTestId('location')).not.toHaveTextContent('tag=')
    }
  )

  it('筛选无匹配结果时可通过空态按钮清空筛选', async () => {
    renderTagFilterPage(<Gallery />, '/gallery?tag=无匹配标签')
    expect(await screen.findByText('当前筛选条件下暂无图集')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: '清空筛选' }))
    expect(await screen.findByText('图集D')).toBeInTheDocument()
    expect(screen.getByTestId('location')).not.toHaveTextContent('tag=')
  })

  it('画廊后退等待当前范围总数，不丢失深链接页码', async () => {
    let release: (() => void) | undefined
    let returning = false
    api.handlers.set('/api/galleries', (req, res) => {
      const query = new URL(req.url!, 'http://localhost').searchParams
      if (query.has('tag')) {
        res.end(JSON.stringify(filterResponse('galleries', req.url!)))
      } else {
        const send = () =>
          res.end(JSON.stringify({ galleries: [filterRows('galleries')[3]], total: 48 }))
        if (returning) release = send
        else send()
      }
    })

    renderTagFilterPage(<Gallery />, '/gallery?page=2')
    expect(await screen.findByText('图集D')).toBeInTheDocument()

    await userEvent.click(
      await within(screen.getByRole('complementary')).findByRole('button', { name: '古风' })
    )
    expect(await screen.findByText('图集A')).toBeInTheDocument()
    expect(screen.getByTestId('location')).not.toHaveTextContent('page=2')

    returning = true
    clearApiCache()
    await userEvent.click(screen.getByRole('button', { name: '后退' }))
    await waitFor(() => expect(release).toBeDefined())
    expect(screen.getByTestId('location')).toHaveTextContent('page=2')

    await act(async () => {
      release!()
    })
    expect(await screen.findByText('图集D')).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('page=2')
  })
})
