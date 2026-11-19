import React, { useEffect, useRef, useState } from 'react'
import { clsx } from 'clsx'
import { Image as ImageIcon, Upload, X } from '@/src/components/icons'
import {
  Button,
  IconButton,
  Input,
  SegmentedControl,
  TagInput,
  Textarea,
} from '@/src/components/ui'
import { useTagSuggestions } from '../hooks/useTagSuggestions'
import { useFileDropZone } from '../hooks/useFileDropZone'
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard'
import { apiDelete, apiPost, apiPut } from '../lib/apiClient'
import { validateMaxLength, validateRequiredText, validateTags } from '../lib/clientValidation'
import { CONTENT_LIMITS } from '../lib/contentLimits'
import { validateContentLinks } from '../lib/contentLinks'
import { getErrorMessage } from '../lib/errorHandler'
import {
  COVER_IMAGE_ACCEPT,
  formatUploadLimitWithSize,
  isAllowedCoverImage,
  UPLOAD_MAX_FILE_SIZE_BYTES,
} from '../lib/uploadLimits'
import { isValidVideoTimeString, VIDEO_PLATFORM_LINK_RULES } from '../lib/videoFormat'
import { getCoverImageSrc } from '../utils/imageFormat'
import { uploadImageWithStrategy } from '../services/imageService'
import type { AdminDataItem, ContentLink } from '../types/entities'
import { hasFormChanges } from '../utils/formDirty'
import { BookEditorSection, BookFormField, bookPanelClass } from './BookEditor'
import { CoverPlaceholder } from './CoverPlaceholder'
import { useDialog } from './Dialog'
import { LinkRowsEditor } from './LinkRowsEditor'
import { FormModal } from './Modal/FormModal'
import { SmartImage } from './SmartImage'
import { UploadProgressOverlay } from './UploadProgressOverlay'
import { useToast } from './Toast'

type VideoTimeMode = 'datetime' | 'date' | 'none'

type CoverUploadState = {
  previewUrl: string
  progress: number
}

interface VideoFormDraft {
  title: string
  platforms: ContentLink[]
  timeMode: VideoTimeMode
  videoTime: string
  description: string
  note: string
  tags: string[]
  coverAssetId: string | null
  coverUrl: string | null
}

interface AdminVideoFormModalProps {
  video: AdminDataItem | null
  onClose: () => void
  onSuccess: () => void
}

const VIDEO_TIME_MODE_OPTIONS = [
  { value: 'datetime', label: '日期时间' },
  { value: 'date', label: '仅日期' },
  { value: 'none', label: '暂不填写' },
] as const

const createEmptyDraft = (): VideoFormDraft => ({
  title: '',
  platforms: [{ label: '', url: '' }],
  timeMode: 'none',
  videoTime: '',
  description: '',
  note: '',
  tags: [],
  coverAssetId: null,
  coverUrl: null,
})

function inferTimeMode(videoTime: string | null | undefined): VideoTimeMode {
  if (!videoTime || !videoTime.trim()) return 'none'
  return videoTime.includes('T') ? 'datetime' : 'date'
}

function createDraftFromVideo(video: AdminDataItem): VideoFormDraft {
  const rawTime = typeof video.videoTime === 'string' ? video.videoTime.trim() : ''
  const coverUrl = getCoverImageSrc({
    coverUrl: typeof video.coverUrl === 'string' ? video.coverUrl : null,
    coverThumbnailUrl: typeof video.coverThumbnailUrl === 'string' ? video.coverThumbnailUrl : null,
  })

  return {
    title: typeof video.title === 'string' ? video.title : '',
    platforms: video.platforms ?? [],
    timeMode: inferTimeMode(rawTime),
    videoTime: rawTime,
    description: typeof video.description === 'string' ? video.description : '',
    note: typeof video.note === 'string' ? video.note : '',
    tags: Array.isArray(video.tags)
      ? video.tags.filter((tag): tag is string => typeof tag === 'string')
      : [],
    coverAssetId: typeof video.coverAssetId === 'string' ? video.coverAssetId : null,
    coverUrl: coverUrl || null,
  }
}

const releaseDraftCover = (assetId: string | null) => {
  if (assetId) void apiDelete(`/api/uploads/assets/${assetId}`).catch(() => undefined)
}

export const AdminVideoFormModal = ({ video, onClose, onSuccess }: AdminVideoFormModalProps) => {
  const isEdit = video !== null
  const { show } = useToast()
  const dialog = useDialog()
  const tagSuggestions = useTagSuggestions('video')
  const [baseline] = useState(() => (video ? createDraftFromVideo(video) : createEmptyDraft()))
  const [draft, setDraft] = useState(baseline)
  const [saving, setSaving] = useState(false)
  const [coverUpload, setCoverUpload] = useState<CoverUploadState | null>(null)
  const coverInputRef = useRef<HTMLInputElement | null>(null)
  const coverUploadControllerRef = useRef<AbortController | null>(null)
  const pendingCoverAssetId = useRef<string | null>(null)
  const closePendingRef = useRef(false)
  const unmountedRef = useRef(false)

  const isCoverUploading = coverUpload !== null
  const isDirty = hasFormChanges(draft, baseline)
  const unsavedGuard = useUnsavedChangesGuard(isDirty)

  useEffect(() => {
    unmountedRef.current = false
    return () => {
      unmountedRef.current = true
      coverUploadControllerRef.current?.abort()
      coverUploadControllerRef.current = null
      releaseDraftCover(pendingCoverAssetId.current)
      pendingCoverAssetId.current = null
    }
  }, [])

  const patchDraft = (patch: Partial<VideoFormDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }))
  }

  const handleTimeModeChange = (nextMode: string) => {
    const modeValue = nextMode as VideoTimeMode
    setDraft((prev) => {
      if (modeValue === 'none') {
        return { ...prev, timeMode: 'none', videoTime: '' }
      }
      if (modeValue === 'date') {
        const nextDate = prev.videoTime.includes('T') ? prev.videoTime.slice(0, 10) : prev.videoTime
        return { ...prev, timeMode: 'date', videoTime: nextDate }
      }
      const nextDateTime =
        prev.videoTime && !prev.videoTime.includes('T')
          ? `${prev.videoTime.slice(0, 10)}T00:00`
          : prev.videoTime
      return { ...prev, timeMode: 'datetime', videoTime: nextDateTime }
    })
  }

  const startCoverUpload = async (file: File) => {
    if (!isAllowedCoverImage(file)) {
      show('请选择 jpg、png、gif、webp 或 bmp 图片', { variant: 'error' })
      return
    }
    if (file.size > UPLOAD_MAX_FILE_SIZE_BYTES) {
      show(`图片大小不能超过 ${formatUploadLimitWithSize()}`, { variant: 'error' })
      return
    }

    coverUploadControllerRef.current?.abort()
    const previewUrl = URL.createObjectURL(file)
    const controller = new AbortController()
    coverUploadControllerRef.current = controller
    setCoverUpload({ previewUrl, progress: 1 })
    try {
      const result = await uploadImageWithStrategy(file, {
        type: 'cover',
        reuseExisting: false,
        signal: controller.signal,
        onProgress: (progress) => {
          if (!controller.signal.aborted) {
            const percent = Math.max(1, Math.min(100, Math.round(progress)))
            setCoverUpload({ previewUrl, progress: percent })
          }
        },
      })

      if (controller.signal.aborted) {
        releaseDraftCover(result.assetId)
        return
      }

      releaseDraftCover(pendingCoverAssetId.current)
      pendingCoverAssetId.current = result.assetId
      patchDraft({ coverAssetId: result.assetId, coverUrl: result.url })
      show('封面已上传')
    } catch (error) {
      if (!controller.signal.aborted) {
        show(getErrorMessage(error, '上传封面失败'), { variant: 'error' })
      }
    } finally {
      URL.revokeObjectURL(previewUrl)
      if (coverUploadControllerRef.current === controller) {
        coverUploadControllerRef.current = null
        setCoverUpload(null)
      }
    }
  }

  const handleCoverChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) void startCoverUpload(file)
  }

  const { activeZone, rootHandlers } = useFileDropZone({
    enabled: !saving && !isCoverUploading,
    onFiles: (files, zone) => {
      if (zone === 'cover' && files[0]) void startCoverUpload(files[0])
    },
  })

  const handleClose = async () => {
    if (saving || closePendingRef.current) return
    closePendingRef.current = true
    try {
      if (isDirty) {
        const confirmed = await dialog.confirm({
          title: '放弃修改？',
          message: '当前修改尚未保存，关闭后将丢失这些更改。',
          confirmText: '放弃修改',
          variant: 'warning',
        })
        if (!confirmed) return
      }
      unsavedGuard.markClean()
      onClose()
    } finally {
      closePendingRef.current = false
    }
  }

  const handleSubmit = async (event: React.SyntheticEvent) => {
    event.preventDefault()
    if (saving) return
    if (isCoverUploading) {
      show('封面正在上传中，请稍候', { variant: 'warning' })
      return
    }

    const title = draft.title.trim()
    const normalizedTime = draft.timeMode === 'none' ? null : draft.videoTime.trim() || null

    const validationError =
      validateRequiredText(title, 'title', '视频标题') ||
      validateMaxLength(title, 'title', '视频标题', CONTENT_LIMITS.video.title) ||
      validateContentLinks(draft.platforms, VIDEO_PLATFORM_LINK_RULES) ||
      validateMaxLength(
        draft.description,
        'description',
        '视频简介',
        CONTENT_LIMITS.video.description
      ) ||
      validateMaxLength(draft.note, 'note', '备注', CONTENT_LIMITS.video.note) ||
      validateTags(draft.tags, 'tags', '标签', CONTENT_LIMITS.video.tags, CONTENT_LIMITS.video.tag)

    if (validationError) {
      show(validationError.message, { variant: 'error' })
      return
    }

    if (normalizedTime && !isValidVideoTimeString(normalizedTime)) {
      show('日期时间格式无效，请使用有效的日期或日期时间', { variant: 'error' })
      return
    }

    setSaving(true)
    const payload = {
      title,
      platforms: draft.platforms,
      videoTime: normalizedTime,
      description: draft.description,
      note: draft.note,
      tags: draft.tags,
      coverAssetId: draft.coverAssetId,
    }

    // 请求期间由提交处理持有封面，卸载表单不会释放正在保存的资产。
    const submittedCover = pendingCoverAssetId.current
    pendingCoverAssetId.current = null
    try {
      if (isEdit && video?.id) {
        await apiPut(`/api/videos/${video.id}`, payload)
        show('视频已更新', { variant: 'success' })
      } else {
        await apiPost('/api/videos', payload)
        show('视频已创建', { variant: 'success' })
      }
      unsavedGuard.markClean()
      onSuccess()
      if (!unmountedRef.current) onClose()
    } catch (error) {
      if (unmountedRef.current) releaseDraftCover(submittedCover)
      else pendingCoverAssetId.current = submittedCover
      show(getErrorMessage(error, isEdit ? '更新视频失败' : '创建视频失败'), { variant: 'error' })
    } finally {
      setSaving(false)
    }
  }

  const coverDisplayUrl = coverUpload?.previewUrl || draft.coverUrl

  return (
    <FormModal
      open
      onClose={() => void handleClose()}
      title={isEdit ? '编辑视频' : '新增视频'}
      onSubmit={(event) => void handleSubmit(event)}
      submitText={isEdit ? '保存' : '创建'}
      cancelText="取消"
      loading={saving}
      submitDisabled={isCoverUploading}
      maxWidth="max-w-3xl"
    >
      <div
        inert={saving}
        className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_240px]"
        {...rootHandlers}
      >
        <div className="min-w-0 space-y-5">
          <BookFormField label="视频标题" htmlFor="video-title" required>
            <Input
              id="video-title"
              aria-label="视频标题"
              value={draft.title}
              maxLength={CONTENT_LIMITS.video.title}
              placeholder="输入视频标题"
              onChange={(event) => patchDraft({ title: event.target.value })}
            />
          </BookFormField>

          <BookFormField label="日期时间" htmlFor="video-time">
            <div className="space-y-2">
              <SegmentedControl
                value={draft.timeMode}
                options={VIDEO_TIME_MODE_OPTIONS}
                onValueChange={handleTimeModeChange}
                aria-label="日期时间填写方式"
              />
              {draft.timeMode !== 'none' && (
                <Input
                  id="video-time"
                  type={draft.timeMode === 'datetime' ? 'datetime-local' : 'date'}
                  aria-label={draft.timeMode === 'datetime' ? '视频日期时间' : '视频日期'}
                  value={draft.videoTime}
                  onChange={(event) => patchDraft({ videoTime: event.target.value })}
                />
              )}
            </div>
          </BookFormField>

          <BookEditorSection title="相关平台" className="pt-5">
            <LinkRowsEditor
              title="相关平台"
              values={draft.platforms}
              labelMaxLength={CONTENT_LIMITS.video.platform}
              urlPlaceholder="原视频链接（可选）"
              onChange={(platforms) => patchDraft({ platforms })}
            />
          </BookEditorSection>

          <BookEditorSection title="补充信息" className="pt-5">
            <div className="space-y-4">
              <BookFormField label="视频简介（可选）" htmlFor="video-description">
                <Textarea
                  id="video-description"
                  aria-label="视频简介"
                  rows={4}
                  value={draft.description}
                  maxLength={CONTENT_LIMITS.video.description}
                  placeholder="填写视频简介"
                  onChange={(event) => patchDraft({ description: event.target.value })}
                />
              </BookFormField>

              <BookFormField label="备注（公开展示给访客，可选）" htmlFor="video-note">
                <Textarea
                  id="video-note"
                  aria-label="备注"
                  rows={3}
                  value={draft.note}
                  maxLength={CONTENT_LIMITS.video.note}
                  placeholder="例如：录屏来源、字幕说明等，访客可见"
                  onChange={(event) => patchDraft({ note: event.target.value })}
                />
              </BookFormField>

              <BookFormField label="标签" htmlFor="video-tags">
                <TagInput
                  id="video-tags"
                  value={draft.tags}
                  onChange={(tags) => patchDraft({ tags })}
                  suggestions={[...tagSuggestions]}
                  maxLength={CONTENT_LIMITS.video.tag}
                  placeholder="输入标签后回车添加"
                />
              </BookFormField>
            </div>
          </BookEditorSection>
        </div>

        <aside className="min-w-0">
          <section
            data-file-drop-zone="cover"
            className={clsx(
              'min-w-0 p-4',
              bookPanelClass,
              activeZone === 'cover' && '!border-dashed !border-brand-gold'
            )}
          >
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-text-primary">
              <ImageIcon size={15} className="text-brand-gold" />
              封面（可选）
            </h3>
            <div className="relative mb-3 aspect-video overflow-hidden rounded border border-[var(--book-ink-line)] bg-surface-alt">
              {coverDisplayUrl ? (
                <SmartImage
                  src={coverDisplayUrl}
                  alt="视频封面"
                  className="h-full w-full object-cover"
                />
              ) : (
                <CoverPlaceholder icon={<ImageIcon size={20} />} label="无封面" />
              )}
              {coverUpload && (
                <UploadProgressOverlay
                  label={coverUpload.progress === 100 ? '封面处理中' : '封面上传中'}
                  progress={coverUpload.progress}
                  status={coverUpload.progress === 100 ? 'processing' : 'uploading'}
                />
              )}
              {activeZone === 'cover' && (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 rounded border-2 border-dashed border-brand-gold bg-[var(--book-panel-bg-strong)]/85 text-center">
                  <p className="text-xs font-bold text-text-primary">松开鼠标上传封面</p>
                </div>
              )}
            </div>

            <div className="flex gap-2">
              <Button
                variant="secondary"
                className="flex-1"
                type="button"
                onClick={() => coverInputRef.current?.click()}
                disabled={saving || isCoverUploading}
              >
                <Upload size={14} />
                {isCoverUploading ? '上传中...' : '上传封面'}
              </Button>
              {draft.coverUrl && (
                <IconButton
                  variant="secondary"
                  type="button"
                  aria-label="清除封面"
                  disabled={saving}
                  onClick={() => {
                    coverUploadControllerRef.current?.abort()
                    coverUploadControllerRef.current = null
                    releaseDraftCover(pendingCoverAssetId.current)
                    pendingCoverAssetId.current = null
                    setCoverUpload(null)
                    patchDraft({ coverAssetId: null, coverUrl: null })
                  }}
                >
                  <X size={14} />
                </IconButton>
              )}
            </div>
            <p className="mt-2 text-xs text-text-muted">支持点击上传或拖拽图片到封面区域</p>
            <Input
              ref={coverInputRef}
              type="file"
              accept={COVER_IMAGE_ACCEPT}
              className="hidden"
              onChange={handleCoverChange}
            />
          </section>
        </aside>
      </div>
    </FormModal>
  )
}
