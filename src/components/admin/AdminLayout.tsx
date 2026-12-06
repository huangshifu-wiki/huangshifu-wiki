import { useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, Outlet } from 'react-router-dom'
import {
  type LucideIcon,
  LayoutDashboard,
  CheckCircle,
  Book,
  Music,
  MessageSquare,
  Image as ImageIcon,
  Users,
  Layers,
  Megaphone,
  Lock,
  FileText,
  Calendar,
  Video,
  Ticket,
  Shield,
  Database,
  Cpu,
  ShieldCheck,
  Link as LinkIcon,
  Home,
  Menu,
  X,
  ChevronRight,
  ChevronDown,
  HardDrive,
  Images,
  LayoutGrid,
  Settings as SettingsIcon,
  Trash2,
  Wrench,
} from '@/src/components/icons'
import { getErrorMessage } from '../../lib/errorHandler'
import { clsx } from 'clsx'
import { useAuth } from '../../context/AuthContext'
import { logoutRequest } from '../../lib/auth'
import { HeaderUserControls } from '../HeaderUserControls'
import { useToast } from '../Toast'
import { Button, IconButton } from '@/src/components/ui'
import { usePendingReviewCount } from '../../hooks/usePendingReviewCount'
import { usePublicFeatures } from '../../hooks/usePublicFeatures'

type AdminNavItem = {
  id: string
  label: string
  path: string
  icon: LucideIcon
  superAdminOnly?: boolean
  match?: 'exact' | 'prefix'
}

const dashboardNavItem: AdminNavItem = {
  id: 'dashboard',
  label: '仪表盘',
  path: '/admin',
  icon: LayoutDashboard,
}

const mobileUtilityNav: AdminNavItem[] = [{ id: 'home', label: '返回主页', path: '/', icon: Home }]

const contentNav: AdminNavItem[] = [
  { id: 'wiki', label: '百科管理', path: '/admin/wiki', icon: Book },
  { id: 'wiki-categories', label: '百科分类', path: '/admin/wiki-categories', icon: Layers },
  { id: 'music', label: '音乐管理', path: '/admin/music', icon: Music },
  { id: 'posts', label: '帖子管理', path: '/admin/posts', icon: MessageSquare },
  { id: 'galleries', label: '图集管理', path: '/admin/galleries', icon: ImageIcon },
  { id: 'ticket-listings', label: '盘票管理', path: '/admin/ticket-listings', icon: Ticket },
  { id: 'events', label: '活动管理', path: '/admin/events', icon: Calendar },
  { id: 'videos', label: '视频管理', path: '/admin/videos', icon: Video },
  { id: 'sections', label: '版块管理', path: '/admin/sections', icon: Layers },
  { id: 'announcements', label: '公告管理', path: '/admin/announcements', icon: Megaphone },
]

const operationNav: AdminNavItem[] = [
  { id: 'reviews', label: '审核队列', path: '/admin/reviews', icon: CheckCircle },
  { id: 'users', label: '用户管理', path: '/admin/users', icon: Users },
  { id: 'locks', label: '编辑锁', path: '/admin/locks', icon: Lock },
  { id: 'moderation_logs', label: '操作日志', path: '/admin/moderation_logs', icon: FileText },
  { id: 'ban_logs', label: '封禁日志', path: '/admin/ban_logs', icon: Shield },
]

const mediaNav: AdminNavItem[] = [
  {
    id: 'media-overview',
    label: '媒体总览',
    path: '/admin/media',
    icon: LayoutGrid,
    match: 'exact',
  },
  { id: 'media-library', label: '图片资源库', path: '/admin/media/library', icon: Images },
  { id: 'media-variants', label: '变体管理', path: '/admin/media/variants', icon: Layers },
  { id: 'media-repair', label: '数据修复', path: '/admin/media/repair', icon: Wrench },
  { id: 'media-cleanup', label: '清理与回收', path: '/admin/media/cleanup', icon: Trash2 },
]

const toolsNav: AdminNavItem[] = [
  { id: 'embeddings', label: '向量管理', path: '/admin/embeddings', icon: Cpu },
  {
    id: 'backups',
    label: '数据库备份',
    path: '/admin/backups',
    icon: Database,
    superAdminOnly: true,
  },
  { id: 'sensitive_check', label: '敏感词检测', path: '/admin/sensitive_check', icon: ShieldCheck },
  { id: 'markdown_links', label: '链接更新', path: '/admin/markdown_links', icon: LinkIcon },
  { id: 'disk-monitor', label: '磁盘监控', path: '/admin/disk-monitor', icon: HardDrive },
]

const settingsNav: AdminNavItem[] = [
  {
    id: 'settings',
    label: '站点设置',
    path: '/admin/settings',
    icon: SettingsIcon,
    superAdminOnly: true,
  },
]

const SidebarNavLink = ({
  item,
  currentPath,
  sidebarCollapsed,
  mobileOpen,
  onClick,
  match = 'prefix',
  paddingClassName = 'px-3 py-2',
  className,
  showDot = false,
}: {
  item: AdminNavItem
  currentPath: string
  sidebarCollapsed: boolean
  mobileOpen: boolean
  onClick: () => void
  match?: 'exact' | 'prefix' | 'none'
  paddingClassName?: string
  className?: string
  showDot?: boolean
}) => {
  const Icon = item.icon
  const isActive =
    match === 'exact'
      ? currentPath === item.path
      : match === 'prefix'
        ? currentPath === item.path || currentPath.startsWith(`${item.path}/`)
        : false

  return (
    <Link
      to={item.path}
      onClick={onClick}
      className={clsx(
        'flex items-center gap-3 rounded transition-all',
        paddingClassName,
        isActive
          ? 'bg-[color-mix(in_srgb,var(--color-theme-accent)_12%,var(--color-surface))] text-brand-gold font-medium shadow-[inset_2px_0_0_var(--color-theme-accent)]'
          : 'text-text-secondary hover:bg-[var(--book-panel-hover)] hover:text-brand-gold',
        className
      )}
      title={sidebarCollapsed && !mobileOpen ? item.label : undefined}
    >
      <span className="relative inline-flex shrink-0">
        <Icon size={18} className="shrink-0" />
        {showDot && (
          <span
            className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-[var(--color-error)] shadow-[0_0_0_2px_var(--color-surface)]"
            aria-hidden="true"
          />
        )}
      </span>
      {(!sidebarCollapsed || mobileOpen) && (
        <span className="whitespace-nowrap text-sm">{item.label}</span>
      )}
    </Link>
  )
}

const readCollapsedGroups = (): Set<string> => {
  try {
    const raw = localStorage.getItem('hsf:admin:nav-groups')
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    return new Set(Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [])
  } catch {
    return new Set()
  }
}

const NavGroup = ({
  title,
  items,
  currentPath,
  sidebarCollapsed,
  mobileOpen,
  onClick,
  collapsed,
  onToggleCollapsed,
  showReviewDot = false,
}: {
  title: string
  items: AdminNavItem[]
  currentPath: string
  sidebarCollapsed: boolean
  mobileOpen: boolean
  onClick: () => void
  collapsed: boolean
  onToggleCollapsed: () => void
  showReviewDot?: boolean
}) => (
  <div className="mb-3">
    {(!sidebarCollapsed || mobileOpen) && (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        fullWidth
        className="justify-between px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-text-muted hover:text-brand-gold"
        rightIcon={collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        onClick={onToggleCollapsed}
        aria-expanded={!collapsed}
      >
        {title}
      </Button>
    )}
    {!collapsed && (
      <div className="space-y-0.5">
        {items.map((item) => {
          return (
            <SidebarNavLink
              key={item.id}
              item={item}
              currentPath={currentPath}
              sidebarCollapsed={sidebarCollapsed}
              mobileOpen={mobileOpen}
              onClick={onClick}
              match={item.match ?? 'prefix'}
              showDot={showReviewDot && item.id === 'reviews'}
            />
          )
        })}
      </div>
    )}
  </div>
)

export const AdminLayout = ({ children }: { children?: ReactNode }) => {
  const { user, isAdmin } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const { show } = useToast()
  const { features } = usePublicFeatures()
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(readCollapsedGroups)
  const pendingReviewCount = usePendingReviewCount(isAdmin)

  const currentPath = location.pathname
  const closeMobileMenu = () => setMobileOpen(false)
  const visibleToolsNav = toolsNav.filter(
    (item) =>
      (!item.superAdminOnly || user?.role === 'super_admin') &&
      (item.id !== 'embeddings' || features.semanticSearch)
  )
  const visibleSettingsNav = settingsNav.filter(
    (item) => !item.superAdminOnly || user?.role === 'super_admin'
  )

  const toggleGroup = (groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(groupId)) {
        next.delete(groupId)
      } else {
        next.add(groupId)
      }
      try {
        localStorage.setItem('hsf:admin:nav-groups', JSON.stringify([...next]))
      } catch {
        // localStorage 不可用时仅本次会话生效
      }
      return next
    })
  }

  const handleLogout = async () => {
    try {
      await logoutRequest()
      navigate('/')
    } catch (error) {
      console.error('Logout failed:', error)
      show(getErrorMessage(error, '退出登录失败，请稍后重试'), { variant: 'error' })
    }
  }

  if (!isAdmin) {
    return null
  }

  return (
    <div className="admin-shell antique-page h-screen flex flex-col overflow-hidden">
      {/* Header */}
      <header className="h-14 border-b border-[var(--book-ink-line)] bg-[var(--book-panel-bg-strong)] backdrop-blur-[14px] flex items-center justify-between px-4 md:px-6 z-50 shrink-0 shadow-[0_1px_0_rgba(138,109,47,0.06)]">
        <div className="flex items-center gap-3">
          <IconButton
            type="button"
            variant="ghost"
            size="sm"
            aria-label={mobileOpen ? '关闭管理菜单' : '打开管理菜单'}
            className="md:hidden p-2 hover:bg-[var(--book-panel-hover)] rounded text-text-secondary"
            onClick={() => setMobileOpen((open) => !open)}
          >
            {mobileOpen ? <X size={20} /> : <Menu size={20} />}
          </IconButton>
          <Link
            to="/admin"
            className="font-[var(--book-title-font)] text-2xl font-normal tracking-[0.1em] text-text-primary hover:text-brand-gold transition-colors"
          >
            管理后台
          </Link>
          <Link
            to="/"
            data-pressable
            className="hidden md:flex items-center gap-1.5 px-3 py-1.5 text-sm text-text-muted hover:text-brand-gold hover:bg-[var(--book-panel-hover)] rounded transition-colors"
          >
            <Home size={16} /> 返回主页
          </Link>
        </div>
        <div className="flex items-center gap-3">
          <HeaderUserControls onLogout={handleLogout} />
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden relative">
        {/* Mobile overlay */}
        {mobileOpen && (
          <div className="fixed inset-0 bg-black/30 z-40 md:hidden" onClick={closeMobileMenu} />
        )}

        {/* Sidebar */}
        <aside
          className={clsx(
            'bg-[var(--book-panel-bg-strong)] border-r border-[var(--book-ink-line)] z-40 transition-all duration-300 shrink-0 flex flex-col shadow-[10px_0_28px_rgba(72,53,25,0.06)] backdrop-blur-[12px]',
            'fixed top-14 left-0 h-[calc(100vh-3.5rem)] md:static md:h-auto',
            mobileOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0',
            sidebarCollapsed ? 'w-16' : 'w-56'
          )}
        >
          <nav className="flex-1 p-2 overflow-y-auto overflow-x-hidden">
            {mobileUtilityNav.map((item) => (
              <SidebarNavLink
                key={item.id}
                item={item}
                currentPath={currentPath}
                sidebarCollapsed={sidebarCollapsed}
                mobileOpen={mobileOpen}
                onClick={closeMobileMenu}
                match="none"
                paddingClassName="px-3 py-2.5"
                className="mb-3 md:hidden"
              />
            ))}

            {/* Dashboard */}
            <div className="mb-3">
              <SidebarNavLink
                item={dashboardNavItem}
                currentPath={currentPath}
                sidebarCollapsed={sidebarCollapsed}
                mobileOpen={mobileOpen}
                onClick={closeMobileMenu}
                match="exact"
                paddingClassName="px-3 py-2.5"
              />
            </div>

            <NavGroup
              title="内容管理"
              items={contentNav}
              currentPath={currentPath}
              sidebarCollapsed={sidebarCollapsed}
              mobileOpen={mobileOpen}
              onClick={closeMobileMenu}
              collapsed={collapsedGroups.has('content')}
              onToggleCollapsed={() => toggleGroup('content')}
            />

            <NavGroup
              title="运营管理"
              items={operationNav}
              currentPath={currentPath}
              sidebarCollapsed={sidebarCollapsed}
              mobileOpen={mobileOpen}
              onClick={closeMobileMenu}
              collapsed={collapsedGroups.has('operations')}
              onToggleCollapsed={() => toggleGroup('operations')}
              showReviewDot={pendingReviewCount > 0}
            />

            <NavGroup
              title="媒体管理"
              items={mediaNav}
              currentPath={currentPath}
              sidebarCollapsed={sidebarCollapsed}
              mobileOpen={mobileOpen}
              onClick={closeMobileMenu}
              collapsed={collapsedGroups.has('media')}
              onToggleCollapsed={() => toggleGroup('media')}
            />

            <NavGroup
              title="系统工具"
              items={visibleToolsNav}
              currentPath={currentPath}
              sidebarCollapsed={sidebarCollapsed}
              mobileOpen={mobileOpen}
              onClick={closeMobileMenu}
              collapsed={collapsedGroups.has('tools')}
              onToggleCollapsed={() => toggleGroup('tools')}
            />

            {visibleSettingsNav.length > 0 && (
              <NavGroup
                title="设置"
                items={visibleSettingsNav}
                currentPath={currentPath}
                sidebarCollapsed={sidebarCollapsed}
                mobileOpen={mobileOpen}
                onClick={closeMobileMenu}
                collapsed={collapsedGroups.has('settings')}
                onToggleCollapsed={() => toggleGroup('settings')}
              />
            )}
          </nav>

          <div className="hidden md:block p-2 border-t border-[var(--book-ink-line)]">
            <IconButton
              type="button"
              variant="ghost"
              size="sm"
              aria-label={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              className="w-full p-2 text-text-muted hover:text-brand-gold hover:bg-[var(--book-panel-hover)] rounded transition-colors flex items-center justify-center"
            >
              {sidebarCollapsed ? (
                <ChevronRight size={16} />
              ) : (
                <ChevronRight size={16} className="rotate-180" />
              )}
            </IconButton>
          </div>
        </aside>

        {/* Main Content */}
        <main
          data-admin-scroll-container
          className="flex-1 overflow-y-auto bg-[var(--color-bg-antique)]"
        >
          <div className="relative min-h-full p-4 md:p-6 lg:p-8 before:pointer-events-none before:fixed before:inset-0 before:bg-[image:var(--book-paper-image)] before:bg-[length:var(--book-paper-size)] before:opacity-70 before:content-['']">
            <div className="relative z-10">{children ?? <Outlet />}</div>
          </div>
        </main>
      </div>
    </div>
  )
}

export default AdminLayout
