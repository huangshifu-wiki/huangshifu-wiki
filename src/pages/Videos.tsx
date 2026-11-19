import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { clsx } from 'clsx'
import { LoadErrorState, Spinner, useToast } from '@/src/components/ui'
import { ListPageContentState, ListPageLoadingBoundary } from '../components/ListPageState'
import { MobileTagFilters } from '../components/MobileTagFilters'
import Pagination from '../components/Pagination'
import { SmartBackLink } from '../components/SmartBackLink'
import { TagFilterPanel } from '../components/TagFilterPanel'
import { VideoCard } from '../components/Videos/VideoCard'
import { VideoDetailModal } from '../components/Videos/VideoDetailModal'
import { VideoFilters } from '../components/Videos/VideoFilters'
import type { DateSortOrder } from '../components/DatedListControls'
import { useUserPreferences } from '../context/UserPreferencesContext'
import { useRoutedPagination } from '../hooks/useRoutedPagination'
import { useTagFilter } from '../hooks/useTagFilter'
import { useTagSuggestions } from '../hooks/useTagSuggestions'
import { apiGet } from '../lib/apiClient'
import { AppError } from '../lib/errorHandler'
import { useRouteActive } from '../lib/routeActivity'
import { getListLoadState } from '../lib/listLoadState'
import { VIEW_MODE_CONFIG } from '../lib/viewModes'
import type { VideoDetailResponse, VideoListResponse } from '../types/api'
import type { VideoItem } from '../types/entities'
import type { ViewMode } from '../types/userPreferences'

const DEFAULT_PAGE_SIZE = 12

const Videos = () => {
  const [searchParams, setSearchParams] = useSearchParams()
  const { show } = useToast()
  const active = useRouteActive()
  const tagFilter = useTagFilter({ tagParam: 'tag', modeParam: 'tagMode', pageParams: ['page'] })
  const { filter } = tagFilter
  const tags = useTagSuggestions('video', active)

  const platform = searchParams.get('platform')?.trim() || ''
  const sortOrder = searchParams.get('sortOrder') === 'asc' ? 'asc' : 'desc'
  const queryVideoId = searchParams.get('videoId')?.trim() || ''

  const [platforms, setPlatforms] = useState<string[]>([])
  const [videos, setVideos] = useState<VideoItem[]>([])
  const [videoDetail, setVideoDetail] = useState<VideoItem | null>(null)
  const selectedVideo = active && videoDetail?.id === queryVideoId ? videoDetail : null
  const [detailError, setDetailError] = useState<{ id: string; error: unknown }>()
  const [detailRetry, setDetailRetry] = useState(0)
  const detailTrigger = useRef<HTMLElement | null>(null)
  const [totalPagesState, setTotalPages] = useState<{ scope: string; total: number }>()
  const scope = JSON.stringify([filter, platform, sortOrder])
  const totalPages = totalPagesState?.scope === scope ? totalPagesState.total : undefined
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<unknown | null>(null)
  const [retryNonce, setRetryNonce] = useState(0)

  const { getScopedViewMode, setScopedViewMode } = useUserPreferences()
  const storedViewMode = getScopedViewMode('videos')
  const viewMode: ViewMode = storedViewMode === 'list' ? 'list' : 'large'

  const {
    page,
    totalPages: resolvedTotalPages,
    handlePageChange,
    hasMultiplePages,
  } = useRoutedPagination({
    serverTotalPages: totalPages,
    defaultPageSize: DEFAULT_PAGE_SIZE,
    pageSizeParam: null,
    showPageSizeSelector: false,
  })

  useEffect(() => {
    if (!active) return
    let cancelled = false
    apiGet<{ platforms: string[] }>('/api/videos/platforms')
      .then((data) => {
        if (!cancelled) {
          setPlatforms(Array.isArray(data.platforms) ? data.platforms : [])
        }
      })
      .catch(() => {
        if (!cancelled) setPlatforms([])
      })

    return () => {
      cancelled = true
    }
  }, [active])

  useEffect(() => {
    if (!active) return
    let cancelled = false
    setLoading(true)
    setLoadError(null)

    apiGet<VideoListResponse>('/api/videos', {
      page,
      limit: DEFAULT_PAGE_SIZE,
      ...(platform ? { platform } : {}),
      sortOrder,
      tag: filter.tags,
      tagMode: filter.mode,
    })
      .then((data) => {
        if (cancelled) return
        setVideos(data.videos || [])
        setTotalPages({ scope, total: data.totalPages || 1 })
      })
      .catch((error) => {
        if (cancelled) return
        console.error('Fetch videos failed:', error)
        setLoadError(error)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [active, page, retryNonce, filter, platform, sortOrder, scope])

  useLayoutEffect(() => {
    setVideoDetail(null)
    setDetailError(undefined)
    if (!active || !queryVideoId) return

    const controller = new AbortController()
    apiGet<VideoDetailResponse>(
      `/api/videos/${encodeURIComponent(queryVideoId)}`,
      undefined,
      undefined,
      controller.signal
    )
      .then((data) => {
        if (!controller.signal.aborted) {
          setVideoDetail(data.video)
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        if (!(error instanceof AppError) || error.statusCode !== 404) {
          setDetailError({ id: queryVideoId, error })
          return
        }
        show('视频不存在或已删除', { variant: 'error' })
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev)
            next.delete('videoId')
            return next
          },
          { replace: true }
        )
      })

    return () => controller.abort()
  }, [active, queryVideoId, detailRetry, setSearchParams, show])

  const handlePlatformChange = (nextPlatform: string) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (nextPlatform) next.set('platform', nextPlatform)
        else next.delete('platform')
        next.delete('page')
        return next
      },
      { replace: true }
    )
  }

  const handleSortOrderChange = (nextSortOrder: DateSortOrder) => {
    if (nextSortOrder === sortOrder) return
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (nextSortOrder === 'asc') next.set('sortOrder', 'asc')
        else next.delete('sortOrder')
        next.delete('page')
        return next
      },
      { replace: true }
    )
  }

  const handleSelectVideo = (video: VideoItem) => {
    detailTrigger.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set('videoId', video.id)
        return next
      },
      { replace: true }
    )
  }

  const handleCloseModal = () => {
    setVideoDetail(null)
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('videoId')
        return next
      },
      { replace: true }
    )
  }

  const tagPanelProps = {
    tags,
    value: filter,
    onToggleTag: tagFilter.toggleTag,
    onModeChange: tagFilter.setMode,
    onClear: tagFilter.clear,
  }

  const videosState = getListLoadState({
    items: videos,
    loading,
    error: loadError,
    retry: () => setRetryNonce((value) => value + 1),
    incremental: null,
  })

  return (
    <>
      <ListPageLoadingBoundary variant="videos" isInitialLoading={videosState.isInitialLoading}>
        <div className="mobile-page-shell">
          <div className="mobile-page-container" aria-busy={videosState.isRefreshing || undefined}>
            <SmartBackLink
              fallbackTo="/more"
              fallbackLabel="返回更多"
              className="mb-4 inline-flex items-center gap-2 text-sm text-text-muted transition-colors hover:text-brand-gold"
            />

            <header className="mobile-page-header grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 md:block">
              <div className="mobile-page-titlebar">
                <div className="min-w-0">
                  <h1 className="mobile-page-title">视频</h1>
                  <div className="mt-3 flex">
                    <div className="h-px w-16 bg-gradient-to-r from-brand-gold/40 to-transparent" />
                  </div>
                </div>
                {videosState.isRefreshing && <Spinner size="sm" label="视频刷新中" />}
              </div>
              <MobileTagFilters scopeKey="videos" {...tagPanelProps} />
            </header>

            <div className="mobile-detail-grid">
              <div className="min-w-0">
                <VideoFilters
                  platform={platform}
                  platforms={platforms}
                  sortOrder={sortOrder}
                  viewMode={viewMode}
                  onPlatformChange={handlePlatformChange}
                  onSortOrderChange={handleSortOrderChange}
                  onViewModeChange={(mode) => void setScopedViewMode('videos', mode)}
                />

                <ListPageContentState
                  hasItems={videosState.items.length > 0}
                  error={videosState.error}
                  onRetry={videosState.retry}
                  staleDescription="当前数据可能不是最新内容。"
                  empty={
                    <div className="border-y border-[var(--book-ink-line)] py-20 text-center">
                      <p className="text-[0.9375rem] tracking-[0.08em] text-text-muted">暂无视频</p>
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
                              VIEW_MODE_CONFIG[viewMode].gridCols,
                              VIEW_MODE_CONFIG[viewMode].gap
                            )
                      )}
                    >
                      {videos.map((video) => (
                        <VideoCard
                          key={video.id}
                          video={video}
                          viewMode={viewMode}
                          onSelect={handleSelectVideo}
                        />
                      ))}
                    </div>
                    {hasMultiplePages && (
                      <Pagination
                        page={page}
                        totalPages={resolvedTotalPages}
                        onPageChange={handlePageChange}
                      />
                    )}
                  </>
                </ListPageContentState>
              </div>
              <aside className="mobile-detail-aside hidden md:block">
                <TagFilterPanel {...tagPanelProps} />
              </aside>
            </div>
          </div>
        </div>
      </ListPageLoadingBoundary>
      {active && detailError?.id === queryVideoId && (
        <LoadErrorState
          error={detailError.error}
          onRetry={() => setDetailRetry((value) => value + 1)}
        />
      )}
      <VideoDetailModal
        video={selectedVideo}
        onClose={handleCloseModal}
        onCloseAutoFocus={(event) => {
          const trigger = detailTrigger.current
          detailTrigger.current = null
          if (!trigger?.isConnected) return
          event.preventDefault()
          trigger.focus()
        }}
      />
    </>
  )
}

export default Videos
