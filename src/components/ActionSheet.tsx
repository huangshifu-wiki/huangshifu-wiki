import { useRef, useLayoutEffect, useState, type ReactNode } from 'react'
import { Button, Dialog, DialogContent, DialogTrigger } from '@/src/components/ui'
import { useMobileLayer } from '../hooks/useMobileLayer'

export function ActionSheet({
  title,
  trigger,
  children,
}: {
  title: string
  trigger: ReactNode
  children: (close: (after?: () => void) => void) => ReactNode
}) {
  const [instanceNumber, nextInstance] = useState(0)
  const layer = useMobileLayer('sheet', `action-${instanceNumber}`)
  const pending = useRef<(() => void) | undefined>(undefined)
  const previousOpen = useRef(false)
  const close = (after?: () => void) => {
    pending.current = after
    layer.setOpen(false)
  }
  useLayoutEffect(() => {
    if (!layer.open && previousOpen.current) {
      nextInstance((n) => n + 1)
      if (pending.current) {
        const action = pending.current
        pending.current = undefined
        action()
      }
    }
    previousOpen.current = layer.open
  }, [layer.open])
  return (
    <Dialog open={layer.open} onOpenChange={layer.setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      {layer.open && (
        <DialogContent title={title} hideClose>
          <div className="mobile-sheet-options p-3">{children(close)}</div>
          <footer className="border-t border-border p-2">
            <Button variant="ghost" fullWidth onClick={() => close()}>
              取消
            </Button>
          </footer>
        </DialogContent>
      )}
    </Dialog>
  )
}
