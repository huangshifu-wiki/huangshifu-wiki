import React from 'react'
import { Link } from 'react-router-dom'
import { Disc3, List, ChevronRight } from '@/src/components/icons'
import { InteractiveCard } from '@/src/components/ui'
import { useI18n } from '../../lib/i18n'
import { SmartImage } from '../SmartImage'
import { CoverPlaceholder } from '../CoverPlaceholder'
import type { AlbumItem } from '../../types/entities'

interface AlbumCardProps {
  album: AlbumItem
  viewMode?: 'grid' | 'list' | 'large' | 'medium' | 'small'
}

const COVER_FILTER = 'brightness(0.96) saturate(0.92)'

const AlbumCard = React.memo(function AlbumCard({ album, viewMode = 'grid' }: AlbumCardProps) {
  const { t } = useI18n()
  const albumSlug = album.slug || album.docId || ''
  const trackCount = album.trackCount ?? album.tracks?.length ?? 0
  const coverSrc = album.coverThumbnail || album.cover

  if (viewMode === 'list') {
    return (
      <InteractiveCard
        asChild
        layout="list"
        className="cursor-pointer gap-3 px-2 py-2.5 md:gap-4 md:py-3"
      >
        <Link to={`/album/${albumSlug}`}>
          <div className="relative h-14 w-14 flex-shrink-0 overflow-hidden rounded shadow-[0_4px_20px_rgba(42,37,32,0.06)] transition-shadow duration-300 md:h-[100px] md:w-[100px] md:group-hover:shadow-[0_12px_48px_rgba(42,37,32,0.08)]">
            <SmartImage
              src={coverSrc}
              alt={album.title}
              className="h-full w-full object-cover transition-transform duration-500 md:group-hover:scale-[1.06]"
              style={{ filter: COVER_FILTER }}
              fallback={<CoverPlaceholder icon={<Disc3 size={18} />} label="无封面" />}
            />
          </div>
          <div className="min-w-0 flex-1">
            <span className="block truncate text-[0.9375rem] font-semibold tracking-[0.03em] text-text-primary transition-colors group-hover:text-brand-gold md:text-[0.975rem] md:tracking-[0.04em]">
              {album.title}
            </span>
            <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[0.78rem] text-text-muted md:text-[0.8125rem]">
              <span className="min-w-0 truncate">{album.artist}</span>
              {album.releaseDate && (
                <>
                  <span className="flex-shrink-0 text-text-muted/40">·</span>
                  <span className="flex-shrink-0 whitespace-nowrap">{album.releaseDate}</span>
                </>
              )}
            </p>
            {album.description && (
              <p className="mt-1 hidden line-clamp-2 text-[0.75rem] leading-relaxed text-text-muted/70 md:block">
                {album.description}
              </p>
            )}
          </div>
          <div className="flex flex-shrink-0 items-center gap-2 md:gap-3">
            <span className="text-[0.75rem] text-text-muted/60">
              {trackCount} {t('music.unit.song')}
            </span>
            <span
              className="text-brand-gold/70 transition-colors hover:text-brand-gold"
              aria-hidden="true"
            >
              <ChevronRight size={16} />
            </span>
          </div>
        </Link>
      </InteractiveCard>
    )
  }

  return (
    <div className="group flex h-full flex-col">
      <Link to={`/album/${albumSlug}`} data-press-feedback="state" className="block flex-1">
        <div className="relative aspect-square overflow-hidden rounded-lg bg-surface-alt shadow-[0_4px_20px_rgba(42,37,32,0.06)] transition-shadow duration-300 md:group-hover:shadow-[0_12px_48px_rgba(42,37,32,0.08)]">
          <SmartImage
            src={coverSrc}
            alt={album.title}
            className="h-full w-full object-cover transition-transform duration-500 md:group-hover:scale-[1.06]"
            style={{ filter: COVER_FILTER }}
            fallback={<CoverPlaceholder icon={<Disc3 size={18} />} label="无封面" />}
          />
          {trackCount > 0 && (
            <div className="absolute right-2 top-2 flex items-center gap-1 rounded bg-black/40 px-2 py-0.5 text-xs text-white backdrop-blur-sm">
              <List size={12} /> {trackCount}
            </div>
          )}
        </div>
        <h3 className="mt-2 truncate text-[0.875rem] font-semibold tracking-[0.02em] text-text-primary transition-colors group-hover:text-brand-gold md:mt-2.5 md:text-[0.9375rem]">
          {album.title}
        </h3>
        <p className="mt-0.5 truncate text-[0.75rem] text-text-muted md:text-[0.78rem]">
          {album.artist}
        </p>
        {album.releaseDate && (
          <p className="mt-0.5 truncate text-[0.7rem] text-text-muted/60 md:text-[0.72rem]">
            {album.releaseDate}
          </p>
        )}
      </Link>
      <div className="mt-auto hidden pt-2 md:block">
        <Link
          to={`/album/${albumSlug}`}
          data-press-feedback="inline"
          className="inline-flex items-center gap-1 text-[0.75rem] tracking-[0.04em] text-text-muted transition-colors hover:text-brand-gold"
        >
          {t('music.viewAlbum')} <ChevronRight size={13} />
        </Link>
      </div>
    </div>
  )
})

export { AlbumCard }
export type { AlbumCardProps }
