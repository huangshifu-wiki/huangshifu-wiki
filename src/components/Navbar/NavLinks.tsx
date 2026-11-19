import { Link, NavLink, useLocation } from 'react-router-dom'
import { getDesktopMoreCurrent, NAV_LINK_ITEMS } from '@/src/lib/siteNavigation'

export function TopNavLinks({
  className,
  linkClassName,
}: {
  className: string
  linkClassName: string
}) {
  const { pathname } = useLocation()

  return (
    <div className={className}>
      {NAV_LINK_ITEMS.map(({ to, label, Icon }) => {
        const isMore = to === '/more'
        const RouteLink = isMore ? Link : NavLink
        return (
          <RouteLink
            key={to}
            to={to}
            className={linkClassName}
            aria-current={isMore ? getDesktopMoreCurrent(pathname) : undefined}
          >
            <Icon size={16} aria-hidden="true" />
            <span>{label}</span>
          </RouteLink>
        )
      })}
    </div>
  )
}
