import { forwardRef, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react'
import { cn } from './utils'

type Props = Omit<HTMLAttributes<HTMLSpanElement>, 'title'> & {
  title: ReactNode
  media?: ReactNode
  mediaRatio?: CSSProperties['aspectRatio']
  meta?: ReactNode
  leading?: ReactNode
  density: 'large' | 'medium' | 'small' | 'list'
}
/** 行本身不处理导航或播放，避免链接包住另一个操作。 */
export const BrowseSummary = forwardRef<HTMLSpanElement, Props>(function BrowseSummary(
  { title, media, mediaRatio = 1, meta, leading, density, children, className, ...props },
  ref
) {
  return (
    <span {...props} ref={ref} className={cn('browse-summary', className)} data-density={density}>
      {media && density !== 'list' && (
        <span className="browse-summary-media" style={{ aspectRatio: mediaRatio }}>
          {media}
        </span>
      )}
      <span className="browse-summary-text">
        {leading && <span className="browse-summary-meta">{leading}</span>}
        <strong>{title}</strong>
        {meta && <span className="browse-summary-meta">{meta}</span>}
        {density === 'large' && children && (
          <span className="browse-summary-excerpt">{children}</span>
        )}
      </span>
    </span>
  )
})
