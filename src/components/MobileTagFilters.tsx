import React, { useRef } from 'react'
import { Filter } from '@/src/components/icons'
import { Button, Dialog, DialogContent, DialogTrigger, cn } from '@/src/components/ui'
import { useMobileLayer } from '../hooks/useMobileLayer'
import { TagFilterPanel, type TagFilterPanelProps } from './TagFilterPanel'

interface MobileTagFiltersProps extends TagFilterPanelProps {
  scopeKey: string
}

export const MobileTagFilters = React.forwardRef<HTMLDivElement, MobileTagFiltersProps>(
  ({ scopeKey, tags, value, onToggleTag, onModeChange, onClear, className, ...props }, ref) => {
    const layer = useMobileLayer('tags', scopeKey)
    const button = useRef<HTMLButtonElement>(null)
    return (
      <div ref={ref} className={cn('contents md:hidden', className)} {...props}>
        <Dialog open={layer.open} onOpenChange={(next) => layer.setOpen(next, tags.length > 8)}>
          <DialogTrigger asChild>
            <Button
              ref={button}
              variant="secondary"
              size="sm"
              className="col-start-2 row-start-1 self-start"
              leftIcon={<Filter size={16} />}
            >
              筛选
            </Button>
          </DialogTrigger>
          <DialogContent
            title="筛选"
            hideClose
            presentation={layer.full ? 'task' : 'short'}
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              button.current?.focus({ preventScroll: true })
            }}
          >
            <TagFilterPanel
              tags={tags}
              value={value}
              onToggleTag={onToggleTag}
              onModeChange={onModeChange}
              onClear={onClear}
              className="mobile-sheet-options px-4"
            />
            <footer className="border-t border-border p-3">
              <Button fullWidth onClick={() => layer.setOpen(false)}>
                完成
              </Button>
            </footer>
          </DialogContent>
        </Dialog>
      </div>
    )
  }
)
MobileTagFilters.displayName = 'MobileTagFilters'
