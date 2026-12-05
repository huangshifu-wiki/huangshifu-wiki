import React from 'react'
import { Calendar, Video } from '@/src/components/icons'
import { clsx } from 'clsx'
import { formatVideoDate, formatVideoPlatforms } from '../../lib/videoFormat'
import { getCoverImageSrc } from '../../utils/imageFormat'
import type { VideoItem } from '../../types/entities'
import type { ViewMode } from '../../types/userPreferences'
import { CoverPlaceholder } from '../CoverPlaceholder'
import { SmartImage } from '../SmartImage'

export interface VideoCardProps {
  video: VideoItem
  viewMode: ViewMode
  onSelect: (video: VideoItem) => void
}

const CARD_FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-theme-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-bg-primary'

const VideoCover = ({ video, imageClassName }: { video: VideoItem; imageClassName?: string }) => {
  const src = getCoverImageSrc(video)

  if (src) {
    return (
      <SmartImage
        src={src}
        alt={video.title}
        className={clsx('h-full w-full object-cover', imageClassName)}
      />
    )
  }

  return <CoverPlaceholder icon={<Video size={24} />} label="无封面" />
}

const VideoTags = ({ tags, className }: { tags?: string[]; className?: string }) =>
  tags?.length ? (
    <div className={clsx('flex min-w-0 flex-wrap gap-1.5', className)}>
      {tags.slice(0, 3).map((tag) => (
        <span
          key={tag}
          className="max-w-full truncate rounded-sm px-1.5 py-0.5 text-[0.6875rem] theme-tag"
        >
          {tag}
        </span>
      ))}
    </div>
  ) : null

export const VideoCard = React.memo(function VideoCard({
  video,
  viewMode,
  onSelect,
}: VideoCardProps) {
  const formattedTime = formatVideoDate(video.videoTime)
  const platforms = formatVideoPlatforms(video.platforms)

  const previewText = (video.description || video.note || '').trim()
  if (viewMode === 'list') {
    return (
      <button
        type="button"
        data-press-feedback="state"
        onClick={() => onSelect(video)}
        className={clsx(
          'group flex w-full min-w-0 cursor-pointer items-center gap-3 rounded px-2.5 py-2.5 text-left',
          'transition-[background-color] duration-300 hover:bg-[color-mix(in_srgb,var(--color-surface-alt)_50%,transparent)]',
          CARD_FOCUS_RING
        )}
      >
        <div className="relative aspect-video w-24 shrink-0 overflow-hidden rounded bg-surface-alt shadow-[0_4px_20px_rgba(42,37,32,0.06)] sm:w-36">
          <VideoCover
            video={video}
            imageClassName="transition-transform duration-500 md:group-hover:scale-[1.06]"
          />
          <span className="theme-tag absolute left-1.5 right-1.5 top-1.5 w-fit max-w-[calc(100%-0.75rem)] truncate rounded px-1.5 py-0.5 text-[0.68rem] font-medium">
            {platforms}
          </span>
        </div>

        <div className="min-w-0 flex-1 space-y-1 md:space-y-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 sm:flex-nowrap">
            <h2 className="min-w-0 flex-1 truncate text-[0.9375rem] font-semibold tracking-[0.03em] text-text-primary transition-colors group-hover:text-brand-gold md:text-[0.975rem]">
              {video.title}
            </h2>
            {formattedTime && (
              <span className="inline-flex shrink-0 items-center gap-1 text-xs text-text-muted max-sm:basis-full">
                <Calendar size={12} aria-hidden="true" />
                {formattedTime}
              </span>
            )}
          </div>
          {previewText && (
            <p className="hidden line-clamp-1 text-xs text-text-muted md:block">{previewText}</p>
          )}
          <VideoTags tags={video.tags} className="hidden md:flex" />
        </div>
      </button>
    )
  }

  const isSmallGrid = viewMode === 'small'

  return (
    <button
      type="button"
      data-press-feedback="state"
      onClick={() => onSelect(video)}
      className={clsx(
        'group flex w-full min-w-0 cursor-pointer flex-col overflow-hidden rounded-lg text-left',
        'border border-[var(--book-ink-line)]/50 bg-[var(--book-panel-bg)]',
        'transition-shadow duration-300 md:hover:shadow-[0_14px_36px_rgba(72,53,25,0.1)]',
        CARD_FOCUS_RING
      )}
    >
      <div className="relative aspect-video w-full overflow-hidden bg-surface-alt">
        <VideoCover
          video={video}
          imageClassName="transition-transform duration-500 md:group-hover:scale-[1.06]"
        />
        <span className="theme-tag absolute left-2 right-2 top-2 w-fit max-w-[calc(100%-1rem)] truncate rounded px-1.5 py-0.5 text-[0.68rem] font-medium md:left-2.5 md:right-2.5 md:top-2.5 md:px-2 md:text-xs">
          {platforms}
        </span>
      </div>

      <div
        className={clsx(
          'flex w-full min-w-0 flex-1 flex-col',
          isSmallGrid ? 'gap-1.5 p-2.5' : 'gap-1.5 p-2.5 md:gap-2 md:p-3'
        )}
      >
        <h2
          className={clsx(
            'line-clamp-2 font-semibold leading-snug tracking-[0.02em] text-text-primary transition-colors group-hover:text-brand-gold',
            isSmallGrid ? 'text-[0.8125rem]' : 'text-[0.875rem] md:text-[0.9375rem]'
          )}
        >
          {video.title}
        </h2>

        {formattedTime && (
          <div className="flex items-center gap-1 text-[0.72rem] text-text-muted md:gap-1.5 md:text-xs">
            <Calendar size={12} className="shrink-0" aria-hidden="true" />
            <span className="truncate">{formattedTime}</span>
          </div>
        )}

        {!isSmallGrid && previewText && (
          <p className="hidden line-clamp-2 text-xs leading-relaxed text-text-secondary md:block">
            {previewText}
          </p>
        )}

        {!isSmallGrid && <VideoTags tags={video.tags} className="hidden md:flex" />}
      </div>
    </button>
  )
})
