import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSearchParams, useLocation, useNavigate, type NavigateOptions } from 'react-router-dom'
import { Video } from '@/src/components/icons'
import { Button, EmptyState, LoadErrorState, Spinner, useToast } from '@/src/components/ui'
import { ListPageContentState, ListPageLoadingBoundary } from '../components/ListPageState'
import { MobileTagFilters } from '../components/MobileTagFilters'
import Pagination from '../components/Pagination'
import { MoreBackLink } from '../components/SmartBackLink'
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
import { getBrowseListClassName } from '../lib/viewModes'
import type { VideoDetailResponse, VideoListResponse } from '../types/api'
import type { VideoItem } from '../types/entities'
import type { ViewMode } from '../types/userPreferences'

const DEFAULT_PAGE_SIZE = 12

const Videos = () => {
  const [searchParams, setSearchParams] = useSearchParams()
  const { show } = useToast()
  const active = useRouteActive()
  const navigate = useNavigate()
  const location = useLocation()
  const tagFilter = useTagFilter({ tagParam: 'tag', modeParam: 'tagMode', pageParams: ['page'] })
  const { filter } = tagFilter
  const tags = useTagSuggestions('video', active)

  const platform = searchParams.get('platform')?.trim() || ''
  const sortOrder = searchParams.get('sortOrder') === 'asc' ? 'asc' : 'desc'
  const queryVideoId = searchParams.get('videoId')?.trim() || ''

  const [platforms, setPlatforms] = useState<string[]>([])
  const [videos, setVideos] = useState<VideoItem[]>([])
  const [videoDetail, setVideoDetail] = useState<VideoItem | null>(null)
  const [detailError, setDetailError] = useState<{ id: string; error: unknown }>()
  const [detailRetry, setDetailRetry] = useState(0)
  const detailTrigger = useRef<HTMLElement | null>(null)
  const [metaState, setMetaState] = useState<{
    scope: string
    totalPages: number
    total?: number
  }>()
  const scope = JSON.stringify([filter, platform, sortOrder])
  const totalPages = metaState?.scope === scope ? metaState.totalPages : undefined
  const totalCount = metaState?.scope === scope ? metaState.total : undefined
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<unknown | null>(null)
  const [retryNonce, setRetryNonce] = useState(0)

  // 详情接口未出错时，优先使用详情结果，其次回退到当前列表项减少打开弹窗时的等待闪烁
  const hasDetailError = Boolean(queryVideoId && detailError?.id === queryVideoId)
  const selectedVideo =
    active && queryVideoId && !hasDetailError
      ? videoDetail?.id === queryVideoId
        ? videoDetail
        : (videos.find((item) => item.id === queryVideoId) ?? null)
      : null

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

  const updateQuery = useCallback(
    (mutate: (next: URLSearchParams) => void, options: NavigateOptions = { replace: true }) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev)
        mutate(next)
        return next
      }, options)
    },
    [setSearchParams]
  )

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
        setMetaState({
          scope,
          totalPages: data.totalPages || 1,
          total: typeof data.total === 'number' ? data.total : undefined,
        })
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

  const videoOrigin = location.state?.videoOrigin
  const handleCloseModal = useCallback(() => {
    if (videoOrigin) {
      navigate(-1)
      return
    }
    updateQuery((next) => next.delete('videoId'))
  }, [navigate, updateQuery, videoOrigin])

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
        handleCloseModal()
      })

    return () => controller.abort()
  }, [active, queryVideoId, detailRetry, handleCloseModal, show])

  const handlePlatformChange = (nextPlatform: string) => {
    if (nextPlatform === platform) return
    updateQuery((next) => {
      if (nextPlatform) next.set('platform', nextPlatform)
      else next.delete('platform')
      next.delete('page')
    })
  }

  const handleSortOrderChange = (nextSortOrder: DateSortOrder) => {
    if (nextSortOrder === sortOrder) return
    updateQuery((next) => {
      if (nextSortOrder === 'asc') next.set('sortOrder', 'asc')
      else next.delete('sortOrder')
      next.delete('page')
    })
  }

  const handleResetFilters = () => {
    updateQuery((next) => {
      next.delete('platform')
      next.delete('tag')
      next.delete('tagMode')
      next.delete('page')
    })
  }

  const handleSelectVideo = (video: VideoItem) => {
    detailTrigger.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    updateQuery((next) => next.set('videoId', video.id), {
      state: { videoOrigin: location.key },
    })
  }

  const handleSelectTagFromModal = (tag: string) => {
    updateQuery((next) => {
      next.delete('videoId')
      next.delete('page')
      if (!next.getAll('tag').includes(tag)) {
        next.append('tag', tag)
      }
    })
  }

  const hasActiveFilters = Boolean(platform || filter.tags.length > 0)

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
          <div className="mobile-page-container mobile-page-container--grouped">
            <MoreBackLink />

            <header className="mobile-inset mobile-page-header grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 md:block">
              <div className="mobile-page-titlebar">
                <h1 className="mobile-page-title mobile-page-icon-title">
                  <Video aria-hidden="true" />
                  视频
                </h1>
                {videosState.isPending && <Spinner size="sm" label="视频刷新中" />}
              </div>
              <MobileTagFilters scopeKey="videos" {...tagPanelProps} />
            </header>

            <div className="mobile-detail-grid">
              <div className="min-w-0">
                <VideoFilters
                  platform={platform}
                  platforms={platforms}
                  total={totalCount}
                  sortOrder={sortOrder}
                  viewMode={viewMode}
                  onPlatformChange={handlePlatformChange}
                  onSortOrderChange={handleSortOrderChange}
                  onViewModeChange={(mode) => void setScopedViewMode('videos', mode)}
                />

                <ListPageContentState
                  hasItems={videosState.hasItems}
                  isPending={videosState.isPending}
                  error={videosState.error}
                  onRetry={videosState.retry}
                  staleDescription="当前数据可能不是最新内容。"
                  empty={
                    <EmptyState
                      className="border-y border-[var(--book-ink-line)] py-16"
                      title="暂无视频"
                      description={
                        hasActiveFilters
                          ? '当前筛选条件下暂无匹配内容，可尝试切换平台或重置筛选。'
                          : undefined
                      }
                      action={
                        hasActiveFilters ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={handleResetFilters}
                          >
                            重置筛选
                          </Button>
                        ) : undefined
                      }
                    />
                  }
                >
                  <>
                    <div className={getBrowseListClassName(viewMode)}>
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
      <VideoDetailModal
        open={active && Boolean(queryVideoId)}
        video={selectedVideo}
        onClose={handleCloseModal}
        onSelectTag={handleSelectTagFromModal}
        onCloseAutoFocus={(event) => {
          const trigger = detailTrigger.current
          detailTrigger.current = null
          if (!trigger?.isConnected) return
          event.preventDefault()
          trigger.focus()
        }}
      >
        {hasDetailError ? (
          <LoadErrorState error={detailError.error} onRetry={() => setDetailRetry((n) => n + 1)} />
        ) : null}
      </VideoDetailModal>
    </>
  )
}

export default Videos
