import { clsx } from 'clsx'
import type { ViewMode } from '../types/userPreferences'

export interface ViewModeConfig {
  gridCols: string
  gap: string
}

export const VIEW_MODE_CONFIG: Record<ViewMode, ViewModeConfig> = {
  large: {
    gridCols: 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3',
    gap: 'gap-4 sm:gap-6',
  },
  medium: {
    gridCols: 'grid-cols-1 md:grid-cols-3 lg:grid-cols-4',
    gap: 'gap-3 sm:gap-4',
  },
  small: {
    gridCols: 'grid-cols-1 md:grid-cols-4 lg:grid-cols-6',
    gap: 'gap-3',
  },
  list: {
    gridCols: 'grid-cols-1',
    gap: 'gap-2',
  },
}

/** 移动端仅保留列表与卡片两种视图，将历史密度偏好归一化为卡片模式 */
export function normalizeViewMode(mode: ViewMode, mobile: boolean): ViewMode {
  return mobile && mode !== 'list' ? 'large' : mode
}

/** 生成列表/卡片切换页的统一容器类名 */
export function getBrowseListClassName(viewMode: ViewMode, largeGridClass?: string): string {
  if (viewMode === 'list') {
    return 'mobile-group mobile-records flex flex-col gap-0.5'
  }
  return clsx(
    'mobile-grid mobile-browse-cards mobile-inset grid',
    viewMode === 'large' && largeGridClass,
    VIEW_MODE_CONFIG[viewMode].gridCols,
    VIEW_MODE_CONFIG[viewMode].gap
  )
}

export const VIEW_MODE_LABELS: Record<ViewMode, string> = {
  large: '舒适',
  medium: '标准',
  small: '紧凑',
  list: '列表',
}
