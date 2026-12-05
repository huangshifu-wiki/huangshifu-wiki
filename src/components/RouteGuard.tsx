import { useEffect, type ReactNode } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useRouteActive } from '../lib/routeActivity'
import { loginPathFor } from '../hooks/useLoginRequired'

interface RouteGuardProps {
  children: ReactNode
  requireAdmin?: boolean
  requireSuperAdmin?: boolean
  loadingFallback?: ReactNode
  forbiddenFallback?: ReactNode
}

const LoadingState = () => (
  <div className="mobile-page-shell flex min-h-[calc(100vh-60px)] items-center justify-center">
    <div className="relative z-10 text-center">
      <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-2 border-border border-t-brand-gold" />
      <p className="text-sm text-text-muted">正在确认登录状态...</p>
    </div>
  </div>
)

const DefaultForbiddenFallback = () => (
  <div className="mobile-page-shell flex min-h-[calc(100vh-60px)] items-center justify-center px-6">
    <div className="relative z-10 max-w-md text-center">
      <h1 className="font-[var(--book-title-font)] text-3xl font-normal tracking-[0.1em] text-text-primary">
        访问受限
      </h1>
      <p className="mt-3 text-sm leading-7 text-text-secondary">当前账号没有权限访问此页面。</p>
      <Link
        to="/more"
        replace
        className="mobile-row mt-4 justify-center md:inline-flex md:min-h-0 md:w-auto md:px-3 md:py-1.5 md:text-sm md:text-brand-gold md:hover:underline"
      >
        返回更多
      </Link>
    </div>
  </div>
)

export const RouteGuard = ({
  children,
  requireAdmin = false,
  requireSuperAdmin = false,
  loadingFallback,
  forbiddenFallback,
}: RouteGuardProps) => {
  const { user, isAdmin, isBanned, loading, ensureInitialized } = useAuth()
  const location = useLocation()
  const active = useRouteActive()

  useEffect(() => {
    void ensureInitialized()
  }, [ensureInitialized])

  if (loading && active) {
    return loadingFallback ?? <LoadingState />
  }

  if (!user) {
    if (!active) return null
    return <Navigate to={loginPathFor(location)} replace />
  }

  if (requireAdmin && (!isAdmin || isBanned)) {
    return forbiddenFallback ?? <DefaultForbiddenFallback />
  }

  if (requireSuperAdmin && (user.role !== 'super_admin' || isBanned)) {
    return forbiddenFallback ?? <DefaultForbiddenFallback />
  }

  return <>{children}</>
}
