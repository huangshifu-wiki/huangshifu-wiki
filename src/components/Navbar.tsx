import { Suspense, useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Menu, Search, X } from '@/src/components/icons'
import { logoutRequest } from '../lib/auth'
import { HeaderUserControls } from './HeaderUserControls'
import { useToast } from './Toast'
import { getErrorMessage } from '../lib/errorHandler'
import { ErrorBoundary } from './ErrorBoundary'
import type { AuthMode } from './Navbar/types'
import { TopNavLinks } from './Navbar/NavLinks'
import { MobileMenu } from './Navbar/MobileMenu'
import { NavbarSearchBox } from './Navbar/NavbarSearchBox'
import { useDismissableLayer } from '../hooks/useClickOutside'
import { useFloatingPresence } from '../hooks/useFloatingPresence'
import styles from './Navbar.module.css'
import { usePublicFeatures } from '../hooks/usePublicFeatures'
import { Button, IconButton } from '@/src/components/ui'
import { useRouteActive } from '../lib/routeActivity'

import { routeLoaders } from '../lib/routePrefetch'

const AuthModal = routeLoaders.AuthModal.Component

export function MobileSiteHeader() {
  return (
    <header className="mobile-site-header mobile-inset">
      <Link to="/" className={styles.siteBrand}>
        <span className={styles.siteBrandName}>黄诗扶</span>
        <small>Wiki</small>
      </Link>
      <Link
        to="/search"
        aria-label="打开搜索"
        className="mobile-touch-target grid place-items-center"
      >
        <Search size={22} />
      </Link>
    </header>
  )
}

export const Navbar = () => {
  const active = useRouteActive()
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [authModalOpen, setAuthModalOpen] = useState(false)
  const [authModalMounted, setAuthModalMounted] = useState(false)
  const [authInitialMode, setAuthInitialMode] = useState<AuthMode>('login')
  const [isScrolled, setIsScrolled] = useState(false)
  const { show } = useToast()
  const { features } = usePublicFeatures()
  const allowRegister = features.registrationEnabled
  const location = useLocation()
  const navRef = useRef<HTMLElement | null>(null)
  const mobileSearchRef = useRef<HTMLInputElement>(null)
  const focusSearchPending = useRef(false)
  // 菜单的挂载状态（关闭动画结束后才卸载），用于让整条导航在动画期间保持磨砂面板样式
  // 180ms 与 .floating-expand 的过渡时长一致，避免动画结束后磨砂面板多留一截
  const menuPresence = useFloatingPresence(isMenuOpen, 180)

  // 菜单进入展开态后聚焦，避免收起态的搜索框无法接收焦点。
  useEffect(() => {
    if (menuPresence.state === 'open' && focusSearchPending.current) {
      mobileSearchRef.current?.focus()
      focusSearchPending.current = false
    }
  }, [menuPresence.state])

  const openSearch = () => {
    if (menuPresence.state === 'open') {
      mobileSearchRef.current?.focus()
    } else {
      focusSearchPending.current = true
      setIsMenuOpen(true)
    }
  }

  // 路由变化后收起移动端菜单（点击菜单链接、提交搜索、前进/后退均覆盖）
  useEffect(() => {
    setIsMenuOpen(false)
  }, [location.pathname, location.search, location.hash])

  // Escape 与点击导航栏外部时关闭菜单；汉堡按钮在 nav 内，不会误触发
  useDismissableLayer(navRef, () => setIsMenuOpen(false), isMenuOpen)

  useEffect(() => {
    if (!active) return
    const updateScrolled = () => {
      setIsScrolled(window.scrollY > 40)
    }

    updateScrolled()
    window.addEventListener('scroll', updateScrolled, { passive: true })
    return () => {
      window.removeEventListener('scroll', updateScrolled)
    }
  }, [active])

  const openAuthModal = (mode: AuthMode) => {
    setAuthInitialMode(mode === 'register' && !allowRegister ? 'login' : mode)
    setIsMenuOpen(false)
    setAuthModalMounted(true)
    setAuthModalOpen(true)
  }

  const handleLogout = async () => {
    try {
      await logoutRequest()
      setIsMenuOpen(false)
    } catch (error) {
      console.error('Logout failed:', error)
      show(getErrorMessage(error, '退出登录失败，请稍后重试'), { variant: 'error' })
    }
  }

  return (
    <nav
      ref={navRef}
      className={styles.siteNav}
      data-scrolled={isScrolled ? 'true' : 'false'}
      data-menu-open={menuPresence.mounted ? 'true' : 'false'}
      role="navigation"
      aria-label="主导航"
    >
      <div className={styles.siteNavInner}>
        <div className={styles.siteNavLeft}>
          <Link to="/" className={styles.siteBrand}>
            <span className={styles.siteBrandName}>黄诗扶</span>
            <small>Wiki</small>
          </Link>
        </div>

        <TopNavLinks className={styles.siteNavLinks} linkClassName={styles.navLink} />

        <div className={styles.siteNavRight}>
          <div className={styles.siteDesktopControls}>
            <NavbarSearchBox />
            <HeaderUserControls
              onLogout={handleLogout}
              onOpenAuth={openAuthModal}
              allowRegister={allowRegister}
            />
          </div>

          <IconButton
            type="button"
            variant="ghost"
            size="lg"
            onClick={openSearch}
            className={`${styles.siteNavToggle} ${styles.siteSearchToggle} mobile-touch-target`}
            aria-label="打开搜索"
            aria-expanded={isMenuOpen}
            aria-controls="site-mobile-menu"
          >
            <Search size={24} />
          </IconButton>

          <IconButton
            type="button"
            variant="ghost"
            size="lg"
            onClick={() => setIsMenuOpen(!isMenuOpen)}
            className={`${styles.siteNavToggle} mobile-touch-target`}
            aria-label={isMenuOpen ? '关闭菜单' : '打开菜单'}
            aria-expanded={isMenuOpen}
            aria-controls="site-mobile-menu"
          >
            {isMenuOpen ? <X size={24} /> : <Menu size={24} />}
          </IconButton>
        </div>
      </div>
      <MobileMenu
        open={isMenuOpen}
        presence={menuPresence}
        searchInputRef={mobileSearchRef}
        onOpenAuth={openAuthModal}
        onLogout={handleLogout}
        allowRegister={allowRegister}
      />

      {authModalMounted && (
        <ErrorBoundary
          fallback={
            <div role="alert">
              <p>登录窗口加载失败，请刷新页面后重试。</p>
              <Button onClick={() => window.location.reload()}>刷新页面</Button>
            </div>
          }
        >
          <Suspense fallback={null}>
            <AuthModal
              open={authModalOpen}
              onClose={() => setAuthModalOpen(false)}
              onAuthSuccess={() => setIsMenuOpen(false)}
              initialMode={authInitialMode}
              allowRegister={allowRegister}
            />
          </Suspense>
        </ErrorBoundary>
      )}
    </nav>
  )
}
