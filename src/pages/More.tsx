import { ChevronRight, Grip } from '@/src/components/icons'
import { useNavigationMode } from '@/src/hooks/useNavigationMode'
import { getMoreEntries, MORE_SHORTCUTS, type NavigationEntry } from '@/src/lib/siteNavigation'
import { useId } from 'react'
import { Link } from 'react-router-dom'

function EntryGroup({ title, entries }: { title: string; entries: readonly NavigationEntry[] }) {
  const headingId = useId()
  if (!entries.length) return null

  return (
    <nav aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-3 text-base font-medium text-text-primary">
        {title}
      </h2>
      <ul className="bg-surface border border-border rounded overflow-hidden">
        {entries.map(({ to, label, Icon }) => (
          <li key={to} className="border-b border-border last:border-b-0">
            <Link
              to={to}
              className="flex items-center gap-4 px-4 py-4 transition-colors hover:bg-surface-alt focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-gold sm:px-6"
              data-pressable
            >
              <Icon size={20} className="text-brand-gold shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 text-sm font-medium text-text-primary">{label}</span>
              <ChevronRight size={16} className="text-text-muted shrink-0" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

const More = () => {
  const entries = getMoreEntries(useNavigationMode())

  return (
    <div className="mobile-page-shell">
      <div className="mobile-page-container">
        <header className="mobile-page-header mobile-page-titlebar">
          <h1 className="mobile-page-title mobile-page-icon-title">
            <Grip aria-hidden="true" />
            更多
          </h1>
        </header>

        <div className="space-y-6">
          <EntryGroup title="栏目入口" entries={entries} />
          <EntryGroup title="快捷入口" entries={MORE_SHORTCUTS} />
        </div>
      </div>
    </div>
  )
}

export default More
