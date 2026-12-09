import { useFormFeedback } from '@/src/hooks/useFormFeedback'
import { useNavigationMode } from '@/src/hooks/useNavigationMode'
import { MoreBackLink, SmartBackLink } from '@/src/components/SmartBackLink'
import { useMobileLayer } from '@/src/hooks/useMobileLayer'
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  Camera,
  ChevronDown,
  ChevronUp,
  Eye,
  FileText,
  Image as ImageIcon,
  KeyRound,
  Mail,
  MailCheck,
  MessageSquare,
  Save,
  Settings as SettingsIcon,
  Shield,
  SlidersHorizontal,
  Ticket,
  UserRound,
} from '@/src/components/icons'
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom'
import { clsx } from 'clsx'
import { format } from 'date-fns'

import { AvatarCropModal } from '../components/AvatarCropModal'
import Pagination from '../components/Pagination'
import { CharacterCount } from '../components/CharacterCount'
import { TurnstileWidget } from '../components/TurnstileWidget'
import MarkdownEditor from '../components/MarkdownEditor'
import { ThemeToggle } from '../components/ThemeToggle'
import { useToast } from '../components/Toast'
import { useDialog } from '../components/Dialog'
import { useRoutedPagination } from '../hooks/useRoutedPagination'
import { useTurnstileChallenge } from '../hooks/useTurnstileChallenge'
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard'
import { useRouteActive } from '../lib/routeActivity'
import { hasFormChanges } from '../utils/formDirty'
import { useAuth } from '../context/AuthContext'
import { useUserPreferences } from '../context/UserPreferencesContext'
import {
  PROFILE_DISPLAY_NAME_MAX_LENGTH,
  PROFILE_SIGNATURE_MAX_LENGTH,
  WIKI_MAX_CONTENT_SIZE,
} from '../lib/contentLimits'
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, apiRequest } from '../lib/apiClient'
import { resendEmailVerification } from '../lib/auth'
import { copyToClipboard } from '../lib/copyLink'
import { getErrorMessage } from '../lib/errorHandler'
import { formatDateOnly } from '../lib/dateUtils'
import { DEFAULT_AVATAR, handleAvatarError } from '../lib/defaultAvatar'
import {
  shouldWaitForGalleryThumbnail,
  THUMBNAIL_POLL_DEDUP_OPTIONS,
  THUMBNAIL_POLL_INTERVAL_MS,
  THUMBNAIL_POLL_MAX_ATTEMPTS,
} from '../lib/galleryThumbnails'
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../lib/passwordRules'
import {
  validateEmail,
  validateMaxLength,
  validatePassword,
  validateRequiredText,
} from '../lib/clientValidation'
import { getStatusClassName, getStatusText } from '../lib/contentUtils'
import type { CommentItem, GalleryItem, PostItem, TicketListingSummary } from '../types/entities'
import type { ContentStatus } from '../types/common'
import type {
  CreatePersonalApiKeyRequest,
  CreatePersonalApiKeyResponse,
  EmailVerificationPublicConfig,
  PersonalApiKey,
  PersonalApiKeyListResponse,
  TicketListingMineResponse,
} from '../types/api'
import type { ListLoadMode } from '../types/userPreferences'
import {
  Button,
  DirectoryLink,
  Field,
  IconButton,
  Input,
  LoadErrorState,
  SegmentedControl,
  Select,
  SettingRow,
  SettingsSection,
  Skeleton,
  Spinner,
  Switch,
  Textarea,
} from '@/src/components/ui'

type PublicProfileForm = {
  displayName: string
  signature: string
  bio: string
  photoURL: string
  photoAssetId: string | null
}

type EmailForm = {
  newEmail: string
  currentPassword: string
}

type PasswordForm = {
  currentPassword: string
  newPassword: string
  confirmPassword: string
}

const EMPTY_EMAIL_FORM: EmailForm = { newEmail: '', currentPassword: '' }
const EMPTY_PASSWORD_FORM: PasswordForm = {
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
}

type PersonalApiKeyExpiry = NonNullable<CreatePersonalApiKeyRequest['expiry']>
type PersonalApiKeyListState = { ownerUid: string; keys: PersonalApiKey[] }
type RevealedPersonalApiKey = {
  ownerUid: string
  token: string
}

const PERSONAL_API_KEY_EXPIRY_OPTIONS: Array<{
  value: PersonalApiKeyExpiry
  label: string
}> = [
  { value: '30d', label: '30 天' },
  { value: '90d', label: '90 天（默认）' },
  { value: '365d', label: '365 天' },
  { value: 'never', label: '永久' },
]

type SettingsSection = 'profile' | 'content' | 'privacy' | 'account' | 'api-keys' | 'appearance'
type ContentTab = 'posts' | 'wiki' | 'galleries' | 'comments' | 'tickets'

type UserCommentItem = CommentItem & {
  targetType?: 'post' | 'gallery'
  target?: { id: string; slug?: string; title: string; status?: string; published?: boolean } | null
  gallery?: { id: string; slug?: string; title: string; published: boolean } | null
  deletionReason?: string | null
}

type UserWikiItem = {
  id: string
  slug: string
  title: string
  category: string
  status?: ContentStatus
  reviewNote?: string | null
  updatedAt: string
  editedAt?: string
}

const WECHAT_PLACEHOLDER_EMAIL_SUFFIX = '@wechat.local'

function isWechatPlaceholderEmail(email?: string | null) {
  return Boolean(email?.trim().toLowerCase().endsWith(WECHAT_PLACEHOLDER_EMAIL_SUFFIX))
}

const SETTINGS_NAV = {
  profile: { label: '公开资料', icon: UserRound },
  content: { label: '内容管理', icon: FileText },
  privacy: { label: '隐私设置', icon: Eye },
  appearance: { label: '外观', icon: SlidersHorizontal },
  account: { label: '账户', icon: Shield },
  'api-keys': { label: 'API 密钥', icon: KeyRound },
}
const MOBILE_SETTINGS_GROUPS = [
  { label: '个人与内容', sections: ['profile', 'content'] },
  { label: '偏好', sections: ['privacy', 'appearance'] },
  { label: '账户与安全', sections: ['account', 'api-keys'] },
] as const
const DESKTOP_SETTINGS_SECTIONS = [
  'profile',
  'privacy',
  'account',
  'api-keys',
  'appearance',
] as const

const LIST_LOAD_MODE_OPTIONS: Array<{ value: ListLoadMode; label: string }> = [
  { value: 'pagination', label: '分页模式' },
  { value: 'incremental', label: '分段加载' },
]

const CONTENT_TAB_SET = new Set<ContentTab>(['posts', 'wiki', 'galleries', 'comments', 'tickets'])
const CONTENT_ITEM_LINK_CLASS =
  'group mobile-inset block transition-colors hover:bg-surface-alt/70 md:-mx-3 md:max-w-[calc(100%+1.5rem)] md:px-3'
const CONTENT_META_ROW_CLASS =
  'flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1 text-xs text-text-muted'
const CONTENT_STATUS_BADGE_CLASS = 'max-w-full break-words rounded border px-1.5 py-0.5 text-[10px]'

function SettingsNavLink({ section, isActive }: { section: SettingsSection; isActive: boolean }) {
  const { icon: Icon, label } = SETTINGS_NAV[section]

  return (
    <Link
      to={`/settings/${section}`}
      className={[
        'inline-flex items-center gap-2 border-l-2 px-3 py-2 text-sm transition-colors',
        'whitespace-nowrap lg:w-full lg:justify-start',
        isActive
          ? 'border-[var(--color-theme-accent)] bg-surface-alt font-medium text-text-primary'
          : 'border-transparent text-text-secondary hover:border-border hover:bg-surface-alt/60 hover:text-text-primary',
      ].join(' ')}
      aria-current={isActive ? 'page' : undefined}
    >
      <Icon size={16} />
      <span>{label}</span>
    </Link>
  )
}

function resolveSettingsSection(section?: string): SettingsSection | null {
  if (!section) {
    return 'profile'
  }

  return Object.hasOwn(SETTINGS_NAV, section) ? (section as SettingsSection) : null
}

function resolveContentTab(tab: string | null): ContentTab {
  return CONTENT_TAB_SET.has(tab as ContentTab) ? (tab as ContentTab) : 'posts'
}

function EmptyState({ message }: { message: string }) {
  return <div className="py-8 text-center text-sm italic text-text-muted">{message}</div>
}

function PrivacySwitch({
  id,
  label,
  checked,
  onCheckedChange,
}: {
  id: string
  label: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <SettingRow
      label={label}
      labelFor={id}
      control={<Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />}
      className="mobile-inset border-t-0 border-b pb-5 pt-0 last:border-b-0 max-md:py-3"
    />
  )
}

const Settings = () => {
  const profileFeedback = useFormFeedback()
  const emailFeedback = useFormFeedback()
  const passwordFeedback = useFormFeedback()
  const keyFeedback = useFormFeedback()

  const mobile = useNavigationMode() === 'mobile'
  const pageHeadingId = useId()
  const active = useRouteActive()
  const { user, profile, refreshAuth, isBanned } = useAuth()
  const { preferences, updatePreferences } = useUserPreferences()
  const { section } = useParams<{ section?: string }>()
  const [searchParams] = useSearchParams()
  const { show } = useToast()
  const dialog = useDialog()
  const activeSection = resolveSettingsSection(section)
  const activeContentTab = resolveContentTab(searchParams.get('tab'))
  const isAdmin = profile?.role === 'admin' || profile?.role === 'super_admin'
  const userPublicId = user?.publicId
  const personalApiKeyScope = activeSection === 'api-keys' && user ? user.uid : null
  const [profileForm, setProfileForm] = useState<PublicProfileForm>({
    displayName: '',
    signature: '',
    bio: '',
    photoURL: '',
    photoAssetId: null,
  })
  const [emailForm, setEmailForm] = useState(EMPTY_EMAIL_FORM)
  const [passwordForm, setPasswordForm] = useState(EMPTY_PASSWORD_FORM)
  const [isEmailEditorOpen, setIsEmailEditorOpen] = useState(false)
  const [isPasswordEditorOpen, setIsPasswordEditorOpen] = useState(false)
  const { open: avatarModalOpen, setOpen: setAvatarModalOpen } = useMobileLayer('avatar')
  const [savingProfile, setSavingProfile] = useState(false)
  const [savingEmail, setSavingEmail] = useState(false)
  const [sendingEmailVerification, setSendingEmailVerification] = useState(false)
  const [emailVerificationConfig, setEmailVerificationConfig] =
    useState<EmailVerificationPublicConfig>({ enabled: false })
  const turnstile = useTurnstileChallenge()
  const [savingPassword, setSavingPassword] = useState(false)
  const [personalApiKeys, setPersonalApiKeys] = useState<PersonalApiKeyListState | null>(null)
  const [personalApiKeysLoading, setPersonalApiKeysLoading] = useState(false)
  const [personalApiKeysError, setPersonalApiKeysError] = useState<unknown | null>(null)
  const [personalApiKeysRetry, setPersonalApiKeysRetry] = useState(0)
  const [personalApiKeyName, setPersonalApiKeyName] = useState('')
  const [personalApiKeyExpiry, setPersonalApiKeyExpiry] = useState<PersonalApiKeyExpiry>('90d')
  const [creatingPersonalApiKey, setCreatingPersonalApiKey] = useState(false)
  const [revealedPersonalApiKey, setRevealedPersonalApiKey] =
    useState<RevealedPersonalApiKey | null>(null)
  const [revokingPersonalApiKeyId, setRevokingPersonalApiKeyId] = useState<string | null>(null)
  const [contentLoading, setContentLoading] = useState(
    () => activeSection === 'content' && Boolean(userPublicId)
  )
  const [contentError, setContentError] = useState<unknown | null>(null)
  const [contentTotalState, setContentTotal] = useState<{ scope: string; total: number }>()
  const contentScope = JSON.stringify([userPublicId, activeSection, activeContentTab])
  const contentTotal =
    contentTotalState?.scope === contentScope ? contentTotalState.total : undefined
  const pagination = useRoutedPagination({
    totalCount: contentTotal,
    defaultPageSize: 50,
    pageSizeOptions: [20, 50, 100],
    pageParam: 'contentPage',
    pageSizeParam: 'contentPageSize',
    showPageSizeSelector: true,
    enabled: activeSection === 'content',
  })
  const [contentRetry, setContentRetry] = useState(0)
  const personalApiKeyRequestIdRef = useRef(0)
  const personalApiKeyCreateControllerRef = useRef<AbortController | null>(null)
  const personalApiKeyRevokeControllerRef = useRef<AbortController | null>(null)
  const personalApiKeyScopeIdRef = useRef(0)
  const [myPosts, setMyPosts] = useState<PostItem[]>([])
  const [myWikiPages, setMyWikiPages] = useState<UserWikiItem[]>([])
  const [myGalleries, setMyGalleries] = useState<GalleryItem[]>([])
  const [myTicketListings, setMyTicketListings] = useState<TicketListingSummary[]>([])
  const [myComments, setMyComments] = useState<UserCommentItem[]>([])

  // 基线在资料回填落定后建立，避免加载期误判为已修改；邮箱/密码面板以空表单为基线
  const [profileBaseline, setProfileBaseline] = useState<PublicProfileForm | null>(null)
  const isDirty =
    (profileBaseline !== null && hasFormChanges(profileForm, profileBaseline)) ||
    hasFormChanges(emailForm, EMPTY_EMAIL_FORM) ||
    hasFormChanges(passwordForm, EMPTY_PASSWORD_FORM)
  const guard = useUnsavedChangesGuard(isDirty)
  const hasPendingGalleryThumbnails = myGalleries.some(shouldWaitForGalleryThumbnail)
  const activeContentHasItems =
    activeContentTab === 'posts'
      ? myPosts.length > 0
      : activeContentTab === 'wiki'
        ? myWikiPages.length > 0
        : activeContentTab === 'galleries'
          ? myGalleries.length > 0
          : activeContentTab === 'tickets'
            ? myTicketListings.length > 0
            : myComments.length > 0

  useEffect(() => {
    if (!user) return

    const nextProfileForm = {
      displayName: profile?.displayName || user.displayName || '',
      signature: profile?.signature || '',
      bio: profile?.bio || '',
      photoURL: profile?.photoURL || user.photoURL || '',
      photoAssetId: user.photoAssetId || profile?.photoAssetId || null,
    }
    setProfileForm(nextProfileForm)
    setProfileBaseline(nextProfileForm)
  }, [
    profile?.bio,
    profile?.displayName,
    profile?.photoURL,
    profile?.photoAssetId,
    profile?.signature,
    user?.displayName,
    user?.email,
    user?.photoAssetId,
    user?.photoURL,
    user?.uid,
  ])

  useEffect(() => {
    if (!user || activeSection !== 'account') return

    let cancelled = false
    apiGet<EmailVerificationPublicConfig>('/api/config/email-verification')
      .then((config) => {
        if (!cancelled) setEmailVerificationConfig(config)
      })
      .catch((error) => {
        console.error('Error loading email verification config:', error)
      })

    return () => {
      cancelled = true
    }
  }, [activeSection, user?.uid])

  useEffect(() => {
    personalApiKeyScopeIdRef.current += 1
    setRevealedPersonalApiKey(null)
    setPersonalApiKeyName('')
    setCreatingPersonalApiKey(false)
    setRevokingPersonalApiKeyId(null)

    return () => {
      personalApiKeyCreateControllerRef.current?.abort()
      personalApiKeyRevokeControllerRef.current?.abort()
      personalApiKeyCreateControllerRef.current = null
      personalApiKeyRevokeControllerRef.current = null
      personalApiKeyScopeIdRef.current += 1
    }
  }, [personalApiKeyScope])

  useEffect(() => {
    const ownerUid = user?.uid
    const requestId = ++personalApiKeyRequestIdRef.current
    let cancelled = false

    if (!ownerUid || activeSection !== 'api-keys') {
      setPersonalApiKeys(null)
      setPersonalApiKeysLoading(false)
      setPersonalApiKeysError(null)
      return () => {
        cancelled = true
        personalApiKeyRequestIdRef.current += 1
      }
    }

    const controller = new AbortController()
    const isCurrentRequest = () => !cancelled && requestId === personalApiKeyRequestIdRef.current

    setPersonalApiKeys((current) => (current?.ownerUid === ownerUid ? current : null))
    setPersonalApiKeysLoading(true)
    setPersonalApiKeysError(null)

    void apiRequest<PersonalApiKeyListResponse>('/api/users/me/api-keys', {
      method: 'GET',
      dedup: false,
      signal: controller.signal,
    })
      .then((response) => {
        if (isCurrentRequest()) {
          setPersonalApiKeys((current) => {
            const currentKeys = current?.ownerUid === ownerUid ? current.keys : []
            const responseIds = new Set(response.keys.map((key) => key.id))
            return {
              ownerUid,
              keys: [...response.keys, ...currentKeys.filter((key) => !responseIds.has(key.id))],
            }
          })
        }
      })
      .catch((error) => {
        if (isCurrentRequest() && !controller.signal.aborted) {
          setPersonalApiKeysError(error)
        }
      })
      .finally(() => {
        if (isCurrentRequest()) setPersonalApiKeysLoading(false)
      })

    return () => {
      cancelled = true
      controller.abort()
      personalApiKeyRequestIdRef.current += 1
    }
  }, [activeSection, personalApiKeysRetry, user?.uid])

  useEffect(() => {
    if (!userPublicId || activeSection !== 'content') return

    let cancelled = false
    const run = async () => {
      setContentLoading(true)
      setContentError(null)
      try {
        const params = { page: pagination.page, limit: pagination.pageSize }
        if (activeContentTab === 'posts') {
          const data = await apiGet<{ posts: PostItem[]; total: number }>(
            `/api/users/${userPublicId}/posts`,
            params
          )
          if (!cancelled) {
            setMyPosts(data.posts || [])
            setContentTotal({ scope: contentScope, total: data.total || 0 })
          }
          return
        }

        if (activeContentTab === 'wiki') {
          const data = await apiGet<{ pages: UserWikiItem[]; total: number }>(
            `/api/users/${userPublicId}/wiki`,
            params
          )
          if (!cancelled) {
            setMyWikiPages(data.pages || [])
            setContentTotal({ scope: contentScope, total: data.total || 0 })
          }
          return
        }

        if (activeContentTab === 'galleries') {
          const data = await apiGet<{ galleries: GalleryItem[]; total: number }>(
            `/api/users/${userPublicId}/galleries`,
            params
          )
          if (!cancelled) {
            setMyGalleries(data.galleries || [])
            setContentTotal({ scope: contentScope, total: data.total || 0 })
          }
          return
        }

        if (activeContentTab === 'tickets') {
          const data = await apiRequest<TicketListingMineResponse>('/api/ticket-listings/mine', {
            method: 'GET',
            query: params,
            dedup: false,
          })
          if (!cancelled) {
            setMyTicketListings(data.listings || [])
            setContentTotal({ scope: contentScope, total: data.total || 0 })
          }
          return
        }

        const data = await apiGet<{ comments: UserCommentItem[]; total: number }>(
          `/api/users/${userPublicId}/comments`,
          params
        )
        if (!cancelled) {
          setMyComments(data.comments || [])
          setContentTotal({ scope: contentScope, total: data.total || 0 })
        }
      } catch (error) {
        console.error('Fetch content management data error:', error)
        if (!cancelled) {
          setContentError(error)
          show(getErrorMessage(error, '内容加载失败'), { variant: 'error' })
        }
      } finally {
        if (!cancelled) setContentLoading(false)
      }
    }

    void run()
    return () => {
      cancelled = true
    }
  }, [
    activeContentTab,
    activeSection,
    contentScope,
    contentRetry,
    pagination.page,
    pagination.pageSize,
    show,
    userPublicId,
  ])

  useEffect(() => {
    if (
      !active ||
      !userPublicId ||
      activeSection !== 'content' ||
      activeContentTab !== 'galleries' ||
      !hasPendingGalleryThumbnails
    ) {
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
          `/api/users/${userPublicId}/galleries`,
          {
            page: pagination.page,
            limit: pagination.pageSize,
          },
          THUMBNAIL_POLL_DEDUP_OPTIONS,
          abortController.signal
        )
        if (!stopped) {
          setMyGalleries(data.galleries || [])
          setContentTotal({ scope: contentScope, total: data.total || 0 })
        }
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          console.error('Poll my gallery thumbnails error:', error)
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
    activeContentTab,
    activeSection,
    contentScope,
    hasPendingGalleryThumbnails,
    pagination.page,
    pagination.pageSize,
    userPublicId,
  ])

  if (!activeSection) {
    return <Navigate to={mobile ? '/settings' : '/settings/profile'} replace />
  }

  if (mobile && !section)
    return (
      <div className="mobile-page-shell">
        <div className="mobile-page-container mobile-page-container--grouped">
          <header className="mobile-inset mobile-page-header settings-page-header">
            <MoreBackLink />
            <h1 className="mobile-page-title">设置</h1>
          </header>
          <div>
            <nav aria-label="设置分类" className="space-y-5">
              {MOBILE_SETTINGS_GROUPS.map(({ label, sections }) => (
                <div key={label}>
                  <h2 className="mobile-inset mb-2 text-sm font-medium text-text-muted">{label}</h2>
                  <div className="mobile-group">
                    {sections.map((id) => {
                      const { icon: Icon, label: title } = SETTINGS_NAV[id]
                      return (
                        <DirectoryLink key={id} to={`/settings/${id}`} icon={<Icon size={20} />}>
                          {title}
                        </DirectoryLink>
                      )
                    })}
                  </div>
                </div>
              ))}
            </nav>
          </div>
        </div>
      </div>
    )
  if (!section) {
    return <Navigate to="/settings/profile" replace />
  }

  if (!user) {
    return null
  }

  const hasDeliverableEmail = Boolean(user.email && !isWechatPlaceholderEmail(user.email))
  const canSendEmailVerification =
    emailVerificationConfig.enabled && !user.emailVerified && hasDeliverableEmail

  const handleAvatarSuccess = async (result: {
    assetId: string
    url: string
    reused?: boolean
  }) => {
    const previousAvatar = {
      photoURL: profileForm.photoURL,
      photoAssetId: profileForm.photoAssetId,
    }
    setProfileForm((current) => ({
      ...current,
      photoURL: result.url,
      photoAssetId: result.assetId,
    }))
    let profileSaved = false
    try {
      await apiPatch('/api/users/me', { photoURL: result.url, photoAssetId: result.assetId })
      profileSaved = true
      guard.markClean()
      await refreshAuth()
      show('头像更新成功')
    } catch (error) {
      if (!profileSaved) {
        setProfileForm((current) => ({ ...current, ...previousAvatar }))
        if (!result.reused) {
          await apiDelete(`/api/uploads/assets/${result.assetId}`).catch((cleanupError) =>
            console.error('Error releasing unsaved avatar asset:', cleanupError)
          )
        }
      }
      console.error('Error saving avatar:', error)
      show(getErrorMessage(error, '头像保存失败，请稍后重试'), { variant: 'error' })
    }
  }

  const handleProfileSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (savingProfile) return
    profileFeedback.clear()
    const profileError =
      validateMaxLength(
        profileForm.displayName,
        'displayName',
        '昵称',
        PROFILE_DISPLAY_NAME_MAX_LENGTH
      ) ||
      validateMaxLength(profileForm.signature, 'signature', '签名', PROFILE_SIGNATURE_MAX_LENGTH) ||
      validateMaxLength(profileForm.bio, 'bio', '个人简介', WIKI_MAX_CONTENT_SIZE)
    if (profileError) {
      profileFeedback.report(profileError)
      return
    }

    setSavingProfile(true)
    try {
      await apiPatch('/api/users/me', {
        displayName: profileForm.displayName.trim(),
        signature: profileForm.signature.trim(),
        bio: profileForm.bio.trim(),
        photoURL: profileForm.photoURL,
        photoAssetId: profileForm.photoAssetId,
      })
      guard.markClean()
      await refreshAuth()
      show('公开资料已保存')
    } catch (error) {
      console.error('Error updating profile:', error)
      profileFeedback.failure(error, '保存失败，请稍后重试')
    } finally {
      setSavingProfile(false)
    }
  }

  const openEmailEditor = () => {
    emailFeedback.clear()
    setEmailForm(EMPTY_EMAIL_FORM)
    setIsEmailEditorOpen(true)
  }

  const closeEmailEditor = () => {
    setIsEmailEditorOpen(false)
    setEmailForm((current) => ({
      ...current,
      currentPassword: '',
    }))
  }

  const handleEmailSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (savingEmail) return
    emailFeedback.clear()

    const emailError =
      validateRequiredText(emailForm.currentPassword, 'currentPassword', '当前密码') ||
      validateEmail(emailForm.newEmail, 'newEmail', '新邮箱')
    if (emailError) {
      emailFeedback.report(emailError)
      return
    }

    setSavingEmail(true)
    try {
      await apiPut('/api/users/email', {
        newEmail: emailForm.newEmail.trim(),
        currentPassword: emailForm.currentPassword,
      })
      guard.markClean()
      await refreshAuth()
      // 整体重置而非只清密码：残留 newEmail 会让 isDirty 在 markClean 后又被还原，
      // 守卫处于"脏但未安装"状态，后续站内离开将不再提示
      setEmailForm(EMPTY_EMAIL_FORM)
      setIsEmailEditorOpen(false)
      show('邮箱已更新，可按需发送验证邮件', { duration: 4000 })
    } catch (error) {
      console.error('Error updating email:', error)
      emailFeedback.failure(error, '邮箱更新失败，请稍后重试')
    } finally {
      setSavingEmail(false)
    }
  }

  const handleSendEmailVerification = async () => {
    if (!user?.email) return

    if (isWechatPlaceholderEmail(user.email)) {
      show('请先修改为真实邮箱后再发送验证邮件', { variant: 'error' })
      return
    }

    if (turnstile.blocked) {
      show('请先完成人机验证', { variant: 'error' })
      return
    }

    setSendingEmailVerification(true)
    try {
      await resendEmailVerification(user.email, turnstile.token ?? undefined)
      turnstile.reset()
      show('验证邮件已发送，请查收邮箱', { duration: 4000 })
    } catch (error) {
      console.error('Error sending verification email:', error)
      turnstile.reset()
      show(getErrorMessage(error, '验证邮件发送失败，请稍后重试'), { variant: 'error' })
    } finally {
      setSendingEmailVerification(false)
    }
  }

  const openPasswordEditor = () => {
    passwordFeedback.clear()
    setPasswordForm(EMPTY_PASSWORD_FORM)
    setIsPasswordEditorOpen(true)
  }

  const closePasswordEditor = () => {
    setIsPasswordEditorOpen(false)
    setPasswordForm(EMPTY_PASSWORD_FORM)
  }

  const handlePasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (savingPassword) return
    passwordFeedback.clear()

    const passwordError =
      validateRequiredText(passwordForm.currentPassword, 'currentPassword', '当前密码') ||
      validatePassword(passwordForm.newPassword, 'newPassword', '新密码')
    if (passwordError) {
      passwordFeedback.report(passwordError)
      return
    }

    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      passwordFeedback.report({ field: 'confirmPassword', message: '两次输入的新密码不一致' })
      return
    }
    setSavingPassword(true)
    try {
      await apiPut('/api/users/password', {
        currentPassword: passwordForm.currentPassword,
        newPassword: passwordForm.newPassword,
      })
      guard.markClean()
      await refreshAuth()
      closePasswordEditor()
      show('密码已更新')
    } catch (error) {
      console.error('Error updating password:', error)
      passwordFeedback.failure(error, '密码更新失败，请稍后重试')
    } finally {
      setSavingPassword(false)
    }
  }

  const renderContentPanel = () => {
    if (contentLoading && !activeContentHasItems) {
      return (
        <div className="mobile-inset space-y-3 py-8" role="status" aria-label="加载中">
          {[1, 2, 3, 4].map((item) => (
            <Skeleton key={item} className="h-12 w-full" />
          ))}
        </div>
      )
    }

    if (contentError && !activeContentHasItems) return null

    if (activeContentTab === 'posts') {
      return myPosts.length ? (
        <ul className="mobile-group">
          {myPosts.map((post) => (
            <li key={post.id} className="border-b border-border last:border-b-0">
              <Link
                to={`/forum/${post.slug || post.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className={clsx(CONTENT_ITEM_LINK_CLASS, 'py-3')}
              >
                <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                  <div className="min-w-0 flex-1">
                    <div className={CONTENT_META_ROW_CLASS}>
                      <span className="min-w-0 break-words text-text-muted">{post.section}</span>
                      {post.status && post.status !== 'published' ? (
                        <span
                          className={clsx(
                            CONTENT_STATUS_BADGE_CLASS,
                            getStatusClassName(post.status)
                          )}
                        >
                          {getStatusText(post.status)}
                          {post.status === 'rejected' && post.reviewNote
                            ? `（原因：${post.reviewNote}）`
                            : ''}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-2 truncate text-sm font-medium text-text-primary group-hover:text-brand-gold">
                      {post.title}
                    </p>
                  </div>
                  <p className="shrink-0 whitespace-nowrap text-xs text-text-muted">
                    {format(new Date(post.createdAt), 'MM-dd HH:mm')}
                  </p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState message="暂无帖子" />
      )
    }

    if (activeContentTab === 'wiki') {
      return myWikiPages.length ? (
        <ul className="mobile-group">
          {myWikiPages.map((page) => (
            <li key={page.slug} className="border-b border-border last:border-b-0">
              <Link
                to={`/wiki/${page.slug}`}
                target="_blank"
                rel="noopener noreferrer"
                className={clsx(CONTENT_ITEM_LINK_CLASS, 'py-3')}
              >
                <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                  <div className="min-w-0 flex-1">
                    <div className={CONTENT_META_ROW_CLASS}>
                      <span className="min-w-0 break-words text-text-muted">{page.category}</span>
                      {page.status && page.status !== 'published' ? (
                        <span
                          className={clsx(
                            CONTENT_STATUS_BADGE_CLASS,
                            getStatusClassName(page.status)
                          )}
                        >
                          {getStatusText(page.status)}
                          {page.status === 'rejected' && page.reviewNote
                            ? `（原因：${page.reviewNote}）`
                            : ''}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-2 truncate text-sm font-medium text-text-primary group-hover:text-brand-gold">
                      {page.title}
                    </p>
                  </div>
                  <p className="shrink-0 whitespace-nowrap text-xs text-text-muted">
                    {format(new Date(page.editedAt || page.updatedAt), 'MM-dd HH:mm')}
                  </p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState message="暂无编辑过的百科" />
      )
    }

    if (activeContentTab === 'galleries') {
      return myGalleries.length ? (
        <ul className="mobile-group">
          {myGalleries.map((gallery) => (
            <li key={gallery.id} className="border-b border-border last:border-b-0">
              <Link
                to={`/gallery/${gallery.slug || gallery.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className={clsx(CONTENT_ITEM_LINK_CLASS, 'flex gap-3 py-3')}
              >
                <div className="h-14 w-14 shrink-0 overflow-hidden rounded bg-surface-alt">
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
                  <div className={CONTENT_META_ROW_CLASS}>
                    <span className="min-w-0 text-text-muted">
                      {gallery.images?.length || 0} 张
                    </span>
                    {gallery.status && gallery.status !== 'published' ? (
                      <span
                        className={clsx(
                          CONTENT_STATUS_BADGE_CLASS,
                          getStatusClassName(gallery.status)
                        )}
                      >
                        {getStatusText(gallery.status)}
                        {gallery.status === 'rejected' && gallery.reviewNote
                          ? `（原因：${gallery.reviewNote}）`
                          : ''}
                      </span>
                    ) : !gallery.published ? (
                      <span className={clsx(CONTENT_STATUS_BADGE_CLASS, 'theme-status-warning')}>
                        未发布
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-2 truncate text-sm font-medium text-text-primary group-hover:text-brand-gold">
                    {gallery.title}
                  </p>
                  <p className="mt-1 text-xs text-text-muted">
                    {gallery.eventDate
                      ? formatDateOnly(gallery.eventDate, 'MM-dd')
                      : format(new Date(gallery.createdAt), 'MM-dd HH:mm')}
                  </p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState message="暂无图集" />
      )
    }

    if (activeContentTab === 'tickets') {
      return myTicketListings.length ? (
        <ul className="mobile-group">
          {myTicketListings.map((listing) => (
            <li key={listing.id} className="border-b border-border last:border-b-0">
              <Link
                to={`/tickets/${listing.slug}`}
                target="_blank"
                rel="noopener noreferrer"
                className={clsx(CONTENT_ITEM_LINK_CLASS, 'py-3')}
              >
                <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                  <div className="min-w-0 flex-1">
                    <div className={CONTENT_META_ROW_CLASS}>
                      <span className="min-w-0 break-words text-text-muted">
                        {listing.type === 'offer' ? '出票' : '收票'} · {listing.quantity}张 ·{' '}
                        {listing.ticketTier}
                      </span>
                      {listing.status ? (
                        <span
                          className={clsx(
                            CONTENT_STATUS_BADGE_CLASS,
                            getStatusClassName(listing.status)
                          )}
                        >
                          {getStatusText(listing.status)}
                          {listing.status === 'rejected' && listing.reviewNote
                            ? `（原因：${listing.reviewNote}）`
                            : ''}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-2 truncate text-sm font-medium text-text-primary group-hover:text-brand-gold">
                      {listing.eventName || listing.customEventName || '未命名活动'}
                    </p>
                  </div>
                  <p className="shrink-0 whitespace-nowrap text-xs text-text-muted">
                    {format(new Date(listing.updatedAt), 'MM-dd HH:mm')}
                  </p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState message="暂无盘票信息" />
      )
    }

    return myComments.length ? (
      <ul className="mobile-group">
        {myComments.map((comment) => {
          const target = comment.target || comment.post || comment.gallery || null
          const isGalleryComment = comment.targetType === 'gallery' || Boolean(comment.gallery)
          const isReply = Boolean(comment.parentId)
          const canOpenComment = Boolean(target && (!comment.isDeleted || isAdmin))
          const sourceHref = target
            ? isGalleryComment
              ? `/gallery/${target.slug || target.id}`
              : `/forum/${target.slug || target.id}`
            : '#'
          const commentHref = canOpenComment ? `${sourceHref}#comment-${comment.id}` : '#'
          return (
            <li
              key={comment.id}
              className={clsx(
                'mobile-inset relative border-b border-border last:border-b-0 transition-colors md:-mx-3 md:px-3',
                canOpenComment && 'group hover:bg-surface-alt/70'
              )}
            >
              {canOpenComment ? (
                <Link
                  to={commentHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`查看评论：${comment.content}`}
                  className="absolute inset-0 z-0"
                />
              ) : null}
              <div
                className={clsx(
                  'relative z-10 flex flex-col gap-2 py-3',
                  target && 'pointer-events-none'
                )}
              >
                <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                  <span>
                    {isReply
                      ? `回复了${comment.replyToAuthorName || '某人'}在`
                      : `评论了${isGalleryComment ? '图集' : '帖子'}`}
                  </span>
                  {target ? (
                    <>
                      <Link
                        to={sourceHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="pointer-events-auto min-w-0 break-words text-brand-gold hover:underline"
                      >
                        {target.title}
                      </Link>
                      {isReply ? <span>下的评论</span> : null}
                    </>
                  ) : (
                    <span
                      className={clsx(
                        CONTENT_STATUS_BADGE_CLASS,
                        'border-[color-mix(in_srgb,var(--color-warning)_46%,transparent)] text-[color-mix(in_srgb,var(--color-warning)_78%,var(--color-text-primary))]'
                      )}
                    >
                      原内容不可见
                    </span>
                  )}
                  {comment.isDeleted ? (
                    <span className={clsx(CONTENT_STATUS_BADGE_CLASS, 'theme-status-error')}>
                      评论已删除
                      {comment.deletionReason ? `（原因：${comment.deletionReason}）` : ''}
                    </span>
                  ) : null}
                </div>
                {canOpenComment ? (
                  <p className="max-w-[72ch] break-words text-sm leading-7 text-text-secondary group-hover:text-brand-gold">
                    {comment.content}
                  </p>
                ) : (
                  <p className="max-w-[72ch] break-words text-sm leading-7 text-text-secondary">
                    {comment.content}
                  </p>
                )}
                <p className="text-xs text-text-muted">
                  {format(new Date(comment.createdAt), 'MM-dd HH:mm')}
                </p>
              </div>
            </li>
          )
        })}
      </ul>
    ) : (
      <EmptyState message="暂无评论" />
    )
  }

  const visiblePersonalApiKeys = personalApiKeys?.ownerUid === user.uid ? personalApiKeys.keys : []
  const visibleRevealedPersonalApiKey =
    revealedPersonalApiKey?.ownerUid === user.uid &&
    activeSection === 'api-keys' &&
    revealedPersonalApiKey

  const handlePersonalApiKeyCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (creatingPersonalApiKey) return
    keyFeedback.clear()
    const name = personalApiKeyName.trim()
    if (!name || name.length > 100) {
      keyFeedback.report({ field: 'name', message: '密钥名称须为 1 到 100 个字符' })
      return
    }
    if (isBanned || visibleRevealedPersonalApiKey) return

    const ownerUid = user.uid
    const scopeId = personalApiKeyScopeIdRef.current
    const controller = new AbortController()
    personalApiKeyCreateControllerRef.current = controller
    setCreatingPersonalApiKey(true)

    try {
      const response = await apiPost<CreatePersonalApiKeyResponse>(
        '/api/users/me/api-keys',
        { name, expiry: personalApiKeyExpiry },
        controller.signal
      )
      if (
        scopeId !== personalApiKeyScopeIdRef.current ||
        activeSection !== 'api-keys' ||
        user.uid !== ownerUid
      ) {
        return
      }

      setPersonalApiKeys((current) => ({
        ownerUid,
        keys: [
          response.key,
          ...(current?.ownerUid === ownerUid
            ? current.keys.filter((key) => key.id !== response.key.id)
            : []),
        ],
      }))
      setRevealedPersonalApiKey({ ownerUid, token: response.token })
      setPersonalApiKeyName('')
      show('API 密钥已创建，请立即复制保存', { variant: 'info', duration: 5000 })
    } catch (error) {
      if (
        !controller.signal.aborted &&
        scopeId === personalApiKeyScopeIdRef.current &&
        user.uid === ownerUid
      ) {
        keyFeedback.failure(error, '创建 API 密钥失败')
      }
    } finally {
      if (personalApiKeyCreateControllerRef.current === controller) {
        personalApiKeyCreateControllerRef.current = null
      }
      if (scopeId === personalApiKeyScopeIdRef.current) {
        setCreatingPersonalApiKey(false)
      }
    }
  }

  const handlePersonalApiKeyRevoke = async (key: PersonalApiKey) => {
    const ownerUid = user.uid
    const scopeId = personalApiKeyScopeIdRef.current
    const confirmed = await dialog.confirm({
      title: '撤销 API 密钥？',
      message: `撤销“${key.name}”后，使用该密钥的请求将无法再通过认证。`,
      confirmText: '撤销密钥',
      variant: 'danger',
    })
    if (
      !confirmed ||
      scopeId !== personalApiKeyScopeIdRef.current ||
      activeSection !== 'api-keys' ||
      user.uid !== ownerUid
    ) {
      return
    }

    const controller = new AbortController()
    personalApiKeyRevokeControllerRef.current = controller
    setRevokingPersonalApiKeyId(key.id)
    try {
      await apiDelete(`/api/users/me/api-keys/${encodeURIComponent(key.id)}`, controller.signal)
      if (
        scopeId !== personalApiKeyScopeIdRef.current ||
        activeSection !== 'api-keys' ||
        user.uid !== ownerUid
      ) {
        return
      }

      const revokedAt = new Date().toISOString()
      setPersonalApiKeys((current) =>
        current?.ownerUid === ownerUid
          ? {
              ...current,
              keys: current.keys.map((currentKey) =>
                currentKey.id === key.id ? { ...currentKey, revokedAt } : currentKey
              ),
            }
          : current
      )
      setPersonalApiKeysRetry((current) => current + 1)
      show('API 密钥已撤销')
    } catch (error) {
      if (!controller.signal.aborted && scopeId === personalApiKeyScopeIdRef.current) {
        show(getErrorMessage(error, '撤销 API 密钥失败'), { variant: 'error' })
      }
    } finally {
      if (personalApiKeyRevokeControllerRef.current === controller) {
        personalApiKeyRevokeControllerRef.current = null
      }
      if (scopeId === personalApiKeyScopeIdRef.current) {
        setRevokingPersonalApiKeyId(null)
      }
    }
  }

  const { label: sectionTitle, icon: SectionIcon } = SETTINGS_NAV[activeSection]

  return (
    <div className="mobile-page-shell">
      <div className="mobile-page-container mobile-page-container--grouped max-w-[1180px]">
        <header
          className={clsx(
            'mobile-page-header',
            mobile ? 'settings-page-header' : 'mobile-page-titlebar'
          )}
        >
          {mobile && (
            <SmartBackLink
              fallbackTo="/settings"
              fallbackLabel="返回设置"
              skipSamePage
              className="mobile-page-back-link"
            />
          )}
          <h1 id={pageHeadingId} className="mobile-page-title mobile-page-icon-title">
            {!mobile && <SettingsIcon aria-hidden="true" />}
            {mobile ? sectionTitle : '设置'}
          </h1>
        </header>

        <div className="grid min-w-0 gap-8 lg:grid-cols-[220px_minmax(0,1fr)]">
          {!mobile && (
            <aside className="min-w-0 max-w-full lg:sticky lg:top-[84px] lg:self-start lg:border-r lg:border-border lg:pr-4">
              <nav
                className="flex max-w-full gap-1 overflow-x-auto overscroll-x-contain pb-2 lg:flex-col lg:gap-5 lg:overflow-visible lg:pb-0"
                aria-label="设置分类"
              >
                <div className="flex shrink-0 gap-1 lg:flex-col">
                  {DESKTOP_SETTINGS_SECTIONS.map((id) => (
                    <SettingsNavLink key={id} section={id} isActive={activeSection === id} />
                  ))}
                </div>
                <div className="flex shrink-0 gap-1 lg:flex-col lg:border-t lg:border-border lg:pt-4">
                  <SettingsNavLink section="content" isActive={activeSection === 'content'} />
                </div>
              </nav>
            </aside>
          )}

          <SettingsSection
            title={sectionTitle}
            icon={<SectionIcon size={18} />}
            headingId={mobile ? pageHeadingId : undefined}
            hideHeader={mobile}
          >
            {activeSection === 'profile' && (
              <form
                noValidate
                ref={profileFeedback.formRef}
                onChange={profileFeedback.change}
                onSubmit={handleProfileSubmit}
                className="mobile-inset w-full max-w-3xl space-y-6"
              >
                <div className="flex min-w-0 flex-col gap-5 sm:flex-row sm:items-start">
                  <div className="relative w-24 shrink-0">
                    <img
                      src={profileForm.photoURL || DEFAULT_AVATAR}
                      alt=""
                      className="h-24 w-24 rounded-full border-2 border-border object-cover"
                      referrerPolicy="no-referrer"
                      onError={handleAvatarError}
                    />
                    <IconButton
                      type="button"
                      variant="ghost"
                      onClick={() => setAvatarModalOpen(true)}
                      className="absolute bottom-0 right-0 rounded-full border border-border bg-surface text-text-primary sm:inset-0 sm:h-full sm:w-full sm:border-0 sm:bg-black/35 sm:text-white sm:opacity-0 sm:transition-opacity sm:hover:bg-black/35 sm:hover:text-white sm:hover:opacity-100 sm:focus-visible:opacity-100"
                      aria-label="修改头像"
                    >
                      <Camera size={20} />
                    </IconButton>
                  </div>

                  <div className="grid min-w-0 w-full flex-1 gap-4">
                    <Field
                      label="昵称"
                      controlId="settings-display-name"
                      error={profileFeedback.fieldError('displayName')}
                      labelAddon={
                        <CharacterCount
                          current={profileForm.displayName.length}
                          max={PROFILE_DISPLAY_NAME_MAX_LENGTH}
                        />
                      }
                    >
                      <Input
                        id="settings-display-name"
                        type="text"
                        name="displayName"
                        value={profileForm.displayName}
                        onChange={(event) =>
                          setProfileForm((current) => ({
                            ...current,
                            displayName: event.target.value,
                          }))
                        }
                        maxLength={PROFILE_DISPLAY_NAME_MAX_LENGTH}
                        className="theme-input w-full rounded"
                      />
                    </Field>

                    <Field
                      label="签名"
                      controlId="settings-signature"
                      error={profileFeedback.fieldError('signature')}
                      labelAddon={
                        <CharacterCount
                          current={profileForm.signature.length}
                          max={PROFILE_SIGNATURE_MAX_LENGTH}
                        />
                      }
                    >
                      <Textarea
                        id="settings-signature"
                        name="signature"
                        value={profileForm.signature}
                        onChange={(event) =>
                          setProfileForm((current) => ({
                            ...current,
                            signature: event.target.value,
                          }))
                        }
                        rows={2}
                        maxLength={PROFILE_SIGNATURE_MAX_LENGTH}
                        className="theme-input w-full resize-none rounded"
                      />
                    </Field>

                    <Field
                      label="个人简介（支持 Markdown）"
                      error={profileFeedback.fieldError('bio')}
                      labelAddon={
                        <CharacterCount
                          current={profileForm.bio.length}
                          max={WIKI_MAX_CONTENT_SIZE}
                        />
                      }
                    >
                      <MarkdownEditor
                        name="bio"
                        value={profileForm.bio}
                        onChange={(bio) =>
                          setProfileForm((current) => ({
                            ...current,
                            bio,
                          }))
                        }
                        height="260px"
                        placeholder="写下更完整的个人介绍..."
                        ariaLabel="个人简介（支持 Markdown）"
                        maxLength={WIKI_MAX_CONTENT_SIZE}
                      />
                    </Field>
                  </div>
                </div>

                <div className="flex justify-end">
                  <Button
                    type="submit"
                    loading={savingProfile}
                    loadingText="保存中..."
                    leftIcon={<Save size={14} />}
                    className="max-sm:w-full"
                  >
                    保存公开资料
                  </Button>
                </div>
                {profileFeedback.message && (
                  <p role="alert" className="theme-text-error">
                    {profileFeedback.message}
                  </p>
                )}
              </form>
            )}

            {activeSection === 'content' && (
              <div className="min-w-0 w-full max-w-3xl">
                <div
                  className="mobile-inset flex flex-wrap gap-2"
                  role="group"
                  aria-label="内容类别"
                >
                  {[
                    { id: 'posts', label: '帖子', icon: FileText },
                    { id: 'wiki', label: '编辑过的百科', icon: BookOpen },
                    { id: 'galleries', label: '图集', icon: ImageIcon },
                    { id: 'tickets', label: '盘票', icon: Ticket },
                    { id: 'comments', label: '评论', icon: MessageSquare },
                  ].map((item) => {
                    const Icon = item.icon
                    const isActive = activeContentTab === item.id
                    return (
                      <Link
                        key={item.id}
                        to={`/settings/content?tab=${item.id}`}
                        aria-current={isActive ? 'page' : undefined}
                        data-pressable
                        className={clsx(
                          'inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-sm transition-colors max-md:min-h-11',
                          isActive
                            ? 'theme-button-primary border-brand-gold'
                            : 'theme-button-secondary'
                        )}
                      >
                        <Icon size={14} />
                        {item.label}
                      </Link>
                    )
                  })}
                </div>

                <div className="mt-4" aria-busy={contentLoading}>
                  {contentError && (
                    <LoadErrorState
                      error={contentError}
                      onRetry={() => setContentRetry((current) => current + 1)}
                      className="mobile-inset"
                    />
                  )}
                  {contentLoading && activeContentHasItems && (
                    <div className="mobile-inset mb-3 flex justify-end">
                      <Spinner size="sm" label="内容刷新中" />
                    </div>
                  )}
                  {renderContentPanel()}
                </div>
                {activeContentHasItems && pagination.hasMultiplePages ? (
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
            )}

            {activeSection === 'privacy' && (
              <div className="mobile-group max-w-3xl space-y-5 max-md:space-y-0">
                <PrivacySwitch
                  id="settings-public-favorites-toggle"
                  label="公开我的收藏"
                  checked={preferences.publicFavorites}
                  onCheckedChange={(checked) =>
                    void updatePreferences({
                      publicFavorites: checked,
                    })
                  }
                />
                <PrivacySwitch
                  id="settings-public-history-toggle"
                  label="公开我的浏览历史"
                  checked={preferences.publicHistory}
                  onCheckedChange={(checked) =>
                    void updatePreferences({
                      publicHistory: checked,
                    })
                  }
                />
              </div>
            )}

            {activeSection === 'account' && (
              <div className="mobile-group min-w-0 w-full max-w-3xl">
                <div className="mobile-inset pb-5 max-md:pt-5">
                  <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <Mail size={16} className="text-brand-gold" />
                        <h3 className="text-sm font-semibold text-text-primary">邮箱</h3>
                      </div>
                      <p className="break-all text-sm text-text-secondary">
                        {user.email || '未设置'}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={clsx(
                            'inline-flex items-center gap-1 rounded border px-2 py-1',
                            user.emailVerified
                              ? 'theme-status-success theme-text-success'
                              : 'theme-status-warning theme-text-warning'
                          )}
                        >
                          <MailCheck size={13} />
                          {user.emailVerified ? '已验证' : '未验证'}
                        </span>
                        {!emailVerificationConfig.enabled && (
                          <span className="text-text-muted">账号邮件功能未开启</span>
                        )}
                        {emailVerificationConfig.enabled &&
                          !user.emailVerified &&
                          !hasDeliverableEmail && (
                            <span className="text-text-muted">请先修改为真实邮箱后再验证</span>
                          )}
                      </div>
                    </div>
                    <div className="flex max-w-full flex-wrap gap-2">
                      {canSendEmailVerification && turnstile.enabled && (
                        <TurnstileWidget
                          siteKey={turnstile.siteKey}
                          onToken={turnstile.setToken}
                          onLoadError={turnstile.markLoadFailed}
                          resetSignal={turnstile.resetSignal}
                        />
                      )}
                      {canSendEmailVerification && (
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={handleSendEmailVerification}
                          loading={sendingEmailVerification}
                          loadingText="发送中..."
                          leftIcon={<MailCheck size={14} />}
                        >
                          发送验证邮件
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={isEmailEditorOpen ? closeEmailEditor : openEmailEditor}
                        leftIcon={
                          isEmailEditorOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />
                        }
                        aria-expanded={isEmailEditorOpen}
                        aria-controls="email-editor"
                      >
                        {isEmailEditorOpen ? '收起' : '修改邮箱'}
                      </Button>
                    </div>
                  </div>
                  {isEmailEditorOpen && (
                    <form
                      id="email-editor"
                      noValidate
                      ref={emailFeedback.formRef}
                      onChange={emailFeedback.change}
                      onSubmit={handleEmailSubmit}
                      className="mt-5 grid min-w-0 w-full max-w-xl gap-4"
                    >
                      <Field
                        label="当前密码"
                        required
                        error={emailFeedback.fieldError('currentPassword')}
                      >
                        <Input
                          type="password"
                          name="currentPassword"
                          value={emailForm.currentPassword}
                          onChange={(event) =>
                            setEmailForm((current) => ({
                              ...current,
                              currentPassword: event.target.value,
                            }))
                          }
                          autoComplete="current-password"
                          className="theme-input w-full rounded"
                        />
                      </Field>
                      <Field label="新邮箱" required error={emailFeedback.fieldError('newEmail')}>
                        <Input
                          type="email"
                          name="newEmail"
                          value={emailForm.newEmail}
                          onChange={(event) =>
                            setEmailForm((current) => ({
                              ...current,
                              newEmail: event.target.value,
                            }))
                          }
                          autoComplete="email"
                          className="theme-input w-full rounded"
                        />
                      </Field>
                      <div className="flex justify-end gap-2">
                        <Button type="button" variant="secondary" onClick={closeEmailEditor}>
                          取消
                        </Button>
                        <Button
                          type="submit"
                          loading={savingEmail}
                          loadingText="更新中..."
                          leftIcon={<Save size={14} />}
                        >
                          保存邮箱
                        </Button>
                      </div>
                      {emailFeedback.message && (
                        <p role="alert" className="theme-text-error">
                          {emailFeedback.message}
                        </p>
                      )}
                    </form>
                  )}
                </div>

                <div className="mobile-inset pt-5 max-md:border-t max-md:border-border max-md:pb-5">
                  <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <KeyRound size={16} className="text-brand-gold" />
                        <h3 className="text-sm font-semibold text-text-primary">密码</h3>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={isPasswordEditorOpen ? closePasswordEditor : openPasswordEditor}
                      leftIcon={
                        isPasswordEditorOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />
                      }
                      className="self-start md:self-auto"
                      aria-expanded={isPasswordEditorOpen}
                      aria-controls="password-editor"
                    >
                      {isPasswordEditorOpen ? '收起' : '修改密码'}
                    </Button>
                  </div>
                  {isPasswordEditorOpen && (
                    <form
                      id="password-editor"
                      noValidate
                      ref={passwordFeedback.formRef}
                      onChange={passwordFeedback.change}
                      onSubmit={handlePasswordSubmit}
                      className="mt-5 grid min-w-0 w-full max-w-xl gap-4"
                    >
                      <Field
                        label="当前密码"
                        required
                        error={passwordFeedback.fieldError('currentPassword')}
                      >
                        <Input
                          type="password"
                          name="currentPassword"
                          value={passwordForm.currentPassword}
                          onChange={(event) =>
                            setPasswordForm((current) => ({
                              ...current,
                              currentPassword: event.target.value,
                            }))
                          }
                          autoComplete="current-password"
                          className="theme-input w-full rounded"
                        />
                      </Field>
                      <Field
                        label="新密码"
                        required
                        controlId="settings-new-password"
                        error={passwordFeedback.fieldError('newPassword')}
                        labelAddon={
                          <CharacterCount
                            current={passwordForm.newPassword.length}
                            max={PASSWORD_MAX_LENGTH}
                          />
                        }
                      >
                        <Input
                          id="settings-new-password"
                          type="password"
                          name="newPassword"
                          value={passwordForm.newPassword}
                          onChange={(event) =>
                            setPasswordForm((current) => ({
                              ...current,
                              newPassword: event.target.value,
                            }))
                          }
                          autoComplete="new-password"
                          minLength={PASSWORD_MIN_LENGTH}
                          maxLength={PASSWORD_MAX_LENGTH}
                          className="theme-input w-full rounded"
                        />
                      </Field>
                      <Field
                        label="确认新密码"
                        required
                        controlId="settings-confirm-password"
                        error={passwordFeedback.fieldError('confirmPassword')}
                        labelAddon={
                          <CharacterCount
                            current={passwordForm.confirmPassword.length}
                            max={PASSWORD_MAX_LENGTH}
                          />
                        }
                      >
                        <Input
                          id="settings-confirm-password"
                          type="password"
                          name="confirmPassword"
                          value={passwordForm.confirmPassword}
                          onChange={(event) =>
                            setPasswordForm((current) => ({
                              ...current,
                              confirmPassword: event.target.value,
                            }))
                          }
                          autoComplete="new-password"
                          minLength={PASSWORD_MIN_LENGTH}
                          maxLength={PASSWORD_MAX_LENGTH}
                          className="theme-input w-full rounded"
                        />
                      </Field>
                      <div className="flex justify-end gap-2">
                        <Button type="button" variant="secondary" onClick={closePasswordEditor}>
                          取消
                        </Button>
                        <Button
                          type="submit"
                          loading={savingPassword}
                          loadingText="更新中..."
                          leftIcon={<Save size={14} />}
                        >
                          保存密码
                        </Button>
                      </div>
                      {passwordFeedback.message && (
                        <p role="alert" className="theme-text-error">
                          {passwordFeedback.message}
                        </p>
                      )}
                    </form>
                  )}
                </div>
              </div>
            )}

            {activeSection === 'api-keys' && (
              <div className="min-w-0 w-full max-w-3xl space-y-6">
                <div className="mobile-inset">
                  <div className="flex items-start gap-2 rounded-lg p-3 text-sm leading-6 theme-status-warning theme-text-warning">
                    <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <p>如果你不知道这是什么，请忽略此页面的内容。</p>
                  </div>
                </div>

                {isBanned && (
                  <p className="mobile-inset mt-4 text-sm theme-text-warning">
                    账号封禁期间不能创建密钥，仍可查看或撤销已有密钥。
                  </p>
                )}
                <form
                  noValidate
                  ref={keyFeedback.formRef}
                  onChange={keyFeedback.change}
                  onSubmit={handlePersonalApiKeyCreate}
                  className="mobile-inset grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.7fr)_auto] sm:items-end"
                >
                  <Field label="密钥名称" required error={keyFeedback.fieldError('name')}>
                    <Input
                      name="name"
                      value={personalApiKeyName}
                      onChange={(event) => setPersonalApiKeyName(event.target.value)}
                      maxLength={100}
                      required
                      placeholder="例如：定时备份、数据同步"
                    />
                  </Field>
                  <Field label="有效期">
                    <Select
                      value={personalApiKeyExpiry}
                      className="w-full"
                      onChange={(event) =>
                        setPersonalApiKeyExpiry(event.target.value as PersonalApiKeyExpiry)
                      }
                    >
                      {PERSONAL_API_KEY_EXPIRY_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Button
                    type="submit"
                    loading={creatingPersonalApiKey}
                    className="w-full sm:w-auto"
                    loadingText="创建中..."
                    disabled={isBanned || Boolean(visibleRevealedPersonalApiKey)}
                  >
                    创建密钥
                  </Button>
                  {keyFeedback.message && (
                    <p role="alert" className="theme-text-error sm:col-span-full">
                      {keyFeedback.message}
                    </p>
                  )}
                </form>
                {visibleRevealedPersonalApiKey && (
                  <div
                    className="mobile-inset space-y-4 rounded-lg border border-[var(--color-warning)]/50 bg-surface-alt p-5 max-md:rounded-none max-md:border-x-0 sm:p-6"
                    role="status"
                  >
                    <p className="text-sm font-medium text-text-primary">
                      密钥仅显示一次，请复制并安全保存。
                    </p>
                    <Field label="新 API 密钥">
                      <Input
                        value={visibleRevealedPersonalApiKey.token}
                        readOnly
                        onFocus={(event) => event.currentTarget.select()}
                        className="font-mono text-xs"
                      />
                    </Field>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={async () => {
                          const copied = await copyToClipboard(visibleRevealedPersonalApiKey.token)
                          show(copied ? 'API 密钥已复制' : '复制失败，请手动选择并复制密钥', {
                            variant: copied ? 'success' : 'error',
                          })
                        }}
                      >
                        复制密钥
                      </Button>
                      <Button type="button" onClick={() => setRevealedPersonalApiKey(null)}>
                        我已保存
                      </Button>
                    </div>
                  </div>
                )}

                <div className="space-y-4">
                  <h3 className="mobile-inset text-sm font-semibold text-text-primary">
                    已创建的密钥
                  </h3>
                  {personalApiKeysError && (
                    <LoadErrorState
                      error={personalApiKeysError}
                      description="API 密钥列表加载失败，请重试。"
                      onRetry={() => setPersonalApiKeysRetry((current) => current + 1)}
                      className="mobile-inset mt-4"
                    />
                  )}
                  {!personalApiKeys && !personalApiKeysError && (
                    <div
                      className="mobile-inset mt-4 space-y-3"
                      role="status"
                      aria-label="正在加载 API 密钥"
                    >
                      {[1, 2].map((item) => (
                        <Skeleton key={item} className="h-16 w-full" />
                      ))}
                    </div>
                  )}
                  {personalApiKeys?.ownerUid === user.uid &&
                    personalApiKeys.keys.length === 0 &&
                    !personalApiKeysLoading && (
                      <p className="mobile-inset mt-4 text-sm text-text-muted">
                        尚未创建 API 密钥。
                      </p>
                    )}
                  {visiblePersonalApiKeys.length > 0 && (
                    <ul className="mobile-group divide-y divide-border">
                      {visiblePersonalApiKeys.map((key) => {
                        const revoked = Boolean(key.revokedAt)
                        const expired =
                          key.expiresAt !== null && Date.parse(key.expiresAt) <= Date.now()
                        const status = revoked ? '已撤销' : expired ? '已过期' : '有效'
                        const statusClass = revoked
                          ? 'theme-status-error theme-text-error'
                          : expired
                            ? 'theme-status-warning theme-text-warning'
                            : 'theme-status-success theme-text-success'

                        return (
                          <li
                            key={key.id}
                            className="mobile-inset flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between"
                          >
                            <div className="min-w-0 flex-1 space-y-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="break-all text-sm font-medium text-text-primary">
                                  {key.name}
                                </span>
                                <span
                                  className={clsx(
                                    'rounded border px-2 py-0.5 text-xs',
                                    statusClass
                                  )}
                                >
                                  {status}
                                </span>
                              </div>
                              <code className="block break-all text-xs text-text-muted">
                                {key.prefix}…
                              </code>
                              <dl className="flex flex-wrap gap-x-5 gap-y-2 text-xs">
                                <div className="flex gap-2">
                                  <dt className="text-text-muted">创建</dt>
                                  <dd className="text-text-secondary">
                                    {format(new Date(key.createdAt), 'yyyy-MM-dd HH:mm')}
                                  </dd>
                                </div>
                                <div className="flex gap-2">
                                  <dt className="text-text-muted">到期</dt>
                                  <dd className="text-text-secondary">
                                    {key.expiresAt
                                      ? format(new Date(key.expiresAt), 'yyyy-MM-dd HH:mm')
                                      : '永久'}
                                  </dd>
                                </div>
                                <div className="flex gap-2">
                                  <dt className="text-text-muted">最近使用</dt>
                                  <dd className="text-text-secondary">
                                    {key.lastUsedAt
                                      ? format(new Date(key.lastUsedAt), 'yyyy-MM-dd HH:mm')
                                      : '未使用'}
                                  </dd>
                                </div>
                              </dl>
                            </div>
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              className="self-start"
                              disabled={revoked || revokingPersonalApiKeyId !== null}
                              loading={revokingPersonalApiKeyId === key.id}
                              onClick={() => void handlePersonalApiKeyRevoke(key)}
                            >
                              撤销
                            </Button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
                <div className="mobile-inset space-y-3 border-t border-border pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <details className="min-w-0 w-full">
                      <summary
                        data-pressable
                        data-press-feedback="state"
                        className="cursor-pointer text-sm text-text-secondary max-md:py-3"
                      >
                        调用示例与说明
                      </summary>
                      <div className="mt-3 space-y-3">
                        <p className="text-sm leading-6 text-text-secondary">
                          通过 Authorization Bearer 请求头发送密钥，不要放入 URL。 对外调用请使用
                          HTTPS。
                        </p>
                        <pre className="max-w-full overflow-x-auto rounded-lg border border-border bg-surface-alt px-4 py-4 text-xs leading-6 text-text-primary sm:text-sm">
                          <code>
                            curl -H 'Authorization: Bearer &lt;API_KEY&gt;'
                            {' \\\n  https://<本站域名>/api/users/me'}
                          </code>
                        </pre>
                        <p className="text-xs leading-6 text-text-muted">
                          写请求无需浏览器 Cookie 或 XSRF 令牌。JSON 请求使用 Content-Type:
                          application/json；上传沿用上传会话和 multipart 文件接口。
                        </p>
                        <p className="text-xs leading-6 text-text-muted">
                          修改密码或退出登录不会撤销密钥；泄露后请手动撤销。
                        </p>
                      </div>
                    </details>
                    <a
                      href="/api-docs.md"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-brand-gold underline underline-offset-4 hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4"
                    >
                      查看 API 文档
                    </a>
                    <a
                      href="/openapi.json"
                      download="openapi.json"
                      className="text-sm text-brand-gold underline underline-offset-4 hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4"
                    >
                      下载 OpenAPI 规范
                    </a>
                  </div>
                </div>
              </div>
            )}

            {activeSection === 'appearance' && (
              <div className="mobile-group w-full max-w-3xl space-y-6 max-md:space-y-0">
                <div className="mobile-inset w-full max-w-3xl max-md:py-3">
                  <ThemeToggle compact fullWidth />
                </div>

                <SettingRow
                  className="mobile-inset max-md:py-3"
                  label="使用特殊字体"
                  description="关闭后使用系统字体，Logo 保持原样。"
                  labelFor="settings-special-fonts-toggle"
                  control={
                    <Switch
                      id="settings-special-fonts-toggle"
                      checked={preferences.useSpecialFonts}
                      onCheckedChange={(checked) =>
                        void updatePreferences({ useSpecialFonts: checked })
                      }
                    />
                  }
                />

                <SettingRow
                  className="mobile-inset max-md:py-3"
                  label="列表加载方式"
                  stackOnMobile
                  control={
                    <SegmentedControl
                      value={preferences.listLoadMode}
                      options={LIST_LOAD_MODE_OPTIONS}
                      onValueChange={(value) =>
                        void updatePreferences({ listLoadMode: value as ListLoadMode })
                      }
                      aria-label="列表加载方式"
                    />
                  }
                />

                <SettingRow
                  className="mobile-inset max-md:py-3"
                  label="展示字数限制"
                  labelFor="settings-character-count-toggle"
                  control={
                    <Switch
                      id="settings-character-count-toggle"
                      checked={preferences.showCharacterCount}
                      onCheckedChange={(checked) =>
                        void updatePreferences({
                          showCharacterCount: checked,
                        })
                      }
                    />
                  }
                />

                <SettingRow
                  className="mobile-inset max-md:py-3"
                  label="手机端显示歌曲序号"
                  labelFor="settings-mobile-song-sequence-toggle"
                  control={
                    <Switch
                      id="settings-mobile-song-sequence-toggle"
                      checked={preferences.showMobileSongSequence}
                      onCheckedChange={(checked) =>
                        void updatePreferences({
                          showMobileSongSequence: checked,
                        })
                      }
                    />
                  }
                />
              </div>
            )}
          </SettingsSection>
        </div>
      </div>

      <AvatarCropModal
        open={avatarModalOpen}
        onClose={() => setAvatarModalOpen(false)}
        onSuccess={handleAvatarSuccess}
      />
    </div>
  )
}

export default Settings
