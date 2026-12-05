import { Link, useParams, useLocation, useNavigate, Navigate } from 'react-router-dom'
import { useFormFeedback } from '@/src/hooks/useFormFeedback'
import { useEditorOrigin, markEditorOrigin } from '@/src/hooks/useEditorOrigin'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft } from '@/src/components/icons'
import { useAuth } from '../../context/AuthContext'
import { clsx } from 'clsx'
import { useToast } from '../../components/Toast'
import { useDialog } from '../../components/Dialog'
import { FormModal } from '../../components/Modal/FormModal'
import { apiGet, apiPost, invalidateApiCacheByPrefix } from '../../lib/apiClient'
import { getErrorMessage } from '../../lib/errorHandler'
import { splitTagsInput } from '../../lib/contentUtils'
import { CONTENT_LIMITS } from '../../lib/contentLimits'
import { validateMaxLength, validateRequiredText, validateTags } from '../../lib/clientValidation'
import { formatDate } from '../../lib/dateUtils'
import type { WikiItem, WikiBranchItem, WikiRevisionItem, WikiPullRequestItem } from './types'
import type { WikiRevisionWritePayload } from '../../types/api'
import { getBranchStatusText } from './types'
import { useWikiCategories } from '../../hooks/useWikiCategories'
import {
  LinkButton,
  Button,
  Input,
  Field,
  LoadErrorState,
  Select,
  Skeleton,
  Spinner,
  TagInput,
  Textarea,
} from '@/src/components/ui'
import { SmartBackLink } from '../../components/SmartBackLink'
import { useTagSuggestions } from '../../hooks/useTagSuggestions'
import { backFromEditor, useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard'
import { hasFormChanges } from '../../utils/formDirty'

interface BranchFormSnapshot {
  title: string
  category: string
  eventDate: string
  tags: string
  content: string
  prTitle: string
  prDescription: string
}

const WikiBranchWorkspace = () => {
  const { slug } = useParams()
  const { user, isAdmin, isBanned } = useAuth()
  const { categories, canEditCategory } = useWikiCategories()
  const tagSuggestions = useTagSuggestions('wiki')

  const [page, setPage] = useState<WikiItem | null>(null)
  const [branch, setBranch] = useState<WikiBranchItem | null>(null)
  const [branchDetailReady, setBranchDetailReady] = useState(false)
  const [revisions, setRevisions] = useState<WikiRevisionItem[]>([])
  const [openPr, setOpenPr] = useState<WikiPullRequestItem | null>(null)

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<unknown | null>(null)
  const [creatingBranch, setCreatingBranch] = useState(false)
  const [savingRevision, setSavingRevision] = useState(false)
  const [creatingPr, setCreatingPr] = useState(false)
  const [resolvingConflict, setResolvingConflict] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const base = `/wiki/${slug}/branches`
  const editorOpen = location.pathname === `${base}/edit`
  const openFromHere = useEditorOrigin(() => void fetchWorkspace())
  const enter = () => openFromHere(`${base}/edit`)
  const changed = () => {
    if (location.state?.editorBackground?.pathname === base)
      markEditorOrigin(location.state.editorBackground.key)
  }
  const feedback = useFormFeedback()
  const leave = () =>
    location.state?.editorBackground?.pathname === base
      ? backFromEditor(navigate)
      : navigate(base, { replace: true })
  const { show } = useToast()
  const dialog = useDialog()

  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('')
  const [eventDate, setEventDate] = useState('')
  const [tags, setTags] = useState('')
  const [content, setContent] = useState('')
  const [prTitle, setPrTitle] = useState('')
  const [prDescription, setPrDescription] = useState('')

  // 基线在回填完成后建立，避免加载期误判为已修改
  const [baseline, setBaseline] = useState<BranchFormSnapshot | null>(null)
  const isDirty = useMemo(
    () =>
      baseline !== null &&
      hasFormChanges(
        { title, category, eventDate, tags, content, prTitle, prDescription },
        baseline
      ),
    [baseline, title, category, eventDate, tags, content, prTitle, prDescription]
  )
  useUnsavedChangesGuard(editorOpen && isDirty)

  const fieldsFromRevision = (
    revision: WikiRevisionItem | null,
    fallbackPage: WikiItem | null
  ): Pick<BranchFormSnapshot, 'title' | 'category' | 'eventDate' | 'tags' | 'content'> => {
    if (revision) {
      return {
        title: revision.title || '',
        category: revision.category || fallbackPage?.category || '',
        eventDate: revision.eventDate || '',
        tags: (revision.tags || []).join(', '),
        content: revision.content || '',
      }
    }
    if (fallbackPage) {
      return {
        title: fallbackPage.title || '',
        category: fallbackPage.category || '',
        eventDate: fallbackPage.eventDate || '',
        tags: (fallbackPage.tags || []).join(', '),
        content: fallbackPage.content || '',
      }
    }
    return { title: '', category: '', eventDate: '', tags: '', content: '' }
  }

  const hydrateWorkspace = (
    fields: Pick<BranchFormSnapshot, 'title' | 'category' | 'eventDate' | 'tags' | 'content'>,
    pr: { prTitle: string; prDescription: string }
  ) => {
    setTitle(fields.title)
    setCategory(fields.category)
    setEventDate(fields.eventDate)
    setTags(fields.tags)
    setContent(fields.content)
    setPrTitle(pr.prTitle)
    setPrDescription(pr.prDescription)
    setBaseline({ ...fields, ...pr })
    feedback.clear()
  }

  // 概要和编辑任务共享近期数据；手动刷新与写入会失效这些缓存。
  const fetchWorkspace = async (): Promise<WikiBranchItem | null> => {
    if (!slug || !user) return null
    setBranchDetailReady(false)
    setLoading(true)
    setLoadError(null)
    try {
      const cache = { swr: false }
      const pageData = await apiGet<{ page: WikiItem }>(`/api/wiki/${slug}`, undefined, cache)
      const currentPage = pageData.page
      setPage(currentPage)

      const branchList = await apiGet<{ branches: WikiBranchItem[] }>(
        `/api/wiki/${slug}/branches`,
        undefined,
        cache
      )
      const mine = (branchList.branches || []).find((item) => item.editorUid === user.uid) || null
      setBranch(mine)

      if (!mine) {
        setBranchDetailReady(true)
        setOpenPr(null)
        setRevisions([])
        hydrateWorkspace(fieldsFromRevision(null, currentPage), {
          prTitle: currentPage.title || '',
          prDescription: '',
        })
        return null
      }
      const [branchDetail, revisionsData, prsOpen] = await Promise.all([
        apiGet<{
          branch: WikiBranchItem
          latestRevision: WikiRevisionItem | null
        }>(`/api/wiki/branches/${mine.id}`, undefined, cache),
        apiGet<{ revisions: WikiRevisionItem[] }>(
          `/api/wiki/branches/${mine.id}/revisions`,
          undefined,
          cache
        ),
        apiGet<{ pullRequests: WikiPullRequestItem[] }>(
          '/api/wiki/pull-requests/list',
          { status: 'open', branchId: mine.id },
          cache
        ),
      ])

      setBranch(branchDetail.branch)
      setRevisions(revisionsData.revisions || [])

      const currentOpenPr =
        (prsOpen.pullRequests || []).find((item) => item.branchId === mine.id) || null
      setOpenPr(currentOpenPr)
      hydrateWorkspace(fieldsFromRevision(branchDetail.latestRevision, currentPage), {
        prTitle: currentOpenPr?.title || currentPage.title || '',
        prDescription: currentOpenPr?.description || '',
      })
      setBranchDetailReady(true)
      return branchDetail.branch
    } catch (error) {
      console.error('Fetch wiki branch workspace error:', error)
      setLoadError(error)
      return null
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchWorkspace()
  }, [slug, user?.uid])

  // 放弃修改离开编辑层后还原草稿，避免再次打开或浏览器前进时复现脏状态
  const wasEditorOpenRef = useRef(editorOpen)
  useEffect(() => {
    const wasOpen = wasEditorOpenRef.current
    wasEditorOpenRef.current = editorOpen
    if (wasOpen && !editorOpen && baseline) {
      hydrateWorkspace(baseline, baseline)
    }
  }, [editorOpen])
  const closeEditor = () => {
    if (!savingRevision && !creatingPr && !resolvingConflict) leave()
  }

  const openEditor = () => {
    if (!branch || !branchDetailReady || !baseline || loading) return
    enter()
  }

  const handleRefresh = async () => {
    if (editorOpen && isDirty) {
      const discard = await dialog.confirm({
        title: '重新读取分支？',
        message: '当前修改尚未保存，刷新后将替换为服务器版本。',
        confirmText: '刷新',
        variant: 'warning',
      })
      if (!discard) return
    }
    invalidateApiCacheByPrefix(`/api/wiki/${slug}`)
    if (branch) invalidateApiCacheByPrefix(`/api/wiki/branches/${branch.id}`)
    invalidateApiCacheByPrefix('/api/wiki/pull-requests/list')
    await fetchWorkspace()
  }

  const handleCreateBranch = async () => {
    if (!slug || !user || isBanned || creatingBranch) return
    try {
      setCreatingBranch(true)
      await apiPost<{ branch: WikiBranchItem }>(`/api/wiki/${slug}/branches`)
      invalidateApiCacheByPrefix(`/api/wiki/${slug}`)
      const refreshedBranch = await fetchWorkspace()
      if (refreshedBranch) enter()
    } catch (error) {
      console.error('Create branch error:', error)
      show(getErrorMessage(error, '创建分支失败，请稍后重试'), { variant: 'error' })
    } finally {
      setCreatingBranch(false)
    }
  }

  const handleSaveRevision = async () => {
    if (!branch || savingRevision || isBanned) return
    feedback.clear()
    const validationError =
      validateRequiredText(title, 'title', '标题') ||
      validateRequiredText(category, 'category', '分类') ||
      validateRequiredText(content, 'content', '内容') ||
      validateMaxLength(title, 'title', '标题', CONTENT_LIMITS.wiki.title) ||
      validateMaxLength(category, 'category', '分类', CONTENT_LIMITS.wiki.category) ||
      validateMaxLength(content, 'content', '内容', CONTENT_LIMITS.wiki.content) ||
      validateTags(
        splitTagsInput(tags),
        'tags',
        '标签',
        CONTENT_LIMITS.wiki.tags,
        CONTENT_LIMITS.wiki.tag
      )
    if (validationError) {
      feedback.report(validationError)
      return
    }
    if (!canEditCategory(category, isAdmin)) {
      feedback.report({ field: 'category', message: '该分类仅管理员可编辑' })
      return
    }

    try {
      setSavingRevision(true)
      const revisionPayload: WikiRevisionWritePayload = {
        title: title.trim(),
        content: content.trim(),
        category: category.trim(),
        eventDate: eventDate.trim() || null,
        tags: splitTagsInput(tags),
      }
      await apiPost(`/api/wiki/branches/${branch.id}/revisions`, revisionPayload)
      invalidateApiCacheByPrefix(`/api/wiki/${slug}`)
      changed()
      invalidateApiCacheByPrefix(`/api/wiki/branches/${branch.id}`)
      await fetchWorkspace()
    } catch (error) {
      console.error('Save branch revision error:', error)
      feedback.failure(error, '保存分支失败，请稍后重试')
    } finally {
      setSavingRevision(false)
    }
  }

  const handleCreatePr = async () => {
    if (!branch || creatingPr || openPr || isBanned) return
    feedback.clear()
    const prValidationError =
      validateRequiredText(prTitle, 'prTitle', 'PR 标题') ||
      validateMaxLength(prTitle, 'prTitle', 'PR 标题', CONTENT_LIMITS.wiki.prTitle) ||
      validateMaxLength(
        prDescription,
        'prDescription',
        'PR 描述',
        CONTENT_LIMITS.wiki.prDescription
      )
    if (prValidationError) {
      feedback.report(prValidationError)
      return
    }
    try {
      setCreatingPr(true)
      await apiPost(`/api/wiki/branches/${branch.id}/pull-request`, {
        title: prTitle.trim(),
        description: prDescription.trim() || null,
      })
      invalidateApiCacheByPrefix(`/api/wiki/${slug}`)
      invalidateApiCacheByPrefix('/api/wiki/pull-requests')
      changed()
      invalidateApiCacheByPrefix(`/api/wiki/branches/${branch.id}`)
      await fetchWorkspace()
    } catch (error) {
      console.error('Create wiki PR error:', error)
      feedback.failure(error, '提交 PR 失败，请稍后重试')
    } finally {
      setCreatingPr(false)
    }
  }

  const handleResolveConflict = async () => {
    if (!branch || branch.status !== 'conflict' || resolvingConflict || isBanned) return
    feedback.clear()
    const validationError =
      validateRequiredText(title, 'title', '标题') ||
      validateRequiredText(category, 'category', '分类') ||
      validateRequiredText(content, 'content', '内容') ||
      validateMaxLength(title, 'title', '标题', CONTENT_LIMITS.wiki.title) ||
      validateMaxLength(category, 'category', '分类', CONTENT_LIMITS.wiki.category) ||
      validateMaxLength(content, 'content', '内容', CONTENT_LIMITS.wiki.content) ||
      validateTags(
        splitTagsInput(tags),
        'tags',
        '标签',
        CONTENT_LIMITS.wiki.tags,
        CONTENT_LIMITS.wiki.tag
      )
    if (validationError) {
      feedback.report(validationError)
      return
    }
    if (!canEditCategory(category, isAdmin)) {
      feedback.report({ field: 'category', message: '该分类仅管理员可编辑' })
      return
    }
    try {
      setResolvingConflict(true)
      const resolvePayload: Omit<WikiRevisionWritePayload, 'isAutoSave'> = {
        title: title.trim(),
        content: content.trim(),
        category: category.trim(),
        eventDate: eventDate.trim() || null,
        tags: splitTagsInput(tags),
      }
      await apiPost(`/api/wiki/branches/${branch.id}/resolve-conflict`, resolvePayload)
      invalidateApiCacheByPrefix(`/api/wiki/${slug}`)
      invalidateApiCacheByPrefix('/api/wiki/pull-requests')
      changed()
      invalidateApiCacheByPrefix(`/api/wiki/branches/${branch.id}`)
      await fetchWorkspace()
    } catch (error) {
      console.error('Resolve wiki conflict error:', error)
      feedback.failure(error, '解决冲突失败，请稍后重试')
    } finally {
      setResolvingConflict(false)
    }
  }

  if (editorOpen && !loading && !loadError && page && !branch && branchDetailReady)
    return <Navigate replace to={base} />
  if (!user) {
    return (
      <div className="mobile-page-shell">
        <div className="mobile-page-container max-w-4xl text-center">
          <p className="text-text-muted italic">请先登录后再使用协作分支。</p>
        </div>
      </div>
    )
  }

  if (editorOpen && !baseline)
    return (
      <FormModal presentation="task" open title="编辑百科分支" onClose={leave}>
        {loadError ? (
          <LoadErrorState error={loadError} onRetry={() => void fetchWorkspace()} />
        ) : (
          <Spinner label="正在读取分支" />
        )}
      </FormModal>
    )
  if (loading && !page) {
    return (
      <div className="mobile-page-shell antique-page" role="status" aria-label="加载中">
        <div className="mobile-page-container space-y-5">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
    )
  }

  if (!page) {
    return (
      <div className="mobile-page-shell antique-page">
        <div className="mobile-page-container">
          {loadError ? (
            <LoadErrorState error={loadError} onRetry={() => void fetchWorkspace()} />
          ) : (
            <p className="text-center italic text-[var(--color-text-antique-muted)]">
              页面不存在或不可访问
            </p>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="mobile-page-shell" aria-busy={loading}>
      <div className="mobile-page-container space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SmartBackLink
            fallbackTo={`/wiki/${slug}`}
            fallbackLabel="返回百科页面"
            icon={<ArrowLeft size={18} />}
            className="inline-flex items-center gap-2 text-sm text-text-muted hover:text-brand-gold transition-colors"
          />
          <div className="flex gap-2">
            <LinkButton variant="secondary" to={`/wiki/${slug}/prs`} data-pressable>
              查看 PR 列表
            </LinkButton>
            {isAdmin && (
              <Button variant="secondary" type="button" onClick={() => void handleRefresh()}>
                刷新
              </Button>
            )}
          </div>
        </div>
        {loadError && <LoadErrorState error={loadError} onRetry={() => void handleRefresh()} />}
        {loading && (
          <div className="flex justify-end">
            <Spinner size="sm" label="工作区刷新中" />
          </div>
        )}

        <div className="bg-surface rounded border border-border p-6 sm:p-8">
          <h1 className="text-[1.5rem] font-bold text-text-primary tracking-[0.12em] mb-2">
            协作分支：{page.title}
          </h1>
          <p className="text-text-muted text-sm">
            在这里编辑你的分支版本，提交 PR 后由管理员审核合并。
          </p>

          {branch ? (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <span
                className={clsx(
                  'px-3 py-1 rounded text-[10px] font-bold uppercase tracking-wider',
                  branch.status === 'pending_review'
                    ? 'theme-status-warning'
                    : branch.status === 'conflict'
                      ? 'theme-status-error'
                      : branch.status === 'merged'
                        ? 'theme-status-success'
                        : 'bg-surface-alt text-text-secondary'
                )}
              >
                {getBranchStatusText(branch.status)}
              </span>
              <span className="text-xs text-text-muted">分支人：{branch.editorName}</span>
              <span className="text-xs text-text-muted">
                最近更新：{formatDate(branch.updatedAt, 'yyyy-MM-dd HH:mm')}
              </span>
              <Button
                variant="secondary"
                className="ml-auto"
                type="button"
                onClick={openEditor}
                disabled={loading || !branchDetailReady}
              >
                编辑分支
              </Button>
            </div>
          ) : (
            <div className="mt-5">
              <Button
                variant="primary"
                type="button"
                onClick={handleCreateBranch}
                disabled={creatingBranch || isBanned || loading}
              >
                {creatingBranch ? '创建中...' : '创建我的分支'}
              </Button>
            </div>
          )}
          {openPr && (
            <div className="mt-4 p-4 rounded border border-brand-gold/20 bg-brand-gold/10">
              <p className="text-sm text-text-primary mb-2">当前已有一个进行中的 PR。</p>
              <Link
                to={`/wiki/${slug}/prs/${openPr.id}`}
                className="text-sm font-bold text-brand-gold hover:underline"
              >
                查看 PR：{openPr.title}
              </Link>
            </div>
          )}
        </div>

        {branch && (
          <section
            aria-label="分支修订历史"
            className="bg-surface rounded border border-border p-6 sm:p-8"
          >
            <h2 className="text-xl font-serif font-bold text-text-primary mb-4">分支修订历史</h2>
            {revisions.length ? (
              <div className="space-y-3">
                {revisions.map((revision, index) => (
                  <div
                    key={revision.id}
                    className="p-4 rounded bg-surface-alt/40 border border-border"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <p className="min-w-0 text-sm font-bold text-text-primary line-clamp-1">
                        {revision.title}
                      </p>
                      <span className="flex-shrink-0 text-[11px] text-text-muted">
                        #{revisions.length - index}
                      </span>
                    </div>
                    <p className="text-xs text-text-muted mt-1">
                      {revision.editorName} ·{' '}
                      {formatDate(revision.createdAt, 'yyyy-MM-dd HH:mm:ss')}
                    </p>
                    <p className="text-xs text-text-muted mt-2 line-clamp-2">
                      {(revision.content || '').slice(0, 160) || '无内容摘要'}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-text-muted italic">暂无修订历史</p>
            )}
          </section>
        )}

        {branch && (
          <FormModal
            presentation="task"
            open={editorOpen}
            onClose={closeEditor}
            formRef={feedback.formRef}
            noValidate
            onDraftChange={feedback.change}
            onSubmit={(event) => {
              event.preventDefault()
              void handleSaveRevision()
            }}
            submitText="保存分支版本"
            submitDisabled={isBanned || loading}
            title="编辑百科分支"
            maxWidth="max-w-6xl"
            loading={savingRevision || creatingPr || resolvingConflict}
          >
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field
                  label="标题"
                  controlId="wiki-branch-title"
                  error={feedback.fieldError('title')}
                  required
                >
                  <Input
                    name="title"
                    type="text"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    className="mt-1"
                    required
                  />
                </Field>
                <Field
                  label="分类"
                  controlId="wiki-branch-category"
                  error={feedback.fieldError('category')}
                  required
                >
                  <Select
                    name="category"
                    value={category}
                    onChange={(event) => setCategory(event.target.value)}
                    className="mt-1"
                    required
                  >
                    {categories.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field
                  label="事件日期"
                  controlId="wiki-branch-event-date"
                  error={feedback.fieldError('eventDate')}
                >
                  <Input
                    name="eventDate"
                    type="date"
                    value={eventDate}
                    onChange={(event) => setEventDate(event.target.value)}
                    className="mt-1"
                  />
                </Field>
                <Field
                  label="标签"
                  controlId="wiki-branch-tags"
                  error={feedback.fieldError('tags')}
                >
                  <TagInput
                    name="tags"
                    value={splitTagsInput(tags)}
                    onChange={(nextTags) => {
                      feedback.correct('tags')
                      setTags(nextTags.join(', '))
                    }}
                    suggestions={tagSuggestions}
                    placeholder="输入标签后按回车添加"
                    className="theme-input mt-1"
                  />
                </Field>
              </div>

              <Field
                label="内容"
                controlId="wiki-branch-content"
                error={feedback.fieldError('content')}
                required
              >
                <Textarea
                  name="content"
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                  rows={18}
                  className="mt-1 font-mono"
                  required
                />
              </Field>

              <div className="flex flex-wrap justify-end gap-3">
                {isAdmin && (
                  <Button
                    variant="secondary"
                    disabled={loading}
                    onClick={() => void handleRefresh()}
                  >
                    刷新分支
                  </Button>
                )}
                {branch.status === 'conflict' && (
                  <Button
                    variant="danger"
                    onClick={() => void handleResolveConflict()}
                    disabled={resolvingConflict || isBanned}
                  >
                    {resolvingConflict ? '处理中...' : '解决冲突并重开 PR'}
                  </Button>
                )}
              </div>
            </div>

            <div className="space-y-4 border-t border-border pt-5">
              <h2 className="text-base font-semibold text-text-primary tracking-[0.12em] flex items-center gap-2">
                提交 Pull Request
              </h2>

              {openPr ? (
                <div className="p-4 rounded border border-brand-gold/20 bg-brand-gold/10">
                  <p className="text-sm text-text-primary">
                    当前已有一个进行中的 PR，请从工作区概要查看进度。
                  </p>
                </div>
              ) : (
                <>
                  <Field
                    label="PR 标题"
                    controlId="wiki-branch-pr-title"
                    error={feedback.fieldError('prTitle')}
                    required
                  >
                    <Input
                      name="prTitle"
                      type="text"
                      value={prTitle}
                      onChange={(event) => setPrTitle(event.target.value)}
                      className="mt-1"
                      required
                    />
                  </Field>
                  <Field
                    label="说明（可选）"
                    controlId="wiki-branch-pr-description"
                    error={feedback.fieldError('prDescription')}
                  >
                    <Textarea
                      name="prDescription"
                      value={prDescription}
                      onChange={(event) => setPrDescription(event.target.value)}
                      rows={4}
                      className="mt-1"
                    />
                  </Field>
                  <div className="flex justify-end">
                    <Button onClick={() => void handleCreatePr()} disabled={creatingPr || isBanned}>
                      {creatingPr ? '提交中...' : '创建 PR'}
                    </Button>
                  </div>
                </>
              )}
            </div>
            {feedback.message && (
              <p role="alert" className="theme-text-error">
                {feedback.message}
              </p>
            )}
            {loadError && <LoadErrorState error={loadError} onRetry={() => void handleRefresh()} />}
          </FormModal>
        )}
      </div>
    </div>
  )
}

export default WikiBranchWorkspace
