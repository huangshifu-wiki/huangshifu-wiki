import { BrowseSummary, Button } from '@/src/components/ui'
import { useNavigationMode } from '@/src/hooks/useNavigationMode'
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

const VideoTags = ({ tags }: { tags: string[] }) =>
  tags.length > 0 ? (
    <div className="flex min-w-0 flex-wrap gap-1.5">
      {tags.slice(0, 3).map((tag) => (
        <span
          key={tag}
          className="inline-flex max-w-full items-center truncate rounded-full border border-[var(--book-ink-line)] bg-[var(--book-panel-bg)] px-2 py-0.5 text-[0.72rem] text-text-secondary"
        >
          #{tag}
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

  if (useNavigationMode() === 'mobile')
    return (
      <Button
        variant="ghost"
        appearance="plain"
        className={clsx(
          'h-auto whitespace-normal transition-none',
          viewMode === 'list'
            ? 'mobile-row mobile-browse-row video-browse-row'
            : 'mobile-browse-card'
        )}
        data-press-feedback="state"
        onClick={() => onSelect(video)}
      >
        <BrowseSummary
          density={viewMode === 'list' ? 'medium' : 'large'}
          mediaRatio="16 / 9"
          media={<VideoCover video={video} />}
          title={video.title}
          meta={[formattedTime, platforms].filter(Boolean).join(' · ')}
        />
      </Button>
    )
  const previewText = (video.description || video.note || '').trim()
  if (viewMode === 'list') {
    return (
      <Button
        type="button"
        variant="ghost"
        appearance="plain"
        onClick={() => onSelect(video)}
        className={clsx(
          'group flex h-auto w-full min-w-0 items-center justify-start gap-3 rounded px-2.5 py-2.5 text-left font-normal',
          'transition-[background-color] duration-300 hover:bg-[color-mix(in_srgb,var(--color-surface-alt)_50%,transparent)]'
        )}
      >
        <div className="relative aspect-video w-28 shrink-0 overflow-hidden rounded bg-surface-alt shadow-[0_4px_20px_rgba(42,37,32,0.06)] sm:w-36">
          <VideoCover
            video={video}
            imageClassName="transition-transform duration-500 group-hover:scale-[1.06]"
          />
          <span className="theme-tag absolute left-1.5 right-1.5 top-1.5 w-fit max-w-[calc(100%-0.75rem)] truncate rounded px-1.5 py-0.5 text-[0.68rem] font-medium">
            {platforms}
          </span>
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="min-w-0 flex-1 truncate text-[0.975rem] font-semibold tracking-[0.03em] text-text-primary transition-colors group-hover:text-brand-gold">
              {video.title}
            </h2>
            {formattedTime && (
              <span className="inline-flex shrink-0 items-center gap-1 text-xs text-text-muted">
                <Calendar size={12} aria-hidden="true" />
                {formattedTime}
              </span>
            )}
          </div>
          {previewText && <p className="line-clamp-1 text-xs text-text-muted">{previewText}</p>}
          <VideoTags tags={video.tags} />
        </div>
      </Button>
    )
  }

  return (
    <Button
      type="button"
      variant="ghost"
      appearance="plain"
      onClick={() => onSelect(video)}
      className={clsx(
        'group flex h-auto w-full min-w-0 flex-col items-stretch justify-start overflow-hidden rounded-lg p-0 text-left font-normal',
        'border border-[var(--book-ink-line)]/50 bg-[var(--book-panel-bg)]',
        'transition-shadow duration-300 hover:shadow-[0_14px_36px_rgba(72,53,25,0.1)]'
      )}
    >
      <div className="relative aspect-video w-full overflow-hidden bg-surface-alt">
        <VideoCover
          video={video}
          imageClassName="transition-transform duration-500 group-hover:scale-[1.06]"
        />
        <span className="theme-tag absolute left-2.5 right-2.5 top-2.5 w-fit max-w-[calc(100%-1.25rem)] truncate rounded px-2 py-0.5 text-xs font-medium">
          {platforms}
        </span>
      </div>

      <div className="flex w-full min-w-0 flex-1 flex-col gap-2 p-3">
        <h2 className="line-clamp-2 text-[0.9375rem] font-semibold leading-snug tracking-[0.02em] text-text-primary transition-colors group-hover:text-brand-gold">
          {video.title}
        </h2>

        {formattedTime && (
          <div className="flex items-center gap-1.5 text-xs text-text-muted">
            <Calendar size={13} className="shrink-0" aria-hidden="true" />
            <span className="truncate">{formattedTime}</span>
          </div>
        )}

        {previewText && (
          <p className="line-clamp-2 text-xs leading-relaxed text-text-secondary">{previewText}</p>
        )}

        <VideoTags tags={video.tags} />
      </div>
    </Button>
  )
})
