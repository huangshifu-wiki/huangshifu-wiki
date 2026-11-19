import {
  BookOpen,
  Calendar,
  Ellipsis,
  Home,
  Image,
  Images,
  Megaphone,
  MessageCircle,
  Music,
  Search,
  Settings,
  Ticket,
  Video,
  type LucideIcon,
} from '@/src/components/icons'
import { matchPath } from 'react-router-dom'

export interface NavigationEntry {
  to: string
  label: string
  Icon: LucideIcon
}

const music = { to: '/music', label: '音乐', Icon: Music }
const events = { to: '/events', label: '游记', Icon: Calendar }
const wiki = { to: '/wiki', label: '百科', Icon: BookOpen }
const forum = { to: '/forum', label: '论坛', Icon: MessageCircle }
const more = { to: '/more', label: '更多', Icon: Ellipsis }

export const NAV_LINK_ITEMS: readonly NavigationEntry[] = [
  music,
  { to: '/gallery', label: '画廊', Icon: Images },
  events,
  wiki,
  forum,
  more,
]

export const BOTTOM_NAV_ITEMS: readonly NavigationEntry[] = [
  { to: '/', label: '首页', Icon: Home },
  music,
  { to: '/gallery', label: '画廊', Icon: Image },
  events,
  more,
]

const MORE_CANDIDATES: readonly NavigationEntry[] = [
  wiki,
  forum,
  { to: '/announcements', label: '公告', Icon: Megaphone },
  { to: '/tickets', label: '盘票', Icon: Ticket },
  { to: '/videos', label: '视频', Icon: Video },
]

export const MORE_SHORTCUTS: readonly NavigationEntry[] = [
  { to: '/search', label: '搜索', Icon: Search },
  { to: '/settings/profile', label: '设置', Icon: Settings },
]

const outside = (items: readonly NavigationEntry[]) =>
  MORE_CANDIDATES.filter(({ to }) => !items.some((item) => item.to === to))

const MORE_ENTRIES = {
  mobile: outside(BOTTOM_NAV_ITEMS),
  desktop: outside(NAV_LINK_ITEMS),
}

export function getMoreEntries(mode: 'mobile' | 'desktop'): readonly NavigationEntry[] {
  return MORE_ENTRIES[mode]
}

export function getDesktopMoreCurrent(pathname: string): 'page' | 'location' | undefined {
  if (matchPath(more.to, pathname)) return 'page'
  if (
    MORE_ENTRIES.desktop.some(({ to }) => matchPath({ path: to, end: to !== '/tickets' }, pathname))
  ) {
    return 'location'
  }
}

export function isBottomTabPath(pathname: string): boolean {
  return BOTTOM_NAV_ITEMS.some(({ to }) => matchPath(to, pathname))
}
