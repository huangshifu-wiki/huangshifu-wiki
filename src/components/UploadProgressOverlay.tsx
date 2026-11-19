import { Loader2 } from '@/src/components/icons'
import { clsx } from 'clsx'

interface UploadProgressOverlayProps {
  label: string
  progress: number
  status: 'uploading' | 'processing' | 'ready' | 'error'
  error?: string
}

export const UploadProgressOverlay = ({
  label,
  progress,
  status,
  error,
}: UploadProgressOverlayProps) => (
  <div className="absolute inset-x-0 bottom-0 bg-[var(--book-panel-bg-strong)] p-2 text-xs text-text-primary backdrop-blur-sm">
    <div className="mb-1 flex items-center justify-between gap-2">
      <span className="flex min-w-0 items-center gap-1 truncate">
        {(status === 'uploading' || status === 'processing') && (
          <Loader2 size={12} className="shrink-0 animate-spin" />
        )}
        <span className="truncate">{error || label}</span>
      </span>
      {status !== 'error' && <span className="shrink-0 tabular-nums">{progress}%</span>}
    </div>
    <div
      className="h-1.5 overflow-hidden rounded-full bg-[var(--book-panel-bg)]"
      role="progressbar"
      aria-label={label}
      aria-valuenow={status === 'error' ? undefined : progress}
    >
      <div
        className={clsx(
          'h-full rounded-full transition-all',
          status === 'error' ? 'bg-[var(--color-error)]' : 'bg-brand-gold'
        )}
        style={{ width: `${status === 'error' ? 100 : progress}%` }}
      />
    </div>
  </div>
)
