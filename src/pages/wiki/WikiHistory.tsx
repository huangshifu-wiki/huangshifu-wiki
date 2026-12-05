import { FormModal } from '@/src/components/Modal'
import { ActionSheet } from '@/src/components/ActionSheet'
import React, { useEffect, useRef, useState } from 'react'
import { Link, useParams, useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, History } from '@/src/components/icons'
import { useAuth } from '../../context/AuthContext'
import { useDialog } from '../../components/Dialog'
import { useToast } from '../../components/Toast'
import { apiGet, apiPost, apiRequest, invalidateApiCacheByPrefix } from '../../lib/apiClient'
import { getErrorMessage } from '../../lib/errorHandler'
import { formatDate } from '../../lib/dateUtils'
import { useRoutedPagination } from '../../hooks/useRoutedPagination'
import WikiMarkdown from './WikiMarkdown'
import Pagination from '../../components/Pagination'
import type { WikiRevisionItem, WikiRevisionListResponse } from './types'
import { Button, LoadErrorState, Skeleton, Spinner } from '@/src/components/ui'
import { SmartBackLink } from '../../components/SmartBackLink'

const WikiHistory = () => {
  const { user, isBanned } = useAuth()
  const { slug, revisionId } = useParams()
  const location = useLocation()
  const base = `/wiki/${slug}/history`
  const [rollbackAllowed, setRollbackAllowed] = useState(false)
  const canRollback = user && !isBanned && rollbackAllowed
  const [revisions, setRevisions] = useState<WikiRevisionItem[]>([])
  const [revisionTotal, setRevisionTotal] = useState<number | undefined>()
  const pagination = useRoutedPagination({
    totalCount: revisionTotal,
    defaultPageSize: 50,
    pageSizeOptions: [20, 50, 100],
    pageParam: 'page',
    pageSizeParam: 'pageSize',
    showPageSizeSelector: true,
    enabled: Boolean(slug),
  })
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<unknown | null>(null)
  const [selectedRevision, setSelectedRevision] = useState<WikiRevisionItem | null>(null)
  const [rollingBackId, setRollingBackId] = useState<string | null>(null)
  const [revisionError, setRevisionError] = useState<unknown>(null)
  const [retry, setRetry] = useState(0)
  const navigate = useNavigate()
  const dialog = useDialog()
  const { show } = useToast()
  const historyRequestIdRef = useRef(0)
  const previousSlugRef = useRef(slug)

  const fetchHistory = async () => {
    const requestId = ++historyRequestIdRef.current
    setLoading(true)
    setLoadError(null)
    try {
      const data = await apiRequest<WikiRevisionListResponse>(`/api/wiki/${slug}/history`, {
        query: { page: pagination.page, limit: pagination.pageSize },
        dedup: false,
      })
      if (requestId !== historyRequestIdRef.current) return
      setRollbackAllowed(data.canRollback)
      setRevisions(data.revisions || [])
      setRevisionTotal(data.total || 0)
    } catch (error) {
      if (requestId !== historyRequestIdRef.current) return
      console.error('Error fetching history:', error)
      setLoadError(error)
    } finally {
      if (requestId === historyRequestIdRef.current) setLoading(false)
    }
  }

  useEffect(() => {
    if (previousSlugRef.current === slug) return
    previousSlugRef.current = slug
    pagination.setPage(1)
    setRevisionTotal(undefined)
  }, [slug])

  useEffect(() => {
    void fetchHistory()
  }, [slug, pagination.page, pagination.pageSize, user?.uid])

  useEffect(() => {
    if (!revisionId) return
    const controller = new AbortController()
    setSelectedRevision(null)
    setRevisionError(null)
    apiGet<{ revision: WikiRevisionItem; canRollback: boolean }>(
      `/api/wiki/${slug}/revisions/${revisionId}`,
      undefined,
      undefined,
      controller.signal
    )
      .then(({ revision, canRollback }) => {
        if (controller.signal.aborted) return
        setSelectedRevision(revision)
        setRollbackAllowed(canRollback)
      })
      .catch((error) => {
        if (!controller.signal.aborted) setRevisionError(error)
      })
    return () => controller.abort()
  }, [slug, revisionId, retry, user?.uid])
  const close = () =>
    location.state?.editorBackground?.pathname === base
      ? navigate(-1)
      : navigate(base, { replace: true })

  const handleRollback = async (revision: WikiRevisionItem) => {
    const confirmed = await dialog.confirm({
      title: '回滚版本',
      message: `确定要回滚到 ${formatDate(revision.createdAt, 'yyyy-MM-dd HH:mm')} 的版本吗？`,
      confirmText: '回滚',
      variant: 'warning',
    })
    if (!confirmed) return
    if (rollingBackId) return
    if (isBanned) {
      show('账号已被封禁，无法回滚', { variant: 'error' })
      return
    }

    setRollingBackId(revision.id)
    try {
      await apiPost(`/api/wiki/${slug}/rollback/${revision.id}`)
      invalidateApiCacheByPrefix('/api/wiki')
      navigate(`/wiki/${slug}`)
    } catch (e) {
      console.error('Rollback error:', e)
      show(getErrorMessage(e, '回滚失败'), { variant: 'error' })
    } finally {
      setRollingBackId(null)
    }
  }

  return (
    <>
      <div className="mobile-page-shell">
        <div className="mobile-page-container">
          <SmartBackLink
            fallbackTo={`/wiki/${slug}`}
            fallbackLabel="返回页面"
            icon={<ArrowLeft size={18} />}
            className="inline-flex items-center gap-2 text-sm text-text-muted hover:text-brand-gold transition-colors mb-5"
          />

          <div className="bg-surface rounded border border-border p-8 sm:p-10">
            <h2 className="text-3xl font-serif font-bold text-brand-gold mb-8 flex items-center gap-3">
              <History size={28} /> 历史版本: {slug}
            </h2>

            {loading && revisions.length === 0 ? (
              <div className="space-y-4" role="status" aria-label="加载中">
                {[1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-20 w-full" />
                ))}
              </div>
            ) : (
              <div aria-busy={loading}>
                {loading && (
                  <div className="mb-3 flex justify-end">
                    <Spinner size="sm" label="历史记录刷新中" />
                  </div>
                )}
                {loadError && (
                  <LoadErrorState error={loadError} onRetry={() => void fetchHistory()} />
                )}
                {loadError && revisions.length === 0 ? null : revisions.length > 0 ? (
                  <div className="space-y-4">
                    {revisions.map((rev, i) => (
                      <div
                        key={rev.id}
                        className="group flex items-center justify-between rounded border border-border bg-surface-alt/50 p-6 transition-all hover:bg-surface-alt"
                      >
                        <div className="flex items-center gap-4">
                          <div className="flex h-10 w-10 items-center justify-center rounded bg-brand-gold/10 font-bold text-brand-gold">
                            {revisionTotal - (pagination.page - 1) * pagination.pageSize - i}
                          </div>
                          <div>
                            <p className="text-sm font-bold text-text-primary">
                              {formatDate(rev.createdAt, 'yyyy-MM-dd HH:mm:ss')}
                            </p>
                            <p className="text-xs text-text-muted">
                              编辑者: {rev.editorName} ({rev.editorUid.substring(0, 6)})
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Link
                            className="mobile-row text-text-primary"
                            to={`${base}/${rev.id}`}
                            state={{ editorBackground: location }}
                          >
                            预览内容
                          </Link>
                          {canRollback && (
                            <ActionSheet
                              title="版本操作"
                              trigger={
                                <Button variant="ghost" aria-label="版本更多操作">
                                  更多
                                </Button>
                              }
                            >
                              {(closeSheet) => (
                                <Button
                                  variant="danger"
                                  disabled={Boolean(rollingBackId)}
                                  onClick={() => closeSheet(() => void handleRollback(rev))}
                                >
                                  回滚到此版本
                                </Button>
                              )}
                            </ActionSheet>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="py-12 text-center text-text-muted italic">暂无历史记录</p>
                )}
              </div>
            )}
          </div>
          {revisions.length > 0 && pagination.hasMultiplePages ? (
            <Pagination
              page={pagination.page}
              totalPages={pagination.totalPages}
              onPageChange={pagination.handlePageChange}
              pageSize={pagination.pageSize}
              onPageSizeChange={pagination.handlePageSizeChange}
              pageSizeOptions={[20, 50, 100]}
              showPageSizeSelector
            />
          ) : null}
        </div>
      </div>
      {revisionId && (
        <FormModal
          presentation="task"
          open
          loading={Boolean(rollingBackId)}
          title="版本预览"
          maxWidth="max-w-4xl"
          onClose={close}
          cancelText="返回历史版本"
        >
          {revisionError ? (
            <LoadErrorState error={revisionError} onRetry={() => setRetry((n) => n + 1)} />
          ) : selectedRevision ? (
            <article>
              <header>
                <h1 className="mobile-page-title">{selectedRevision.title}</h1>
                <p>
                  {formatDate(selectedRevision.createdAt, 'yyyy-MM-dd HH:mm:ss')} ·{' '}
                  {selectedRevision.editorName}
                </p>
              </header>
              <WikiMarkdown content={selectedRevision.content} />
              {canRollback && (
                <Button
                  variant="secondary"
                  disabled={!!rollingBackId}
                  onClick={() => void handleRollback(selectedRevision)}
                >
                  回滚到此版本
                </Button>
              )}
            </article>
          ) : (
            <p role="status">正在读取版本…</p>
          )}
        </FormModal>
      )}
    </>
  )
}

export default WikiHistory
