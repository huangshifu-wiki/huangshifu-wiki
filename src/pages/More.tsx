import {
  Book,
  ChevronRight,
  Megaphone,
  MessageSquare,
  Search,
  Settings,
  Ticket,
  Video,
} from '@/src/components/icons'
import { Link } from 'react-router-dom'

interface MoreEntry {
  to: string
  label: string
  Icon: typeof Megaphone
}

const MORE_ENTRIES: MoreEntry[] = [
  {
    to: '/wiki',
    label: '百科',
    Icon: Book,
  },
  {
    to: '/forum',
    label: '论坛',
    Icon: MessageSquare,
  },
  {
    to: '/announcements',
    label: '公告',
    Icon: Megaphone,
  },
  {
    to: '/tickets',
    label: '盘票',
    Icon: Ticket,
  },
  {
    to: '/videos',
    label: '视频',
    Icon: Video,
  },
  {
    to: '/search',
    label: '搜索',
    Icon: Search,
  },
  {
    to: '/settings/profile',
    label: '设置',
    Icon: Settings,
  },
]

const More = () => {
  return (
    <div className="mobile-page-shell">
      <div className="mobile-page-container">
        <header className="mobile-page-header">
          <div className="mobile-page-titlebar">
            <div className="min-w-0">
              <h1 className="mobile-page-title">更多</h1>
              <div className="mt-3 flex">
                <div className="h-px w-16 bg-gradient-to-r from-brand-gold/40 to-transparent" />
              </div>
            </div>
          </div>
        </header>

        <nav aria-label="更多功能入口">
          <ul className="bg-surface border border-border rounded overflow-hidden">
            {MORE_ENTRIES.map(({ to, label, Icon }) => (
              <li key={to} className="border-b border-border last:border-b-0">
                <Link
                  to={to}
                  className="flex items-center gap-4 px-4 py-4 transition-colors hover:bg-surface-alt sm:px-6"
                  data-pressable
                >
                  <Icon size={20} className="text-brand-gold shrink-0" />
                  <span className="min-w-0 flex-1 text-sm font-medium text-text-primary">
                    {label}
                  </span>
                  <ChevronRight size={16} className="text-text-muted shrink-0" />
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  )
}

export default More
