import { useTagFilter } from '../../../src/hooks/useTagFilter'
import React, { useState } from 'react'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BrowserRouter, MemoryRouter } from 'react-router-dom'
import { expect, it, vi, onTestFinished } from 'vitest'
import { MobileTagFilters } from '../../../src/components/MobileTagFilters'
import type { TagFilter } from '../../../src/lib/tagFilters'

function Filters() {
  const [filter, setFilter] = useState<TagFilter>({ tags: ['深链接标签'], mode: 'any' })
  return (
    <MobileTagFilters
      scopeKey="songs"
      tags={['古风', '现场']}
      value={filter}
      onToggleTag={(tag) =>
        setFilter((current) => ({
          ...current,
          tags: current.tags.includes(tag)
            ? current.tags.filter((item) => item !== tag)
            : [...current.tags, tag],
        }))
      }
      onModeChange={(mode) => setFilter((current) => ({ ...current, mode }))}
      onClear={() => setFilter({ tags: [], mode: 'any' })}
    />
  )
}

it('手机菜单连续多选、切换交集并在关闭后保留条件和焦点', async () => {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <Filters />
    </MemoryRouter>
  )
  const trigger = screen.getByRole('button', { name: /^筛选/ })
  await user.click(trigger)
  const panel = document.getElementById(trigger.getAttribute('aria-controls')!)!
  await user.click(within(panel).getByRole('button', { name: '古风' }))
  await user.click(within(panel).getByRole('button', { name: '现场' }))
  await user.click(within(panel).getByRole('button', { name: '交集' }))
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  expect(within(panel).getByRole('button', { name: '深链接标签' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(within(panel).getByRole('button', { name: '交集' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await user.keyboard('{Escape}')
  expect(trigger).toHaveFocus()
  await waitFor(() => expect(document.getElementById(panel.id)).toBeNull())
  await user.click(trigger)
  const reopened = document.getElementById(trigger.getAttribute('aria-controls')!)!
  expect(within(reopened).getByRole('button', { name: '现场' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await user.click(within(reopened).getByRole('button', { name: '清空标签' }))
  expect(within(reopened).getByRole('button', { name: '现场' })).toHaveAttribute(
    'aria-pressed',
    'false'
  )
  expect(within(reopened).getByRole('button', { name: '并集' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await user.click(within(reopened).getByRole('button', { name: '完成' }))
  expect(trigger).toHaveFocus()
})

function RoutedFilters({ tags }: { tags: string[] }) {
  const { filter, toggleTag, setMode, clear } = useTagFilter({
    tagParam: 'tag',
    modeParam: 'tagMode',
    pageParams: ['page'],
  })
  return (
    <MobileTagFilters
      scopeKey="videos"
      tags={tags}
      value={filter}
      onToggleTag={toggleTag}
      onModeChange={setMode}
      onClear={clear}
    />
  )
}
it('长筛选完成后移交选项，前进重开后修改并后退仍能保留条件', async () => {
  const original = window.matchMedia
  const viewport = vi
    .spyOn(window, 'matchMedia')
    .mockImplementation((q) =>
      q === '(min-width: 48rem)' ? { ...original(q), matches: false } : original(q)
    )
  onTestFinished(() => {
    viewport.mockRestore()
    window.history.replaceState(null, '', '/')
  })
  window.history.replaceState(null, '', '/videos?tag=深链接标签&page=3&platform=live')
  render(
    <BrowserRouter>
      <RoutedFilters
        tags={['古风', '现场', '原创', '翻唱', '民谣', '国风', '流行', '合唱', '纯音']}
      />
    </BrowserRouter>
  )
  const user = userEvent.setup()
  const trigger = screen.getByRole('button', { name: '筛选' })
  await user.click(trigger)
  expect(new URLSearchParams(window.location.search).get('panel')).toBe('tags')
  await user.click(screen.getByRole('button', { name: '古风' }))
  await user.click(screen.getByRole('button', { name: '交集' }))
  await user.click(screen.getByRole('button', { name: '完成' }))
  await waitFor(() =>
    expect(new URLSearchParams(window.location.search).getAll('tag')).toContain('古风')
  )
  await waitFor(() => expect(trigger).toHaveFocus())
  await act(async () => window.history.forward())
  await user.click(await screen.findByRole('button', { name: '现场' }))
  await act(async () => window.history.back())
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  const query = new URLSearchParams(window.location.search)
  expect(query.getAll('tag')).toEqual(expect.arrayContaining(['古风', '现场', '深链接标签']))
  expect(query.get('platform')).toBe('live')
  expect(query.get('tagMode')).toBe('all')
  expect(query.has('page')).toBe(false)
})

it('无标签时直达全屏筛选也能完成并保留栏目查询', async () => {
  vi.stubGlobal('innerWidth', 360)
  onTestFinished(() => {
    vi.unstubAllGlobals()
    window.history.replaceState(null, '', '/')
  })
  window.history.replaceState(null, '', '/videos?platform=live&panel=tags')
  render(
    <BrowserRouter>
      <RoutedFilters tags={[]} />
    </BrowserRouter>
  )
  const panel = screen.getByRole('dialog', { name: '筛选' })
  expect(within(panel).getByText('暂无标签')).toBeVisible()
  await userEvent.click(within(panel).getByRole('button', { name: '完成' }))
  expect(window.location.search).toBe('?platform=live')
  expect(screen.getByRole('button', { name: '筛选' })).toHaveFocus()
})
