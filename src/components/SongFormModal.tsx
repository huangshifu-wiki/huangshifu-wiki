import { useFormFeedback } from '@/src/hooks/useFormFeedback'
import {
  Button,
  FieldGroup,
  IconButton,
  Input,
  Select,
  TagInput,
  Textarea,
} from '@/src/components/ui'
import {
  UNSAVED_CHANGES_CONFIRM_OPTIONS,
  useUnsavedChangesGuard,
} from '@/src/hooks/useUnsavedChangesGuard'
import { useMobileLayer } from '@/src/hooks/useMobileLayer'
import React, { useState, useEffect } from 'react'
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Music,
  Plus,
  Search,
  Trash2,
} from '@/src/components/icons'

import { SmartImage } from './SmartImage'
import { CoverPlaceholder } from './CoverPlaceholder'
import { apiPatch, apiPost, invalidateMusicApiCaches } from '../lib/apiClient'
import { CONTENT_LIMITS } from '../lib/contentLimits'
import {
  getMusicPlatformLabel,
  getPlatformExternalUrl,
  MUSIC_PLATFORM_OPTIONS,
} from '../lib/musicPlatformUrls'
import { formatMusicCredits, normalizeStringListInput } from '../lib/musicCredits'
import { splitTagsInput } from '../lib/contentUtils'
import {
  validateMaxLength,
  validateTags,
  validateUrl,
  type ClientValidationError,
} from '../lib/clientValidation'
import type { Platform } from '../types/common'
import type { MusicExternalSource, MusicPlayableOverride } from '../types/entities'
import type { DuplicateSongSourceWarning } from '../types/api'
import { useDialog } from './Dialog'
import { useToast } from './Toast'
import { MatchSuggestionModal } from './MatchSuggestionModal'
import { FormModal } from './Modal/FormModal'
import { CharacterCount } from './CharacterCount'
import MarkdownEditor from './MarkdownEditor'
import {
  BookEditorSection,
  BookFormField,
  bookCompactInputClass,
  bookPanelClass,
} from './BookEditor'
import { useTagSuggestions } from '../hooks/useTagSuggestions'

type SongFormData = {
  title: string
  artists: string
  lyricists: string
  composers: string
  arrangers: string
  vocals: string
  album: string
  audioUrl: string
  tagsText: string
  playableOverride: MusicPlayableOverride
  releaseDate: string
  durationMs: string
  lyric?: string | null
  description?: string | null
}

type CustomPlatformLink = {
  label: string
  url: string
}

const normalizeCustomPlatformLinkUrl = (value: string) => {
  const trimmed = value.trim()
  if (!trimmed) return ''
  const raw = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    return parsed.toString()
  } catch {
    return ''
  }
}

type SongItem = {
  docId: string
  title: string
  artists: string[]
  lyricists?: string[]
  composers?: string[]
  arrangers?: string[]
  vocals?: string[]
  album: string
  cover: string
  coverThumbnail?: string
  audioUrl: string
  lyric?: string | null
  description?: string | null
  releaseDate?: string | null
  durationMs?: number | null
  favoritedByMe?: boolean
  sources?: MusicExternalSource[]
  tags?: string[]
  playableOverride?: MusicPlayableOverride
  customPlatformLinks?: CustomPlatformLink[]
}

interface SongFormModalProps {
  open: boolean
  presentation?: 'short' | 'task'
  onClose: () => void
  onSuccess: () => void | Promise<void>
  mode: 'create' | 'edit'
  song?: SongItem
}

const platformFields = MUSIC_PLATFORM_OPTIONS.map(({ value: platform, label }) => ({
  platform,
  label,
}))

export type PlatformSourceIds = Partial<Record<Platform, string | null>>

const getPlatformSourceIds = (sources: MusicExternalSource[] | undefined): PlatformSourceIds =>
  platformFields.reduce<PlatformSourceIds>((result, field) => {
    result[field.platform] =
      sources?.find((source) => source.platform === field.platform)?.sourceId || ''
    return result
  }, {})

const normalizePlatformSourceId = (value: string | null | undefined) => (value || '').trim()

const hasPlatformSourceIdChanges = (
  sourceIds: PlatformSourceIds,
  existingSources: MusicExternalSource[] | undefined
) => {
  const existingSourceIds = getPlatformSourceIds(existingSources)
  return platformFields.some(
    (field) =>
      normalizePlatformSourceId(sourceIds[field.platform]) !==
      normalizePlatformSourceId(existingSourceIds[field.platform])
  )
}

export const buildSourcesPatchFromPlatformSourceIds = (
  sourceIds: PlatformSourceIds,
  existingSources: MusicExternalSource[] | undefined
) => {
  if (!hasPlatformSourceIdChanges(sourceIds, existingSources)) {
    return undefined
  }

  const sources = platformFields
    .map((field) => {
      const sourceId = normalizePlatformSourceId(sourceIds[field.platform])
      if (!sourceId) return null

      const existingByPlatform = existingSources?.find(
        (source) => source.platform === field.platform
      )
      const unchangedSource = existingSources?.find(
        (source) => source.platform === field.platform && source.sourceId === sourceId
      )

      return {
        resourceType: 'song' as const,
        platform: field.platform,
        sourceId,
        sourceUrl: unchangedSource?.sourceUrl ?? null,
        isPrimary: existingByPlatform?.isPrimary === true,
      }
    })
    .filter((source): source is NonNullable<typeof source> => Boolean(source))

  const primaryIndex = sources.findIndex((source) => source.isPrimary)
  return sources.map((source, index) => ({
    ...source,
    isPrimary: primaryIndex >= 0 ? index === primaryIndex : index === 0,
  }))
}

const creditFields: Array<{
  key: 'lyricists' | 'composers' | 'arrangers' | 'vocals'
  label: string
  placeholder: string
}> = [
  { key: 'lyricists', label: '作词', placeholder: '作词人，多个用逗号分隔' },
  { key: 'composers', label: '作曲', placeholder: '作曲人，多个用逗号分隔' },
  { key: 'arrangers', label: '编曲', placeholder: '编曲人，多个用逗号分隔' },
  { key: 'vocals', label: '演唱', placeholder: '演唱者，多个用逗号分隔' },
]

const emptyFormData: SongFormData = {
  title: '',
  artists: '',
  lyricists: '',
  composers: '',
  arrangers: '',
  vocals: '',
  album: '',
  audioUrl: '',
  tagsText: '',
  playableOverride: 'auto',
  releaseDate: '',
  durationMs: '',
  lyric: '',
  description: '',
}

export const SongFormModal = ({
  open,
  onClose,
  onSuccess,
  mode,
  song,
  presentation,
}: SongFormModalProps) => {
  const isEdit = mode === 'edit'
  const [formData, setFormData] = useState<SongFormData>({ ...emptyFormData })
  const [platformSourceIds, setPlatformSourceIds] = useState<PlatformSourceIds>(() =>
    platformFields.reduce<PlatformSourceIds>((result, field) => {
      result[field.platform] = ''
      return result
    }, {})
  )
  const [customPlatformLinks, setCustomPlatformLinks] = useState<CustomPlatformLink[]>([])
  const [platformExpanded, setPlatformExpanded] = useState(false)
  const match = useMobileLayer('match')
  const [matchingPlatform, setMatchingPlatform] = useState<Platform | null>(null)
  const [dirty, setDirty] = useState(false)
  const feedback = useFormFeedback()
  const guard = useUnsavedChangesGuard(open && dirty)
  const [saving, setSaving] = useState(false)
  const { show } = useToast()
  const dialog = useDialog()
  const tagSuggestions = useTagSuggestions('music', open)

  useEffect(() => {
    if (!open) return
    setDirty(false)
    feedback.clear()
    if (isEdit && song) {
      setFormData({
        title: song.title || '',
        artists: normalizeStringListInput(song.artists).join(', '),
        lyricists: normalizeStringListInput(song.lyricists).join(', '),
        composers: normalizeStringListInput(song.composers).join(', '),
        arrangers: normalizeStringListInput(song.arrangers).join(', '),
        vocals: normalizeStringListInput(song.vocals).join(', '),
        album: song.album || '',
        audioUrl: song.audioUrl || '',
        tagsText: (song.tags || []).join(', '),
        playableOverride: song.playableOverride || 'auto',
        releaseDate: song.releaseDate || '',
        durationMs: typeof song.durationMs === 'number' ? String(song.durationMs) : '',
        lyric: song.lyric || '',
        description: song.description || '',
      })
      setPlatformSourceIds(getPlatformSourceIds(song.sources))
      setCustomPlatformLinks(song.customPlatformLinks || [])
    } else {
      setFormData({ ...emptyFormData })
      setPlatformSourceIds(
        platformFields.reduce<PlatformSourceIds>((result, field) => {
          result[field.platform] = ''
          return result
        }, {})
      )
      setCustomPlatformLinks([])
    }
    setPlatformExpanded(false)
    setSaving(false)
  }, [open])

  const requestClose = async () => {
    if (saving) return
    if (presentation !== 'task' && dirty) {
      const confirmed = await dialog.confirm(UNSAVED_CHANGES_CONFIRM_OPTIONS)
      if (!confirmed) return
      guard.markClean()
    }
    onClose()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    feedback.clear()
    if (!formData.title.trim()) {
      feedback.report({ field: 'title', message: '请输入歌曲标题' })
      return
    }
    const artists = normalizeStringListInput(formData.artists)
    if (!artists.length) {
      feedback.report({ field: 'artists', message: '请输入艺术家名称' })
      return
    }

    const normalizedCustomPlatformLinks = customPlatformLinks.map((link) => ({
      label: link.label.trim(),
      url: link.url.trim(),
    }))
    const hasIncompleteCustomPlatformLink = normalizedCustomPlatformLinks.some(
      (link) => (link.label || link.url) && (!link.label || !link.url)
    )
    if (hasIncompleteCustomPlatformLink) {
      feedback.report({
        field: 'customPlatformLinks',
        message: '自定义平台链接需要同时填写平台名称和地址',
      })
      return
    }
    const hasInvalidCustomPlatformLink = normalizedCustomPlatformLinks.some(
      (link) => link.url && !normalizeCustomPlatformLinkUrl(link.url)
    )
    if (hasInvalidCustomPlatformLink) {
      feedback.report({
        field: 'customPlatformLinks',
        message: '自定义平台链接地址无效，请填写正确的 http/https 链接',
      })
      return
    }

    const tags = splitTagsInput(formData.tagsText)

    const validationError =
      validateTags(tags, 'tags', '标签', CONTENT_LIMITS.music.tags, CONTENT_LIMITS.music.tag) ||
      (artists.some((artist) => artist.length > CONTENT_LIMITS.music.artist)
        ? {
            field: 'artists',
            message: `艺术家单项长度不能超过${CONTENT_LIMITS.music.artist}个字符`,
          }
        : null) ||
      validateMaxLength(formData.album, 'album', '专辑', CONTENT_LIMITS.music.album) ||
      validateMaxLength(
        formData.description,
        'description',
        '简介',
        CONTENT_LIMITS.music.description
      ) ||
      validateMaxLength(formData.lyric, 'lyric', '歌词', CONTENT_LIMITS.music.lyric) ||
      validateUrl(formData.audioUrl, 'audioUrl', '音频地址', CONTENT_LIMITS.music.audioUrl) ||
      (formData.durationMs &&
      (!Number.isFinite(Number(formData.durationMs)) || Number(formData.durationMs) < 0)
        ? { field: 'durationMs', message: '时长必须是非负数字' }
        : null) ||
      normalizedCustomPlatformLinks.reduce<ClientValidationError | null>(
        (result, link) =>
          result ||
          validateMaxLength(
            link.label,
            'customPlatformLabel',
            '平台名称',
            CONTENT_LIMITS.music.customPlatformLabel
          ) ||
          validateUrl(
            normalizeCustomPlatformLinkUrl(link.url),
            'customPlatformUrl',
            '平台链接',
            CONTENT_LIMITS.music.customPlatformUrl
          ),
        null
      )
    if (validationError) {
      feedback.report(
        validationError.field.startsWith('customPlatform')
          ? { ...validationError, field: 'customPlatformLinks' }
          : validationError
      )
      return
    }

    setSaving(true)
    const description =
      typeof formData.description === 'string' && formData.description.trim()
        ? formData.description
        : null
    try {
      const payload: Record<string, unknown> = {
        title: formData.title.trim(),
        artists,
        lyricists: normalizeStringListInput(formData.lyricists),
        composers: normalizeStringListInput(formData.composers),
        arrangers: normalizeStringListInput(formData.arrangers),
        vocals: normalizeStringListInput(formData.vocals),
        album: formData.album.trim(),
        audioUrl: formData.audioUrl.trim(),
        tags,
        playableOverride: formData.playableOverride,
        releaseDate: formData.releaseDate || null,
        durationMs: formData.durationMs ? Number(formData.durationMs) : null,
        lyric: formData.lyric?.trim() || null,
        description,
        customPlatformLinks: normalizedCustomPlatformLinks.filter((link) => link.label && link.url),
      }

      let duplicateSources: DuplicateSongSourceWarning[] = []
      if (isEdit && song) {
        const sourcesPatch = buildSourcesPatchFromPlatformSourceIds(platformSourceIds, song.sources)
        if (sourcesPatch) {
          payload.sources = sourcesPatch
        }
        const result = await apiPatch<{ duplicates?: DuplicateSongSourceWarning[] }>(
          `/api/music/${song.docId}`,
          payload
        )
        duplicateSources = result?.duplicates || []
      } else {
        const sources = platformFields
          .map((field) => {
            const sourceId = (platformSourceIds[field.platform] || '').trim()
            if (!sourceId) return null
            return {
              resourceType: 'song' as const,
              platform: field.platform,
              sourceId,
              sourceUrl: null,
              isPrimary: false,
            }
          })
          .filter((source): source is NonNullable<typeof source> => Boolean(source))
        if (sources.length) {
          const primaryIndex = sources.findIndex((source) => source.isPrimary)
          payload.sources = sources.map((source, index) => ({
            ...source,
            isPrimary: primaryIndex >= 0 ? index === primaryIndex : index === 0,
          }))
        }
        const result = await apiPost<{ duplicates?: DuplicateSongSourceWarning[] }>(
          '/api/music',
          payload
        )
        duplicateSources = result?.duplicates || []
      }
      invalidateMusicApiCaches()
      if (duplicateSources.length) {
        const message = duplicateSources
          .map(
            (duplicate) =>
              `${getMusicPlatformLabel(duplicate.platform)} ID ${duplicate.sourceId} 已被歌曲「${duplicate.song.title}」使用，已保存为共享引用`
          )
          .join('；')
        const confirmed = await dialog.confirm({
          title: '平台ID重复提醒',
          message,
          confirmText: '知道了',
          cancelText: null,
          variant: 'info',
        })
        // Esc/遮罩关闭弹窗时仍要有成功反馈，避免误判保存失败而重复提交
        if (!confirmed) {
          show(isEdit ? '歌曲已更新' : '歌曲已创建')
        }
      } else {
        show(isEdit ? '歌曲已更新' : '歌曲已创建')
      }
      guard.markClean()
      await onSuccess()
    } catch (error) {
      feedback.failure(error, '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const handlePlatformIdChange = (platform: Platform, value: string) => {
    setPlatformSourceIds((prev) => ({ ...prev, [platform]: value }))
  }

  const handleCustomPlatformLinkChange = (
    index: number,
    key: keyof CustomPlatformLink,
    value: string
  ) => {
    setCustomPlatformLinks((prev) =>
      prev.map((item, itemIndex) => (itemIndex === index ? { ...item, [key]: value } : item))
    )
  }

  const handleAddCustomPlatformLink = () => {
    setDirty(true)
    feedback.correct('customPlatformLinks')
    setCustomPlatformLinks((prev) => [...prev, { label: '', url: '' }])
  }

  const handleRemoveCustomPlatformLink = (index: number) => {
    setDirty(true)
    feedback.correct('customPlatformLinks')
    setCustomPlatformLinks((prev) => prev.filter((_, itemIndex) => itemIndex !== index))
  }

  const handleMatchSelect = (platform: Platform, sourceId: string) => {
    handlePlatformIdChange(platform, sourceId)
    setDirty(true)
  }

  const linkedPlatforms = platformFields.filter((p) => platformSourceIds[p.platform])

  return (
    <>
      <FormModal
        presentation={presentation}
        noValidate
        formRef={feedback.formRef}
        onDraftChange={(event) => {
          setDirty(true)
          feedback.change(event)
        }}
        open={open}
        onClose={() => void requestClose()}
        title={isEdit ? '编辑歌曲' : '添加歌曲'}
        subtitle={isEdit ? '修改歌曲基本信息' : '手动添加新歌曲'}
        onSubmit={handleSubmit}
        submitText={isEdit ? '保存' : '创建'}
        loading={saving}
        maxWidth="max-w-3xl"
      >
        <BookEditorSection title="基础信息" className="border-t-0 pt-0">
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <BookFormField
                label="歌曲标题"
                error={feedback.fieldError('title')}
                required
                counter={
                  <CharacterCount
                    current={formData.title.length}
                    max={CONTENT_LIMITS.music.title}
                  />
                }
              >
                <Input
                  type="text"
                  name="title"
                  value={formData.title}
                  onChange={(e) => setFormData((prev) => ({ ...prev, title: e.target.value }))}
                  maxLength={CONTENT_LIMITS.music.title}
                  placeholder="歌曲名称"
                  className={bookCompactInputClass}
                />
              </BookFormField>
              <BookFormField
                label="艺术家"
                error={feedback.fieldError('artists')}
                required
                counter={
                  <CharacterCount
                    current={formData.artists.length}
                    max={CONTENT_LIMITS.music.artist * 10}
                  />
                }
              >
                <Input
                  type="text"
                  name="artists"
                  value={formData.artists}
                  onChange={(e) => setFormData((prev) => ({ ...prev, artists: e.target.value }))}
                  maxLength={CONTENT_LIMITS.music.artist * 10}
                  placeholder="歌手名称，多个用逗号分隔"
                  className={bookCompactInputClass}
                />
              </BookFormField>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {creditFields.map(({ key, label, placeholder }) => (
                <BookFormField key={key} label={label} error={feedback.fieldError(key)}>
                  <Input
                    type="text"
                    name={key}
                    value={formData[key]}
                    onChange={(e) => setFormData((prev) => ({ ...prev, [key]: e.target.value }))}
                    maxLength={CONTENT_LIMITS.music.artist * 10}
                    placeholder={placeholder}
                    className={bookCompactInputClass}
                  />
                </BookFormField>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <BookFormField
                label="专辑"
                error={feedback.fieldError('album')}
                counter={
                  <CharacterCount
                    current={formData.album.length}
                    max={CONTENT_LIMITS.music.album}
                  />
                }
              >
                <Input
                  type="text"
                  name="album"
                  value={formData.album}
                  onChange={(e) => setFormData((prev) => ({ ...prev, album: e.target.value }))}
                  maxLength={CONTENT_LIMITS.music.album}
                  placeholder="所属专辑（可选）"
                  className={bookCompactInputClass}
                />
              </BookFormField>
              <BookFormField
                label="音频链接"
                error={feedback.fieldError('audioUrl')}
                counter={
                  <CharacterCount
                    current={formData.audioUrl.length}
                    max={CONTENT_LIMITS.music.audioUrl}
                  />
                }
              >
                <Input
                  type="url"
                  name="audioUrl"
                  value={formData.audioUrl}
                  onChange={(e) => setFormData((prev) => ({ ...prev, audioUrl: e.target.value }))}
                  maxLength={CONTENT_LIMITS.music.audioUrl}
                  placeholder="音频文件链接（可选）"
                  className={bookCompactInputClass}
                />
              </BookFormField>
            </div>

            <BookFormField
              label="标签（可选，回车添加）"
              htmlFor="song-tags"
              error={feedback.fieldError('tags')}
              counter={
                <CharacterCount
                  current={formData.tagsText.length}
                  max={CONTENT_LIMITS.music.tags * CONTENT_LIMITS.music.tag}
                />
              }
            >
              <TagInput
                id="song-tags"
                name="tags"
                value={splitTagsInput(formData.tagsText)}
                onChange={(tags) => {
                  setDirty(true)
                  feedback.correct('tags')
                  setFormData((prev) => ({ ...prev, tagsText: tags.join(', ') }))
                }}
                suggestions={tagSuggestions}
                placeholder="输入标签后按回车添加"
              />
            </BookFormField>

            <BookFormField label="播放状态" error={feedback.fieldError('playableOverride')}>
              <Select
                name="playableOverride"
                value={formData.playableOverride}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    playableOverride: e.target.value as MusicPlayableOverride,
                  }))
                }
                className={bookCompactInputClass}
              >
                <option value="auto">自动判断（默认）</option>
                <option value="enabled">允许播放</option>
                <option value="disabled">禁止播放</option>
              </Select>
              <p className="mt-1 text-xs text-text-muted">
                禁止播放：前台不显示播放按钮、不解析播放地址；允许播放：即使自动判定失败也按可播放处理。
              </p>
            </BookFormField>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <BookFormField label="发行日期" error={feedback.fieldError('releaseDate')}>
                <Input
                  type="date"
                  name="releaseDate"
                  value={formData.releaseDate}
                  onChange={(e) =>
                    setFormData((prev) => ({ ...prev, releaseDate: e.target.value }))
                  }
                  className={bookCompactInputClass}
                />
              </BookFormField>
              <BookFormField label="时长（毫秒）" error={feedback.fieldError('durationMs')}>
                <Input
                  type="number"
                  min={0}
                  step={1}
                  name="durationMs"
                  value={formData.durationMs}
                  onChange={(e) => setFormData((prev) => ({ ...prev, durationMs: e.target.value }))}
                  placeholder="例如 226000"
                  className={bookCompactInputClass}
                />
              </BookFormField>
            </div>
          </div>
        </BookEditorSection>

        <BookEditorSection title="文本内容">
          <div className="space-y-4">
            <BookFormField
              label="歌词"
              error={feedback.fieldError('lyric')}
              counter={
                <CharacterCount
                  current={(formData.lyric || '').length}
                  max={CONTENT_LIMITS.music.lyric}
                />
              }
            >
              <Textarea
                name="lyric"
                value={formData.lyric || ''}
                onChange={(e) => setFormData((prev) => ({ ...prev, lyric: e.target.value }))}
                maxLength={CONTENT_LIMITS.music.lyric}
                placeholder="歌词内容（可选，每行一句）"
                rows={6}
                className={`${bookCompactInputClass} resize-none`}
              />
            </BookFormField>
            <BookFormField
              label="歌曲描述"
              error={feedback.fieldError('description')}
              counter={
                <CharacterCount
                  current={(formData.description || '').length}
                  max={CONTENT_LIMITS.music.description}
                />
              }
            >
              <MarkdownEditor
                name="description"
                value={formData.description || ''}
                onChange={(value) => setFormData((prev) => ({ ...prev, description: value }))}
                height="260px"
                placeholder="创作者的话、创作背景等（可选，支持 Markdown）"
                ariaLabel="歌曲描述（支持 Markdown）"
                maxLength={CONTENT_LIMITS.music.description}
                variant="book"
              />
            </BookFormField>
          </div>
        </BookEditorSection>

        <FieldGroup
          name="customPlatformLinks"
          aria-label="平台链接"
          error={feedback.fieldError('customPlatformLinks')}
        >
          <BookEditorSection title="平台链接">
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => setPlatformExpanded((prev) => !prev)}
                className="flex w-full items-center justify-between rounded border border-[var(--book-ink-line)] bg-[var(--book-panel-bg)] p-3 transition-colors hover:border-brand-gold/50 hover:text-brand-gold"
              >
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-text-primary">关联平台</span>
                  {linkedPlatforms.length > 0 && (
                    <span className="rounded-sm border border-[var(--book-ink-line)] bg-[var(--book-panel-bg)] px-1.5 py-0.5 text-xs font-medium text-brand-gold">
                      已关联 {linkedPlatforms.length} 个
                    </span>
                  )}
                </div>
                {platformExpanded ? (
                  <ChevronUp size={16} className="text-text-muted" />
                ) : (
                  <ChevronDown size={16} className="text-text-muted" />
                )}
              </button>

              {platformExpanded && (
                <div className="grid grid-cols-1 gap-2">
                  {platformFields.map((platform) => {
                    const currentId = platformSourceIds[platform.platform] || ''
                    const isLinked = Boolean(currentId)
                    return (
                      <div
                        key={platform.platform}
                        className={`${bookPanelClass} grid grid-cols-1 gap-2 p-3 sm:grid-cols-[6rem_minmax(0,1fr)_auto_auto] sm:items-center`}
                      >
                        <span className="w-24 shrink-0 text-xs text-text-secondary">
                          {platform.label}
                        </span>
                        <Input
                          type="text"
                          value={currentId}
                          onChange={(e) =>
                            handlePlatformIdChange(platform.platform, e.target.value)
                          }
                          maxLength={CONTENT_LIMITS.music.platformId}
                          placeholder={isLinked ? '已关联' : '输入平台歌曲ID'}
                          className={`${bookCompactInputClass} flex-1`}
                        />
                        {isLinked && (
                          <IconButton asChild variant="ghost" aria-label={`打开${platform.label}`}>
                            <a
                              href={getPlatformExternalUrl(platform.platform, currentId) || '#'}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`打开${platform.label}`}
                            >
                              <ExternalLink size={14} />
                            </a>
                          </IconButton>
                        )}
                        <Button
                          variant="secondary"
                          type="button"
                          onClick={() => {
                            setMatchingPlatform(platform.platform)
                            match.setOpen(true)
                          }}
                        >
                          <Search size={13} />
                          匹配
                        </Button>
                      </div>
                    )
                  })}
                </div>
              )}

              <div className={`${bookPanelClass} space-y-3 p-3`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-text-primary">自定义平台链接</p>
                    <p className="mt-0.5 text-xs text-text-muted">
                      例如哔哩哔哩、5sing 或其他发布平台
                    </p>
                  </div>
                  <Button variant="primary" type="button" onClick={handleAddCustomPlatformLink}>
                    <Plus size={13} /> 添加链接
                  </Button>
                </div>

                {customPlatformLinks.length > 0 ? (
                  <div className="space-y-2">
                    {customPlatformLinks.map((link, index) => {
                      const previewUrl = normalizeCustomPlatformLinkUrl(link.url)
                      return (
                        <div key={`custom-link-${index}`} className={`${bookPanelClass} p-3`}>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[9rem_minmax(0,1fr)_auto_auto] sm:items-center">
                            <Input
                              type="text"
                              value={link.label}
                              onChange={(e) =>
                                handleCustomPlatformLinkChange(index, 'label', e.target.value)
                              }
                              maxLength={CONTENT_LIMITS.music.customPlatformLabel}
                              placeholder="平台名称，例如 Bilibili"
                              className={bookCompactInputClass}
                            />
                            <Input
                              type="text"
                              value={link.url}
                              onChange={(e) =>
                                handleCustomPlatformLinkChange(index, 'url', e.target.value)
                              }
                              maxLength={CONTENT_LIMITS.music.customPlatformUrl}
                              placeholder="链接地址"
                              className={bookCompactInputClass}
                            />
                            {previewUrl ? (
                              <IconButton asChild variant="ghost" aria-label="打开自定义平台链接">
                                <a
                                  href={previewUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  aria-label="打开自定义平台链接"
                                >
                                  <ExternalLink size={14} />
                                </a>
                              </IconButton>
                            ) : (
                              <span aria-hidden="true" className="hidden h-9 w-9 sm:block" />
                            )}
                            <IconButton
                              variant="ghost"
                              type="button"
                              onClick={() => handleRemoveCustomPlatformLink(index)}
                              aria-label="删除自定义平台链接"
                            >
                              <Trash2 size={14} />
                            </IconButton>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="rounded border border-dashed border-[var(--book-ink-line)] bg-[var(--book-panel-bg)] px-3 py-4 text-center text-xs text-text-muted">
                    暂无自定义平台链接
                  </div>
                )}
              </div>
            </div>
          </BookEditorSection>
        </FieldGroup>

        {isEdit && song && (
          <div className={`${bookPanelClass} p-3`}>
            <div className="flex items-center gap-3">
              <SmartImage
                src={song.coverThumbnail || song.cover}
                alt="封面"
                className="h-12 w-12 rounded border border-[var(--book-ink-line)]"
                fallback={<CoverPlaceholder icon={<Music size={14} />} label="无封面" />}
              />
              <div className="min-w-0">
                <p className="text-sm font-medium text-text-primary truncate">{song.title}</p>
                <p className="text-xs text-text-muted truncate">
                  {formatMusicCredits(song.artists, '未知歌手')}
                </p>
                <p className="text-xs text-text-muted mt-0.5">docId: {song.docId}</p>
              </div>
            </div>
          </div>
        )}
        {feedback.message && (
          <p role="alert" className="theme-text-error">
            {feedback.message}
          </p>
        )}
      </FormModal>

      {match.open && matchingPlatform && (
        <MatchSuggestionModal
          open={true}
          onClose={() => match.setOpen(false)}
          title={formData.title}
          artist={formatMusicCredits(normalizeStringListInput(formData.artists), '未知歌手')}
          targetPlatform={matchingPlatform}
          existingPlatformId={platformSourceIds[matchingPlatform]}
          onSelect={(sourceId) => handleMatchSelect(matchingPlatform, sourceId)}
        />
      )}
    </>
  )
}
