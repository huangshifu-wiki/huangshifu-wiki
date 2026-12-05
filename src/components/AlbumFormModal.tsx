import { useFormFeedback } from '@/src/hooks/useFormFeedback'
import {
  Button,
  FieldGroup,
  IconButton,
  Input,
  RadioGroup,
  RadioGroupItem,
  Select,
  TagInput,
  Textarea,
} from '@/src/components/ui'
import {
  UNSAVED_CHANGES_CONFIRM_OPTIONS,
  useUnsavedChangesGuard,
} from '@/src/hooks/useUnsavedChangesGuard'
import React, { useEffect, useState } from 'react'

import { ExternalLink, Plus, Trash2 } from '@/src/components/icons'
import { apiPatch, apiPost, invalidateMusicApiCaches } from '../lib/apiClient'
import { CONTENT_LIMITS } from '../lib/contentLimits'
import { useTagSuggestions } from '../hooks/useTagSuggestions'
import {
  getMusicPlatformLabel,
  getPlatformExternalUrl,
  isMusicPlatform,
  MUSIC_PLATFORM_OPTIONS,
} from '../lib/musicPlatformUrls'
import type { Platform } from '../types/common'
import type { AdminDataItem } from '../types/entities'
import type { DuplicateAlbumSourceWarning } from '../types/api'
import { useDialog } from './Dialog'
import {
  validateMaxLength,
  validateTags,
  validateUrl,
  type ClientValidationError,
} from '../lib/clientValidation'
import { useToast } from './Toast'
import { BookEditorSection, BookFormField, bookCompactInputClass } from './BookEditor'
import { FormModal } from './Modal/FormModal'

interface AlbumFormData {
  title: string
  artist: string
  releaseDate: string
  description: string
  tags: string[]
}

interface AlbumSourceDraft {
  key: string
  platform: Platform
  sourceId: string
  sourceUrl: string | null
  isPrimary: boolean
}

export interface AlbumFormModalProps {
  open: boolean
  presentation?: 'short' | 'task'
  mode: 'create' | 'edit'
  album: AdminDataItem | null
  onClose: () => void
  onSuccess: () => void | Promise<void>
}

const emptyFormData: AlbumFormData = {
  title: '',
  artist: '',
  releaseDate: '',
  description: '',
  tags: [],
}

const isAlbumSource = (
  value: unknown
): value is {
  id?: string
  platform: Platform
  sourceId: string
  sourceUrl?: string | null
  isPrimary?: boolean
} => {
  if (!value || typeof value !== 'object') return false
  if (!('platform' in value) || !('sourceId' in value)) return false
  return (
    typeof value.platform === 'string' &&
    isMusicPlatform(value.platform) &&
    typeof value.sourceId === 'string'
  )
}

const createSourceDraft = (key: string, platform: Platform): AlbumSourceDraft => ({
  key,
  platform,
  sourceId: '',
  sourceUrl: null,
  isPrimary: false,
})

const createEmptySources = (): AlbumSourceDraft[] =>
  MUSIC_PLATFORM_OPTIONS.map(({ value: platform }) =>
    createSourceDraft(`new-${platform}`, platform)
  )

const readSources = (album: AdminDataItem | null): AlbumSourceDraft[] => {
  const sourceItems = Array.isArray(album?.sources) ? album.sources : []
  const sources = sourceItems.flatMap((item, index) => {
    if (!isAlbumSource(item)) return []
    return [
      {
        key: item.id || `${item.platform}-${index}`,
        platform: item.platform,
        sourceId: item.sourceId,
        sourceUrl: item.sourceUrl || null,
        isPrimary: item.isPrimary === true,
      },
    ]
  })
  return sources.length ? sources : createEmptySources()
}

export const AlbumFormModal = ({
  open,
  mode,
  album,
  onClose,
  onSuccess,
  presentation,
}: AlbumFormModalProps) => {
  const [formData, setFormData] = useState<AlbumFormData>({ ...emptyFormData })
  const [sources, setSources] = useState<AlbumSourceDraft[]>([])
  const [dirty, setDirty] = useState(false)
  const feedback = useFormFeedback()
  const guard = useUnsavedChangesGuard(open && dirty)
  const [saving, setSaving] = useState(false)
  const { show } = useToast()
  const dialog = useDialog()
  const isEdit = mode === 'edit'
  const tagSuggestions = useTagSuggestions('album', open)

  useEffect(() => {
    if (!open) return
    setDirty(false)
    feedback.clear()
    setFormData(
      isEdit && album
        ? {
            title: String(album.title || ''),
            artist: String(album.artist || ''),
            releaseDate: typeof album.releaseDate === 'string' ? album.releaseDate : '',
            description: typeof album.description === 'string' ? album.description : '',
            tags: Array.isArray(album.tags)
              ? album.tags.filter((tag): tag is string => typeof tag === 'string')
              : [],
          }
        : { ...emptyFormData }
    )
    setSources(isEdit ? readSources(album) : createEmptySources())
    setSaving(false)
  }, [album, isEdit, open])

  const requestClose = async () => {
    if (saving) return
    if (presentation !== 'task' && dirty) {
      const confirmed = await dialog.confirm(UNSAVED_CHANGES_CONFIRM_OPTIONS)
      if (!confirmed) return
      guard.markClean()
    }
    onClose()
  }

  const updateSource = (key: string, sourceId: string) => {
    setSources((previous) =>
      previous.map((source) =>
        source.key === key
          ? {
              ...source,
              sourceId,
              sourceUrl: source.sourceId.trim() === sourceId.trim() ? source.sourceUrl : null,
            }
          : source
      )
    )
  }

  const updateSourcePlatform = (key: string, platform: Platform) => {
    setSources((previous) =>
      previous.map((source) =>
        source.key === key ? { ...source, platform, sourceUrl: null } : source
      )
    )
  }

  const addSource = () => {
    setDirty(true)
    setSources((previous) => [
      ...previous,
      createSourceDraft(`new-${Date.now()}-${previous.length}`, MUSIC_PLATFORM_OPTIONS[0].value),
    ])
  }

  const removeSource = (key: string) => {
    setDirty(true)
    setSources((previous) => previous.filter((source) => source.key !== key))
  }

  const setPrimarySource = (key: string) => {
    setDirty(true)
    setSources((previous) =>
      previous.map((source) => ({ ...source, isPrimary: source.key === key }))
    )
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (saving) return
    const title = formData.title.trim()
    feedback.clear()
    if (!title) {
      feedback.report({ field: 'title', message: '请输入专辑标题' })
      return
    }
    const artist = formData.artist.trim()
    if (!artist) {
      feedback.report({ field: 'artist', message: '请输入艺术家名称' })
      return
    }

    const normalizedSources = sources
      .map((source) => ({
        resourceType: 'album' as const,
        platform: source.platform,
        sourceId: source.sourceId.trim(),
        sourceUrl: source.sourceUrl,
        isPrimary: source.isPrimary,
      }))
      .filter((source) => source.sourceId)
    if (normalizedSources.length && !normalizedSources.some((source) => source.isPrimary)) {
      normalizedSources[0].isPrimary = true
    }

    const validationError =
      validateTags(
        formData.tags,
        'tags',
        '标签',
        CONTENT_LIMITS.music.tags,
        CONTENT_LIMITS.music.tag
      ) ||
      validateMaxLength(title, 'title', '专辑标题', CONTENT_LIMITS.album.title) ||
      validateMaxLength(artist, 'artist', '艺术家', CONTENT_LIMITS.album.artist) ||
      validateMaxLength(
        formData.description,
        'description',
        '专辑简介',
        CONTENT_LIMITS.album.description
      ) ||
      normalizedSources.reduce<ClientValidationError | null>(
        (result, source) =>
          result ||
          validateMaxLength(
            source.sourceId,
            'sourceId',
            '来源 ID',
            CONTENT_LIMITS.album.sourceId
          ) ||
          validateUrl(source.sourceUrl, 'sourceUrl', '来源地址', CONTENT_LIMITS.url),
        null
      )
    if (validationError) {
      feedback.report(
        ['sourceId', 'sourceUrl'].includes(validationError.field)
          ? { ...validationError, field: 'sources' }
          : validationError
      )
      return
    }

    setSaving(true)
    const payload = {
      title,
      artist,
      description: formData.description.trim() || null,
      releaseDate: formData.releaseDate.trim() || null,
      tags: formData.tags,
      sources: normalizedSources,
    }
    try {
      let duplicateSources: DuplicateAlbumSourceWarning[] = []
      if (isEdit && album?.docId) {
        const result = await apiPatch<{ duplicates?: DuplicateAlbumSourceWarning[] }>(
          `/api/albums/${album.docId}`,
          payload
        )
        duplicateSources = result?.duplicates || []
      } else {
        const result = await apiPost<{ duplicates?: DuplicateAlbumSourceWarning[] }>(
          '/api/albums',
          payload
        )
        duplicateSources = result?.duplicates || []
      }
      invalidateMusicApiCaches()
      if (duplicateSources.length) {
        const message = duplicateSources
          .map(
            (duplicate) =>
              `${getMusicPlatformLabel(duplicate.platform)} ID ${duplicate.sourceId} 已被专辑「${duplicate.album.title}」使用，已保存为共享引用`
          )
          .join('；')
        const confirmed = await dialog.confirm({
          title: '平台ID重复提醒',
          message,
          confirmText: '知道了',
          cancelText: null,
          variant: 'info',
        })
        if (!confirmed) show(isEdit ? '专辑已更新' : '专辑已创建')
      } else {
        show(isEdit ? '专辑已更新' : '专辑已创建')
      }
      guard.markClean()
      await onSuccess()
    } catch (error) {
      feedback.failure(error, isEdit ? '更新专辑失败' : '创建专辑失败')
    } finally {
      setSaving(false)
    }
  }

  return (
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
      title={isEdit ? '编辑专辑' : '添加专辑'}
      subtitle={isEdit ? '修改专辑基本信息和平台来源' : '手动创建新专辑'}
      onSubmit={handleSubmit}
      submitText={isEdit ? '保存' : '创建'}
      loading={saving}
      maxWidth="max-w-3xl"
    >
      <BookEditorSection title="基础信息" className="border-t-0 pt-0">
        <div className="space-y-4">
          <BookFormField
            label="专辑标题"
            htmlFor="album-form-title"
            error={feedback.fieldError('title')}
            required
          >
            <Input
              id="album-form-title"
              name="title"
              type="text"
              value={formData.title}
              onChange={(event) => setFormData((prev) => ({ ...prev, title: event.target.value }))}
              maxLength={CONTENT_LIMITS.album.title}
              placeholder="专辑名称"
              className={bookCompactInputClass}
            />
          </BookFormField>
          <BookFormField
            label="艺术家"
            htmlFor="album-form-artist"
            error={feedback.fieldError('artist')}
            required
          >
            <Input
              id="album-form-artist"
              name="artist"
              type="text"
              value={formData.artist}
              onChange={(event) => setFormData((prev) => ({ ...prev, artist: event.target.value }))}
              maxLength={CONTENT_LIMITS.album.artist}
              placeholder="艺术家名称"
              className={bookCompactInputClass}
            />
          </BookFormField>
          <BookFormField
            label="发行日期"
            htmlFor="album-form-release-date"
            error={feedback.fieldError('releaseDate')}
          >
            <Input
              id="album-form-release-date"
              name="releaseDate"
              type="date"
              value={formData.releaseDate}
              onChange={(event) =>
                setFormData((prev) => ({ ...prev, releaseDate: event.target.value }))
              }
              className={bookCompactInputClass}
            />
          </BookFormField>
          <BookFormField
            label="标签（可选，回车添加）"
            htmlFor="album-tags"
            error={feedback.fieldError('tags')}
          >
            <TagInput
              id="album-tags"
              name="tags"
              value={formData.tags}
              onChange={(tags) => {
                setDirty(true)
                feedback.correct('tags')
                setFormData((prev) => ({ ...prev, tags }))
              }}
              suggestions={tagSuggestions}
              placeholder="输入标签后按回车添加"
            />
          </BookFormField>
          <BookFormField
            label="专辑简介"
            htmlFor="album-form-description"
            error={feedback.fieldError('description')}
          >
            <Textarea
              id="album-form-description"
              name="description"
              value={formData.description}
              onChange={(event) =>
                setFormData((prev) => ({ ...prev, description: event.target.value }))
              }
              maxLength={CONTENT_LIMITS.album.description}
              placeholder="专辑简介（可选）"
              rows={5}
              className={`${bookCompactInputClass} resize-none`}
            />
          </BookFormField>
        </div>
      </BookEditorSection>
      <FieldGroup name="sources" aria-label="平台来源" error={feedback.fieldError('sources')}>
        <BookEditorSection title="平台来源">
          <RadioGroup
            value={sources.find((item) => item.isPrimary)?.key ?? ''}
            onValueChange={setPrimarySource}
            aria-label="主来源"
            className="space-y-2"
          >
            {sources.map((source, index) => {
              const platformOption = MUSIC_PLATFORM_OPTIONS.find(
                (option) => option.value === source.platform
              )
              const platformLabel = platformOption?.label || source.platform
              const sourceId = source.sourceId.trim()
              return (
                <div
                  key={source.key}
                  className="grid grid-cols-[7rem_minmax(0,1fr)_auto_auto] items-center gap-2"
                >
                  <Select
                    value={source.platform}
                    onChange={(event) => {
                      const option = MUSIC_PLATFORM_OPTIONS.find(
                        (item) => item.value === event.target.value
                      )
                      if (option) updateSourcePlatform(source.key, option.value)
                    }}
                    aria-label={`来源平台 ${index + 1}`}
                    className={bookCompactInputClass}
                  >
                    {MUSIC_PLATFORM_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                  <Input
                    type="text"
                    value={source.sourceId}
                    onChange={(event) => updateSource(source.key, event.target.value)}
                    maxLength={CONTENT_LIMITS.album.sourceId}
                    placeholder={`${platformLabel} 专辑来源 ID`}
                    aria-label={`${platformLabel}来源 ID ${index + 1}`}
                    className={bookCompactInputClass}
                  />
                  {sourceId ? (
                    <IconButton asChild variant="ghost" aria-label={`打开${platformLabel}`}>
                      <a
                        href={getPlatformExternalUrl(source.platform, sourceId) || '#'}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink size={15} />
                      </a>
                    </IconButton>
                  ) : (
                    <span className="h-9 w-9" />
                  )}
                  <div className="flex items-center gap-1">
                    <RadioGroupItem value={source.key} label="主来源" />
                    <IconButton
                      type="button"
                      variant="ghost"
                      onClick={() => removeSource(source.key)}
                      aria-label={`删除来源 ${index + 1}`}
                    >
                      <Trash2 size={14} />
                    </IconButton>
                  </div>
                </div>
              )
            })}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={addSource}
              leftIcon={<Plus size={14} />}
            >
              添加平台来源
            </Button>
          </RadioGroup>
        </BookEditorSection>
      </FieldGroup>
      {feedback.message && (
        <p role="alert" className="theme-text-error">
          {feedback.message}
        </p>
      )}
    </FormModal>
  )
}

export default AlbumFormModal
