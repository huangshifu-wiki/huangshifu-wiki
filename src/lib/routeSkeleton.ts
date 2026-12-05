import { getContentEditorRoute } from './contentEditorRoutes'
import type { PageSkeletonVariant } from '../components/PageSkeleton'

export type RouteSkeletonVariant = PageSkeletonVariant

const ROUTE_SKELETON_VARIANTS: Array<{
  basePath: string
  variant: Extract<PageSkeletonVariant, 'wiki' | 'gallery' | 'music' | 'forum' | 'events'>
}> = [
  { basePath: '/music', variant: 'music' },
  { basePath: '/gallery', variant: 'gallery' },
  { basePath: '/events', variant: 'events' },
  { basePath: '/tickets', variant: 'events' },
  { basePath: '/wiki', variant: 'wiki' },
  { basePath: '/forum', variant: 'forum' },
]

export function getRouteSkeletonVariant(pathname: string, search = ''): RouteSkeletonVariant {
  const query = new URLSearchParams(search)
  if (
    getContentEditorRoute(pathname) ||
    query.get('panel') === 'tags' ||
    /^\/wiki\/[^/]+\/branches\/edit$/.test(pathname) ||
    [
      '/login',
      '/setup',
      '/forgot-password',
      '/reset-password',
      '/admin/reviews/workbench',
    ].includes(pathname) ||
    pathname.startsWith('/settings/')
  )
    return 'task'
  if (
    (pathname === '/videos' && query.has('videoId')) ||
    /^\/(?:album|music|gallery|events|forum|tickets)\/[^/]+$/.test(pathname) ||
    /^\/wiki\/[^/]+(?:\/(?:history|prs)\/[^/]+)?$/.test(pathname)
  )
    return 'detail'
  if (pathname === '/' || pathname === '/discover') return 'home'
  if (['/more', '/settings'].includes(pathname) || pathname.startsWith('/users/'))
    return 'directory'
  if (pathname === '/videos') return 'videos'
  if (pathname === '/search') return 'search'
  if (pathname === '/notifications' || pathname === '/announcements') return 'notifications'
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return 'admin'
  const match = ROUTE_SKELETON_VARIANTS.find(
    ({ basePath }) => pathname === basePath || pathname.startsWith(`${basePath}/`)
  )

  return match?.variant ?? 'default'
}
