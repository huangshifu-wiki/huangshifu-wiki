import { Sun, Moon, Monitor } from '@/src/components/icons'
import { clsx } from 'clsx'
import { Button } from '@/src/components/ui'
import { useUserPreferences } from '../context/UserPreferencesContext'
import type { ThemeMode } from '../types/userPreferences'

const THEME_LABELS: Record<ThemeMode, string> = {
  default: '浅色模式',
  dark: '深色模式',
  system: '跟随系统',
}

const THEME_ICONS: Record<ThemeMode, typeof Sun> = {
  default: Sun,
  dark: Moon,
  system: Monitor,
}

const THEME_OPTIONS: ThemeMode[] = ['default', 'dark', 'system']

interface ThemeToggleProps {
  fullWidth?: boolean
  compact?: boolean
}

export function ThemeToggle({ fullWidth = false, compact = false }: ThemeToggleProps) {
  const { preferences, setTheme, resolvedTheme } = useUserPreferences()
  const currentTheme = preferences.theme ?? 'system'

  return (
    <div
      className={clsx(
        'ui-theme-toggle inline-flex items-center gap-1',
        compact ? 'rounded-md p-0.5' : 'rounded-lg p-1',
        fullWidth && 'flex w-full'
      )}
      role="group"
      aria-label="颜色模式"
    >
      {THEME_OPTIONS.map((mode) => {
        const Icon = THEME_ICONS[mode]
        const isActive = currentTheme === mode
        const resolvedLabel =
          mode === 'system'
            ? `${THEME_LABELS[mode]}（当前${resolvedTheme === 'dark' ? '深色' : '浅色'}）`
            : THEME_LABELS[mode]

        return (
          <Button
            key={mode}
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void setTheme(mode)}
            className={clsx(
              'border-0 gap-1.5',
              compact ? 'min-h-8 rounded-[0.4rem] px-2 text-xs' : 'min-h-9 rounded-md px-3 text-sm',
              fullWidth && 'flex-1',
              isActive
                ? 'bg-[var(--ui-theme-toggle-active-bg)] text-text-primary shadow-[var(--home-shadow-sm)] hover:bg-[var(--ui-theme-toggle-active-hover-bg)] hover:text-text-primary'
                : 'text-text-muted'
            )}
            aria-pressed={isActive}
            aria-label={resolvedLabel}
            title={resolvedLabel}
          >
            <Icon size={16} />
            <span>{mode === 'default' ? '浅色' : mode === 'dark' ? '深色' : '系统'}</span>
          </Button>
        )
      })}
    </div>
  )
}
