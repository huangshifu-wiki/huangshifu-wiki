import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Music as MusicIcon } from '@/src/components/icons'
import { useAuth } from '../context/AuthContext'
import { useUserPreferences } from '../context/UserPreferencesContext'
import { useRouteActive } from '../lib/routeActivity'
import { useMusic } from '../context/MusicContext'
import { clsx } from 'clsx'
import { useToast } from '../components/Toast'
import { apiDelete, apiGet, apiPost } from '../lib/apiClient'
import { getErrorMessage } from '../lib/errorHandler'
import Pagination from '../components/Pagination'
import { IncrementalLoadFooter } from '../components/IncrementalLoadFooter'
import { useIncrementalListLoader } from '../hooks/useIncrementalListLoader'
import { useRoutedPagination } from '../hooks/useRoutedPagination'
import { useTagSuggestions } from '../hooks/useTagSuggestions'
import { useTagFilter } from '../hooks/useTagFilter'
import { TagFilterPanel } from '../components/TagFilterPanel'
import { MobileTagFilters } from '../components/MobileTagFilters'
import { useI18n } from '../lib/i18n'
import { AlbumCard } from '../components/Music/AlbumCard'
import { Spinner } from '@/src/components/ui'
import { SongCard } from '../components/Music/SongCard'
import { MusicFilters } from '../components/Music/MusicFilters'
import { ListPageContentState, ListPageLoadingBoundary } from '../components/ListPageState'
import { getListLoadState } from '../lib/listLoadState'
import { VIEW_MODE_CONFIG } from '../lib/viewModes'
import { isPlayableSong } from '../lib/musicPlayback'
import type { SongItem, AlbumItem } from '../types/entities'
import type { AlbumListResponse, MusicListResponse } from '../types/api'

const MUSIC_PAGE_SIZE_OPTIONS = [25, 50, 100]

const Music = () => {
  const active = useRouteActive()
  const [searchParams, setSearchParams] = useSearchParams()
  const [songs, setSongs] = useState<SongItem[]>([])
  const [songTotalState, setSongTotal] = useState<{ scope: string; total: number }>()
  const [loading, setLoading] = useState(true)
  const [songLoadError, setSongLoadError] = useState<unknown | null>(null)
  const [songRetryNonce, setSongRetryNonce] = useState(0)
  const [favoriting, setFavoriting] = useState<string | null>(null)
  const [albums, setAlbums] = useState<AlbumItem[]>([])
  const [albumTotalState, setAlbumTotal] = useState<{ scope: string; total: number }>()
  const [loadingAlbums, setLoadingAlbums] = useState(true)
  const [albumLoadError, setAlbumLoadError] = useState<unknown | null>(null)
  const [albumRetryNonce, setAlbumRetryNonce] = useState(0)
  const tabParam = searchParams.get('tab')
  const activeTab: 'music' | 'albums' = tabParam === 'albums' ? 'albums' : 'music'
  const songTagFilter = useTagFilter({
    tagParam: 'tag',
    modeParam: 'tagMode',
    pageParams: ['musicPage', 'musicPageSize'],
  })
  const albumTagFilter = useTagFilter({
    tagParam: 'albumTag',
    modeParam: 'albumTagMode',
    pageParams: ['albumPage'],
  })
  const { filter: songFilter } = songTagFilter
  const { filter: albumFilter } = albumTagFilter
  const { user } = useAuth()
  const { currentSong, setCurrentSong, setIsPlaying, setPlaylist, playSongAtIndex } = useMusic()
  const { preferences, getScopedViewMode, setScopedViewMode } = useUserPreferences()
  const viewMode = getScopedViewMode('music')
  const isIncrementalMode = preferences.listLoadMode === 'incremental'
  const { show } = useToast()
  const { t } = useI18n()

  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc')
  const [showAccompaniments, setShowAccompaniments] = useState(false)
  const songScope = JSON.stringify([songFilter, showAccompaniments])
  const albumScope = JSON.stringify([albumFilter])
  const songTotal = songTotalState?.scope === songScope ? songTotalState.total : undefined
  const albumTotal = albumTotalState?.scope === albumScope ? albumTotalState.total : undefined

  const musicPagination = useRoutedPagination({
    totalCount: songTotal,
    defaultPageSize: 50,
    pageParam: 'musicPage',
    pageSizeParam: 'musicPageSize',
    pageSizeOptions: MUSIC_PAGE_SIZE_OPTIONS,
    enabled: !isIncrementalMode,
  })
  const albumPagination = useRoutedPagination({
    totalCount: albumTotal,
    defaultPageSize: 24,
    pageParam: 'albumPage',
    pageSizeParam: null,
    showPageSizeSelector: false,
    enabled: !isIncrementalMode,
  })
  const musicTags = useTagSuggestions('music')
  const albumTags = useTagSuggestions('album')
  const activeTagFilter = activeTab === 'music' ? songTagFilter : albumTagFilter
  const activeTags = activeTab === 'music' ? musicTags : albumTags
  const tagPanelProps = {
    tags: activeTags,
    value: activeTagFilter.filter,
    onToggleTag: activeTagFilter.toggleTag,
    onModeChange: activeTagFilter.setMode,
    onClear: activeTagFilter.clear,
  }

  const fetchSongPage = useCallback(
    async (page: number, signal?: AbortSignal) => {
      const data = await apiGet<MusicListResponse>(
        '/api/music',
        {
          limit: musicPagination.pageSize,
          page,
          includeInstrumentals: showAccompaniments,
          sortOrder,
          tag: songFilter.tags,
          tagMode: songFilter.mode,
        },
        undefined,
        signal
      )

      return {
        items: data.songs || [],
        total: data.total || 0,
      }
    },
    [musicPagination.pageSize, showAccompaniments, sortOrder, songFilter]
  )
  const fetchAlbumPage = useCallback(
    async (page: number, signal?: AbortSignal) => {
      const data = await apiGet<AlbumListResponse>(
        '/api/albums',
        {
          limit: albumPagination.pageSize,
          page,
          sortOrder,
          tag: albumFilter.tags,
          tagMode: albumFilter.mode,
        },
        undefined,
        signal
      )

      return {
        items: data.albums || [],
        total: data.total || 0,
      }
    },
    [albumPagination.pageSize, sortOrder, albumFilter]
  )
  const incrementalSongs = useIncrementalListLoader({
    enabled: isIncrementalMode,
    pageSize: musicPagination.pageSize,
    resetKey: JSON.stringify(['songs', showAccompaniments, sortOrder, songFilter]),
    fetchPage: fetchSongPage,
    getItemKey: (song) => song.docId,
    preserveItemsOnReset: true,
  })
  const incrementalAlbums = useIncrementalListLoader({
    enabled: isIncrementalMode,
    pageSize: albumPagination.pageSize,
    resetKey: JSON.stringify(['albums', sortOrder, albumFilter]),
    fetchPage: fetchAlbumPage,
    getItemKey: (album) => album.docId,
    preserveItemsOnReset: true,
  })
  const visibleSongs = isIncrementalMode ? incrementalSongs.items : songs
  const visibleAlbums = isIncrementalMode ? incrementalAlbums.items : albums
  const visibleSongTotal = isIncrementalMode ? incrementalSongs.total : songTotal || 0
  const visibleAlbumTotal = isIncrementalMode ? incrementalAlbums.total : albumTotal || 0
  const playableSongs = useMemo(() => visibleSongs.filter(isPlayableSong), [visibleSongs])

  useEffect(() => {
    if (!active || !isIncrementalMode) return
    // 没有分页参数时不导航，避免增量刷新覆盖刚提交的筛选条件。
    if (
      !searchParams.has('musicPage') &&
      !searchParams.has('musicPageSize') &&
      !searchParams.has('albumPage')
    )
      return
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('musicPage')
        next.delete('musicPageSize')
        next.delete('albumPage')
        return next
      },
      { replace: true }
    )
  }, [active, isIncrementalMode, searchParams, setSearchParams])

  useEffect(() => {
    if (!active) return
    if (tabParam && tabParam !== 'albums') {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete('tab')
          return next
        },
        { replace: true }
      )
    }
  }, [active, setSearchParams, tabParam])

  const handleTabChange = (tab: 'music' | 'albums') => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (tab === 'albums') {
        next.set('tab', 'albums')
      } else {
        next.delete('tab')
      }
      return next
    })
  }

  useEffect(() => {
    if (isIncrementalMode) return
    let cancelled = false
    const abortController = new AbortController()

    const fetchSongs = async () => {
      setLoading(true)
      setSongLoadError(null)
      try {
        const data = await fetchSongPage(musicPagination.page, abortController.signal)
        if (cancelled) return
        setSongs(data.items)
        setSongTotal({ scope: songScope, total: data.total })
      } catch (error) {
        if (cancelled) return
        console.error('Fetch songs error:', error)
        setSongLoadError(error)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void fetchSongs()

    return () => {
      cancelled = true
      abortController.abort()
    }
  }, [fetchSongPage, isIncrementalMode, musicPagination.page, songRetryNonce, songScope])

  useEffect(() => {
    if (active) setPlaylist(visibleSongs)
  }, [active, setPlaylist, visibleSongs])

  useEffect(() => {
    if (isIncrementalMode) return
    let cancelled = false
    const abortController = new AbortController()

    const fetchAlbums = async () => {
      setLoadingAlbums(true)
      setAlbumLoadError(null)
      try {
        const data = await fetchAlbumPage(albumPagination.page, abortController.signal)
        if (cancelled) return
        setAlbums(data.items)
        setAlbumTotal({ scope: albumScope, total: data.total })
      } catch (error) {
        if (cancelled) return
        console.error('Fetch albums error:', error)
        setAlbumLoadError(error)
      } finally {
        if (!cancelled) setLoadingAlbums(false)
      }
    }

    void fetchAlbums()

    return () => {
      cancelled = true
      abortController.abort()
    }
  }, [albumPagination.page, albumRetryNonce, fetchAlbumPage, isIncrementalMode, albumScope])

  const songState = getListLoadState({
    items: visibleSongs,
    loading,
    error: songLoadError,
    retry: () => setSongRetryNonce((value) => value + 1),
    incremental: isIncrementalMode ? incrementalSongs : null,
  })
  const albumState = getListLoadState({
    items: visibleAlbums,
    loading: loadingAlbums,
    error: albumLoadError,
    retry: () => setAlbumRetryNonce((value) => value + 1),
    incremental: isIncrementalMode ? incrementalAlbums : null,
  })
  const activeListState = activeTab === 'music' ? songState : albumState

  const playSong = (song: SongItem) => {
    if (!isPlayableSong(song)) {
      show('暂无可播放音源', { variant: 'error' })
      return
    }
    const index = playableSongs.findIndex((item) => item.docId === song.docId)
    if (index >= 0) {
      playSongAtIndex(index)
      return
    }
    setCurrentSong(song)
    setIsPlaying(true)
  }

  const handleToggleFavorite = async (song: SongItem) => {
    if (!user || !song.docId) {
      show('请先登录后收藏', { variant: 'error' })
      return
    }

    if (favoriting === song.docId) return
    setFavoriting(song.docId)
    try {
      const updateFavorite = (favoritedByMe: boolean) => (prev: SongItem[]) =>
        prev.map((item) => (item.docId === song.docId ? { ...item, favoritedByMe } : item))
      const setFavoriteInCurrentList = (favoritedByMe: boolean) => {
        const updater = updateFavorite(favoritedByMe)
        if (isIncrementalMode) {
          incrementalSongs.setItems(updater)
          return
        }
        setSongs(updater)
      }

      if (song.favoritedByMe) {
        await apiDelete(`/api/favorites/music/${song.docId}`)
        setFavoriteInCurrentList(false)
      } else {
        await apiPost('/api/favorites', {
          targetType: 'music',
          targetId: song.docId,
        })
        setFavoriteInCurrentList(true)
      }
    } catch (error) {
      console.error('Toggle music favorite error:', error)
      show(getErrorMessage(error, '收藏操作失败，请稍后重试'), { variant: 'error' })
    } finally {
      setFavoriting(null)
    }
  }

  return (
    <ListPageLoadingBoundary variant="music" isInitialLoading={activeListState.isInitialLoading}>
      <div className="gufeng-music-page mobile-page-shell">
        <div className="mobile-page-container">
          {/* Header */}
          <header className="mobile-page-header grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 md:block">
            <div className="mobile-page-titlebar">
              <h1 className="mobile-page-title mobile-page-icon-title">
                <MusicIcon aria-hidden="true" />
                {t('music.title')}
              </h1>
              {activeListState.isPending && <Spinner size="sm" label="音乐刷新中" />}
            </div>
            <MobileTagFilters scopeKey={activeTab} {...tagPanelProps} />
          </header>

          {/* Two Column Layout */}
          <div className="mobile-detail-grid">
            {/* Main Content */}
            <div className="min-w-0">
              <MusicFilters
                activeTab={activeTab}
                onTabChange={handleTabChange}
                sortOrder={sortOrder}
                onSortOrderChange={(value) => {
                  setSortOrder(value)
                  musicPagination.setPage(1)
                  albumPagination.setPage(1)
                }}
                showAccompaniments={showAccompaniments}
                onShowAccompanimentsChange={(value) => {
                  setShowAccompaniments(value)
                  musicPagination.setPage(1)
                }}
                musicCount={visibleSongTotal}
                albumCount={visibleAlbumTotal}
                viewMode={viewMode}
                onViewModeChange={(mode) => void setScopedViewMode('music', mode)}
              />

              {activeTab === 'music' ? (
                <div className="mt-5 flex flex-col">
                  <ListPageContentState
                    hasItems={songState.hasItems}
                    isPending={songState.isPending}
                    error={songState.error}
                    onRetry={songState.retry}
                    staleDescription="当前曲目可能不是最新内容。"
                    empty={
                      <div className="py-20 text-center">
                        <p className="text-[0.9rem] tracking-[0.08em] text-text-muted">
                          {t('music.noMusic')}
                        </p>
                      </div>
                    }
                  >
                    <>
                      <div
                        className={clsx(
                          viewMode === 'list'
                            ? 'flex flex-col gap-0.5'
                            : clsx(
                                'mobile-grid grid',
                                viewMode === 'large' && 'music-large-grid',
                                VIEW_MODE_CONFIG[viewMode].gridCols,
                                VIEW_MODE_CONFIG[viewMode].gap
                              )
                        )}
                      >
                        {visibleSongs.map((song, index) => (
                          <SongCard
                            key={song.docId}
                            song={song}
                            sequenceNumber={
                              isIncrementalMode
                                ? index + 1
                                : (musicPagination.page - 1) * musicPagination.pageSize + index + 1
                            }
                            showSequenceOnMobile={preferences.showMobileSongSequence}
                            viewMode={viewMode}
                            isCurrentSong={currentSong?.docId === song.docId}
                            isFavoriting={favoriting === song.docId}
                            onPlay={playSong}
                            onToggleFavorite={handleToggleFavorite}
                          />
                        ))}
                      </div>
                      {isIncrementalMode ? (
                        songState.isPending || songState.error ? null : (
                          <IncrementalLoadFooter
                            hasMore={incrementalSongs.hasMore}
                            loading={incrementalSongs.loadingMore}
                            total={visibleSongTotal}
                            pageSize={musicPagination.pageSize}
                            loaded={visibleSongs.length}
                            onLoadMore={incrementalSongs.loadMore}
                            sentinelRef={incrementalSongs.sentinelRef}
                            error={
                              songState.loadMoreError
                                ? getErrorMessage(songState.loadMoreError, '加载失败，请重试')
                                : undefined
                            }
                            onRetry={songState.retry}
                          />
                        )
                      ) : musicPagination.hasMultiplePages ? (
                        <Pagination
                          page={musicPagination.page}
                          totalPages={musicPagination.totalPages}
                          onPageChange={musicPagination.handlePageChange}
                          pageSize={musicPagination.pageSize}
                          onPageSizeChange={musicPagination.handlePageSizeChange}
                          pageSizeOptions={MUSIC_PAGE_SIZE_OPTIONS}
                          showPageSizeSelector
                        />
                      ) : null}
                    </>
                  </ListPageContentState>
                </div>
              ) : (
                <div className="mt-5">
                  <ListPageContentState
                    hasItems={albumState.hasItems}
                    isPending={albumState.isPending}
                    error={albumState.error}
                    onRetry={albumState.retry}
                    staleDescription="当前专辑可能不是最新内容。"
                    empty={
                      <div className="py-20 text-center">
                        <p className="text-[0.9rem] tracking-[0.08em] text-text-muted">
                          {t('music.noAlbums')}
                        </p>
                      </div>
                    }
                  >
                    <>
                      <div
                        className={clsx(
                          viewMode === 'list'
                            ? 'flex flex-col gap-0.5'
                            : clsx(
                                'mobile-grid grid',
                                viewMode === 'large' && 'music-large-grid',
                                VIEW_MODE_CONFIG[viewMode].gridCols,
                                VIEW_MODE_CONFIG[viewMode].gap
                              )
                        )}
                      >
                        {visibleAlbums.map((album) => (
                          <AlbumCard
                            key={album.docId}
                            album={album}
                            viewMode={viewMode === 'list' ? 'list' : 'grid'}
                          />
                        ))}
                      </div>
                      {isIncrementalMode ? (
                        albumState.isPending || albumState.error ? null : (
                          <IncrementalLoadFooter
                            hasMore={incrementalAlbums.hasMore}
                            loading={incrementalAlbums.loadingMore}
                            total={visibleAlbumTotal}
                            pageSize={albumPagination.pageSize}
                            loaded={visibleAlbums.length}
                            onLoadMore={incrementalAlbums.loadMore}
                            sentinelRef={incrementalAlbums.sentinelRef}
                            error={
                              albumState.loadMoreError
                                ? getErrorMessage(albumState.loadMoreError, '加载失败，请重试')
                                : undefined
                            }
                            onRetry={albumState.retry}
                          />
                        )
                      ) : albumPagination.hasMultiplePages ? (
                        <Pagination
                          page={albumPagination.page}
                          totalPages={albumPagination.totalPages}
                          onPageChange={albumPagination.handlePageChange}
                          pageSize={albumPagination.pageSize}
                          showPageSizeSelector={false}
                        />
                      ) : null}
                    </>
                  </ListPageContentState>
                </div>
              )}
            </div>

            {/* Sidebar */}
            <aside className="mobile-detail-aside">
              <TagFilterPanel {...tagPanelProps} className="hidden md:block" />
              <div className="py-5">
                <div className="mb-4 flex justify-center">
                  <div className="h-px w-8 bg-gradient-to-r from-transparent via-brand-gold/30 to-transparent" />
                </div>
                <h3 className="mb-4 text-center text-[0.8125rem] uppercase tracking-[0.14em] text-text-muted">
                  统计
                </h3>
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[0.875rem] text-text-muted">单曲</span>
                    <span className="text-[0.875rem] font-medium tabular-nums text-text-primary">
                      {visibleSongTotal}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[0.875rem] text-text-muted">专辑</span>
                    <span className="text-[0.875rem] font-medium tabular-nums text-text-primary">
                      {visibleAlbumTotal}
                    </span>
                  </div>
                </div>
              </div>
            </aside>
          </div>
        </div>
      </div>
    </ListPageLoadingBoundary>
  )
}

export default Music
