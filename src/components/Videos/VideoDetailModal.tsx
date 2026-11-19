import { Calendar, Video } from '@/src/components/icons'
import { Dialog, DialogContent } from '@/src/components/ui'
import { formatVideoDateTime, formatVideoPlatforms } from '../../lib/videoFormat'
import { getCoverImageSrc } from '../../utils/imageFormat'
import type { VideoItem } from '../../types/entities'
import { ContentLinkList } from '../ContentLinkList'
import { CoverPlaceholder } from '../CoverPlaceholder'
import { SmartImage } from '../SmartImage'

export interface VideoDetailModalProps {
  video: VideoItem | null
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
}

export const VideoDetailModal = ({ video, onClose, onCloseAutoFocus }: VideoDetailModalProps) => {
  const coverSrc = video ? getCoverImageSrc(video, true) : ''
  const formattedTime = video ? formatVideoDateTime(video.videoTime) : ''
  const links = video?.platforms.filter(({ url }) => url)

  return (
    <Dialog
      open={Boolean(video)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      {video && (
        <DialogContent
          onCloseAutoFocus={onCloseAutoFocus}
          title={video.title}
          description={
            <span className="inline-flex flex-wrap items-center gap-2">
              <span className="theme-tag rounded px-2 py-0.5 text-xs font-medium">
                {formatVideoPlatforms(video.platforms)}
              </span>
              {formattedTime && (
                <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                  <Calendar size={12} aria-hidden="true" />
                  {formattedTime}
                </span>
              )}
            </span>
          }
          maxWidthClassName="max-w-2xl"
        >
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

            {video.tags.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {video.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center rounded-full border border-[var(--book-ink-line)] bg-[var(--book-panel-bg)] px-2.5 py-0.5 text-xs text-text-secondary"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            )}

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

            {!!links?.length && (
              <ContentLinkList
                title={<h3 className="text-sm font-semibold text-text-primary">相关平台</h3>}
                links={links}
              />
            )}
          </div>
        </DialogContent>
      )}
    </Dialog>
  )
}
