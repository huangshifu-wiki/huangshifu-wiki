export interface IncrementalListLoadSource {
  isInitialLoading: boolean
  loadingInitial?: boolean
  error: unknown | null
  initialError: unknown | null
  retry: () => void | Promise<void>
}

interface ListLoadStateSource {
  items: readonly unknown[]
  loading: boolean
  error: unknown | null
  retry: () => void
  incremental: IncrementalListLoadSource | null
}

interface ListLoadState {
  hasItems: boolean
  isPending: boolean
  isInitialLoading: boolean
  error: unknown | null
  loadMoreError: unknown | null
  retry: () => void
}

export function getListLoadState({
  items,
  loading,
  error,
  retry,
  incremental,
}: ListLoadStateSource): ListLoadState {
  const isLoading = incremental?.isInitialLoading ?? loading
  const hasItems = items.length > 0

  return {
    hasItems,
    isPending: isLoading || (incremental?.loadingInitial ?? false),
    isInitialLoading: isLoading && !hasItems,
    error: incremental ? incremental.initialError : error,
    loadMoreError: incremental?.initialError === null ? incremental.error : null,
    retry: incremental?.retry ?? retry,
  }
}
