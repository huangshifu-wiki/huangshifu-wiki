import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import App from '../../../src/App'
import { BottomNav } from '../../../src/components/BottomNav'
import { resetBackLinkOriginForTests } from '../../../src/components/SmartBackLink'
import { ToastProvider } from '../../../src/components/Toast'
import { clearApiCache } from '../../../src/lib/apiClient'
import { resetAuthStateForTests } from '../../../src/lib/auth'
import { createLocalApi } from '../../setup/localApi'

import { viewport } from '../../setup/viewport'

const desktopEntries = [
  ['公告', '/announcements'],
  ['盘票', '/tickets'],
  ['视频', '/videos'],
]
const mobileEntries = [['百科', '/wiki'], ['论坛', '/forum'], ...desktopEntries]
const mobileShortcuts = [['搜索', '/search']]
const desktopShortcuts = [...mobileShortcuts, ['设置', '/settings/profile']]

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
          <App />
        </ToastProvider>
      )
      await screen.findByRole('heading', { name: '更多', level: 1 })
      for (const width of [1280, 900, 768, 767]) {
        screenSize.resize(width)
        expect(entries(width < 768 ? '站点栏目' : '栏目入口')).toEqual(
          width < 768 ? mobileEntries : desktopEntries
        )
        expect(entries(width < 768 ? '工具与账户' : '快捷入口')).toEqual(
          width < 768 ? mobileShortcuts : desktopShortcuts
        )
        expect(window.location.pathname).toBe('/more')
        if (width >= 768) {
          expect(screen.queryByRole('navigation', { name: '底部导航' })).not.toBeInTheDocument()
        }
      }
      const bottomNav = screen.getByRole('navigation', { name: '底部导航' })
      expect(within(bottomNav).getByRole('link', { name: '更多', current: 'page' })).toBeVisible()
      const sections = within(screen.getByRole('navigation', { name: '站点栏目' }))
      fireEvent.click(sections.getByRole('link', { name: '公告' }))
      expect(await screen.findByRole('heading', { name: '公告', level: 1 })).toBeVisible()
      expect(await screen.findByText('公告正文')).toBeVisible()
      expect(bottomNav).not.toBeInTheDocument()
      const jump = screen.getByRole('combobox', { name: '跳转页码' })
      fireEvent.change(jump, { target: { value: '2' } })
      fireEvent.change(jump, { target: { value: '3' } })
      expect(window.location.search).toBe('?page=3')

      fireEvent.click(screen.getByRole('link', { name: '返回更多' }))
      await screen.findByRole('heading', { name: '更多', level: 1 })
      expect(window.location.hash).toBe('#main-content')
      expect(entries('站点栏目')).toEqual(mobileEntries)
      expect(entries('工具与账户')).toEqual(mobileShortcuts)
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

it.each([true, false])('注册开关 %s：手机注册深链接只展示允许的表单', async (enabled) => {
  const size = viewport(767)
  clearApiCache()
  resetAuthStateForTests()
  const api = await createLocalApi()
  vi.stubGlobal('fetch', api.fetch)
  api.json('/api/auth/me', { user: null })
  api.json('/api/config/features', { registrationEnabled: enabled })
  api.json('/api/setup/status', { initialized: true, requiresSetup: false })
  api.json('/api/announcements/latest', { announcement: null })
  window.history.replaceState(null, '', '/login?mode=register&redirect=%2Fmusic')
  try {
    render(
      <ToastProvider>
        <App />
      </ToastProvider>
    )
    const expected = enabled ? '注册' : '登录'
    expect(await screen.findByRole('button', { name: expected }, { timeout: 5000 })).toBeVisible()
    if (!enabled) expect(screen.queryByRole('button', { name: '注册' })).toBeNull()
  } finally {
    cleanup()
    await api.close()
    size.restore()
    vi.unstubAllGlobals()
    resetAuthStateForTests()
    clearApiCache()
    window.history.replaceState(null, '', '/')
  }
})
