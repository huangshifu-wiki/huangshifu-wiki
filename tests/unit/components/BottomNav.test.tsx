import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import App from '../../../src/App'
import { BottomNav } from '../../../src/components/BottomNav'
import { DialogProvider } from '../../../src/components/Dialog'
import { resetBackLinkOriginForTests } from '../../../src/components/SmartBackLink'
import { ToastProvider } from '../../../src/components/Toast'
import { clearApiCache } from '../../../src/lib/apiClient'
import { resetAuthStateForTests } from '../../../src/lib/auth'
import { createLocalApi } from '../../setup/localApi'

function viewport(width: number) {
  const query = '(min-width: 48rem)'
  const media = Object.assign(new EventTarget(), { matches: width >= 768, media: query })
  const matchMedia = window.matchMedia
  const stub = vi
    .spyOn(window, 'matchMedia')
    .mockImplementation((value) =>
      value === query ? (media as MediaQueryList) : matchMedia(value)
    )
  return {
    resize(width: number) {
      const matches = width >= 768
      if (media.matches === matches) return
      media.matches = matches
      act(() => media.dispatchEvent(Object.assign(new Event('change'), { matches, media: query })))
    },
    restore: () => stub.mockRestore(),
  }
}

const desktopEntries = [
  ['公告', '/announcements'],
  ['盘票', '/tickets'],
  ['视频', '/videos'],
]
const mobileEntries = [['百科', '/wiki'], ['论坛', '/forum'], ...desktopEntries]
const shortcuts = [
  ['搜索', '/search'],
  ['设置', '/settings/profile'],
]

function entries(group: string) {
  return within(screen.getByRole('navigation', { name: group }))
    .getAllByRole('link')
    .map((link) => [link.textContent, link.getAttribute('href')])
}

function LocationProbe() {
  const { pathname } = useLocation()
  return <output data-testid="pathname">{pathname}</output>
}

describe('移动端底部导航', () => {
  it('切换一级栏目时同步路由与唯一选中项，并能返回首页', () => {
    render(
      <MemoryRouter initialEntries={['/events']}>
        <LocationProbe />
        <BottomNav />
      </MemoryRouter>
    )
    const nav = within(screen.getByRole('navigation', { name: '底部导航' }))
    expect(nav.getAllByRole('link', { current: 'page' })).toEqual([
      nav.getByRole('link', { name: '游记' }),
    ])

    fireEvent.click(nav.getByRole('link', { name: '音乐' }))
    expect(screen.getByTestId('pathname')).toHaveTextContent(/^\/music$/)
    expect(nav.getAllByRole('link', { current: 'page' })).toEqual([
      nav.getByRole('link', { name: '音乐' }),
    ])

    fireEvent.click(nav.getByRole('link', { name: '更多' }))
    expect(screen.getByTestId('pathname')).toHaveTextContent(/^\/more$/)
    expect(nav.getAllByRole('link', { current: 'page' })).toEqual([
      nav.getByRole('link', { name: '更多' }),
    ])

    fireEvent.click(nav.getByRole('link', { name: '首页' }))
    expect(screen.getByTestId('pathname')).toHaveTextContent(/^\/$/)
    expect(nav.getAllByRole('link', { current: 'page' })).toEqual([
      nav.getByRole('link', { name: '首页' }),
    ])
  })

  it('按视口切换更多栏目，并在手机二级页往返时收起和恢复底栏', async () => {
    const screenSize = viewport(1280)
    clearApiCache()
    resetAuthStateForTests()
    resetBackLinkOriginForTests()
    localStorage.clear()
    window.history.replaceState(null, '', '/more#main-content')
    const api = await createLocalApi()
    vi.stubGlobal('fetch', api.fetch)
    api.json('/api/auth/me', { user: null })
    api.json('/api/setup/status', { initialized: true, requiresSetup: false })
    api.json('/api/config/features', { registrationEnabled: true })
    api.json('/api/announcements/latest', { announcement: null })
    api.json('/api/announcements/list', {
      announcements: [{ id: '1', content: '公告正文', createdAt: '2025-01-01T00:00:00Z' }],
      page: 1,
      limit: 20,
      total: 41,
      totalPages: 3,
      hasMore: true,
    })
    try {
      render(
        <ToastProvider>
          <DialogProvider>
            <App />
          </DialogProvider>
        </ToastProvider>
      )
      await screen.findByRole('heading', { name: '更多', level: 1 })
      for (const width of [1280, 900, 767]) {
        screenSize.resize(width)
        expect(entries('栏目入口')).toEqual(width < 768 ? mobileEntries : desktopEntries)
        expect(entries('快捷入口')).toEqual(shortcuts)
        expect(window.location.pathname).toBe('/more')
        if (width >= 768) {
          expect(screen.queryByRole('navigation', { name: '底部导航' })).not.toBeInTheDocument()
        }
      }
      const bottomNav = screen.getByRole('navigation', { name: '底部导航' })
      expect(within(bottomNav).getByRole('link', { name: '更多', current: 'page' })).toBeVisible()
      const sections = within(screen.getByRole('navigation', { name: '栏目入口' }))
      fireEvent.click(sections.getByRole('link', { name: '公告' }))
      expect(await screen.findByRole('heading', { name: '公告', level: 1 })).toBeVisible()
      expect(await screen.findByText('公告正文')).toBeVisible()
      expect(bottomNav).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: '第 2 页' }))
      fireEvent.click(screen.getByRole('button', { name: '第 3 页' }))
      expect(window.location.search).toBe('?page=3')

      fireEvent.click(screen.getByRole('link', { name: '返回更多' }))
      await screen.findByRole('heading', { name: '更多', level: 1 })
      expect(window.location.hash).toBe('#main-content')
      expect(entries('栏目入口')).toEqual(mobileEntries)
      expect(entries('快捷入口')).toEqual(shortcuts)
      const restoredNav = within(screen.getByRole('navigation', { name: '底部导航' }))
      expect(restoredNav.getByRole('link', { name: '更多', current: 'page' })).toBeVisible()
    } finally {
      cleanup()
      await api.close()
      vi.unstubAllGlobals()
      clearApiCache()
      resetAuthStateForTests()
      resetBackLinkOriginForTests()
      window.history.replaceState(null, '', '/')
      screenSize.restore()
    }
  })
})
