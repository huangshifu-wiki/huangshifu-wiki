import { Clock, MapPin, Ticket as TicketIcon, User as UserIcon } from '@/src/components/icons'
import { Link } from 'react-router-dom'
import { clsx } from 'clsx'
import { formatDateTime } from '../../lib/dateUtils'
import { useNavigationMode } from '../../hooks/useNavigationMode'
import type { TicketListingSummary } from '../../types/entities'

export interface TicketListingCardProps {
  listing: TicketListingSummary
  className?: string
}

export const TicketListingCard = ({ listing, className }: TicketListingCardProps) => {
  const isOffer = listing.type === 'offer'
  const mobile = useNavigationMode() === 'mobile'
  const title = listing.eventName || listing.customEventName || '未命名活动'
  const updatedAt = formatDateTime(listing.updatedAt, 'yyyy-MM-dd HH:mm')
  const status = (
    <span
      className={clsx(
        'inline-flex shrink-0 items-center gap-1 rounded-sm px-2 py-0.5 text-[0.625rem] font-semibold tracking-[0.08em]',
        isOffer ? 'theme-status-success' : 'theme-status-warning'
      )}
    >
      <TicketIcon size={11} aria-hidden="true" /> {isOffer ? '出票' : '收票'}
    </span>
  )

  if (mobile) {
    return (
      <Link
        to={`/tickets/${listing.slug}`}
        data-press-feedback="state"
        className={clsx('block min-w-0 space-y-1.5 py-3', className)}
      >
        <div className="flex min-w-0 items-center gap-2">
          {status}
          <span className="flex items-center gap-1 text-[0.7rem] tabular-nums text-text-muted">
            <Clock size={11} aria-hidden="true" /> {updatedAt}
          </span>
        </div>
        <h2 className="truncate text-[0.95rem] font-semibold leading-snug tracking-[0.03em] text-text-primary">
          {title}
        </h2>
        <div className="flex min-w-0 items-center justify-between gap-2 text-xs text-text-secondary">
          <p className="truncate">
            {listing.quantity} 张 · {listing.ticketTier}
            {listing.seat && ` · ${listing.seat}`}
          </p>
          <span className="inline-flex shrink-0 items-center gap-1 text-text-muted">
            <UserIcon size={11} aria-hidden="true" />
            <span className="max-w-24 truncate">{listing.authorName || '匿名'}</span>
          </span>
        </div>
      </Link>
    )
  }

  return (
    <article
      className={clsx(
        'group flex min-w-0 flex-col rounded border border-[var(--book-ink-line)]/60 bg-[var(--book-panel-bg)] transition-shadow duration-300',
        'hover:border-brand-gold/70 hover:shadow-lg',
        className
      )}
    >
      <Link
        to={`/tickets/${listing.slug}`}
        data-press-feedback="state"
        className="flex h-full min-w-0 flex-col p-4"
      >
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {status}
          <span className="flex items-center gap-1 text-[0.7rem] text-text-muted">
            <Clock size={11} /> {updatedAt}
          </span>
        </div>

        <h2 className="mb-2 line-clamp-2 text-[1.05rem] font-semibold leading-snug tracking-[0.03em] text-text-primary transition-colors group-hover:text-brand-gold">
          {title}
        </h2>

        <div className="mb-3 space-y-1.5 text-sm text-text-secondary">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <span>数量：{listing.quantity}</span>
            <span>票档：{listing.ticketTier}</span>
          </div>
          <p className="flex min-w-0 items-center gap-1 truncate text-xs text-text-muted">
            <MapPin size={12} className="shrink-0" />
            <span className="truncate">座位：{listing.seat || '未填写'}</span>
          </p>
        </div>

        <div className="mt-auto flex min-w-0 items-center gap-2 border-t border-[var(--book-ink-line)]/60 pt-3 text-xs text-text-muted">
          <UserIcon size={12} className="shrink-0" />
          <span className="truncate">{listing.authorName || '匿名'}</span>
        </div>
      </Link>
    </article>
  )
}
