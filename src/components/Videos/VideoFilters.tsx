import { Select } from '@/src/components/ui'
import type { ViewMode } from '../../types/userPreferences'
import { DatedListControls, type DateSortOrder } from '../DatedListControls'

export interface VideoFiltersProps {
  platform: string
  platforms: readonly string[]
  sortOrder: DateSortOrder
  viewMode: ViewMode
  onPlatformChange: (platform: string) => void
  onSortOrderChange: (value: DateSortOrder) => void
  onViewModeChange: (mode: ViewMode) => void
}

export const VideoFilters = ({
  platform,
  platforms,
  sortOrder,
  viewMode,
  onPlatformChange,
  onSortOrderChange,
  onViewModeChange,
}: VideoFiltersProps) => {
  const platformOptions =
    platform && !platforms.includes(platform) ? [platform, ...platforms] : platforms

  return (
    <div className="mobile-filterbar flex-wrap justify-between gap-3">
      <div className="min-w-[140px]">
        <Select
          aria-label="筛选平台"
          value={platform}
          onChange={(e) => onPlatformChange(e.target.value)}
          className="h-8 min-h-8 py-1 text-xs"
        >
          <option value="">全部平台</option>
          {platformOptions.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </Select>
      </div>

      <DatedListControls
        sortOrder={sortOrder}
        viewMode={viewMode}
        onSortOrderChange={onSortOrderChange}
        onViewModeChange={onViewModeChange}
      />
    </div>
  )
}
