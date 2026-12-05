import * as SlotPrimitive from '@radix-ui/react-slot'
import { Loader2 } from '@/src/components/icons'
import React, { useId } from 'react'
import { Button } from './actions'
import { cn } from './utils'
import { getErrorMessage } from '@/src/lib/errorHandler'

export const Panel = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        'rounded border border-[var(--book-ink-line)] bg-[var(--book-panel-bg)] p-5 shadow-[var(--book-panel-shadow)]',
        className
      )}
      {...props}
    />
  )
)
Panel.displayName = 'Panel'

export type InteractiveCardLayout = 'card' | 'list'

export interface InteractiveCardProps extends React.HTMLAttributes<HTMLDivElement> {
  layout?: InteractiveCardLayout
  asChild?: boolean
}

const interactiveCardLayoutClasses: Record<InteractiveCardLayout, string> = {
  card: 'overflow-hidden rounded-lg border border-[var(--book-ink-line)]/50 bg-[var(--book-panel-bg)] transition-shadow duration-300 md:hover:shadow-[var(--book-panel-shadow)]',
  list: 'flex items-center rounded transition-[background-color] duration-300 hover:bg-[color-mix(in_srgb,var(--color-surface-alt)_50%,transparent)]',
}

/** 列表项与卡片视图共用的交互表面；通过 asChild 承载 Link、a 或 button。 */
export const InteractiveCard = React.forwardRef<HTMLDivElement, InteractiveCardProps>(
  ({ layout = 'card', asChild = false, className, ...props }, ref) => {
    const Component = asChild ? SlotPrimitive.Slot : 'div'
    return (
      <Component
        ref={ref}
        data-press-feedback="state"
        className={cn(
          'group min-w-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-theme-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-bg-primary',
          interactiveCardLayoutClasses[layout],
          className
        )}
        {...props}
      />
    )
  }
)
InteractiveCard.displayName = 'InteractiveCard'

export interface TagListProps extends React.HTMLAttributes<HTMLDivElement> {
  tags?: readonly string[]
  max?: number
  compact?: boolean
}

/** 卡片与列表共用的只读标签展示组。 */
export const TagList = React.forwardRef<HTMLDivElement, TagListProps>(
  ({ tags, max = 3, compact = false, className, ...props }, ref) => {
    const visibleTags = tags?.slice(0, Math.max(0, max)) ?? []
    if (!visibleTags.length) return null
    return (
      <div ref={ref} className={cn('flex min-w-0 flex-wrap gap-1.5', className)} {...props}>
        {visibleTags.map((tag, index) => (
          <span
            key={`${tag}-${index}`}
            className={cn(
              'max-w-full truncate rounded-sm px-1.5 py-0.5 theme-tag',
              compact ? 'text-[0.625rem]' : 'text-[0.6875rem]'
            )}
          >
            {tag}
          </span>
        ))}
      </div>
    )
  }
)
TagList.displayName = 'TagList'

type BadgeVariant = 'neutral' | 'primary' | 'danger' | 'warning' | 'success'
const badgeClasses: Record<BadgeVariant, string> = {
  neutral: 'border-[var(--book-ink-line)] bg-surface-alt text-text-secondary',
  primary: 'border-brand-gold/30 bg-[var(--color-theme-accent-soft)] text-brand-gold',
  danger: 'border-[var(--color-error)]/30 btn-danger-bg text-[var(--color-error)]',
  warning: 'border-[var(--color-warning)]/30 btn-warning-bg text-[var(--color-warning)]',
  success: 'border-[var(--color-success)]/30 btn-success-bg text-[var(--color-success)]',
}

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant
}

export const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(
  ({ variant = 'neutral', className, ...props }, ref) => (
    <span
      ref={ref}
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium',
        badgeClasses[variant],
        className
      )}
      {...props}
    />
  )
)
Badge.displayName = 'Badge'

export const Separator = React.forwardRef<HTMLHRElement, React.HTMLAttributes<HTMLHRElement>>(
  ({ className, ...props }, ref) => (
    <hr
      ref={ref}
      className={cn('border-0 border-t border-[var(--book-ink-line)]', className)}
      {...props}
    />
  )
)
Separator.displayName = 'Separator'

const spinnerSizeClasses = {
  sm: 'h-4 w-4',
  md: 'h-5 w-5',
  lg: 'h-7 w-7',
} as const

export interface SpinnerProps {
  className?: string
  label?: string
  size?: keyof typeof spinnerSizeClasses
  /** icon: 旋转图标（默认）；tail: conic-gradient 拖尾圆环，颜色跟随 currentColor */
  variant?: 'icon' | 'tail'
}

export const Spinner = ({
  className,
  label = '加载中',
  size = 'md',
  variant = 'icon',
}: SpinnerProps) => (
  <span role="status" aria-label={label} className="inline-flex items-center">
    {variant === 'tail' ? (
      <span
        className={cn(spinnerSizeClasses[size], 'spinner-tail', className)}
        aria-hidden="true"
      />
    ) : (
      <Loader2
        className={cn(spinnerSizeClasses[size], 'animate-spin', className)}
        aria-hidden="true"
      />
    )}
    <span className="sr-only">{label}</span>
  </span>
)

export interface LoadErrorStateProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: React.ReactNode
  description?: React.ReactNode
  error?: unknown
  retryLabel?: React.ReactNode
  onRetry?: () => void
}

export const LoadErrorState = React.forwardRef<HTMLDivElement, LoadErrorStateProps>(
  (
    {
      title = '加载失败',
      description = '内容暂时无法加载，请稍后重试。',
      error,
      retryLabel = '重新加载',
      onRetry,
      className,
      ...props
    },
    ref
  ) => {
    const errorMessage = error == null ? '' : getErrorMessage(error, '')
    const resolvedDescription = errorMessage || description

    return (
      <div
        ref={ref}
        className={cn('py-12 text-center text-text-muted', className)}
        {...props}
        role="alert"
      >
        <h3 className="font-[var(--book-title-font)] text-xl tracking-[0.08em] text-text-primary">
          {title}
        </h3>
        {resolvedDescription && (
          <p className="mx-auto mt-2 max-w-md text-sm">{resolvedDescription}</p>
        )}
        {onRetry && (
          <div className="mt-5 flex justify-center">
            <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
              {retryLabel}
            </Button>
          </div>
        )}
      </div>
    )
  }
)
LoadErrorState.displayName = 'LoadErrorState'

export const Skeleton = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      aria-hidden="true"
      className={cn('animate-pulse rounded bg-surface-alt', className)}
      {...props}
    />
  )
)
Skeleton.displayName = 'Skeleton'

export interface EmptyStateProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  icon?: React.ReactNode
  title: React.ReactNode
  description?: React.ReactNode
  action?: React.ReactNode
}

export const EmptyState = React.forwardRef<HTMLDivElement, EmptyStateProps>(
  ({ icon, title, description, action, className, ...props }, ref) => (
    <div ref={ref} className={cn('py-12 text-center', className)} {...props}>
      {icon && <div className="mx-auto mb-3 flex justify-center text-text-muted">{icon}</div>}
      <h3 className="font-[var(--book-title-font)] text-xl tracking-[0.08em] text-text-primary">
        {title}
      </h3>
      {description && (
        <p className="mx-auto mt-2 max-w-md text-sm text-text-muted">{description}</p>
      )}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  )
)
EmptyState.displayName = 'EmptyState'

export interface SettingsSectionProps extends Omit<React.HTMLAttributes<HTMLElement>, 'title'> {
  title: React.ReactNode
  icon?: React.ReactNode
  headingId?: string
  hideHeader?: boolean
}

export const SettingsSection = React.forwardRef<HTMLElement, SettingsSectionProps>(
  (
    { title, icon, headingId: headingIdProp, hideHeader = false, className, children, ...props },
    ref
  ) => {
    const generatedId = useId()
    const headingId = headingIdProp ?? `settings-section-${generatedId}`

    return (
      <section
        ref={ref}
        className={cn('min-w-0', !hideHeader && 'space-y-6', className)}
        aria-labelledby={headingId}
        {...props}
      >
        {!hideHeader && (
          <div className="flex min-w-0 items-center gap-2 border-b border-border pb-3">
            {icon && <span className="shrink-0 text-brand-gold">{icon}</span>}
            <h2 id={headingId} className="min-w-0 text-base font-semibold text-text-primary">
              {title}
            </h2>
          </div>
        )}
        {children}
      </section>
    )
  }
)
SettingsSection.displayName = 'SettingsSection'

export interface SettingRowProps extends React.HTMLAttributes<HTMLDivElement> {
  label: React.ReactNode
  description?: React.ReactNode
  control: React.ReactNode
  labelFor?: string
  stackOnMobile?: boolean
}

export const SettingRow = React.forwardRef<HTMLDivElement, SettingRowProps>(
  ({ label, description, control, labelFor, stackOnMobile = false, className, ...props }, ref) => {
    const labelContent = (
      <>
        <span className="block break-words text-sm font-medium text-text-primary">{label}</span>
        {description && (
          <span className="mt-1 block break-words text-xs leading-relaxed text-text-muted">
            {description}
          </span>
        )}
      </>
    )

    return (
      <div
        ref={ref}
        className={cn(
          'flex min-w-0 max-w-3xl items-center justify-between gap-4 border-t border-border pt-6',
          stackOnMobile &&
            'flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4',
          className
        )}
        {...props}
      >
        {labelFor ? (
          <label htmlFor={labelFor} className="min-w-0">
            {labelContent}
          </label>
        ) : (
          <div className="min-w-0">{labelContent}</div>
        )}
        <div className={cn('shrink-0', stackOnMobile && 'w-full sm:w-auto')}>{control}</div>
      </div>
    )
  }
)
SettingRow.displayName = 'SettingRow'
