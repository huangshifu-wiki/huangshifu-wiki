import React from 'react'
import { Check, Grid2x2, Grid3X3, Grid3x2, List, SlidersHorizontal } from '@/src/components/icons'
import { clsx } from 'clsx'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/src/components/ui'
import { useNavigationMode } from '../hooks/useNavigationMode'
import { VIEW_MODE_LABELS } from '../lib/viewModes'
import type { ViewMode } from '../types/userPreferences'

interface ViewModeSelectorProps {
  value: ViewMode
  onChange: (mode: ViewMode) => void
  size?: 'sm' | 'md'
  modes?: readonly ViewMode[]
}

const DEFAULT_VIEW_MODE_OPTIONS: readonly ViewMode[] = ['large', 'medium', 'small', 'list']
const MOBILE_VIEW_MODE_OPTIONS = [
  { mode: 'list', label: '列表模式' },
  { mode: 'large', label: '卡片模式' },
] as const

const VIEW_MODE_ICONS: Record<ViewMode, React.ReactNode> = {
  large: <Grid2x2 size={16} />,
  medium: <Grid3x2 size={16} />,
  small: <Grid3X3 size={16} />,
  list: <List size={16} />,
}

export const ViewModeSelector: React.FC<ViewModeSelectorProps> = ({
  value,
  onChange,
  size = 'md',
  modes = DEFAULT_VIEW_MODE_OPTIONS,
}) => {
  const mobile = useNavigationMode() === 'mobile'
  const mobileValue = value === 'list' ? 'list' : 'large'
  const showLabels = size === 'md'
  if (mobile) {
    const mobileOptions = MOBILE_VIEW_MODE_OPTIONS.filter(({ mode }) => modes.includes(mode))
    if (mobileOptions.length < 2) return null
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="secondary"
            size={size}
            leftIcon={<SlidersHorizontal size={16} aria-hidden="true" />}
          >
            展示方式
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={12} aria-label="展示方式">
          {mobileOptions.map(({ mode, label }) => (
            <DropdownMenuItem
              key={mode}
              role="menuitemradio"
              aria-checked={mobileValue === mode}
              className="min-h-11 gap-3 aria-checked:font-semibold aria-checked:text-brand-gold"
              onSelect={() => {
                // 菜单先收起，列表切换不进入选项事件的同步提交。
                if (mobileValue !== mode) React.startTransition(() => onChange(mode))
              }}
            >
              <span aria-hidden="true" className="shrink-0">
                {VIEW_MODE_ICONS[mode]}
              </span>
              {label}
              {mobileValue === mode && <Check size={16} aria-hidden="true" className="ml-auto" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  return (
    <div className="inline-flex shrink-0 overflow-hidden rounded border border-[var(--book-ink-line)]">
      {modes.map((mode) => {
        const label = VIEW_MODE_LABELS[mode]
        return (
          <Button
            key={mode}
            type="button"
            variant="ghost"
            size={size}
            onClick={() => onChange(mode)}
            aria-label={label}
            aria-pressed={value === mode}
            className={clsx(
              'rounded-none border-0',
              value === mode
                ? 'bg-[var(--color-theme-accent)] text-[var(--color-theme-accent-contrast)] hover:bg-[var(--color-theme-accent-hover)] hover:text-[var(--color-theme-accent-contrast)]'
                : 'bg-[var(--book-panel-bg)] text-text-muted hover:bg-[var(--ui-panel-hover-bg)] hover:text-text-primary'
            )}
            title={label}
          >
            {VIEW_MODE_ICONS[mode]}
            {showLabels && <span className="ml-1.5 hidden sm:inline">{label}</span>}
          </Button>
        )
      })}
    </div>
  )
}
