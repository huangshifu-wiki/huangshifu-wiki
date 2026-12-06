import { Calendar, ExternalLink, Video } from '@/src/components/icons'
import { Button, Dialog, DialogContent, Skeleton } from '@/src/components/ui'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { isInternalLinkPath } from '../../lib/contentLinks'
import { formatVideoDateTime, formatVideoPlatforms } from '../../lib/videoFormat'
import { getCoverImageSrc } from '../../utils/imageFormat'
import type { ContentLink, VideoItem } from '../../types/entities'
import { CoverPlaceholder } from '../CoverPlaceholder'
import { SmartImage } from '../SmartImage'

export interface VideoDetailModalProps {
  open: boolean
  children?: ReactNode
  video: VideoItem | null
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
  onSelectTag: (tag: string) => void
}

const VideoDetailSkeleton = () => (
  <div role="status" aria-label="正在读取视频" className="space-y-4 p-5">
    <Skeleton className="aspect-video w-full" />
    <div className="flex gap-2">
      <Skeleton className="h-8 w-20" />
      <Skeleton className="h-8 w-24" />
    </div>
    <div className="space-y-2 pt-1">
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-4 w-1/2" />
    </div>
  </div>
)

const PlatformLinkButton = ({ link }: { link: ContentLink }) => (
  <Button asChild variant="secondary" appearance="plain" size="sm">
    {isInternalLinkPath(link.url) ? (
      <Link to={link.url} data-press-feedback="inline">
        <span
          aria-hidden="true"
          className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-brand-gold opacity-75"
        />
        {link.label}
      </Link>
    ) : (
      <a href={link.url} target="_blank" rel="noopener noreferrer" data-press-feedback="inline">
        <ExternalLink size={13} className="shrink-0 text-text-muted" aria-hidden="true" />
        {link.label}
      </a>
    )}
  </Button>
)

export const VideoDetailModal = ({
  open,
  video,
  children,
  onClose,
  onCloseAutoFocus,
  onSelectTag,
}: VideoDetailModalProps) => {
  const coverSrc = video ? getCoverImageSrc(video, true) : ''
  const formattedTime = video ? formatVideoDateTime(video.videoTime, { includeWeekday: false }) : ''
  const links = video?.platforms.filter(({ url }) => url) ?? []

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
    >
      <DialogContent
        presentation="task"
        onCloseAutoFocus={onCloseAutoFocus}
        title={video?.title ?? '视频详情'}
        description={
          video && (
            <span className="inline-flex flex-wrap items-center gap-2">
              <span className="theme-tag rounded-sm px-2 py-0.5 text-xs font-medium">
                {formatVideoPlatforms(video.platforms)}
              </span>
              {formattedTime && (
                <span className="inline-flex items-center gap-1 text-xs tabular-nums text-text-muted">
                  <Calendar size={12} aria-hidden="true" />
                  {formattedTime}
                </span>
              )}
            </span>
          )
        }
        maxWidthClassName="max-w-2xl"
      >
        {video ? (
          <div className="space-y-5 p-5">
            <div className="aspect-video w-full overflow-hidden rounded border border-[var(--book-ink-line)]/60 bg-surface-alt">
              {coverSrc ? (
                <SmartImage
                  src={coverSrc}
                  alt={video.title}
                  className="h-full w-full object-cover"
                />
              ) : (
                <CoverPlaceholder icon={<Video size={32} />} label="无封面" />
              )}
            </div>

            <section className="space-y-2 border-y border-[var(--book-ink-line)]/70 py-3.5">
              <h3 className="text-xs font-semibold tracking-[0.1em] text-text-muted">相关平台</h3>
              {links.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {links.map((link, index) => (
                    <PlatformLinkButton key={`${link.label}-${index}`} link={link} />
                  ))}
                </div>
              ) : (
                <p className="text-xs text-text-muted">仅作条目存档，暂无可用平台链接</p>
              )}
            </section>

            {video.description.trim() && (
              <section className="space-y-1.5">
                <h3 className="text-xs font-semibold tracking-[0.1em] text-text-muted">简介</h3>
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-text-primary">
                  {video.description}
                </p>
              </section>
            )}

            {video.note.trim() && (
              <section className="space-y-1.5 rounded border border-[var(--book-ink-line)]/70 bg-surface-alt/60 p-3.5">
                <h3 className="text-xs font-semibold tracking-[0.1em] text-text-muted">备注</h3>
                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-text-secondary">
                  {video.note}
                </p>
              </section>
            )}

            {video.tags.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold tracking-[0.1em] text-text-muted">标签</h3>
                <div className="flex flex-wrap gap-1.5">
                  {video.tags.map((tag) => (
                    <Button
                      key={tag}
                      type="button"
                      variant="secondary"
                      appearance="plain"
                      soft
                      size="sm"
                      onClick={() => onSelectTag(tag)}
                      className="min-h-7 px-2 py-0.5 text-xs"
                    >
                      #{tag}
                    </Button>
                  ))}
                </div>
              </section>
            )}
          </div>
        ) : children ? (
          <div className="px-5 py-4">{children}</div>
        ) : (
          <VideoDetailSkeleton />
        )}
      </DialogContent>
    </Dialog>
  )
}
