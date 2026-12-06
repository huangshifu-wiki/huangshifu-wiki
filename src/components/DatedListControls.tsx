import type { ReactNode } from 'react'
import { ArrowUpDown } from '@/src/components/icons'
import { ViewModeSelector } from './ViewModeSelector'
import { Button } from '@/src/components/ui'
import type { ViewMode } from '../types/userPreferences'

export type DateSortOrder = 'asc' | 'desc'

interface DatedListControlsProps {
  sortOrder: DateSortOrder
  viewMode: ViewMode
  trailing?: ReactNode
  onSortOrderChange: (value: DateSortOrder) => void
  onViewModeChange: (mode: ViewMode) => void
}

const VIEW_MODES = ['large', 'list'] as const

export const DatedListControls = ({
  sortOrder,
  viewMode,
  trailing,
  onSortOrderChange,
  onViewModeChange,
}: DatedListControlsProps) => (
  <div className="mobile-filter-actions">
    <ViewModeSelector value={viewMode} modes={VIEW_MODES} onChange={onViewModeChange} size="sm" />
    <span className="text-border/50">|</span>
    <Button
      type="button"
      variant="ghost"
      data-press-feedback="ripple"
      size="sm"
      onClick={() => onSortOrderChange(sortOrder === 'asc' ? 'desc' : 'asc')}
      rightIcon={<ArrowUpDown size={12} />}
      title={sortOrder === 'asc' ? '时间正序' : '时间倒序'}
    >
      <span>{sortOrder === 'desc' ? '时间倒序' : '时间正序'}</span>
    </Button>
    {trailing}
  </div>
)
