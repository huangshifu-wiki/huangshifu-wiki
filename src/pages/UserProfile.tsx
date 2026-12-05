import { useNavigationMode } from '@/src/hooks/useNavigationMode'
import { MoreBackLink, SmartBackLink } from '@/src/components/SmartBackLink'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import {
  Bookmark,
  FileText,
  History,
  Image as ImageIcon,
  Settings,
  UserRound,
} from '@/src/components/icons'
import { clsx } from 'clsx'
import { format } from 'date-fns'

import {
  Button,
  DirectoryLink,
  LinkButton,
  LoadErrorState,
  Skeleton,
  Spinner,
} from '@/src/components/ui'
import MarkdownRenderer from '../components/MarkdownRenderer'
import Pagination from '../components/Pagination'
import { useToast } from '../components/Toast'
import { useAuth } from '../context/AuthContext'
import { useRoutedPagination } from '../hooks/useRoutedPagination'
import { useRouteActive } from '../lib/routeActivity'
import { apiGet, apiPatch } from '../lib/apiClient'
import { formatMusicCredits } from '../lib/musicCredits'
import { PROFILE_SIGNATURE_MAX_LENGTH } from '../lib/contentLimits'
import { formatDateOnly } from '../lib/dateUtils'
import { summarizeSeoText } from '../lib/seo'
import { DEFAULT_AVATAR, handleAvatarError } from '../lib/defaultAvatar'
import {
  shouldWaitForGalleryThumbnail,
  THUMBNAIL_POLL_DEDUP_OPTIONS,
  THUMBNAIL_POLL_INTERVAL_MS,
  THUMBNAIL_POLL_MAX_ATTEMPTS,
} from '../lib/galleryThumbnails'
import type { FavoriteItem, GalleryItem, HistoryItem, PostItem } from '../types/entities'

type PublicUser = {
  publicId: string
  displayName: string
  photoURL: string | null
  signature: string
  bio: string
  createdAt: string
  updatedAt: string
  isSelf: boolean
  canViewFavorites: boolean
  canViewHistory: boolean
  publicFavorites: boolean
  publicHistory: boolean
}

type UserProfileTab = 'profile' | 'posts' | 'galleries' | 'favorites' | 'history'
type CaretDocument = Document & {
  caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  caretRangeFromPoint?: (x: number, y: number) => Range | null
}

const TAB_SET = new Set<UserProfileTab>(['profile', 'posts', 'galleries', 'favorites', 'history'])

const TAB_PANEL_CLASS = 'pt-4'
const SIGNATURE_PLACEHOLDER = '这位粉丝很神秘，还没有写下任何签名...'
const SIGNATURE_TEXT_CLASS =
  'relative mt-2 block w-full max-w-[68ch] whitespace-pre-wrap break-words rounded-sm border-0 bg-transparent p-0 text-left font-[inherit] text-sm leading-7 text-text-muted'
const SIGNATURE_HOVER_FRAME_CLASS =
  'before:pointer-events-none before:absolute before:-inset-1 before:rounded-sm before:border before:border-dashed before:border-border before:opacity-0 before:transition-opacity before:duration-200 hover:before:opacity-100 focus-visible:before:opacity-100'
const SIGNATURE_VISIBLE_FRAME_CLASS =
  'before:pointer-events-none before:absolute before:-inset-1 before:rounded-sm before:border before:border-dashed before:border-border before:opacity-100'

function resolveTab(tab?: string): UserProfileTab {
  if (!tab || tab === 'profile') {
    return 'profile'
  }

  return TAB_SET.has(tab as UserProfileTab) ? (tab as UserProfileTab) : 'profile'
}

function EmptyState({ message }: { message: string }) {
  return <div className="py-10 text-center text-sm italic text-text-muted">{message}</div>
}

function formatTime(value: string) {
  return format(new Date(value), 'MM-dd HH:mm')
}

function getFavoriteLink(item: FavoriteItem | HistoryItem) {
  if (item.targetType === 'wiki') return `/wiki/${item.target?.slug || item.targetId}`
  if (item.targetType === 'post') return `/forum/${item.target?.slug || item.targetId}`
  return item.target?.slug ? `/music/${item.target.slug}` : '/music'
}

function getFavoriteTitle(item: FavoriteItem | HistoryItem) {
  return item.target?.title || item.targetId
}

function getFavoriteMeta(item: FavoriteItem | HistoryItem) {
  if (item.targetType === 'wiki') return item.target?.category || '百科'
  if (item.targetType === 'post') return item.target?.section || '帖子'
  const artistsText = formatMusicCredits(item.target?.artists, '')
  return artistsText
    ? `${artistsText}${item.target?.album ? ` · ${item.target.album}` : ''}`
    : '音乐'
}

function ProfileActivityList({
  items,
  emptyMessage,
  verb,
}: {
  items: Array<FavoriteItem | HistoryItem>
  emptyMessage: string
  verb: string
}) {
  return (
    <section className={TAB_PANEL_CLASS}>
      {items.length ? (
        <ul>
          {items.map((item) => (
            <li key={item.id} className="border-b border-border last:border-b-0">
              <Link to={getFavoriteLink(item)} className="group block py-3">
                <p className="truncate text-sm font-medium text-text-primary group-hover:text-brand-gold">
                  {getFavoriteTitle(item)}
                </p>
                <p className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-text-muted">
                  <span className="min-w-0 truncate">{getFavoriteMeta(item)}</span>
                  <span className="flex-shrink-0 whitespace-nowrap">
                    · {verb} {formatTime(item.createdAt)}
                  </span>
                </p>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState message={emptyMessage} />
      )}
    </section>
  )
}

export default function UserProfile() {
  const active = useRouteActive()
  const { user: authUser, refreshAuth } = useAuth()
  const toast = useToast()
  const mobile = useNavigationMode() === 'mobile'
  const { userId, tab } = useParams<{ userId?: string; tab?: string }>()
  const activeTab = resolveTab(tab)
  const [profile, setProfile] = useState<PublicUser | null>(null)
  const [posts, setPosts] = useState<PostItem[]>([])
  const [galleries, setGalleries] = useState<GalleryItem[]>([])
  const [favorites, setFavorites] = useState<FavoriteItem[]>([])
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [contentTotalState, setContentTotal] = useState<{ scope: string; total: number }>()
  const contentScope = JSON.stringify([userId, activeTab])
  const contentTotal =
    contentTotalState?.scope === contentScope ? contentTotalState.total : undefined
  const pagination = useRoutedPagination({
    totalCount: contentTotal,
    defaultPageSize: 50,
    pageSizeOptions: [20, 50, 100],
    pageParam: 'page',
    pageSizeParam: 'pageSize',
    showPageSizeSelector: true,
    enabled: activeTab !== 'profile',
  })
  const [profileLoading, setProfileLoading] = useState(true)
  const [contentLoading, setContentLoading] = useState(false)
  const [contentError, setContentError] = useState<unknown | null>(null)
  const [contentRetry, setContentRetry] = useState(0)
  const [profileRetry, setProfileRetry] = useState(0)
  const [error, setError] = useState('')
  const [signatureDraft, setSignatureDraft] = useState('')
  const [signatureEditing, setSignatureEditing] = useState(false)
  const [signatureError, setSignatureError] = useState('')
  const [signatureSaving, setSignatureSaving] = useState(false)
  const signatureInputRef = useRef<HTMLDivElement | null>(null)
  const cancelSignature = useRef(false)
  const signatureComposingRef = useRef(false)
  const signatureClickPointRef = useRef<{ x: number; y: number } | null>(null)
  const profileLoaded = Boolean(profile)
  const canViewFavorites = Boolean(profile?.canViewFavorites)
  const canViewHistory = Boolean(profile?.canViewHistory)
  const hasPendingGalleryThumbnails = galleries.some(shouldWaitForGalleryThumbnail)
  const activeContentHasItems =
    activeTab === 'posts'
      ? posts.length > 0
      : activeTab === 'galleries'
        ? galleries.length > 0
        : activeTab === 'favorites'
          ? favorites.length > 0
          : activeTab === 'history'
            ? history.length > 0
            : false

  useEffect(() => {
    if (!userId) return
    const controller = new AbortController()
    const run = async () => {
      setProfileLoading(true)
      setError('')
      setProfile(null)
      setHistory([])
      try {
        const data = await apiGet<{ user: PublicUser }>(
          `/api/users/${userId}/profile`,
          undefined,
          { staleTime: 0, swr: false },
          controller.signal
        )
        if (!controller.signal.aborted) {
          setProfile(data.user)
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          console.error('Fetch public profile error:', err)
          setError('用户不存在或暂不可见')
        }
      } finally {
        if (!controller.signal.aborted) {
          setProfileLoading(false)
        }
      }
    }
    void run()
    return () => {
      controller.abort()
    }
  }, [profileRetry, userId, authUser?.uid])

  useEffect(() => {
    if (!signatureEditing) {
      setSignatureDraft(profile?.signature || '')
    }
  }, [profile?.signature, signatureEditing])

  const setSignatureCaretToEnd = (input: HTMLDivElement) => {
    const range = document.createRange()
    range.selectNodeContents(input)
    range.collapse(false)
    const selection = window.getSelection()
    if (selection) {
      selection.removeAllRanges()
      selection.addRange(range)
    }
  }

  const setSignatureCaretFromPoint = (input: HTMLDivElement, point: { x: number; y: number }) => {
    input.focus()
    const caretDocument = document as CaretDocument

    const range = (() => {
      if (caretDocument.caretPositionFromPoint) {
        const position = caretDocument.caretPositionFromPoint(point.x, point.y)
        if (!position) return null

        const nextRange = document.createRange()
        nextRange.setStart(position.offsetNode, position.offset)
        nextRange.collapse(true)
        return nextRange
      }

      if (caretDocument.caretRangeFromPoint) {
        return caretDocument.caretRangeFromPoint(point.x, point.y)
      }

      return null
    })()

    if (!range || !input.contains(range.startContainer)) {
      setSignatureCaretToEnd(input)
      return
    }

    const selection = window.getSelection()
    if (!selection) return
    selection.removeAllRanges()
    selection.addRange(range)
  }

  useEffect(() => {
    if (!signatureEditing) return

    const input = signatureInputRef.current
    if (!input) return

    const clickPoint = signatureClickPointRef.current
    input.textContent = signatureDraft
    input.focus()

    if (clickPoint) {
      setSignatureCaretFromPoint(input, clickPoint)
      signatureClickPointRef.current = null
    } else {
      setSignatureCaretToEnd(input)
    }
    // 只在进入编辑时同步 DOM 文本，避免输入过程中重置光标位置。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signatureEditing])

  const handleSignatureInput = () => {
    const input = signatureInputRef.current
    if (!input) return

    const nextValue = input.innerText.replace(/\n+$/g, '').slice(0, PROFILE_SIGNATURE_MAX_LENGTH)
    if (nextValue !== input.innerText) {
      input.textContent = nextValue
      setSignatureCaretToEnd(input)
    }
    setSignatureError('')
    setSignatureDraft(nextValue)
  }
  const closeSignatureEditor = () => {
    cancelSignature.current = false
    setSignatureEditing(false)
    setSignatureError('')
  }

  const saveSignature = async () => {
    if (signatureSaving || !profile) return

    const nextSignature = signatureDraft.trim()
    const currentSignature = profile.signature || ''
    if (nextSignature.length > PROFILE_SIGNATURE_MAX_LENGTH) {
      setSignatureError(`签名不能超过${PROFILE_SIGNATURE_MAX_LENGTH}个字符`)
      return
    }
    if (nextSignature === currentSignature) {
      closeSignatureEditor()
      return
    }

    setSignatureSaving(true)
    try {
      await apiPatch('/api/users/me', { signature: nextSignature })
      setProfile((current) => (current ? { ...current, signature: nextSignature } : current))
      closeSignatureEditor()
      await refreshAuth()
      toast.show('签名已保存')
    } catch (err) {
      console.error('Error updating signature:', err)
      setSignatureError(err instanceof Error ? err.message : '签名保存失败')
    } finally {
      setSignatureSaving(false)
    }
  }

  useEffect(() => {
    if (!userId || !profileLoaded) return
    if (activeTab === 'profile') {
      setContentLoading(false)
      setContentError(null)
      return
    }

    let cancelled = false
    const controller = activeTab === 'history' ? new AbortController() : undefined
    const run = async () => {
      setContentLoading(true)
      setContentError(null)
      try {
        if (activeTab === 'posts') {
          const data = await apiGet<{ posts: PostItem[]; total: number }>(
            `/api/users/${userId}/posts`,
            {
              page: pagination.page,
              limit: pagination.pageSize,
              visibility: 'public',
            }
          )
          if (!cancelled) {
            setPosts(data.posts || [])
            setContentTotal({ scope: contentScope, total: data.total || 0 })
          }
          return
        }

        if (activeTab === 'galleries') {
          const data = await apiGet<{ galleries: GalleryItem[]; total: number }>(
            `/api/users/${userId}/galleries`,
            {
              page: pagination.page,
              limit: pagination.pageSize,
              visibility: 'public',
            }
          )
          if (!cancelled) {
            setGalleries(data.galleries || [])
            setContentTotal({ scope: contentScope, total: data.total || 0 })
          }
          return
        }

        if (activeTab === 'favorites' && canViewFavorites) {
          const data = await apiGet<{ favorites: FavoriteItem[]; total: number }>(
            `/api/users/${userId}/favorites`,
            {
              page: pagination.page,
              limit: pagination.pageSize,
            }
          )
          if (!cancelled) {
            setFavorites(data.favorites || [])
            setContentTotal({ scope: contentScope, total: data.total || 0 })
          }
          return
        }

        if (activeTab === 'history' && canViewHistory) {
          const data = await apiGet<{ history: HistoryItem[]; total: number }>(
            `/api/users/${userId}/history`,
            {
              page: pagination.page,
              limit: pagination.pageSize,
            },
            { staleTime: 0, swr: false },
            controller?.signal
          )
          if (!cancelled) {
            setHistory(data.history || [])
            setContentTotal({ scope: contentScope, total: data.total || 0 })
          }
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Fetch public profile content error:', err)
          setContentError(err)
        }
      } finally {
        if (!cancelled) setContentLoading(false)
      }
    }
    void run()
    return () => {
      cancelled = true
      controller?.abort()
    }
  }, [
    activeTab,
    canViewFavorites,
    canViewHistory,
    contentScope,
    contentRetry,
    pagination.page,
    pagination.pageSize,
    profileLoaded,
    userId,
    authUser?.uid,
  ])

  useEffect(() => {
    if (!active || !userId || activeTab !== 'galleries' || !hasPendingGalleryThumbnails) {
      return
    }

    const abortController = new AbortController()
    let attempts = 0
    let stopped = false
    let timeoutId: number | undefined

    const poll = async () => {
      attempts += 1
      try {
        const data = await apiGet<{ galleries: GalleryItem[]; total: number }>(
          `/api/users/${userId}/galleries`,
          {
            page: pagination.page,
            limit: pagination.pageSize,
            visibility: 'public',
          },
          THUMBNAIL_POLL_DEDUP_OPTIONS,
          abortController.signal
        )
        if (!stopped) {
          setGalleries(data.galleries || [])
          setContentTotal({ scope: contentScope, total: data.total || 0 })
        }
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          console.error('Poll public user gallery thumbnails error:', err)
        }
      }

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
  }, [
    active,
    activeTab,
    contentScope,
    hasPendingGalleryThumbnails,
    pagination.page,
    pagination.pageSize,
    userId,
  ])

  const visibleTabs = useMemo(() => {
    const tabs: Array<{ id: UserProfileTab; label: string; icon: React.ReactNode; path: string }> =
      [
        {
          id: 'profile',
          label: '个人简介',
          icon: <UserRound size={14} />,
          path: `/users/${userId}`,
        },
        {
          id: 'posts',
          label: '帖子',
          icon: <FileText size={14} />,
          path: `/users/${userId}/posts`,
        },
        {
          id: 'galleries',
          label: '图集',
          icon: <ImageIcon size={14} />,
          path: `/users/${userId}/galleries`,
        },
      ]
    if (profile?.canViewFavorites) {
      tabs.push({
        id: 'favorites',
        label: '收藏',
        icon: <Bookmark size={14} />,
        path: `/users/${userId}/favorites`,
      })
    }
    if (profile?.canViewHistory) {
      tabs.push({
        id: 'history',
        label: '浏览历史',
        icon: <History size={14} />,
        path: `/users/${userId}/history`,
      })
    }
    return tabs
  }, [profile?.canViewFavorites, profile?.canViewHistory, userId])

  if (!userId) {
    return <Navigate to="/" replace />
  }

  if (profileLoading && !profile) {
    return (
      <div className="mobile-page-shell flex min-h-[60vh] items-center justify-center">
        <Spinner label="资料加载中" />
      </div>
    )
  }

  if (!profile) {
    return (
      <div className="mobile-page-shell px-6 pt-6">
        <div className="mx-auto max-w-[900px]">
          <MoreBackLink />
        </div>
        <LoadErrorState
          className="min-h-[60vh] pt-16"
          title={error || '用户不存在或暂不可见'}
          onRetry={() => setProfileRetry((current) => current + 1)}
        />
      </div>
    )
  }

  const isSelf = Boolean(authUser && authUser.publicId === profile.publicId)
  const avatarSrc = profile.photoURL || DEFAULT_AVATAR
  const bio = profile.bio?.trim()
  const displaySignature = profile.signature?.trim()

  return (
    <div className="mobile-page-shell">
      <div
        className={clsx(
          'mobile-page-container max-w-[900px]',
          activeTab === 'profile' && 'mobile-page-container--grouped'
        )}
      >
        {mobile && activeTab === 'profile' && (
          <div className="mobile-inset">
            <MoreBackLink />
          </div>
        )}
        {(!mobile || activeTab === 'profile') && (
          <section className="mobile-inset pb-4">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex min-w-0 flex-1 items-start gap-4">
                <img
                  src={avatarSrc}
                  alt=""
                  className="h-20 w-20 shrink-0 rounded-full border border-border object-cover sm:h-24 sm:w-24"
                  referrerPolicy="no-referrer"
                  onError={handleAvatarError}
                />
                <div className="min-w-0">
                  <h1 className="break-words font-[var(--book-title-font)] text-3xl font-normal tracking-[0.08em] text-text-primary sm:text-4xl">
                    {profile.displayName}
                  </h1>
                  {isSelf && signatureEditing ? (
                    <>
                      <div
                        ref={signatureInputRef}
                        contentEditable
                        suppressContentEditableWarning
                        aria-label="编辑签名"
                        role="textbox"
                        aria-invalid={!!signatureError}
                        aria-describedby={signatureError ? 'profile-signature-error' : undefined}
                        className={clsx(
                          SIGNATURE_TEXT_CLASS,
                          SIGNATURE_VISIBLE_FRAME_CLASS,
                          'min-h-[1.75rem] cursor-text outline-none'
                        )}
                        data-placeholder={SIGNATURE_PLACEHOLDER}
                        onInput={handleSignatureInput}
                        onBlur={() => {
                          if (cancelSignature.current) {
                            cancelSignature.current = false
                            return
                          }
                          if (!mobile) void saveSignature()
                        }}
                        onCompositionStart={() => {
                          signatureComposingRef.current = true
                        }}
                        onCompositionEnd={() => {
                          signatureComposingRef.current = false
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            cancelSignature.current = true
                            event.currentTarget.blur()
                            closeSignatureEditor()
                            return
                          }
                          if (event.key !== 'Enter' || signatureComposingRef.current) {
                            return
                          }
                          event.preventDefault()
                          if (mobile) void saveSignature()
                          else event.currentTarget.blur()
                        }}
                      />
                      {signatureError && (
                        <p id="profile-signature-error" role="alert" className="theme-text-error">
                          {signatureError}
                        </p>
                      )}
                      {(mobile || signatureError) && (
                        <div className="flex gap-2">
                          <Button loading={signatureSaving} onClick={() => void saveSignature()}>
                            保存签名
                          </Button>
                          <Button
                            variant="secondary"
                            disabled={signatureSaving}
                            onClick={closeSignatureEditor}
                          >
                            取消
                          </Button>
                        </div>
                      )}
                    </>
                  ) : isSelf ? (
                    <button
                      type="button"
                      className={clsx(
                        SIGNATURE_TEXT_CLASS,
                        SIGNATURE_HOVER_FRAME_CLASS,
                        'cursor-text outline-none'
                      )}
                      onClick={(event) => {
                        if (!signatureSaving) {
                          signatureClickPointRef.current = {
                            x: event.clientX,
                            y: event.clientY,
                          }
                          setSignatureEditing(true)
                        }
                      }}
                    >
                      {displaySignature || SIGNATURE_PLACEHOLDER}
                    </button>
                  ) : (
                    <p className={SIGNATURE_TEXT_CLASS}>
                      {displaySignature || SIGNATURE_PLACEHOLDER}
                    </p>
                  )}
                </div>
              </div>

              {isSelf ? (
                <LinkButton
                  variant="secondary"
                  className="shrink-0 self-start"
                  to="/settings/profile"
                  data-pressable
                >
                  <Settings size={14} /> {mobile ? '编辑资料' : '设置'}
                </LinkButton>
              ) : null}
            </div>
          </section>
        )}

        {!mobile && (
          <nav className="mt-4 flex flex-wrap items-center gap-1 border-b border-border">
            {visibleTabs.map((item) => (
              <Link
                key={item.id}
                to={item.path}
                className={clsx(
                  'relative inline-flex shrink-0 items-center gap-1.5 px-3 py-2.5 text-sm transition-colors',
                  activeTab === item.id
                    ? 'text-brand-gold'
                    : 'text-text-secondary hover:text-brand-gold'
                )}
              >
                {item.icon}
                {item.label}
                {activeTab === item.id && (
                  <span className="absolute bottom-[-1px] left-3 right-3 h-px bg-[var(--color-theme-accent)]" />
                )}
              </Link>
            ))}
          </nav>
        )}
        {mobile && activeTab !== 'profile' && (
          <header className="mb-4">
            <SmartBackLink
              fallbackTo={`/users/${userId}`}
              fallbackLabel="返回个人资料"
              className="mobile-page-back-link"
            />
            <h1 className="mobile-page-title">
              {visibleTabs.find((item) => item.id === activeTab)?.label}
            </h1>
          </header>
        )}
        <div aria-busy={contentLoading}>
          {contentError && (
            <LoadErrorState
              error={contentError}
              onRetry={() => setContentRetry((current) => current + 1)}
            />
          )}
          {contentLoading && activeContentHasItems && (
            <div className="mb-3 flex justify-end">
              <Spinner size="sm" label="内容刷新中" />
            </div>
          )}
          {contentLoading && !activeContentHasItems ? (
            <div className="space-y-3 py-8" role="status" aria-label="加载中">
              {[1, 2, 3, 4].map((item) => (
                <Skeleton key={item} className="h-12 w-full" />
              ))}
            </div>
          ) : contentError && !activeContentHasItems ? null : activeTab === 'profile' ? (
            <section className={TAB_PANEL_CLASS}>
              {bio ? (
                <div className="prose max-w-none mobile-inset text-base leading-relaxed text-text-secondary">
                  <MarkdownRenderer content={bio} />
                </div>
              ) : (
                <p className="mobile-inset max-w-[72ch] text-sm leading-8 text-text-secondary">
                  这位粉丝很神秘，还没有写下任何简介...
                </p>
              )}
              {mobile && (
                <nav aria-label="资料目录" className="mobile-group">
                  {visibleTabs
                    .filter((item) => item.id !== 'profile')
                    .map((item) => (
                      <DirectoryLink key={item.id} to={item.path} icon={item.icon}>
                        {item.label}
                      </DirectoryLink>
                    ))}
                </nav>
              )}
            </section>
          ) : activeTab === 'posts' ? (
            <section className={TAB_PANEL_CLASS}>
              {posts.length ? (
                <ul>
                  {posts.map((post) => (
                    <li key={post.id} className="border-b border-border last:border-b-0">
                      <Link to={`/forum/${post.slug || post.id}`} className="group block py-3">
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-text-primary group-hover:text-brand-gold">
                              {post.title}
                            </p>
                            <p className="mt-1 text-xs text-text-muted">
                              {post.section} · 评论 {post.commentsCount || 0} · 喜欢{' '}
                              {post.likesCount || 0}
                            </p>
                          </div>
                          <p className="shrink-0 whitespace-nowrap text-xs text-text-muted">
                            {formatTime(post.createdAt)}
                          </p>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState message="暂无公开帖子" />
              )}
            </section>
          ) : activeTab === 'galleries' ? (
            <section className={TAB_PANEL_CLASS}>
              {galleries.length ? (
                <ul>
                  {galleries.map((gallery) => (
                    <li key={gallery.id} className="border-b border-border last:border-b-0">
                      <Link
                        to={`/gallery/${gallery.slug || gallery.id}`}
                        className="group flex gap-3 py-3"
                      >
                        <div className="h-16 w-16 shrink-0 overflow-hidden rounded bg-surface-alt">
                          {gallery.images?.[0]?.thumbnailUrl ? (
                            <img
                              src={gallery.images[0].thumbnailUrl}
                              alt=""
                              className="h-full w-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          ) : null}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-text-primary group-hover:text-brand-gold">
                            {gallery.title}
                          </p>
                          <p className="mt-1 line-clamp-1 text-xs text-text-muted">
                            {summarizeSeoText(gallery.description, '暂无描述')}
                          </p>
                          <p className="mt-1 text-xs text-text-muted">
                            {gallery.images?.length || 0} 张 ·{' '}
                            {gallery.eventDate
                              ? formatDateOnly(gallery.eventDate, 'MM-dd')
                              : formatTime(gallery.createdAt)}
                          </p>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState message="暂无公开图集" />
              )}
            </section>
          ) : activeTab === 'favorites' && profile.canViewFavorites ? (
            <ProfileActivityList items={favorites} emptyMessage="暂无可见收藏" verb="收藏于" />
          ) : activeTab === 'history' && profile.canViewHistory ? (
            <ProfileActivityList items={history} emptyMessage="暂无可见浏览历史" verb="浏览于" />
          ) : (
            <Navigate to={`/users/${userId}`} replace />
          )}
        </div>
        {activeTab !== 'profile' && activeContentHasItems && pagination.hasMultiplePages ? (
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
  )
}
