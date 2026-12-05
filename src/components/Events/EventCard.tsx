import React from 'react'
import { Link } from 'react-router-dom'
import { Calendar, MapPin } from '@/src/components/icons'
import { InteractiveCard, TagList } from '@/src/components/ui'
import { clsx } from 'clsx'
import {
  formatEventListDate,
  formatEventTicketPriceRange,
  getEventListDayOffset,
} from '../../lib/eventFormat'
import type { EventItem } from '../../types/entities'
import type { ViewMode } from '../../types/userPreferences'
import { EventCover } from './EventCover'
import { EventDateOffset } from './EventDateOffset'

interface EventCardProps {
  event: EventItem
  viewMode: ViewMode
}

const EventMeta = ({ event, compact = false }: { event: EventItem; compact?: boolean }) => {
  const eventDate = formatEventListDate(event.timeSlots, event.timeStatus)

  return (
    <div
      className={clsx(
        'min-w-0 space-y-1 text-text-muted md:space-y-1.5',
        compact ? 'text-[0.72rem]' : 'text-[0.72rem] md:text-[0.78rem]'
      )}
    >
      <p className="flex min-w-0 items-center gap-1.5">
        <Calendar size={compact ? 11 : 13} className="shrink-0 text-brand-gold" />
        <span className="truncate">{eventDate || '时间待定'}</span>
      </p>
      <p className="flex min-w-0 items-center gap-1.5">
        <MapPin size={compact ? 11 : 13} className="shrink-0 text-brand-gold" />
        <span className="truncate">{event.location || '地点待定'}</span>
      </p>
    </div>
  )
}

const EventCard = React.memo(function EventCard({ event, viewMode }: EventCardProps) {
  const eventUrl = `/events/${event.slug}`
  const isList = viewMode === 'list'
  const dayOffset = getEventListDayOffset(event.timeSlots)
  const ticketPriceRange = formatEventTicketPriceRange(event.ticketPrices)
  if (isList) {
    return (
      <InteractiveCard asChild layout="list" className="gap-3 px-2.5 py-2.5">
        <Link to={eventUrl}>
          <div className="relative h-[88px] w-[66px] shrink-0 overflow-hidden rounded bg-surface-alt shadow-[0_4px_20px_rgba(42,37,32,0.06)] md:h-[100px] md:w-[75px]">
            <EventCover
              event={event}
              imageClassName="transition-transform duration-500 md:group-hover:scale-[1.06]"
            />
          </div>

          <div className="min-w-0 flex-1">
            <div className="mb-1 flex min-w-0 items-center gap-2">
              <EventDateOffset dayOffset={dayOffset} compact />
              <h2 className="truncate text-[0.9375rem] font-semibold tracking-[0.03em] text-text-primary transition-colors group-hover:text-brand-gold md:text-[0.975rem] md:tracking-[0.04em]">
                {event.title}
              </h2>
              <span className="ml-auto hidden shrink-0 text-[0.75rem] font-medium tabular-nums text-text-muted sm:inline">
                {ticketPriceRange || '票价待定'}
              </span>
            </div>
            <TagList tags={event.tags} compact />
            <div className="mt-1.5 md:mt-2">
              <EventMeta event={event} compact />
            </div>
          </div>
        </Link>
      </InteractiveCard>
    )
  }

  return (
    <InteractiveCard asChild className="block">
      <Link to={eventUrl}>
        <div className="relative aspect-[4/3] overflow-hidden bg-surface-alt md:aspect-[16/10]">
          <EventCover
            event={event}
            imageClassName="transition-transform duration-500 md:group-hover:scale-[1.06]"
          />
        </div>

        <div className="space-y-1.5 p-2.5 md:space-y-2 md:p-3">
          <div className="flex min-w-0 items-center gap-1.5 md:gap-2">
            <EventDateOffset dayOffset={dayOffset} />
            <h2 className="min-w-0 flex-1 truncate text-[0.875rem] font-semibold tracking-[0.02em] text-text-primary transition-colors group-hover:text-brand-gold md:text-[0.9375rem]">
              {event.title}
            </h2>
          </div>
          <div className="hidden items-center justify-between gap-3 text-[0.78rem] md:flex">
            <TagList tags={event.tags} compact />
            <span className="shrink-0 font-medium tabular-nums text-text-muted">
              {ticketPriceRange || '票价待定'}
            </span>
          </div>
          <EventMeta event={event} />
        </div>
      </Link>
    </InteractiveCard>
  )
})

export { EventCard }
export type { EventCardProps }
