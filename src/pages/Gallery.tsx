import { useCallback, useEffect, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { Image as ImageIcon, Plus } from '@/src/components/icons'
import { GalleryCard } from '../components/Gallery/GalleryCard'
import { IncrementalLoadFooter } from '../components/IncrementalLoadFooter'
import { MobileTagFilters } from '../components/MobileTagFilters'
import Pagination from '../components/Pagination'
import { TagFilterPanel } from '../components/TagFilterPanel'
import { ViewModeSelector } from '../components/ViewModeSelector'
import { Button, EmptyState, LinkButton, Spinner } from '@/src/components/ui'
import { ListPageContentState, ListPageLoadingBoundary } from '../components/ListPageState'
import { getListLoadState } from '../lib/listLoadState'
import { useAuth } from '../context/AuthContext'
import { useUserPreferences } from '../context/UserPreferencesContext'
import { useIncrementalListLoader } from '../hooks/useIncrementalListLoader'
import { useRouteActive } from '../lib/routeActivity'
import { useRoutedPagination } from '../hooks/useRoutedPagination'
import { useTagFilter } from '../hooks/useTagFilter'
import { useTagSuggestions } from '../hooks/useTagSuggestions'
import { apiGet, invalidateApiCacheByPrefix } from '../lib/apiClient'
import { getErrorMessage } from '../lib/errorHandler'
import {
  shouldWaitForGalleryThumbnail,
  THUMBNAIL_POLL_DEDUP_OPTIONS,
  THUMBNAIL_POLL_INTERVAL_MS,
  THUMBNAIL_POLL_MAX_ATTEMPTS,
} from '../lib/galleryThumbnails'
import { getBrowseListClassName, normalizeViewMode } from '../lib/viewModes'
import { useNavigationMode } from '../hooks/useNavigationMode'
import type { GalleryListResponse } from '../types/api'
import type { GalleryItem } from '../types/entities'

const DEFAULT_PAGE_SIZE = 24
const PAGE_SIZE_OPTIONS = [12, 24, 48, 96]

const GalleryList = () => {
  const active = useRouteActive()
  const location = useLocation()
  const [, setSearchParams] = useSearchParams()
  const tagFilter = useTagFilter({
    tagParam: 'tag',
    modeParam: 'tagMode',
    pageParams: ['page', 'pageSize'],
  })
  const { filter } = tagFilter
  const tags = useTagSuggestions('gallery', active)
  const [galleries, setGalleries] = useState<GalleryItem[]>([])
  const [loading, setLoading] = useState(true)
  const [galleryLoadError, setGalleryLoadError] = useState<unknown | null>(null)
  const { user, isAdmin, isBanned } = useAuth()
  const [isGalleryAdminOnly, setIsGalleryAdminOnly] = useState(false)
  const [galleryAccessLoaded, setGalleryAccessLoaded] = useState(false)
  const [totalGalleriesState, setTotalGalleries] = useState<{ scope: string; total: number }>()
  const scope = JSON.stringify([filter])
  const totalGalleries =
    totalGalleriesState?.scope === scope ? totalGalleriesState.total : undefined
  const mobile = useNavigationMode() === 'mobile'
  const { preferences, getScopedViewMode, setScopedViewMode } = useUserPreferences()
  const viewMode = normalizeViewMode(getScopedViewMode('gallery'), mobile)
  const isIncrementalMode = preferences.listLoadMode === 'incremental'

  const galleryPagination = useRoutedPagination({
    totalCount: totalGalleries,
    defaultPageSize: DEFAULT_PAGE_SIZE,
    pageSizeOptions: PAGE_SIZE_OPTIONS,
    enabled: !isIncrementalMode,
  })
  const pageSize = isIncrementalMode ? DEFAULT_PAGE_SIZE : galleryPagination.pageSize
  const fetchGalleryPage = useCallback(
    async (
      page: number,
      options?: { bypassCache?: boolean; signal?: AbortSignal }
    ): Promise<{ items: GalleryItem[]; total: number }> => {
      const query = {
        page,
        limit: pageSize,
        tag: filter.tags,
        tagMode: filter.mode,
        refreshThumbnails: options?.bypassCache ? true : undefined,
      }
      const data = await apiGet<GalleryListResponse>(
        '/api/galleries',
        query,
        options?.bypassCache ? THUMBNAIL_POLL_DEDUP_OPTIONS : undefined,
        options?.signal
      )
      if (options?.bypassCache) {
        invalidateApiCacheByPrefix('/api/galleries')
      }

      return {
        items: data.galleries || [],
        total: data.total ?? 0,
      }
    },
    [filter, pageSize]
  )
  const incrementalList = useIncrementalListLoader({
    enabled: isIncrementalMode,
    pageSize,
    resetKey: `gallery:${scope}`,
    fetchPage: (page, signal) => fetchGalleryPage(page, { signal }),
    getItemKey: (gallery) => gallery.id,
    preserveItemsOnReset: true,
  })
  const visibleGalleries = isIncrementalMode ? incrementalList.items : galleries
  const visibleTotal = isIncrementalMode ? incrementalList.total : totalGalleries
  const hasPendingThumbnails =
    !isIncrementalMode && visibleGalleries.some(shouldWaitForGalleryThumbnail)
  const canUpload = Boolean(
    user && !isBanned && galleryAccessLoaded && (!isGalleryAdminOnly || isAdmin)
  )

  useEffect(() => {
    if (!active || !isIncrementalMode) return
    setSearchParams(
      (prev) => {
        if (!prev.has('page') && !prev.has('pageSize')) return prev
        const next = new URLSearchParams(prev)
        next.delete('page')
        next.delete('pageSize')
        return next
      },
      { replace: true }
    )
  }, [active, isIncrementalMode, setSearchParams])

  const fetchGalleries = useCallback(
    async (options?: { bypassCache?: boolean; signal?: AbortSignal }) => {
      if (isIncrementalMode) return
      const isSilentRefresh = options?.bypassCache === true
      if (!isSilentRefresh) {
        setLoading(true)
        setGalleryLoadError(null)
      }
      try {
        const data = await fetchGalleryPage(galleryPagination.page, options)
        if (options?.signal?.aborted) return
        setGalleries(data.items)
        setTotalGalleries({ scope, total: data.total })
      } catch (error) {
        if (options?.signal?.aborted) return
        if (error instanceof DOMException && error.name === 'AbortError') {
          return
        }
        console.error('Fetch galleries error:', error)
        if (!isSilentRefresh) {
          setGalleryLoadError(error)
        }
      } finally {
        if (!isSilentRefresh && !options?.signal?.aborted) {
          setLoading(false)
        }
      }
    },
    [fetchGalleryPage, galleryPagination.page, isIncrementalMode, scope]
  )

  const handleRetry = () => {
    if (isIncrementalMode) {
      void incrementalList.retry()
      return
    }
    void fetchGalleries()
  }

  const galleryState = getListLoadState({
    items: visibleGalleries,
    loading,
    error: galleryLoadError,
    retry: handleRetry,
    incremental: isIncrementalMode ? incrementalList : null,
  })

  useEffect(() => {
    const abortController = new AbortController()
    void fetchGalleries({ signal: abortController.signal })

    return () => {
      abortController.abort()
    }
  }, [fetchGalleries])

  useEffect(() => {
    if (!active || !hasPendingThumbnails) return

    const abortController = new AbortController()
    let attempts = 0
    let stopped = false
    let timeoutId: number | undefined

    const poll = async () => {
      attempts += 1
      await fetchGalleries({ bypassCache: true, signal: abortController.signal })

      if (!stopped && attempts < THUMBNAIL_POLL_MAX_ATTEMPTS) {
        timeoutId = window.setTimeout(poll, THUMBNAIL_POLL_INTERVAL_MS)
      }
    }

    timeoutId = window.setTimeout(poll, THUMBNAIL_POLL_INTERVAL_MS)

    return () => {
      stopped = true
      abortController.abort()
      if (timeoutId) {
        window.clearTimeout(timeoutId)
      }
    }
  }, [active, fetchGalleries, hasPendingThumbnails])

  useEffect(() => {
    const fetchGalleryAccess = async () => {
      try {
        const data = await apiGet<{ adminOnly: boolean }>('/api/config/gallery-access')
        setIsGalleryAdminOnly(Boolean(data.adminOnly))
      } catch (error) {
        console.error('Fetch gallery access error:', error)
        setIsGalleryAdminOnly(false)
      } finally {
        setGalleryAccessLoaded(true)
      }
    }

    fetchGalleryAccess()
  }, [])

  const tagPanelProps = {
    tags,
    value: filter,
    onToggleTag: tagFilter.toggleTag,
    onModeChange: tagFilter.setMode,
    onClear: tagFilter.clear,
  }
  const hasActiveTagFilter = filter.tags.length > 0

  return (
    <ListPageLoadingBoundary variant="gallery" isInitialLoading={galleryState.isInitialLoading}>
      <div className="mobile-page-shell">
        <div className="mobile-page-container mobile-page-container--grouped gallery-page">
          <header className="mobile-inset mobile-page-header grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 md:block">
            <div className="mobile-page-titlebar">
              <h1 className="mobile-page-title mobile-page-icon-title">
                <ImageIcon aria-hidden="true" />
                画廊
              </h1>
              {galleryState.isPending && <Spinner size="sm" label="图集刷新中" />}
            </div>
            <MobileTagFilters scopeKey="gallery" {...tagPanelProps} />
          </header>

          <div className="mobile-detail-grid">
            <div className="min-w-0">
              <div className="mobile-inset mobile-filterbar justify-end">
                <div className="mobile-filter-actions">
                  <ViewModeSelector
                    value={viewMode}
                    onChange={(mode) => void setScopedViewMode('gallery', mode)}
                    size="sm"
                  />
                  {canUpload && (
                    <LinkButton
                      to="/gallery/new"
                      state={{ editorBackground: location }}
                      leftIcon={<Plus size={15} aria-hidden="true" />}
                    >
                      上传图集
                    </LinkButton>
                  )}
                </div>
              </div>

              <ListPageContentState
                hasItems={galleryState.hasItems}
                isPending={galleryState.isPending}
                error={galleryState.error}
                onRetry={galleryState.retry}
                staleDescription="当前图集可能不是最新内容。"
                empty={
                  <EmptyState
                    className="border-y border-[var(--book-ink-line)] py-20"
                    icon={<ImageIcon size={48} className="text-border" aria-hidden="true" />}
                    title={hasActiveTagFilter ? '当前筛选条件下暂无图集' : '暂无图集，快来上传吧！'}
                    action={
                      hasActiveTagFilter ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={tagFilter.clear}
                        >
                          清空筛选
                        </Button>
                      ) : undefined
                    }
                  />
                }
              >
                <>
                  <div className={getBrowseListClassName(viewMode, 'gallery-large-grid')}>
                    {visibleGalleries.map((gallery, index) => (
                      <GalleryCard
                        key={gallery.id}
                        gallery={gallery}
                        viewMode={viewMode}
                        priority={index < 3}
                      />
                    ))}
                  </div>
                  {isIncrementalMode ? (
                    <IncrementalLoadFooter
                      hasMore={incrementalList.hasMore}
                      loading={incrementalList.loadingMore}
                      total={visibleTotal || 0}
                      pageSize={pageSize}
                      loaded={visibleGalleries.length}
                      onLoadMore={incrementalList.loadMore}
                      sentinelRef={incrementalList.sentinelRef}
                      error={
                        galleryState.loadMoreError
                          ? getErrorMessage(galleryState.loadMoreError, '加载失败，请重试')
                          : undefined
                      }
                      onRetry={galleryState.retry}
                    />
                  ) : galleryPagination.hasMultiplePages ? (
                    <Pagination
                      page={galleryPagination.page}
                      totalPages={galleryPagination.totalPages}
                      onPageChange={galleryPagination.handlePageChange}
                      pageSize={galleryPagination.pageSize}
                      onPageSizeChange={galleryPagination.handlePageSizeChange}
                      pageSizeOptions={PAGE_SIZE_OPTIONS}
                      showPageSizeSelector
                    />
                  ) : null}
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
  )
}

export default GalleryList
