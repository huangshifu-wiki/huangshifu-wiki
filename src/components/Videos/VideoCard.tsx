import React from 'react'
import { Calendar, Video } from '@/src/components/icons'
import { InteractiveCard, TagList } from '@/src/components/ui'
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

const VideoCover = ({ video }: { video: VideoItem }) => {
  const src = getCoverImageSrc(video)

  if (src) {
    return (
      <SmartImage
        src={src}
        alt={video.title}
        className="h-full w-full object-cover transition-transform duration-500 md:group-hover:scale-[1.04]"
      />
    )
  }

  return <CoverPlaceholder icon={<Video size={22} />} label="无封面" />
}

const PlatformBadge = ({ platforms }: { platforms: string }) =>
  platforms ? (
    <span className="min-w-0 max-w-full truncate rounded-sm border border-[var(--book-ink-line)]/80 bg-surface-alt/70 px-1.5 py-0.5 text-[0.6875rem] font-medium text-text-secondary">
      {platforms}
    </span>
  ) : null

export const VideoCard = React.memo(function VideoCard({
  video,
  viewMode,
  onSelect,
}: VideoCardProps) {
  const formattedTime = formatVideoDate(video.videoTime)
  const platforms = formatVideoPlatforms(video.platforms)

  if (viewMode === 'list') {
    return (
      <InteractiveCard
        asChild
        layout="list"
        className="w-full cursor-pointer gap-3 px-2.5 py-2.5 text-left"
      >
        <button type="button" onClick={() => onSelect(video)}>
          <div className="relative aspect-video w-24 shrink-0 overflow-hidden rounded bg-surface-alt shadow-[var(--book-panel-shadow)] sm:w-32">
            <VideoCover video={video} />
          </div>

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 sm:flex-nowrap">
              <h2 className="min-w-0 flex-1 truncate text-[0.9375rem] font-semibold tracking-[0.03em] text-text-primary transition-colors group-hover:text-brand-gold md:text-[0.975rem]">
                {video.title}
              </h2>
              {formattedTime && (
                <span className="inline-flex shrink-0 items-center gap-1 text-[0.72rem] tabular-nums text-text-muted sm:text-xs">
                  <Calendar size={12} aria-hidden="true" />
                  {formattedTime}
                </span>
              )}
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <PlatformBadge platforms={platforms} />
              <TagList tags={video.tags} compact />
            </div>
          </div>
        </button>
      </InteractiveCard>
    )
  }

  return (
    <InteractiveCard asChild className="flex h-full w-full cursor-pointer flex-col text-left">
      <button type="button" onClick={() => onSelect(video)}>
        <div className="relative aspect-video w-full overflow-hidden bg-surface-alt">
          <VideoCover video={video} />
        </div>

        <div className="flex w-full min-w-0 flex-1 flex-col gap-2 p-2.5 md:p-3.5">
          <h2 className="line-clamp-2 text-[0.875rem] font-semibold leading-snug tracking-[0.02em] text-text-primary transition-colors group-hover:text-brand-gold md:text-[0.9375rem]">
            {video.title}
          </h2>

          <TagList tags={video.tags} compact />

          {(formattedTime || platforms) && (
            <div className="mt-auto flex items-center justify-between gap-2 border-t border-[var(--book-ink-line)]/50 pt-2 text-[0.72rem] text-text-muted md:text-xs">
              {formattedTime ? (
                <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
                  <Calendar size={12} className="shrink-0" aria-hidden="true" />
                  {formattedTime}
                </span>
              ) : (
                <span />
              )}
              <PlatformBadge platforms={platforms} />
            </div>
          )}
        </div>
      </button>
    </InteractiveCard>
  )
})
