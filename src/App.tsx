import { DialogProvider } from './components/Dialog'
import { useDiscardStaleLayer } from './hooks/useMobileLayer'
import React, { lazy, Suspense, useRef } from 'react'
import { BrowserRouter as Router, Navigate, Route, useLocation } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import { MusicProvider, useMusic } from './context/MusicContext'

import { MobileSiteHeader, Navbar } from './components/Navbar'
import { BackLinkTracker } from './components/SmartBackLink'
import { RetainedRoutes } from './components/RetainedRoutes'
import { RouteScrollBoundary } from './components/RouteScrollBoundary'
import { RouteRetentionProvider } from './context/RouteRetentionContext'
import { RouteActivity } from './lib/routeActivity'
import { BottomNav } from './components/BottomNav'
import { useKeyboardViewport } from './hooks/useKeyboardViewport'
import { useNavigationMode } from './hooks/useNavigationMode'
import { isBottomTabPath } from './lib/siteNavigation'
import { AnnouncementBar } from './components/AnnouncementBar'
import { GlobalMusicPlayer } from './components/GlobalMusicPlayer'
import { SiteFooterContent } from './components/SiteFooter'
import { PageSkeleton } from './components/PageSkeleton'
import { RouteGuard } from './components/RouteGuard'
import { Seo } from './components/Seo'
import { clsx } from 'clsx'
import { getStaticRouteSeo } from './lib/seo'
import { loginWithWeChat } from './lib/auth'
import {
  clearMiniProgramLoginParams,
  getMiniProgramLoginPayload,
  isMiniProgramWebView,
} from './lib/miniProgram'
import { getSetupStatus, type SetupStatus } from './lib/setup'
import { getContentBackgroundLocation, getContentEditorRoute } from './lib/contentEditorRoutes'
import { ContentEditorRoutes } from './pages/ContentEditorRoutes'
import { routeLoaders } from './lib/routePrefetch'
import { observeRoutePrefetch } from './lib/observeRoutePrefetch'

const Home = routeLoaders.Home.Component
const Wiki = routeLoaders.Wiki.Component
const UserProfile = routeLoaders.UserProfile.Component
const Settings = routeLoaders.Settings.Component
const Notifications = routeLoaders.Notifications.Component
const Forum = routeLoaders.Forum.Component
const Music = routeLoaders.Music.Component
const Gallery = routeLoaders.Gallery.Component
const Events = routeLoaders.Events.Component
const Videos = routeLoaders.Videos.Component
const Tickets = routeLoaders.Tickets.Component
const EventDetail = routeLoaders.EventDetail.Component
const GalleryDetail = routeLoaders.GalleryDetail.Component
const AlbumDetail = routeLoaders.AlbumDetail.Component
const MusicDetail = routeLoaders.MusicDetail.Component
const Search = routeLoaders.Search.Component
const Announcements = routeLoaders.Announcements.Component
const More = routeLoaders.More.Component
const Login = routeLoaders.Login.Component
const ForgotPassword = routeLoaders.ForgotPassword.Component
const ResetPassword = routeLoaders.ResetPassword.Component
const VerifyEmail = routeLoaders.VerifyEmail.Component
const Setup = routeLoaders.Setup.Component
const NotFound = routeLoaders.NotFound.Component
const AdminRoutes = routeLoaders.AdminRoutes.Component
const UiShowcase = import.meta.env.DEV ? lazy(() => import('./pages/UiShowcase')) : null

// 路由节点保持稳定，播放器进度只更新订阅音乐状态的组件。
const publicRoutes = (
  <RetainedRoutes scope="public">
    <Route path="/setup" element={<Setup />} />
    <Route path="/" element={<Home />} />
    <Route path="/discover" element={<Home explore />} />
    <Route path="/wiki/*" element={<Wiki />} />
    <Route path="/forum/*" element={<Forum />} />
    <Route path="/gallery" element={<Gallery />} />
    <Route path="/gallery/:galleryId" element={<GalleryDetail />} />
    <Route path="/events" element={<Events />} />
    <Route path="/events/:slug" element={<EventDetail />} />
    <Route path="/videos" element={<Videos />} />
    <Route path="/tickets/*" element={<Tickets />} />
    <Route path="/music" element={<Music />} />
    <Route path="/music/links" element={<Navigate to="/admin/music" replace />} />
    <Route path="/music/:songId" element={<MusicDetail />} />
    <Route path="/album/:albumId" element={<AlbumDetail />} />
    <Route path="/search" element={<Search />} />
    <Route path="/announcements" element={<Announcements />} />
    <Route path="/more" element={<More />} />
    <Route path="/login" element={<Login />} />
    <Route path="/forgot-password" element={<ForgotPassword />} />
    <Route path="/reset-password" element={<ResetPassword />} />
    <Route path="/verify-email" element={<VerifyEmail />} />
    {UiShowcase && <Route path="/__ui" element={<UiShowcase />} />}
    <Route path="/users/:userId/:tab?" element={<UserProfile />} />
    <Route
      path="/settings/:section?"
      element={
        <RouteGuard>
          <Settings />
        </RouteGuard>
      }
    />
    <Route
      path="/notifications"
      element={
        <RouteGuard>
          <Notifications />
        </RouteGuard>
      }
    />
    <Route path="*" element={<NotFound />} />
  </RetainedRoutes>
)

function RoutePreloader() {
  const { pathname, search } = useLocation()
  const { user, isAdmin, loading } = useAuth()
  React.useEffect(() => {
    if (loading) return
    return observeRoutePrefetch(document.body, { authenticated: Boolean(user), admin: isAdmin })
  }, [pathname, search, user?.uid, isAdmin, loading])
  return null
}

const MainLayout = () => {
  useDiscardStaleLayer()
  const { currentSong } = useMusic()
  const { user, loading: authLoading } = useAuth()
  const location = useLocation()
  const viewLocation = getContentBackgroundLocation(location)
  const path = viewLocation.pathname
  // 布局级 SEO：详情路径返回 null，由详情组件自行管理元数据
  const layoutSeo = getStaticRouteSeo(location.pathname, location.search)
  const [setupStatus, setSetupStatus] = React.useState<SetupStatus | null>(null)
  const adminActive = path === '/admin' || path.startsWith('/admin/')
  const mobile = useNavigationMode() === 'mobile'
  const keyboardOpen = useKeyboardViewport(mobile)
  const query = new URLSearchParams(location.search)
  const editorOpen = Boolean(getContentEditorRoute(location.pathname))
  const workspace =
    editorOpen ||
    /^\/wiki\/[^/]+\/(?:branches\/edit|history\/[^/]+)$/.test(location.pathname) ||
    query.get('panel') === 'tags' ||
    (path === '/videos' && query.has('videoId'))
  const mobileLayer = mobile && Boolean(location.state?.mobileLayer)
  const hideBackground = mobile && editorOpen && location.pathname !== '/admin/events/new'
  const isBottomTab = isBottomTabPath(location.pathname)
  // 弹层盖在当前页上方时，背景页保留原有顶栏与底部占位，避免开关弹窗时背景页面跳动。
  const reserveBottomNav = mobile && !workspace && !keyboardOpen && isBottomTab
  const showBottomNav = reserveBottomNav && !mobileLayer
  const reserveMusicPlayer =
    !adminActive &&
    path !== '/setup' &&
    !(mobile && (workspace || keyboardOpen)) &&
    Boolean(currentSong)
  const showMusicPlayer = reserveMusicPlayer && !(mobile && mobileLayer)
  const visited = useRef({ public: !adminActive, admin: adminActive })
  visited.current[adminActive ? 'admin' : 'public'] = true
  const mobileHome = mobile && path === '/' && !workspace
  const mobileHeaderRef = useRef<HTMLDivElement>(null)

  React.useLayoutEffect(() => {
    if (!mobileHome) return
    const header = mobileHeaderRef.current
    const shell = header?.parentElement
    if (!header || !shell) return

    // 公告可展开或关闭，首屏按顶栏和公告的实际占位居中。
    const update = () =>
      shell.style.setProperty(
        '--mobile-home-header-space',
        `${header.getBoundingClientRect().height}px`
      )
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    update()
    observer?.observe(header)
    return () => {
      observer?.disconnect()
      shell.style.removeProperty('--mobile-home-header-space')
    }
  }, [mobileHome])

  React.useEffect(() => {
    let cancelled = false

    const handleSetupComplete = () => {
      cancelled = true
      setSetupStatus({
        initialized: true,
        requiresSetup: false,
      })
    }
    window.addEventListener('hsf:setup-complete', handleSetupComplete)

    getSetupStatus()
      .then((status) => {
        if (!cancelled) {
          setSetupStatus(status)
        }
      })
      .catch((error) => {
        console.error('Failed to load setup status:', error)
      })

    return () => {
      cancelled = true
      window.removeEventListener('hsf:setup-complete', handleSetupComplete)
    }
  }, [])

  return (
    <>
      {path !== '/setup' &&
        setupStatus?.requiresSetup === true &&
        !authLoading &&
        user === null && <Navigate to="/setup" replace />}
      {!(mobile && editorOpen) && layoutSeo && <Seo metadata={layoutSeo} />}
      {visited.current.admin && (
        <RouteActivity active={adminActive && !hideBackground}>
          <div
            data-route-shell="admin"
            data-route-active={String(adminActive)}
            hidden={!adminActive || hideBackground}
            inert={!adminActive || hideBackground}
            aria-hidden={!adminActive ? true : undefined}
          >
            <Suspense fallback={<PageSkeleton variant="admin" />}>
              <AdminRoutes />
            </Suspense>
          </div>
        </RouteActivity>
      )}
      {visited.current.public && (
        <RouteActivity active={!adminActive && !hideBackground}>
          <div
            className="min-h-screen flex flex-col"
            data-route-shell="public"
            data-route-active={String(!adminActive)}
            data-bottom-navigation={reserveBottomNav ? 'visible' : 'hidden'}
            data-music-player={reserveMusicPlayer ? 'visible' : undefined}
            hidden={adminActive || hideBackground}
            inert={adminActive || hideBackground}
            aria-hidden={adminActive ? true : undefined}
          >
            {!mobile && path !== '/setup' && <AnnouncementBar />}
            {/* 无障碍跳转导航 - 键盘用户可快速跳转到主内容区 */}
            <a
              href="#main-content"
              className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[9999] focus:px-4 focus:py-2 focus:bg-brand-gold focus:text-white focus:rounded focus:text-sm focus:font-medium focus:outline-none focus:ring-2 focus:ring-brand-gold focus:ring-offset-2"
            >
              跳转到主内容
            </a>
            {mobile
              ? path !== '/setup' && (
                  <div ref={mobileHome ? mobileHeaderRef : undefined} hidden={workspace}>
                    {isBottomTab && !workspace && <MobileSiteHeader />}
                    <AnnouncementBar />
                  </div>
                )
              : path !== '/setup' && <Navbar />}
            <main
              className={clsx(
                'flex-grow',
                path === '/' || path === '/setup' ? '' : 'site-main-offset',
                currentSong ? 'md:pb-20' : 'md:pb-0'
              )}
              role="main"
              id="main-content"
            >
              {publicRoutes}
            </main>
            <GlobalMusicPlayer hidden={!showMusicPlayer} />
            {showBottomNav && <BottomNav />}
            {path === '/' || path === '/discover' ? null : (
              <footer
                className="hidden border-t border-[var(--book-ink-line)] bg-transparent px-6 py-10 text-center text-[0.8125rem] tracking-[0.08em] text-text-muted md:block"
                role="contentinfo"
                aria-label="页面底部"
                style={{ marginBottom: currentSong ? '80px' : '0' }}
              >
                <p>
                  <SiteFooterContent />
                </p>
              </footer>
            )}
          </div>
        </RouteActivity>
      )}
      <RoutePreloader />
      {editorOpen && <ContentEditorRoutes />}
    </>
  )
}
export const AppRouter = ({ children }: { children: React.ReactNode }) => (
  <Router useTransitions={false}>{children}</Router>
)

function RetainedApplication() {
  const { user, profile, isBanned, loading } = useAuth()
  const resolvedScope = `${user?.uid ?? 'guest'}:${profile?.role ?? user?.role ?? ''}:${isBanned}`
  const [scopeKey, setScopeKey] = React.useState('initial')
  const settledScopeRef = React.useRef<string | null>(null)

  // 首次认证完成后锁定初始身份，避免首屏交互中途因 scopeKey 变化被整页重挂载清空；后续身份变化仍清空保留页
  React.useLayoutEffect(() => {
    if (loading) return
    if (settledScopeRef.current === null) {
      settledScopeRef.current = resolvedScope
      return
    }
    if (settledScopeRef.current !== resolvedScope) {
      settledScopeRef.current = resolvedScope
      setScopeKey(resolvedScope)
    }
  }, [loading, resolvedScope])

  return (
    <RouteRetentionProvider scopeKey={scopeKey}>
      <RouteScrollBoundary>
        <MainLayout />
      </RouteScrollBoundary>
    </RouteRetentionProvider>
  )
}
export default function App() {
  React.useEffect(() => {
    if (!isMiniProgramWebView()) {
      return
    }

    const payload = getMiniProgramLoginPayload()
    if (!payload) {
      return
    }

    let cancelled = false

    getSetupStatus()
      .then((status) => {
        if (cancelled || status.requiresSetup) {
          return
        }

        clearMiniProgramLoginParams()
        return loginWithWeChat(payload.code, {
          displayName: payload.displayName,
          photoURL: payload.photoURL,
        })
      })
      .catch((error) => {
        if (cancelled) {
          return
        }
        console.error('Mini program auto login error:', error)
      })

    return () => {
      cancelled = true
    }
  }, [])

  return (
    <AppRouter>
      <BackLinkTracker />
      <DialogProvider>
        <AuthProvider>
          <MusicProvider>
            <RetainedApplication />
          </MusicProvider>
        </AuthProvider>
      </DialogProvider>
    </AppRouter>
  )
}
