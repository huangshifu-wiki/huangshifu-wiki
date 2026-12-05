import { Grip, LayoutDashboard, LogIn, Search, Settings, UserPlus } from '@/src/components/icons'
import { useNavigationMode } from '@/src/hooks/useNavigationMode'
import { getMoreEntries, MORE_SHORTCUTS, type NavigationEntry } from '@/src/lib/siteNavigation'
import { useId, useState } from 'react'
import { useAccountSummary } from '@/src/components/AccountMenu'
import { usePublicFeatures } from '@/src/hooks/usePublicFeatures'
import { ThemeToggle } from '@/src/components/ThemeToggle'
import { NotificationPanel } from '@/src/components/Navbar/NotificationPanel'
import { handleAvatarError } from '@/src/lib/defaultAvatar'
import { Button, DirectoryLink } from '@/src/components/ui'
import { useDialog } from '@/src/components/Dialog'
import { useToast } from '@/src/components/Toast'
import { logoutRequest } from '@/src/lib/auth'
import { getErrorMessage } from '@/src/lib/errorHandler'

function EntryGroup({ title, entries }: { title: string; entries: readonly NavigationEntry[] }) {
  const headingId = useId()
  if (!entries.length) return null

  return (
    <nav aria-labelledby={headingId}>
      <h2 id={headingId} className="mobile-inset mb-3 text-base font-medium text-text-primary">
        {title}
      </h2>
      <ul className="mobile-group bg-surface border border-border rounded overflow-hidden">
        {entries.map(({ to, label, Icon }) => (
          <li key={to} className="border-b border-border last:border-b-0">
            <DirectoryLink to={to} icon={<Icon size={20} />}>
              {label}
            </DirectoryLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}

function MobileDirectory({ entries }: { entries: readonly NavigationEntry[] }) {
  const {
    user,
    profile,
    displayName,
    accountAvatarSrc,
    loading,
    isAdmin,
    isBanned,
    hasPendingReviews,
  } = useAccountSummary()
  const { features, loading: featuresLoading } = usePublicFeatures()
  const { confirm } = useDialog()
  const { show } = useToast()
  const [loggingOut, setLoggingOut] = useState(false)
  const logout = async () => {
    if (loggingOut) return
    if (!(await confirm({ title: '退出登录', message: '退出当前账户？', confirmText: '退出' })))
      return
    setLoggingOut(true)
    try {
      await logoutRequest()
    } catch (error) {
      show(getErrorMessage(error, '退出登录失败'), { variant: 'error' })
    } finally {
      setLoggingOut(false)
    }
  }
  return (
    <div className="space-y-5">
      <div className="mobile-group">
        {loading ? (
          <p className="mobile-row" role="status">
            正在确认登录状态
          </p>
        ) : user ? (
          <DirectoryLink
            to={`/users/${user.publicId}`}
            icon={
              <img
                src={accountAvatarSrc}
                onError={handleAvatarError}
                alt=""
                className="size-12 rounded-full"
              />
            }
          >
            <strong>{displayName}</strong>
            <span className="block text-sm font-normal text-text-muted">
              {isBanned ? profile?.banReason || '账号受限' : '查看个人资料'}
            </span>
          </DirectoryLink>
        ) : (
          <>
            <DirectoryLink to="/login?redirect=%2Fmore" icon={<LogIn size={20} />}>
              登录
            </DirectoryLink>
            {!featuresLoading && features.registrationEnabled && (
              <DirectoryLink
                to={'/login?mode=register&redirect=%2Fmore'}
                icon={<UserPlus size={20} />}
              >
                注册
              </DirectoryLink>
            )}
          </>
        )}
      </div>
      <EntryGroup title="站点栏目" entries={entries} />
      <nav aria-label="工具与账户">
        <h2 className="mobile-inset mb-3 text-base font-medium text-text-primary">工具与账户</h2>
        <div className="mobile-group">
          <DirectoryLink to="/search" icon={<Search size={20} />}>
            搜索
          </DirectoryLink>
          {user && (
            <>
              <NotificationPanel linkOnly />
              <DirectoryLink to="/settings" icon={<Settings size={20} />}>
                设置
              </DirectoryLink>
              {isAdmin && (
                <DirectoryLink to="/admin" icon={<LayoutDashboard size={20} />}>
                  管理后台{hasPendingReviews ? ' · 有待审核项目' : ''}
                </DirectoryLink>
              )}
            </>
          )}
          <div className="mobile-row">
            <ThemeToggle fullWidth />
          </div>
        </div>
        {user && (
          <div className="mobile-group">
            <Button variant="ghost" fullWidth loading={loggingOut} onClick={logout}>
              退出登录
            </Button>
          </div>
        )}
      </nav>
    </div>
  )
}

const More = () => {
  const mode = useNavigationMode()
  const entries = getMoreEntries(mode)

  return (
    <div className="mobile-page-shell">
      <div className="mobile-page-container mobile-page-container--grouped">
        <header className="mobile-inset mobile-page-header mobile-page-titlebar">
          <h1 className="mobile-page-title mobile-page-icon-title">
            <Grip aria-hidden="true" />
            更多
          </h1>
        </header>

        {mode === 'mobile' ? (
          <MobileDirectory entries={entries} />
        ) : (
          <div className="space-y-6">
            <EntryGroup title="栏目入口" entries={entries} />
            <EntryGroup title="快捷入口" entries={MORE_SHORTCUTS} />
          </div>
        )}
      </div>
    </div>
  )
}

export default More
