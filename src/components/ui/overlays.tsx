import * as AlertDialogPrimitive from '@radix-ui/react-alert-dialog'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import * as PopoverPrimitive from '@radix-ui/react-popover'
import * as TabsPrimitive from '@radix-ui/react-tabs'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import { X } from '@/src/components/icons'
import React from 'react'
import { IconButton } from './actions'
import { cn } from './utils'
import { isDesktopViewport, useNavigationMode } from '../../hooks/useNavigationMode'
import { TaskMetadata } from '../Seo'
import { useRouteActive } from '../../lib/routeActivity'

function useOverlayActivity(onCloseAutoFocus?: (event: Event) => void) {
  const active = useRouteActive()
  const activeRef = React.useRef(active)
  activeRef.current = active
  return {
    active,
    onCloseAutoFocus: (event: Event) => {
      if (!activeRef.current) event.preventDefault()
      else onCloseAutoFocus?.(event)
    },
  }
}

// 断点只改变语义和排版，不更换正文节点及其中的表单、文件输入或编辑器。
function TaskBody({
  label,
  description,
  children,
}: {
  label: React.ReactNode
  description?: React.ReactNode
  children: React.ReactNode
}) {
  const mobile = useNavigationMode() === 'mobile'
  const title = typeof label === 'string' ? label : undefined
  return (
    <div
      className="task-surface-body"
      role={mobile ? 'main' : undefined}
      aria-label={mobile ? title : undefined}
    >
      {mobile && title && (
        <TaskMetadata
          title={title}
          description={typeof description === 'string' ? description : undefined}
        />
      )}
      {children}
    </div>
  )
}

const overlayClasses = 'fixed inset-0 z-[1080] bg-[var(--ui-overlay-bg)]'
// 居中不使用 translate：transform 会让弹窗内的 position: fixed 后代以弹窗为包含块，编辑器全屏会被裁在卡片里
const contentClasses =
  'fixed inset-0 z-[1081] m-auto h-fit max-h-[calc(100vh-2rem)] w-[calc(100vw-2rem)] overflow-y-auto rounded border border-[var(--book-ink-line)] bg-[var(--ui-floating-bg)] shadow-[var(--ui-floating-shadow)] focus:outline-none'

export const Dialog = DialogPrimitive.Root
export const DialogTrigger = DialogPrimitive.Trigger
export const DialogClose = DialogPrimitive.Close

export interface DialogContentProps extends Omit<
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>,
  'title'
> {
  title: React.ReactNode
  description?: React.ReactNode
  hideClose?: boolean
  presentation?: 'short' | 'task'
  maxWidthClassName?: string
}

export const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(
  (
    {
      title,
      description,
      hideClose = false,
      presentation = 'short',
      maxWidthClassName = 'max-w-lg',
      className,
      children,
      ...props
    },
    ref
  ) => {
    const activity = useOverlayActivity(props.onCloseAutoFocus)
    const heading = React.useRef<HTMLHeadingElement>(null)
    const opener = React.useRef<HTMLElement | null>(null)
    const task = presentation === 'task'
    if (!activity.active) return null
    return (
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={cn(overlayClasses, props.role === 'alertdialog' && 'z-[1095]')}
        />
        <DialogPrimitive.Content
          ref={ref}
          data-surface={presentation}
          className={cn(
            contentClasses,
            maxWidthClassName,
            className,
            props.role === 'alertdialog' && 'z-[1096]'
          )}
          {...props}
          onOpenAutoFocus={(event) => {
            const active = document.activeElement
            opener.current =
              active instanceof HTMLElement &&
              active !== document.body &&
              active !== document.documentElement
                ? active
                : null
            props.onOpenAutoFocus?.(event)
            if (!event.defaultPrevented && task && !isDesktopViewport()) {
              event.preventDefault()
              heading.current?.focus({ preventScroll: true })
            }
          }}
          onCloseAutoFocus={(event) => {
            activity.onCloseAutoFocus(event)
            const target = opener.current
            if (
              !event.defaultPrevented &&
              target?.isConnected &&
              !target.closest('[hidden],[inert]')
            ) {
              event.preventDefault()
              target.focus({ preventScroll: true })
            }
          }}
        >
          <header className="flex items-start justify-between gap-4 border-b border-[var(--book-ink-line)] px-5 py-4">
            <div className="min-w-0">
              <DialogPrimitive.Title
                ref={heading}
                tabIndex={task ? -1 : undefined}
                className="font-[var(--book-title-font)] text-xl tracking-[0.08em] text-text-primary"
              >
                {title}
              </DialogPrimitive.Title>
              {description && (
                <DialogPrimitive.Description className="mt-1 text-sm leading-relaxed text-text-muted">
                  {description}
                </DialogPrimitive.Description>
              )}
            </div>
            {!hideClose && (
              <DialogPrimitive.Close asChild>
                <IconButton variant="ghost" size="sm" aria-label="关闭">
                  <X className="h-4 w-4" />
                </IconButton>
              </DialogPrimitive.Close>
            )}
          </header>
          {task ? (
            <TaskBody label={title} description={description}>
              {children}
            </TaskBody>
          ) : (
            children
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    )
  }
)
DialogContent.displayName = 'DialogContent'

export interface FullscreenSurfaceProps extends Omit<
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>,
  'children'
> {
  open: boolean
  onOpenChange: (open: boolean) => void
  label: string
  children: React.ReactNode
}

/**
 * 整屏浮层。用于编辑器全屏等需要铺满视口、并盖住页面导航与其他弹窗的表面。
 * 与 DialogContent 同处 1080/1081 层级，依靠 Portal 挂载顺序自然叠放，
 * 使内部打开的 ActionSheet/短底板能正常盖在全屏表面上方。
 */
export const FullscreenSurface = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  FullscreenSurfaceProps
>(({ open, onOpenChange, label, className, children, ...props }, ref) => {
  const activity = useOverlayActivity(props.onCloseAutoFocus)
  const heading = React.useRef<HTMLHeadingElement>(null)
  if (!activity.active) return null
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        {/* Overlay 提供浮层打开期间的 body 滚动锁，不能省略 */}
        <DialogPrimitive.Overlay className="fixed inset-0 z-[1080] bg-transparent" />
        <DialogPrimitive.Content
          ref={ref}
          data-surface="task"
          data-fullscreen-surface=""
          className={cn('fixed inset-0 z-[1081] bg-[var(--ui-floating-bg)]', className)}
          {...props}
          onOpenAutoFocus={(event) => {
            props.onOpenAutoFocus?.(event)
            if (!event.defaultPrevented && !isDesktopViewport()) {
              event.preventDefault()
              heading.current?.focus({ preventScroll: true })
            }
          }}
          onCloseAutoFocus={activity.onCloseAutoFocus}
        >
          <header className="fullscreen-task-header">
            <DialogPrimitive.Title ref={heading} tabIndex={-1}>
              {label}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <IconButton variant="ghost" aria-label="返回">
                <X size={18} />
              </IconButton>
            </DialogPrimitive.Close>
          </header>
          <TaskBody label={label}>{children}</TaskBody>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
})
FullscreenSurface.displayName = 'FullscreenSurface'

export const AlertDialog = AlertDialogPrimitive.Root
export const AlertDialogTrigger = AlertDialogPrimitive.Trigger
export const AlertDialogAction = AlertDialogPrimitive.Action
export const AlertDialogCancel = AlertDialogPrimitive.Cancel

export interface AlertDialogContentProps extends Omit<
  React.ComponentPropsWithoutRef<typeof AlertDialogPrimitive.Content>,
  'title'
> {
  title: React.ReactNode
  description: React.ReactNode
  variant?: 'info' | 'warning' | 'danger'
}

export const AlertDialogContent = React.forwardRef<
  React.ElementRef<typeof AlertDialogPrimitive.Content>,
  AlertDialogContentProps
>(({ title, description, variant = 'info', className, children, ...props }, ref) => {
  const activity = useOverlayActivity(props.onCloseAutoFocus)
  if (!activity.active) return null
  return (
    <AlertDialogPrimitive.Portal>
      <AlertDialogPrimitive.Overlay className="fixed inset-0 z-[1095] bg-[var(--ui-overlay-bg)]" />
      <AlertDialogPrimitive.Content
        ref={ref}
        data-surface="short"
        className={cn(contentClasses, 'z-[1096] max-w-md overflow-hidden', className)}
        data-variant={variant}
        {...props}
        onCloseAutoFocus={activity.onCloseAutoFocus}
      >
        <div className="p-6">
          <AlertDialogPrimitive.Title className="font-[var(--book-title-font)] text-2xl tracking-[0.1em] text-text-primary">
            {title}
          </AlertDialogPrimitive.Title>
          <AlertDialogPrimitive.Description className="mt-2 text-sm leading-relaxed text-text-secondary">
            {description}
          </AlertDialogPrimitive.Description>
          {children}
        </div>
      </AlertDialogPrimitive.Content>
    </AlertDialogPrimitive.Portal>
  )
})
AlertDialogContent.displayName = 'AlertDialogContent'

export const Popover = PopoverPrimitive.Root
export const PopoverAnchor = PopoverPrimitive.Anchor
export const PopoverTrigger = PopoverPrimitive.Trigger
export const PopoverClose = PopoverPrimitive.Close
export const PopoverContent = React.forwardRef<
  React.ElementRef<typeof PopoverPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>
>(({ className, sideOffset = 8, ...props }, ref) => {
  const activity = useOverlayActivity(props.onCloseAutoFocus)
  if (!activity.active) return null
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        ref={ref}
        sideOffset={sideOffset}
        className={cn(
          'z-[1090] w-72 rounded border border-[var(--book-ink-line)] bg-[var(--ui-floating-bg)] p-4 text-sm text-text-primary shadow-[var(--ui-floating-shadow)] focus:outline-none',
          className
        )}
        {...props}
        onCloseAutoFocus={activity.onCloseAutoFocus}
      />
    </PopoverPrimitive.Portal>
  )
})
PopoverContent.displayName = 'PopoverContent'

export const DropdownMenu = DropdownMenuPrimitive.Root
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger
export const DropdownMenuGroup = DropdownMenuPrimitive.Group
export const DropdownMenuSeparator = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <DropdownMenuPrimitive.Separator
    ref={ref}
    className={cn('my-1 h-px bg-[var(--book-ink-line)]', className)}
    {...props}
  />
))
DropdownMenuSeparator.displayName = 'DropdownMenuSeparator'

export const DropdownMenuContent = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Content>
>(({ className, sideOffset = 8, ...props }, ref) => {
  const activity = useOverlayActivity(props.onCloseAutoFocus)
  if (!activity.active) return null
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        ref={ref}
        sideOffset={sideOffset}
        className={cn(
          'z-[1090] min-w-44 rounded border border-[var(--book-ink-line)] bg-[var(--ui-floating-bg)] p-1.5 text-sm text-text-primary shadow-[var(--ui-floating-shadow)] focus:outline-none',
          className
        )}
        {...props}
        onCloseAutoFocus={activity.onCloseAutoFocus}
      />
    </DropdownMenuPrimitive.Portal>
  )
})
DropdownMenuContent.displayName = 'DropdownMenuContent'

export const DropdownMenuItem = React.forwardRef<
  React.ElementRef<typeof DropdownMenuPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof DropdownMenuPrimitive.Item> & { danger?: boolean }
>(({ className, danger = false, ...props }, ref) => (
  <DropdownMenuPrimitive.Item
    ref={ref}
    className={cn(
      'flex cursor-default select-none items-center gap-2 rounded px-3 py-2 outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-surface-alt data-[highlighted]:text-brand-gold',
      danger && 'text-[var(--color-error)] data-[highlighted]:text-[var(--color-error)]',
      className
    )}
    {...props}
  />
))
DropdownMenuItem.displayName = 'DropdownMenuItem'

export const TooltipProvider = TooltipPrimitive.Provider
export const Tooltip = TooltipPrimitive.Root
export const TooltipTrigger = TooltipPrimitive.Trigger
export const TooltipContent = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 6, ...props }, ref) => {
  const active = useRouteActive()
  if (!active) return null
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        ref={ref}
        sideOffset={sideOffset}
        className={cn(
          'z-[1091] max-w-xs rounded border border-[var(--book-ink-line)] bg-[var(--ui-floating-bg)] px-3 py-1.5 text-xs text-text-primary shadow-[var(--ui-floating-shadow)]',
          className
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  )
})
TooltipContent.displayName = 'TooltipContent'

export const Tabs = TabsPrimitive.Root
export const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.List
    ref={ref}
    className={cn('flex border-b border-[var(--book-ink-line)]', className)}
    {...props}
  />
))
TabsList.displayName = 'TabsList'

export const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      'border-b-2 border-transparent px-4 py-2.5 text-sm text-text-muted outline-none transition-colors hover:text-text-primary focus-visible:ring-2 focus-visible:ring-[var(--color-theme-accent)] data-[state=active]:border-brand-gold data-[state=active]:text-brand-gold',
      className
    )}
    {...props}
  />
))
TabsTrigger.displayName = 'TabsTrigger'

export const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn(
      'pt-4 outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-theme-accent)]',
      className
    )}
    {...props}
  />
))
TabsContent.displayName = 'TabsContent'
