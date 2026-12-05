import { BrowseSummary, IconButton } from '@/src/components/ui'
import { useNavigationMode } from '@/src/hooks/useNavigationMode'
import React from 'react'
import { Link } from 'react-router-dom'
import { Music, Play, Pause, Heart } from '@/src/components/icons'
import { clsx } from 'clsx'
import { useI18n } from '../../lib/i18n'
import { formatMusicCredits } from '../../lib/musicCredits'
import { isPlayableSong } from '../../lib/musicPlayback'
import { SmartImage } from '../SmartImage'
import { CoverPlaceholder } from '../CoverPlaceholder'
import type { SongItem } from '../../types/entities'
import type { ViewMode } from '../../types/userPreferences'

interface SongCardProps {
  song: SongItem
  playing?: boolean
  isCurrentSong: boolean
  isFavoriting: boolean
  sequenceNumber?: number
  showSequenceOnMobile?: boolean
  showAlbum?: boolean
  viewMode?: ViewMode
  onPlay: (song: SongItem) => void
  onToggleFavorite: (song: SongItem) => void
}

const COVER_FILTER = 'brightness(0.96) saturate(0.92)'

const SongCard = React.memo(function SongCard({
  song,
  isCurrentSong,
  playing = false,
  isFavoriting,
  sequenceNumber,
  showSequenceOnMobile = false,
  showAlbum = true,
  viewMode = 'list',
  onPlay,
  onToggleFavorite,
}: SongCardProps) {
  const { t } = useI18n()
  const mobile = useNavigationMode() === 'mobile'
  const isRow = viewMode === 'list'
  const artists = formatMusicCredits(song.artists, '未知歌手')
  const canPlay = isPlayableSong(song)
  const album = showAlbum ? (song.displayAlbum?.title ?? song.album) : ''
  const cover = song.coverThumbnail || song.cover
  const text = `${playing ? '暂停' : '播放'} ${song.title}`
  const credits = album ? `${artists} · ${album}` : artists
  const media = (
    <SmartImage
      src={cover}
      alt={mobile ? '' : `${song.title} 封面`}
      loading="lazy"
      className={clsx(
        'h-full w-full object-cover',
        !isRow && 'md:transition-transform md:duration-500 md:group-hover:scale-[1.06]'
      )}
      style={{ filter: COVER_FILTER }}
      fallback={<CoverPlaceholder icon={<Music size={18} />} label="无封面" />}
    />
  )
  return (
    <article
      className={clsx(
        'group song-record',
        isRow
          ? 'song-record-row md:rounded md:transition-[background-color] md:duration-300'
          : 'song-record-card md:transition-shadow md:duration-300 md:hover:shadow-[0_14px_36px_rgba(72,53,25,0.1)]',
        isCurrentSong
          ? 'song-record-current'
          : isRow && 'md:hover:bg-[color-mix(in_srgb,var(--color-surface-alt)_50%,transparent)]'
      )}
      data-density={viewMode}
      data-press-surface=""
    >
      <Link
        to={`/music/${song.slug || song.docId}`}
        className="song-record-link"
        data-press-feedback="state"
        data-press-use-surface=""
        aria-label={`${song.title} - ${artists}`}
      >
        <span className="song-record-summary">
          {sequenceNumber !== undefined && isRow && (!mobile || showSequenceOnMobile) && (
            <span
              aria-hidden="true"
              className="song-record-sequence w-5 shrink-0 text-right text-xs tabular-nums text-text-muted/60 md:w-7 md:text-[0.8125rem]"
            >
              {sequenceNumber}
            </span>
          )}
          <BrowseSummary
            density={isRow ? 'small' : 'large'}
            media={media}
            title={
              <>
                <span
                  className={clsx(
                    'transition-colors',
                    isCurrentSong ? 'text-brand-gold' : 'md:group-hover:text-brand-gold'
                  )}
                >
                  {song.title}
                </span>
                {!mobile &&
                  isRow &&
                  song.tags?.map((tag) => (
                    <span className="song-tag" key={tag}>
                      {tag}
                    </span>
                  ))}
              </>
            }
            meta={
              isRow ? (
                <span className="song-record-meta flex min-w-0 items-center gap-1.5">
                  <span className="min-w-0 truncate">{credits}</span>
                  {song.releaseDate && (
                    <>
                      <span aria-hidden="true" className="shrink-0">
                        {' · '}
                      </span>
                      <span className="shrink-0 whitespace-nowrap">{song.releaseDate}</span>
                    </>
                  )}
                </span>
              ) : (
                artists
              )
            }
          />
        </span>
      </Link>
      <div className="song-record-actions">
        {isRow && (
          <IconButton
            variant="ghost"
            disabled={isFavoriting}
            aria-pressed={Boolean(song.favoritedByMe)}
            aria-label={`${t('music.favorite')} ${song.title}`}
            className={clsx(
              'rounded-full',
              song.favoritedByMe
                ? 'text-[var(--color-error)] hover:text-[var(--color-error)]'
                : 'text-text-muted/60 hover:text-text-primary'
            )}
            onClick={() => onToggleFavorite(song)}
          >
            <Heart size={16} fill={song.favoritedByMe ? 'currentColor' : 'none'} />
          </IconButton>
        )}
        <IconButton
          variant="ghost"
          size={isRow ? 'md' : 'sm'}
          disabled={!canPlay}
          aria-label={canPlay ? text : `${song.title} 暂无可播放音源`}
          className={clsx(
            'song-play-btn',
            isCurrentSong && 'song-play-btn--active',
            !canPlay && 'song-play-btn--disabled'
          )}
          onClick={() => onPlay(song)}
        >
          {playing ? (
            <Pause size={isRow ? 14 : 13} fill="currentColor" />
          ) : (
            <Play size={isRow ? 14 : 13} fill="currentColor" className="ml-0.5" />
          )}
        </IconButton>
      </div>
    </article>
  )
})
export { SongCard }
export type { SongCardProps }
