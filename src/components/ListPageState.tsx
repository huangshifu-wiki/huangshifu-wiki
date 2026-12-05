import React from 'react'

import { LoadErrorState } from './ui'
import { PageSkeleton, type PageSkeletonVariant } from './PageSkeleton'

export interface ListPageLoadingBoundaryProps {
  variant: Extract<
    PageSkeletonVariant,
    'wiki' | 'gallery' | 'music' | 'forum' | 'events' | 'videos'
  >
  isInitialLoading: boolean
  children: React.ReactNode
}

export const ListPageLoadingBoundary = ({
  variant,
  isInitialLoading,
  children,
}: ListPageLoadingBoundaryProps): React.ReactElement => {
  if (useInitialListLoading(isInitialLoading)) {
    return <PageSkeleton variant={variant} />
  }

  return <>{children}</>
}

export function useInitialListLoading(loadingWithoutItems: boolean): boolean {
  const [hasShownContent, setHasShownContent] = React.useState(!loadingWithoutItems)
  // 保留已经展示过的页面框架，包括空列表和请求失败后的界面。
  if (!loadingWithoutItems && !hasShownContent) {
    setHasShownContent(true)
  }
  return loadingWithoutItems && !hasShownContent
}

export interface ListPageContentStateProps {
  hasItems: boolean
  isPending?: boolean
  error: unknown | null
  onRetry: () => void
  staleDescription?: React.ReactNode
  empty: React.ReactNode
  children: React.ReactNode
}

export const ListPageContentState = ({
  hasItems,
  isPending,
  error,
  onRetry,
  staleDescription,
  empty,
  children,
}: ListPageContentStateProps): React.ReactElement => {
  const visibleError = isPending ? null : error
  const content = hasItems ? (
    <>
      {visibleError ? (
        <LoadErrorState
          className="list-page-state-feedback py-5"
          error={visibleError}
          description={staleDescription ?? '当前内容可能不是最新内容。'}
          onRetry={onRetry}
        />
      ) : null}
      {children}
    </>
  ) : isPending ? (
    <div className="min-h-40" />
  ) : visibleError ? (
    <LoadErrorState className="list-page-state-feedback" error={visibleError} onRetry={onRetry} />
  ) : (
    <div className="list-page-state-feedback">{empty}</div>
  )

  return <div aria-busy={isPending || undefined}>{content}</div>
}
