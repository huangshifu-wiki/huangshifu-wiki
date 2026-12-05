import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Calendar, Disc3, Image as ImageIcon, Music, Pause, Play } from '@/src/components/icons'
import { clsx } from 'clsx'
import { IconButton, LinkButton, LoadErrorState } from '@/src/components/ui'
import { SmartImage } from '../../components/SmartImage'
import { CoverPlaceholder } from '../../components/CoverPlaceholder'
import { SiteFooterContent } from '../../components/SiteFooter'
import { useMusic } from '../../context/MusicContext'
import { useRouteEntry } from '../../lib/routeActivity'
import { apiGet } from '../../lib/apiClient'
import { formatEventListDate, getEventListDayOffset } from '../../lib/eventFormat'
import { getCoverImageSrc } from '../../utils/imageFormat'
import { EventDateOffset } from '../../components/Events/EventDateOffset'
import {
  getFirstGalleryImage,
  getGalleryThumbnailPlaceholderLabel,
} from '../../lib/galleryThumbnails'
import { formatMusicCredits } from '../../lib/musicCredits'
import { isPlayableSong } from '../../lib/musicPlayback'
import type { EventListResponse, GalleryListResponse } from '../../types/api'
import type {
  AlbumItem,
  EventItem,
  GalleryImageItem,
  GalleryItem,
  SongItem,
} from '../../types/entities'

type LoadState = 'loading' | 'ready' | 'error'

interface HomeLoadState {
  events: LoadState
  galleries: LoadState
  songs: LoadState
  albums: LoadState
}

type HomeSection = keyof HomeLoadState
type HomeRetryState = Record<HomeSection, number>

type HomeSectionResult =
  | { section: 'events'; items: EventItem[] }
  | { section: 'galleries'; items: GalleryItem[] }
  | { section: 'songs'; items: SongItem[] }
  | { section: 'albums'; items: AlbumItem[] }

interface AlbumsResponse {
  albums: AlbumItem[]
  total: number
  page?: number
  limit?: number
  hasMore?: boolean
}

interface SongsResponse {
  songs: SongItem[]
  total: number
  page?: number
  limit?: number
  hasMore?: boolean
}

const initialLoadState: HomeLoadState = {
  events: 'loading',
  galleries: 'loading',
  songs: 'loading',
  albums: 'loading',
}

const initialRetryState: HomeRetryState = {
  events: 0,
  galleries: 0,
  songs: 0,
  albums: 0,
}

const homeSections: HomeSection[] = ['events', 'galleries', 'songs', 'albums']

function useRevealOnScroll(refreshKey: number) {
  const { active, rootRef } = useRouteEntry()
  useEffect(() => {
    if (!active) return
    const root = rootRef.current ?? document
    let connected = true
    if (
      typeof IntersectionObserver === 'undefined' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      root.querySelectorAll('.home-reveal:not(.is-visible)').forEach((element) => {
        element.classList.add('is-visible')
      })
      return
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (!connected) return
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible')
            observer.unobserve(entry.target)
          }
        })
      },
      { threshold: 0.08, rootMargin: '0px 0px -40px 0px' }
    )

    root.querySelectorAll('.home-reveal:not(.is-visible)').forEach((element) => {
      observer.observe(element)
    })

    return () => {
      connected = false
      observer.disconnect()
    }
  }, [active, rootRef, refreshKey])
}

function SectionHeader({
  title,
  to,
  actionLabel,
}: {
  title: string
  to: string
  actionLabel: string
}) {
  return (
    <div className="home-section-hd">
      <h2>{title}</h2>
      <Link to={to} className="home-section-link" data-press-feedback="inline">
        {actionLabel} <span aria-hidden="true">→</span>
      </Link>
    </div>
  )
}

function EmptyState({ label }: { label: string }) {
  return <div className="home-empty">{label}</div>
}

function HomeCoverPlaceholder({
  icon,
  label,
  labelClassName,
}: {
  icon: React.ReactNode
  label: string
  labelClassName?: string
}) {
  return (
    <CoverPlaceholder
      icon={icon}
      label={label}
      bgClassName="bg-[var(--home-bg-surface)]"
      iconClassName="text-[var(--home-gold)]"
      labelClassName={labelClassName ?? 'text-[var(--home-text-3)]'}
    />
  )
}

function GalleryImage({ gallery, image }: { gallery: GalleryItem; image?: GalleryImageItem }) {
  if (image?.thumbnailUrl || image?.url) {
    return (
      <SmartImage
        src={image.thumbnailUrl || image.url}
        alt={gallery.title}
        className="home-gallery-img"
        loading="lazy"
      />
    )
  }

  return (
    <HomeCoverPlaceholder
      icon={<ImageIcon size={22} />}
      label={getGalleryThumbnailPlaceholderLabel(image)}
    />
  )
}

function GalleryTile({ gallery, index }: { gallery: GalleryItem; index: number }) {
  const image = getFirstGalleryImage(gallery)
  const meta = gallery.publishedAt?.slice(0, 10) || gallery.locationName || '图集'

  return (
    <Link
      to={`/gallery/${gallery.slug || gallery.id}`}
      data-press-feedback="state"
      className={clsx('home-gallery-item home-reveal', `home-reveal-d${Math.min(index + 1, 4)}`)}
    >
      <GalleryImage gallery={gallery} image={image} />
      <div className="home-gallery-info">
        <h3>{gallery.title}</h3>
        <p>{meta}</p>
      </div>
    </Link>
  )
}

function EventCover({ event }: { event: EventItem }) {
  const src = getCoverImageSrc(event)

  if (src) {
    return <SmartImage src={src} alt={event.title} className="home-list-cover-img" loading="lazy" />
  }

  return <HomeCoverPlaceholder icon={<Calendar size={18} />} label="无封面" />
}

function EventRow({ event }: { event: EventItem }) {
  const date = formatEventListDate(event.timeSlots, event.timeStatus)
  const dayOffset = getEventListDayOffset(event.timeSlots)

  return (
    <Link to={`/events/${event.slug}`} className="home-list-item" data-press-feedback="state">
      <div className="home-list-cover">
        <EventCover event={event} />
      </div>
      <div className="home-list-info">
        <div className="home-list-name">
          <EventDateOffset dayOffset={dayOffset} compact /> {event.title}
        </div>
        <div className="home-list-meta">
          {date || '时间待定'}
          {event.location ? ` · ${event.location}` : ''}
        </div>
      </div>
    </Link>
  )
}

function SongCover({ song, active }: { song: SongItem; active: boolean }) {
  if (song.cover) {
    return (
      <SmartImage
        src={song.coverThumbnail || song.cover}
        alt={`${song.title} 封面`}
        className="home-list-cover-img"
        loading="lazy"
      />
    )
  }

  return (
    <HomeCoverPlaceholder
      icon={<Music size={18} />}
      label="无封面"
      labelClassName={active ? 'text-[var(--home-gold)]' : undefined}
    />
  )
}

function SongRow({
  song,
  active,
  playing,
  onPlay,
}: {
  song: SongItem
  active: boolean
  playing: boolean
  onPlay: () => void
}) {
  const canPlay = isPlayableSong(song)
  const action = canPlay
    ? `${playing ? '暂停' : '播放'} ${song.title}`
    : `${song.title} 暂无可播放音源`
  return (
    <div
      className={clsx('home-list-item', active && 'home-list-item-active')}
      data-press-surface=""
    >
      <div className="home-list-cover" aria-hidden="true">
        <SongCover song={song} active={active} />
      </div>
      <Link
        to={`/music/${song.slug || song.docId}`}
        className="home-list-info home-list-link"
        data-press-feedback="state"
        data-press-use-surface=""
      >
        <div className="home-list-name">{song.title}</div>
        <div className="home-list-meta">
          {formatMusicCredits(song.artists, '未知歌手')}
          {song.album ? ` · ${song.album}` : ''}
        </div>
      </Link>
      <IconButton
        type="button"
        variant="ghost"
        size="sm"
        className={clsx('home-track-play', playing && 'home-track-play-active')}
        disabled={!canPlay}
        onClick={onPlay}
        aria-label={action}
        title={action}
      >
        {playing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}
      </IconButton>
    </div>
  )
}

function AlbumFeature({ album }: { album: AlbumItem }) {
  const albumSlug = album.slug || album.docId || ''

  return (
    <Link to={`/album/${albumSlug}`} className="home-album-item" data-press-feedback="state">
      <div className="home-album-cover">
        {album.cover ? (
          <SmartImage
            src={album.coverThumbnail || album.cover}
            alt={album.title}
            className="home-list-cover-img"
            loading="lazy"
          />
        ) : (
          <HomeCoverPlaceholder icon={<Disc3 size={20} />} label="无封面" />
        )}
      </div>
      <div className="home-album-info">
        <div className="home-album-name">{album.title}</div>
        <div className="home-album-desc">
          {album.description || (album.trackCount ? `${album.trackCount} 首` : album.artist)}
        </div>
      </div>
    </Link>
  )
}

function ListSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="home-list" aria-label="内容加载中" role="status">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="home-list-item">
          <div className="home-list-cover home-skeleton" />
          <div className="home-list-info">
            <div className="home-skeleton home-skeleton-line" />
            <div className="home-skeleton home-skeleton-line home-skeleton-line-sm" />
          </div>
        </div>
      ))}
    </div>
  )
}

function GallerySkeleton() {
  return (
    <div className="home-gallery-grid" aria-label="图集加载中" role="status">
      {Array.from({ length: 5 }, (_, index) => (
        <div key={index} className="home-gallery-item home-skeleton" />
      ))}
    </div>
  )
}

export const DefaultHome = ({ explore = false }: { explore?: boolean }) => {
  const [events, setEvents] = useState<EventItem[]>([])
  const [galleries, setGalleries] = useState<GalleryItem[]>([])
  const [songs, setSongs] = useState<SongItem[]>([])
  const [albums, setAlbums] = useState<AlbumItem[]>([])
  const [loadState, setLoadState] = useState<HomeLoadState>(initialLoadState)
  const [retryNonce, setRetryNonce] = useState<HomeRetryState>(initialRetryState)
  const previousRetryNonceRef = useRef<HomeRetryState | null>(null)
  const requestVersionsRef = useRef<HomeRetryState>({ ...initialRetryState })
  const { currentSong, isPlaying, setIsPlaying, playAlbumTracks } = useMusic()

  useEffect(
    () => () => {
      // 卸载或 StrictMode 重启时使所有未完成的结果失效。
      previousRetryNonceRef.current = null
      homeSections.forEach((section) => {
        requestVersionsRef.current[section] += 1
      })
    },
    []
  )

  useEffect(() => {
    const previousRetryNonce = previousRetryNonceRef.current
    previousRetryNonceRef.current = retryNonce
    const sectionsToLoad = previousRetryNonce
      ? homeSections.filter((section) => retryNonce[section] !== previousRetryNonce[section])
      : homeSections
    if (sectionsToLoad.length === 0) return
    if (previousRetryNonce) {
      setLoadState((current) => {
        const next = { ...current }
        sectionsToLoad.forEach((section) => {
          next[section] = 'loading'
        })
        return next
      })
    }

    const loadSection = async (section: HomeSection): Promise<HomeSectionResult> => {
      switch (section) {
        case 'events': {
          const data = await apiGet<EventListResponse>('/api/events', {
            page: 1,
            limit: 4,
            sortOrder: 'upcoming',
          })
          return { section, items: data.events || [] }
        }
        case 'galleries': {
          const data = await apiGet<GalleryListResponse>('/api/galleries', { page: 1, limit: 5 })
          return { section, items: data.galleries || [] }
        }
        case 'songs': {
          const data = await apiGet<SongsResponse>('/api/music', {
            page: 1,
            limit: 3,
            includeInstrumentals: false,
          })
          return { section, items: data.songs || [] }
        }
        case 'albums': {
          const data = await apiGet<AlbumsResponse>('/api/albums', { page: 1, limit: 1 })
          return { section, items: data.albums || [] }
        }
      }
    }

    sectionsToLoad.forEach((section) => {
      const version = ++requestVersionsRef.current[section]

      void loadSection(section).then(
        (result) => {
          if (requestVersionsRef.current[section] !== version) return
          switch (result.section) {
            case 'events':
              setEvents(result.items)
              break
            case 'galleries':
              setGalleries(result.items)
              break
            case 'songs':
              setSongs(result.items)
              break
            case 'albums':
              setAlbums(result.items)
              break
          }
          setLoadState((current) => ({ ...current, [section]: 'ready' }))
        },
        () => {
          if (requestVersionsRef.current[section] !== version) return
          setLoadState((current) => ({ ...current, [section]: 'error' }))
        }
      )
    })
  }, [retryNonce])

  const retrySection = useCallback((section: HomeSection) => {
    setRetryNonce((current) => ({ ...current, [section]: current[section] + 1 }))
  }, [])

  const displayedGalleries = useMemo(() => galleries.slice(0, 5), [galleries])
  const featuredAlbum = albums[0]

  useRevealOnScroll(displayedGalleries.length)

  return (
    <div className="home-shell">
      {explore ? (
        <section className="mobile-music-hero" aria-labelledby="discover-title">
          <div className="mobile-inset">
            <h1 id="discover-title">黄诗扶</h1>
            <p>人生难得一知音</p>
          </div>
          <SmartImage
            className="mobile-hero-cover"
            src={featuredAlbum?.cover || featuredAlbum?.coverThumbnail}
            placeholderColor="var(--home-bg-surface)"
            alt={featuredAlbum?.title || '最新专辑封面'}
            loading="eager"
            fetchpriority="high"
            fallback={<HomeCoverPlaceholder icon={<Disc3 size={36} />} label="专辑封面" />}
          />
          <div className="mobile-inset">
            <LinkButton to="/music" fullWidth>
              探索音乐
            </LinkButton>
          </div>
        </section>
      ) : (
        <section className="home-hero" aria-labelledby="home-title">
          <div className="home-hero-bg" />
          <div className="home-hero-pattern" />
          <div className="home-hero-content">
            <h1 id="home-title" className="home-hero-title">
              黄诗扶
            </h1>
            <p className="home-hero-subtitle">人生难得一知音</p>
            <div className="home-hero-actions">
              <LinkButton
                to="/gallery"
                appearance="action"
                className="min-h-0 px-[2.2rem] py-[0.7rem] text-[0.85rem] leading-[1.7] tracking-[0.18em] font-normal"
              >
                浏览图集
              </LinkButton>
              <LinkButton
                to="/music"
                variant="secondary"
                appearance="action"
                className="min-h-0 px-[2.2rem] py-[0.7rem] text-[0.85rem] leading-[1.7] tracking-[0.18em] font-normal"
              >
                探索音乐
              </LinkButton>
            </div>
          </div>
        </section>
      )}

      <div>
        <section className="home-section" id={explore ? undefined : 'music'}>
          <div className="home-container">
            <div className="home-music-grid">
              <div className="home-reveal">
                <SectionHeader title="最近活动" to="/events" actionLabel="全部活动" />
                {loadState.events === 'loading' ? (
                  <ListSkeleton />
                ) : loadState.events === 'error' ? (
                  <LoadErrorState
                    className="py-6"
                    description="活动暂时无法加载。"
                    onRetry={() => retrySection('events')}
                  />
                ) : events.length > 0 ? (
                  <div className="home-list">
                    {events.map((event) => (
                      <EventRow key={event.id} event={event} />
                    ))}
                  </div>
                ) : (
                  <EmptyState label="暂无活动" />
                )}
              </div>

              <div className="home-reveal home-reveal-d1">
                <SectionHeader title="新近曲目" to="/music" actionLabel="进入曲库" />
                {loadState.songs === 'loading' ? (
                  <ListSkeleton count={3} />
                ) : loadState.songs === 'error' ? (
                  <LoadErrorState
                    className="py-6"
                    description="曲目暂时无法加载。"
                    onRetry={() => retrySection('songs')}
                  />
                ) : songs.length > 0 ? (
                  <div className="home-list">
                    {songs.map((song, index) => {
                      const active = currentSong?.docId === song.docId
                      return (
                        <SongRow
                          key={song.docId}
                          song={song}
                          active={active}
                          playing={active && isPlaying}
                          onPlay={() => {
                            if (active) setIsPlaying(!isPlaying)
                            else playAlbumTracks('home-latest', '首页新近曲目', songs, index)
                          }}
                        />
                      )
                    })}
                  </div>
                ) : (
                  <EmptyState label="暂无曲目" />
                )}

                <div className="home-sub-heading">最新专辑</div>
                {loadState.albums === 'loading' ? (
                  <ListSkeleton count={1} />
                ) : loadState.albums === 'error' ? (
                  <LoadErrorState
                    className="py-6"
                    description="专辑暂时无法加载。"
                    onRetry={() => retrySection('albums')}
                  />
                ) : featuredAlbum ? (
                  <div className="home-albums-list">
                    <AlbumFeature album={featuredAlbum} />
                  </div>
                ) : (
                  <EmptyState label="暂无专辑" />
                )}
              </div>
            </div>
          </div>
        </section>

        <div className="home-divider home-reveal" />

        <section className="home-section" id={explore ? undefined : 'gallery'}>
          <div className="home-container">
            <div className="home-reveal">
              <SectionHeader title="最近图集" to="/gallery" actionLabel="进入图集" />
            </div>
            {loadState.galleries === 'loading' ? (
              <GallerySkeleton />
            ) : loadState.galleries === 'error' ? (
              <LoadErrorState
                className="py-6"
                description="图集暂时无法加载。"
                onRetry={() => retrySection('galleries')}
              />
            ) : displayedGalleries.length > 0 ? (
              <div className="home-gallery-grid">
                {displayedGalleries.map((gallery, index) => (
                  <GalleryTile key={gallery.id} gallery={gallery} index={index} />
                ))}
              </div>
            ) : (
              <EmptyState label="暂无已发布图集" />
            )}
          </div>
        </section>
      </div>

      <footer className="home-footer" role="contentinfo" aria-label="首页底部">
        <p>
          <SiteFooterContent />
        </p>
      </footer>
    </div>
  )
}

export default DefaultHome
