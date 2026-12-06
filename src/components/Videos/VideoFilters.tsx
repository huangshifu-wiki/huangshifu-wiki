import { clsx } from 'clsx'
import type { ViewMode } from '../../types/userPreferences'
import { DatedListControls, type DateSortOrder } from '../DatedListControls'

export interface VideoFiltersProps {
  platform: string
  platforms: readonly string[]
  total?: number
  sortOrder: DateSortOrder
  viewMode: ViewMode
  onPlatformChange: (platform: string) => void
  onSortOrderChange: (value: DateSortOrder) => void
  onViewModeChange: (mode: ViewMode) => void
}

const platformTabClassName = (active: boolean) =>
  clsx(
    'relative shrink-0 cursor-pointer pb-2 text-[1.0625rem] tracking-[0.06em] transition-colors',
    active ? 'font-semibold text-text-primary' : 'text-text-muted hover:text-text-secondary'
  )

export const VideoFilters = ({
  platform,
  platforms,
  total,
  sortOrder,
  viewMode,
  onPlatformChange,
  onSortOrderChange,
  onViewModeChange,
}: VideoFiltersProps) => {
  const options = [
    '',
    ...(platform && !platforms.includes(platform) ? [platform, ...platforms] : platforms),
  ]

  return (
    <div className="mobile-filterbar">
      <div role="group" aria-label="筛选平台" className="mobile-filter-tabs">
        {options.map((item) => {
          const active = platform === item
          return (
            <button
              key={item || 'all'}
              type="button"
              data-press-feedback="inline"
              aria-pressed={active}
              onClick={() => onPlatformChange(item && active ? '' : item)}
              className={platformTabClassName(active)}
            >
              {item || '全部'}
              {active && (
                <span className="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-brand-gold" />
              )}
            </button>
          )
        })}
      </div>

      <DatedListControls
        sortOrder={sortOrder}
        viewMode={viewMode}
        onSortOrderChange={onSortOrderChange}
        onViewModeChange={onViewModeChange}
        trailing={
          typeof total === 'number' ? (
            <>
              <span className="text-border/50">|</span>
              <span className="tabular-nums text-text-muted/70">{total} 条</span>
            </>
          ) : undefined
        }
      />
    </div>
  )
}
