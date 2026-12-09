import {
  Button,
  Field,
  FieldGroup,
  IconButton,
  Input,
  LoadErrorState,
  TagInput,
  Textarea,
} from '@/src/components/ui'
import { useFormFeedback } from '@/src/hooks/useFormFeedback'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useParams } from 'react-router-dom'
import { ChevronDown, Plus, Save, Send, Trash2 } from '@/src/components/icons'
import { clsx } from 'clsx'
import { useAuth } from '../context/AuthContext'
import { CharacterCount } from '../components/CharacterCount'
import {
  BookDangerZone,
  BookEditorActions,
  BookEditorSection,
  BookEditorShell,
  BookEmptyState,
  BookFormField,
  bookCompactInputClass,
  bookInputClass,
} from '../components/BookEditor'
import { LocationTagInput } from '../components/LocationTagInput'
import { LinkRowsEditor } from '../components/LinkRowsEditor'
import MarkdownEditor from '../components/MarkdownEditor'
import { SmartImage } from '../components/SmartImage'
import { FormModal } from '../components/Modal/FormModal'
import { useDialog } from '../components/Dialog'
import { useToast } from '../components/Toast'
import {
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  apiUpload,
  invalidateApiCacheByPrefix,
} from '../lib/apiClient'
import { CONTENT_LIMITS } from '../lib/contentLimits'
import { normalizeContentLinks, validateContentLinks } from '../lib/contentLinks'
import { splitTagsInput } from '../lib/contentUtils'
import { useTagSuggestions } from '../hooks/useTagSuggestions'
import { useFileDropZone } from '../hooks/useFileDropZone'
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard'
import { useContentEditorNavigation } from '../hooks/useContentEditorNavigation'
import { hasFormChanges } from '../utils/formDirty'
import { toLocalDateInputValue } from '../lib/dateUtils'
import { useI18n } from '../lib/i18n'
import { validateMaxLength, validateRequiredText, validateTags } from '../lib/clientValidation'
import {
  shouldWaitForAnyGalleryThumbnail,
  THUMBNAIL_POLL_DEDUP_OPTIONS,
  THUMBNAIL_POLL_INTERVAL_MS,
  THUMBNAIL_POLL_MAX_ATTEMPTS,
} from '../lib/galleryThumbnails'
import { formatUploadLimitWithSize, UPLOAD_MAX_FILE_SIZE_BYTES } from '../lib/uploadLimits'
import { findExistingImageMapByMd5, getImagePreference } from '../services/imageService'
import { runInBatches } from '../utils/asyncBatch'
import { calculateFileMd5Hex } from '../utils/fileMd5'
import type {
  GalleryCreateResponse,
  GalleryDetailResponse,
  UploadFileResponse,
  UploadSessionResponse,
} from '../types/api'
import type { ContentLink, GalleryImageItem, GalleryItem } from '../types/entities'

type EditableGalleryImage = GalleryImageItem & {
  clientId: string
  pendingFile?: File
  isPending?: boolean
}

type GalleryDraft = {
  title: string
  description: string
  tagsText: string
  relatedLinks: ContentLink[]
  eventDate: string
  locationName: string | null
  locationCode: string | null
  copyrightText: string
  images: EditableGalleryImage[]
}

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp']
const UPLOAD_BATCH_SIZE = 3

const toEditableImage = (image: GalleryImageItem): EditableGalleryImage => ({
  ...image,
  clientId: image.id,
})

const getThumbnailSrc = (image: Pick<GalleryImageItem, 'thumbnailUrl' | 'url'>) =>
  image.thumbnailUrl || image.url || ''

const createPendingImage = (file: File): EditableGalleryImage => ({
  clientId: `pending-${Math.random().toString(36).slice(2, 10)}`,
  assetId: null,
  id: '',
  url: URL.createObjectURL(file),
  name: file.name,
  mimeType: file.type || null,
  sizeBytes: file.size,
  pendingFile: file,
  isPending: true,
})

const releasePendingImageUrls = (images: EditableGalleryImage[]) => {
  images.forEach((image) => {
    if (image.isPending) {
      URL.revokeObjectURL(image.url)
    }
  })
}

const createDraftFromGallery = (gallery: GalleryItem): GalleryDraft => ({
  title: gallery.title || '',
  description: gallery.description || '',
  tagsText: gallery.tags.join(', '),
  relatedLinks: gallery.relatedLinks,
  eventDate: gallery.eventDate || '',
  locationName: gallery.locationDetail || gallery.locationName || null,
  locationCode: gallery.locationCode || null,
  copyrightText: gallery.copyright || '',
  images: gallery.images.map(toEditableImage),
})

const createEmptyDraft = (): GalleryDraft => ({
  title: '',
  description: '',
  tagsText: '',
  relatedLinks: [],
  eventDate: toLocalDateInputValue(),
  locationName: null,
  locationCode: null,
  copyrightText: '',
  images: [],
})

const getGalleryPublicId = (gallery: GalleryItem) => gallery.slug || gallery.id

const mergeServerImagesIntoDraft = (
  draft: GalleryDraft,
  serverImages: GalleryImageItem[]
): GalleryDraft => {
  const serverImagesById = new Map(serverImages.map((image) => [image.id, toEditableImage(image)]))

  return {
    ...draft,
    images: draft.images.map((image) => {
      if (image.isPending || !image.id) return image
      return serverImagesById.get(image.id) || image
    }),
  }
}

const GalleryEdit = () => {
  const { galleryId } = useParams()
  const isCreating = !galleryId
  const { user, isAdmin, isBanned, loading: authLoading } = useAuth()
  const { show } = useToast()
  const dialog = useDialog()
  const { t } = useI18n()
  const { closeEditor, navigateAfterSave } = useContentEditorNavigation()
  const tagSuggestions = useTagSuggestions('gallery')

  const [gallery, setGallery] = useState<GalleryItem | null>(null)
  const [draft, setDraft] = useState<GalleryDraft | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<unknown | null>(null)
  const [retryNonce, setRetryNonce] = useState(0)
  const feedback = useFormFeedback()
  const [savingMode, setSavingMode] = useState<'draft' | 'pending' | null>(null)
  const [uploading, setUploading] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [deleteReason, setDeleteReason] = useState('')
  const [showAdvancedOptions, setShowAdvancedOptions] = useState(false)
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null)
  const [isGalleryAdminOnly, setIsGalleryAdminOnly] = useState(false)
  const [galleryAccessLoaded, setGalleryAccessLoaded] = useState(false)

  const addImagesInputRef = useRef<HTMLInputElement>(null)
  const addFolderInputRef = useRef<HTMLInputElement>(null)
  const draftRef = useRef<GalleryDraft | null>(null)
  const hasPendingThumbnails = shouldWaitForAnyGalleryThumbnail(gallery)

  // 基线在加载完成后建立，避免加载期误判为已修改
  const [baseline, setBaseline] = useState<GalleryDraft | null>(null)
  const isDirty = useMemo(
    () => draft !== null && baseline !== null && hasFormChanges(draft, baseline),
    [draft, baseline]
  )
  const guard = useUnsavedChangesGuard(isDirty)

  const applyDraft = (
    updater: GalleryDraft | null | ((prev: GalleryDraft | null) => GalleryDraft | null)
  ) => {
    const previous = draftRef.current
    const next =
      typeof updater === 'function'
        ? (updater as (value: GalleryDraft | null) => GalleryDraft | null)(previous)
        : updater
    draftRef.current = next
    setDraft(next)
  }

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

  useEffect(() => {
    let cancelled = false
    const fetchGallery = async () => {
      if (!galleryId) {
        setGallery(null)
        setLoadError(null)
        const empty = createEmptyDraft()
        applyDraft((prev) => {
          if (prev) releasePendingImageUrls(prev.images)
          return empty
        })
        setBaseline(empty)
        setLoading(false)
        return
      }

      setLoading(true)
      setLoadError(null)
      try {
        const data = await apiGet<GalleryDetailResponse>(`/api/galleries/${galleryId}`)
        if (cancelled) return
        setGallery(data.gallery)
        const loadedDraft = createDraftFromGallery(data.gallery)
        applyDraft((prev) => {
          if (prev) releasePendingImageUrls(prev.images)
          return loadedDraft
        })
        setBaseline(loadedDraft)
      } catch (error) {
        if (!cancelled) {
          console.error('Fetch editable gallery error:', error)
          setGallery(null)
          setLoadError(error)
          applyDraft(null)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void fetchGallery()
    return () => {
      cancelled = true
    }
  }, [galleryId, retryNonce])

  useEffect(() => {
    if (isCreating || !galleryId || !hasPendingThumbnails) return

    const abortController = new AbortController()
    let attempts = 0
    let stopped = false
    let timeoutId: number | undefined

    const poll = async () => {
      attempts += 1
      try {
        const data = await apiGet<GalleryDetailResponse>(
          `/api/galleries/${galleryId}`,
          undefined,
          THUMBNAIL_POLL_DEDUP_OPTIONS,
          abortController.signal
        )
        if (!stopped) {
          setGallery((prev) => (prev ? { ...prev, images: data.gallery.images } : data.gallery))
          applyDraft((prev) =>
            prev ? mergeServerImagesIntoDraft(prev, data.gallery.images) : prev
          )
          // 服务端缩略图变化不属于用户修改，基线同步合并避免误报
          setBaseline((prev) =>
            prev ? mergeServerImagesIntoDraft(prev, data.gallery.images) : prev
          )
        }
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          console.error('Poll editable gallery thumbnails error:', error)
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
  }, [galleryId, hasPendingThumbnails, isCreating])

  useEffect(
    () => () => {
      if (draftRef.current) {
        releasePendingImageUrls(draftRef.current.images)
      }
    },
    []
  )

  useEffect(() => {
    setDeleteReason('')
    setShowAdvancedOptions(false)
  }, [galleryId, gallery?.authorUid])

  const canManage = Boolean(
    user &&
    !isBanned &&
    (isCreating
      ? !isGalleryAdminOnly || isAdmin
      : gallery && (isAdmin || (!isGalleryAdminOnly && gallery.authorUid === user.uid)))
  )

  const uploadFileToSession = async (sessionId: string, file: File) => {
    const formData = new FormData()
    formData.append('file', file)

    const preference = await getImagePreference()
    const useTripleStorage = preference.strategy === 's3' || preference.strategy === 'external'

    const url = new URL(`/api/uploads/sessions/${sessionId}/files`, window.location.origin)
    if (useTripleStorage) {
      url.searchParams.set('tripleStorage', 'true')
    }

    return apiUpload<UploadFileResponse>(url.toString(), formData)
  }

  const appendPendingFiles = (fileList: FileList | File[]) => {
    if (!draftRef.current || !canManage || uploading || savingMode) return

    const files = Array.from(fileList)
    const invalidFiles: string[] = []
    const validImages: EditableGalleryImage[] = []

    files.forEach((file) => {
      if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
        invalidFiles.push(`${file.name} (${t('gallery.unsupportedFileType')})`)
        return
      }
      if (file.size > UPLOAD_MAX_FILE_SIZE_BYTES) {
        invalidFiles.push(
          `${file.name} (${t('gallery.fileTooLarge', { maxSize: formatUploadLimitWithSize() })})`
        )
        return
      }
      validImages.push(createPendingImage(file))
    })

    if (invalidFiles.length) {
      feedback.report({
        field: 'images',
        message: `${t('gallery.filesCannotAdd')}${invalidFiles.slice(0, 3).join(', ')}${invalidFiles.length > 3 ? '…' : ''}`,
      })
    } else if (validImages.length) feedback.correct('images')
    if (!validImages.length) return

    applyDraft((prev) => (prev ? { ...prev, images: [...prev.images, ...validImages] } : prev))
    show(t('gallery.imagesAdded', { count: validImages.length }))
  }

  const handleAddImages = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    if (!files.length) return
    if (isCreating && !draftRef.current?.title) {
      const firstPath =
        (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath || ''
      const folderName = firstPath.split('/')[0]
      if (folderName) {
        applyDraft((prev) => (prev ? { ...prev, title: folderName } : prev))
      }
    }
    appendPendingFiles(files)
  }

  const handleDeleteImage = (index: number) => {
    const currentDraft = draftRef.current
    if (!currentDraft || !canManage) return

    const image = currentDraft.images[index]
    if (!image?.clientId) {
      show(t('gallery.cannotDeleteImage'), { variant: 'error' })
      return
    }

    if (image.isPending) {
      URL.revokeObjectURL(image.url)
    }

    applyDraft((prev) =>
      prev
        ? { ...prev, images: prev.images.filter((_, currentIndex) => currentIndex !== index) }
        : prev
    )
    show(image.isPending ? t('gallery.pendingImageRemoved') : t('gallery.markedForDeletion'))
  }

  const handleReorder = (fromIndex: number, toIndex: number) => {
    const currentDraft = draftRef.current
    if (!currentDraft || !canManage || fromIndex === toIndex) return

    const nextImages = [...currentDraft.images]
    const [moved] = nextImages.splice(fromIndex, 1)
    if (!moved) return
    nextImages.splice(toIndex, 0, moved)

    applyDraft((prev) => (prev ? { ...prev, images: nextImages } : prev))
  }

  const onThumbDragStart = (event: React.DragEvent<HTMLDivElement>, index: number) => {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(index))
    setDraggingIndex(index)
  }

  const onThumbDrop = (targetIndex: number) => {
    if (draggingIndex === null) return
    const sourceIndex = draggingIndex
    setDraggingIndex(null)
    handleReorder(sourceIndex, targetIndex)
  }

  const { isDraggingFiles, rootHandlers } = useFileDropZone({
    enabled: canManage,
    onFiles: appendPendingFiles,
  })

  const handleSave = async (status: 'draft' | 'pending') => {
    const currentDraft = draftRef.current
    if (!currentDraft || !canManage || savingMode || uploading) return
    if (!isCreating && (!gallery || !galleryId)) return

    feedback.clear()
    const validationError =
      validateRequiredText(currentDraft.title, 'title', '图集标题') ||
      validateMaxLength(currentDraft.title, 'title', '图集标题', CONTENT_LIMITS.gallery.title) ||
      validateMaxLength(
        currentDraft.description,
        'description',
        '图集描述',
        CONTENT_LIMITS.gallery.description
      ) ||
      validateMaxLength(
        currentDraft.copyrightText,
        'copyright',
        '版权信息',
        CONTENT_LIMITS.gallery.copyright
      ) ||
      validateTags(
        splitTagsInput(currentDraft.tagsText),
        'tags',
        '标签',
        CONTENT_LIMITS.gallery.tags,
        CONTENT_LIMITS.gallery.tag
      ) ||
      validateContentLinks(currentDraft.relatedLinks, {
        field: 'relatedLinks',
        label: '相关链接',
        labelLimit: CONTENT_LIMITS.gallery.relatedLinkLabel,
        maxItems: CONTENT_LIMITS.gallery.relatedLinks,
        allowInternalPath: true,
      })
    if (validationError) {
      feedback.report(validationError)
      return
    }
    if (currentDraft.images.length === 0) {
      feedback.report({ field: 'images', message: t('gallery.atLeastOneImage') })
      return
    }

    setSavingMode(status)
    let redirectTarget: string | null = null
    let pendingSessionId: string | null = null
    const uploadedAssetIds = new Set<string>()

    try {
      const pendingImages = currentDraft.images.filter(
        (image) => image.isPending && image.pendingFile
      )
      const assetIdByClientId = new Map<string, string>()
      const imageUrlByClientId = new Map<string, { url: string; name: string }>()

      if (pendingImages.length) {
        setUploading(true)
        const imageTaskByMd5 = new Map<
          string,
          Promise<{
            imageRef: { url: string; name: string }
            assetId: string
            shouldReleaseOnFailure: boolean
          }>
        >()
        let sessionId: string | null = null
        let sessionPromise: Promise<string> | null = null

        const ensureSession = async () => {
          if (sessionId) return sessionId
          if (!sessionPromise) {
            sessionPromise = apiPost<UploadSessionResponse>('/api/uploads/sessions', {
              maxFiles: pendingImages.length,
            }).then((sessionData) => {
              sessionId = sessionData.session.id
              pendingSessionId = sessionId
              return sessionId
            })
          }
          return sessionPromise
        }

        const processPendingImage = async (image: EditableGalleryImage) => {
          const file = image.pendingFile
          if (!file) return

          const md5 = await calculateFileMd5Hex(file)
          let imageTask = imageTaskByMd5.get(md5)
          if (!imageTask) {
            imageTask = (async () => {
              const existing = await findExistingImageMapByMd5(md5)
              if (existing && (existing.localUrl || existing.s3Url || existing.externalUrl)) {
                const claim = await apiPost<{ asset: UploadFileResponse['asset'] }>(
                  '/api/uploads/assets/reuse',
                  {
                    imageMapId: existing.id,
                    fileName: file.name,
                    mimeType: file.type || 'image/jpeg',
                    sizeBytes: file.size,
                  }
                )
                return {
                  assetId: claim.asset.id,
                  shouldReleaseOnFailure: false,
                  imageRef: {
                    url: existing.localUrl || existing.s3Url || existing.externalUrl || '',
                    name: image.name || file.name,
                  },
                }
              }

              const uploadResult = await uploadFileToSession(await ensureSession(), file)
              return {
                assetId: uploadResult.asset.id,
                shouldReleaseOnFailure: true,
                imageRef: {
                  url: uploadResult.tripleStorage?.localUrl || uploadResult.asset.publicUrl || '',
                  name: uploadResult.asset.fileName || image.name || file.name,
                },
              }
            })()
            imageTaskByMd5.set(md5, imageTask)
          }

          const result = await imageTask
          assetIdByClientId.set(image.clientId, result.assetId)
          // 仅登记本次新上传的会话资产，避免保存失败时误删他人共享复用的资产
          if (result.shouldReleaseOnFailure) uploadedAssetIds.add(result.assetId)
          imageUrlByClientId.set(image.clientId, result.imageRef)
        }

        await runInBatches(pendingImages, UPLOAD_BATCH_SIZE, processPendingImage)
        if (sessionId) await apiPost(`/api/uploads/sessions/${sessionId}/finalize`)
      }
      const imagesPayload = currentDraft.images
        .map((image) =>
          image.isPending
            ? assetIdByClientId.has(image.clientId)
              ? { assetId: assetIdByClientId.get(image.clientId)! }
              : imageUrlByClientId.get(image.clientId)
            : { imageId: image.id }
        )
        .filter(
          (
            image
          ): image is { imageId: string } | { assetId: string } | { url: string; name: string } =>
            Boolean(image)
        )
      const galleryMetadataPayload = {
        title: currentDraft.title,
        description: currentDraft.description,
        tags: splitTagsInput(currentDraft.tagsText),
        relatedLinks: normalizeContentLinks(currentDraft.relatedLinks),
        eventDate: currentDraft.eventDate || null,
        locationCode: currentDraft.locationCode,
        locationDetail: currentDraft.locationName,
        copyright: currentDraft.copyrightText.trim() || null,
        status,
      }

      if (isCreating) {
        const created = await apiPost<GalleryCreateResponse>('/api/galleries', {
          ...galleryMetadataPayload,
          images: imagesPayload,
        })

        const savedGallery = created.gallery
        if (!savedGallery?.id) {
          throw new Error('Create gallery failed')
        }

        releasePendingImageUrls(currentDraft.images)
        pendingSessionId = null
        uploadedAssetIds.clear()
        if (savedGallery.status === 'published') {
          show(t('gallery.galleryPublished'))
        } else if (savedGallery.status === 'pending') {
          show(t('gallery.reviewSubmitted'))
        } else if (savedGallery.status === 'draft') {
          show(t('gallery.draftSaved'))
        }

        invalidateApiCacheByPrefix('/api/galleries')
        redirectTarget = `/gallery/${getGalleryPublicId(savedGallery)}`
      } else {
        if (!gallery?.id) {
          throw new Error('Gallery id missing')
        }
        const result = await apiPatch<GalleryDetailResponse>(`/api/galleries/${gallery.id}`, {
          ...galleryMetadataPayload,
          images: imagesPayload,
        })
        const savedGallery = result.gallery
        releasePendingImageUrls(currentDraft.images)
        pendingSessionId = null
        uploadedAssetIds.clear()
        setGallery(savedGallery)
        applyDraft(createDraftFromGallery(savedGallery))

        if (savedGallery.status === 'published') {
          show(t('gallery.galleryUpdated'))
        } else if (savedGallery.status === 'pending') {
          show(t('gallery.reviewSubmitted'))
        } else if (savedGallery.status === 'draft') {
          show(t('gallery.draftSaved'))
        }

        invalidateApiCacheByPrefix('/api/galleries')
        redirectTarget = `/gallery/${getGalleryPublicId(savedGallery)}`
      }
    } catch (error) {
      if (pendingSessionId) {
        await apiDelete(`/api/uploads/sessions/${pendingSessionId}`).catch(() => undefined)
      }
      await Promise.all(
        [...uploadedAssetIds].map((assetId) =>
          apiDelete(`/api/uploads/assets/${assetId}`).catch(() => undefined)
        )
      )
      console.error('Save gallery error:', error)
      feedback.failure(
        error,
        status === 'draft'
          ? t('gallery.saveDraftFailed')
          : t(isAdmin ? 'gallery.publishFailed' : 'gallery.submitReviewFailed')
      )
      setUploading(false)
      setSavingMode(null)
    }

    if (redirectTarget) {
      guard.markClean()
      await navigateAfterSave(redirectTarget)
    }
  }

  const handleDelete = async () => {
    if (!galleryId || isCreating || !gallery || isDeleting) return
    if (!user || (gallery.authorUid !== user.uid && !isAdmin)) return

    const isSelfDelete = gallery.authorUid === user.uid
    feedback.clear()
    const reason = isSelfDelete ? null : deleteReason.trim()
    if (!isSelfDelete) {
      const reasonError = validateMaxLength(
        reason,
        'reason',
        '删除理由',
        CONTENT_LIMITS.gallery.reviewNote
      )
      if (reasonError) {
        feedback.report(reasonError)
        return
      }
    }
    if (!isSelfDelete && !reason) {
      feedback.report({ field: 'reason', message: t('gallery.deleteOtherReasonRequired') })
      return
    }

    const confirmed = await dialog.confirm({
      title: t('gallery.deleteGalleryTitle'),
      message: t('gallery.deleteGalleryConfirm', { title: gallery.title || galleryId }),
      confirmText: t('gallery.delete'),
      variant: 'danger',
    })
    if (!confirmed) return

    setIsDeleting(true)
    try {
      await apiDelete(`/api/galleries/${gallery.id}`, reason ? { reason } : {})
      invalidateApiCacheByPrefix('/api/galleries')
      show(t('gallery.galleryDeleted'), { variant: 'success' })
      guard.markClean()
      await navigateAfterSave('/gallery')
    } catch (error) {
      console.error('Error deleting gallery:', error)
      feedback.failure(error, t('gallery.deleteGalleryFailed'))
    } finally {
      setIsDeleting(false)
    }
  }

  const submitButtonText =
    savingMode === 'pending'
      ? t(isAdmin ? 'gallery.publishing' : 'gallery.submitting')
      : t(isAdmin ? 'gallery.publishGallery' : 'gallery.submitReview')

  const isEditorBusy = Boolean(savingMode) || uploading || isDeleting

  return (
    <FormModal
      presentation="task"
      open
      onClose={() => {
        if (isEditorBusy) return
        closeEditor()
      }}
      title={isCreating ? '上传新图集' : '编辑图集'}
      subtitle={
        isCreating
          ? '填写图集信息并加入图片，保存后进入图集详情。'
          : '调整图集信息、图片顺序和新增图片，保存后回到图集详情。'
      }
      loading={isEditorBusy}
      maxWidth="max-w-6xl"
    >
      {loading || authLoading || !galleryAccessLoaded ? (
        <div role="status" className="py-12 text-center text-text-muted">
          正在加载图集...
        </div>
      ) : loadError ? (
        <LoadErrorState error={loadError} onRetry={() => setRetryNonce((value) => value + 1)} />
      ) : !draft || (!isCreating && !gallery) ? (
        <BookEmptyState>{t('gallery.notFound')}</BookEmptyState>
      ) : !canManage ? (
        <BookEmptyState>{isCreating ? '无权上传图集' : '无权编辑该图集'}</BookEmptyState>
      ) : (
        <BookEditorShell embedded {...rootHandlers}>
          {isDraggingFiles
            ? // portal 到 body：祖先 .mobile-page-container 的入场动画保留了 transform，
              // 会把 fixed 定位的包含块从视口劫持为该容器，导致提示无法在视口居中
              createPortal(
                <div className="pointer-events-none fixed inset-0 z-[1100] flex items-center justify-center bg-[color-mix(in_srgb,var(--color-bg-antique)_82%,transparent)] px-4">
                  <div className="w-full max-w-3xl rounded border-2 border-dashed border-brand-gold bg-[var(--book-panel-bg-strong)] px-8 py-12 text-center shadow-[var(--book-panel-shadow)]">
                    <p className="text-lg font-bold text-text-primary">
                      {t('gallery.dropToUpload')}
                    </p>
                    <p className="mt-2 text-sm text-text-muted">{t('gallery.dropHint')}</p>
                  </div>
                </div>,
                document.body
              )
            : null}

          <form
            ref={feedback.formRef}
            onChange={feedback.change}
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              void handleSave('pending')
            }}
            className="space-y-8"
          >
            <BookEditorSection title="图集信息" className="border-t-0 pt-0">
              <div className="space-y-6">
                <BookFormField
                  label={t('gallery.titleLabel')}
                  htmlFor="gallery-title"
                  error={feedback.fieldError('title')}
                  required
                  counter={
                    <CharacterCount
                      current={draft.title.length}
                      max={CONTENT_LIMITS.gallery.title}
                    />
                  }
                >
                  <Input
                    id="gallery-title"
                    name="title"
                    type="text"
                    required
                    value={draft.title}
                    onChange={(event) =>
                      applyDraft((prev) => (prev ? { ...prev, title: event.target.value } : prev))
                    }
                    maxLength={CONTENT_LIMITS.gallery.title}
                    placeholder={t('gallery.titlePlaceholder')}
                    className={bookInputClass}
                  />
                </BookFormField>

                <BookFormField
                  label={t('gallery.descriptionLabel')}
                  htmlFor="gallery-description"
                  error={feedback.fieldError('description')}
                  counter={
                    <CharacterCount
                      current={draft.description.length}
                      max={CONTENT_LIMITS.gallery.description}
                    />
                  }
                >
                  <MarkdownEditor
                    id="gallery-description"
                    name="description"
                    value={draft.description}
                    onChange={(description) =>
                      applyDraft((prev) => (prev ? { ...prev, description } : prev))
                    }
                    height="240px"
                    variant="book"
                    maxLength={CONTENT_LIMITS.gallery.description}
                    placeholder={t('gallery.descriptionPlaceholder')}
                    ariaLabel={t('gallery.descriptionLabel')}
                  />
                </BookFormField>

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                  <BookFormField
                    label={t('gallery.tagsLabel')}
                    htmlFor="gallery-tags"
                    error={feedback.fieldError('tags')}
                    counter={
                      <CharacterCount
                        current={draft.tagsText.length}
                        max={CONTENT_LIMITS.gallery.tag * CONTENT_LIMITS.gallery.tags}
                      />
                    }
                  >
                    <TagInput
                      id="gallery-tags"
                      name="tags"
                      value={splitTagsInput(draft.tagsText)}
                      onChange={(tags) => {
                        feedback.correct('tags')
                        applyDraft((prev) => (prev ? { ...prev, tagsText: tags.join(', ') } : prev))
                      }}
                      suggestions={tagSuggestions}
                      placeholder={t('gallery.tagsPlaceholder')}
                    />
                  </BookFormField>

                  <BookFormField
                    label={t('gallery.copyrightLabel')}
                    htmlFor="gallery-copyright"
                    error={feedback.fieldError('copyright')}
                    counter={
                      <CharacterCount
                        current={draft.copyrightText.length}
                        max={CONTENT_LIMITS.gallery.copyright}
                      />
                    }
                  >
                    <Input
                      id="gallery-copyright"
                      name="copyright"
                      type="text"
                      value={draft.copyrightText}
                      onChange={(event) =>
                        applyDraft((prev) =>
                          prev ? { ...prev, copyrightText: event.target.value } : prev
                        )
                      }
                      maxLength={CONTENT_LIMITS.gallery.copyright}
                      placeholder={t('gallery.copyrightPlaceholder')}
                      className={bookInputClass}
                    />
                  </BookFormField>

                  <BookFormField label="拍摄/发生日期" htmlFor="gallery-event-date">
                    <Input
                      id="gallery-event-date"
                      type="date"
                      value={draft.eventDate}
                      onChange={(event) =>
                        applyDraft((prev) =>
                          prev ? { ...prev, eventDate: event.target.value } : prev
                        )
                      }
                    />
                  </BookFormField>

                  <BookFormField
                    label="地点"
                    counter={
                      <CharacterCount
                        current={draft.locationName?.length || 0}
                        max={CONTENT_LIMITS.gallery.locationDetail}
                      />
                    }
                  >
                    <LocationTagInput
                      value={draft.locationName}
                      locationCode={draft.locationCode}
                      onChange={(name, code) => {
                        applyDraft((prev) =>
                          prev ? { ...prev, locationName: name, locationCode: code } : prev
                        )
                      }}
                      onClear={() => {
                        applyDraft((prev) =>
                          prev ? { ...prev, locationName: null, locationCode: null } : prev
                        )
                      }}
                      variant="book"
                    />
                  </BookFormField>
                </div>
              </div>
            </BookEditorSection>

            <FieldGroup
              name="relatedLinks"
              aria-label="相关链接"
              error={feedback.fieldError('relatedLinks')}
            >
              <BookEditorSection title="相关链接">
                <LinkRowsEditor
                  title="相关链接"
                  values={draft.relatedLinks}
                  labelMaxLength={CONTENT_LIMITS.gallery.relatedLinkLabel}
                  urlPlaceholder="https:// 或 /gallery/1024"
                  onChange={(relatedLinks) => {
                    feedback.correct('relatedLinks')
                    applyDraft((prev) => (prev ? { ...prev, relatedLinks } : prev))
                  }}
                />
              </BookEditorSection>
            </FieldGroup>

            <FieldGroup name="images" aria-label="图片" error={feedback.fieldError('images')}>
              <BookEditorSection title={t('gallery.imageCount', { count: draft.images.length })}>
                <input
                  ref={addImagesInputRef}
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/gif,image/webp,image/bmp"
                  className="hidden"
                  onChange={handleAddImages}
                />
                <input
                  ref={addFolderInputRef}
                  type="file"
                  webkitdirectory=""
                  // @ts-expect-error directory is required for non-webkit folder upload fallback.
                  directory=""
                  multiple
                  className="hidden"
                  onChange={handleAddImages}
                />

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4 md:grid-cols-5">
                  {draft.images.map((image, index) => (
                    <div
                      key={image.clientId || image.id}
                      draggable={canManage}
                      onDragStart={(event) => onThumbDragStart(event, index)}
                      onDragOver={(event) => {
                        if (!canManage) return
                        event.preventDefault()
                      }}
                      onDrop={(event) => {
                        event.preventDefault()
                        onThumbDrop(index)
                      }}
                      className={clsx(
                        'group relative aspect-square cursor-grab overflow-hidden rounded border border-[var(--book-ink-line)]/60 bg-[var(--book-panel-bg)] active:cursor-grabbing',
                        draggingIndex === index && 'opacity-60'
                      )}
                    >
                      {getThumbnailSrc(image) ? (
                        <SmartImage
                          src={getThumbnailSrc(image)}
                          alt={image.name || ''}
                          className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.04]"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-[var(--book-panel-bg)] px-2 text-center text-xs text-text-muted">
                          {image.thumbnailStatus === 'failed' ? '缩略图生成失败' : '生成中...'}
                        </div>
                      )}
                      <div className="media-order-actions">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={!canManage || index === 0}
                          onClick={() => handleReorder(index, index - 1)}
                        >
                          上移
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={!canManage || index === draft.images.length - 1}
                          onClick={() => handleReorder(index, index + 1)}
                        >
                          下移
                        </Button>
                      </div>
                      <IconButton
                        variant="secondary"
                        size="sm"
                        type="button"
                        onClick={() => handleDeleteImage(index)}
                        className="absolute left-1.5 top-1.5 z-10 bg-[var(--book-panel-bg-strong)] hover:text-error"
                        aria-label={t('gallery.deleteImage')}
                        title={t('gallery.deleteImage')}
                      >
                        <Trash2 size={12} />
                      </IconButton>
                      {image.isPending ? (
                        <span className="absolute right-1.5 top-1.5 z-10 inline-flex items-center gap-0.5 rounded bg-[var(--book-panel-bg-strong)] px-1.5 py-0.5 text-[10px] text-brand-gold shadow-[0_6px_18px_rgba(42,37,32,0.08)]">
                          {t('gallery.pendingUpload')}
                        </span>
                      ) : null}
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={() => addImagesInputRef.current?.click()}
                    disabled={uploading || Boolean(savingMode)}
                    className="flex aspect-square items-center justify-center rounded border border-dashed border-brand-gold/40 bg-[var(--book-panel-bg)] text-brand-gold transition-colors hover:border-brand-gold disabled:cursor-not-allowed disabled:opacity-50"
                    title={uploading ? t('gallery.uploading') : t('gallery.addImages')}
                  >
                    <Plus size={24} />
                  </button>
                  <button
                    type="button"
                    onClick={() => addFolderInputRef.current?.click()}
                    disabled={uploading || Boolean(savingMode)}
                    className="flex aspect-square items-center justify-center rounded border border-dashed border-[var(--book-ink-line)] bg-[var(--book-panel-bg)] text-text-muted transition-colors hover:border-brand-gold/50 hover:text-brand-gold disabled:cursor-not-allowed disabled:opacity-50"
                    title="上传整个文件夹"
                  >
                    文件夹
                  </button>
                </div>
              </BookEditorSection>
            </FieldGroup>

            {feedback.message && (
              <p role="alert" className="theme-text-error">
                {feedback.message}
              </p>
            )}
            <BookEditorActions
              leading={
                !isCreating && gallery ? (
                  <Button
                    variant="secondary"
                    className="mr-auto"
                    type="button"
                    onClick={() => setShowAdvancedOptions((value) => !value)}
                    aria-expanded={showAdvancedOptions}
                    aria-controls="gallery-advanced-options"
                  >
                    <ChevronDown
                      size={16}
                      className={`transition-transform ${showAdvancedOptions ? 'rotate-180' : ''}`}
                    />{' '}
                    {t('gallery.advancedOptions')}
                  </Button>
                ) : null
              }
            >
              <Button
                variant="secondary"
                type="button"
                onClick={() => void handleSave('draft')}
                disabled={Boolean(savingMode) || uploading}
              >
                <Save size={16} />{' '}
                {savingMode === 'draft' ? t('gallery.saving') : t('gallery.saveDraft')}
              </Button>
              <Button variant="primary" type="submit" disabled={Boolean(savingMode) || uploading}>
                <Send size={16} /> {submitButtonText}
              </Button>
            </BookEditorActions>

            {!isCreating && gallery && showAdvancedOptions && (
              <BookDangerZone
                id="gallery-advanced-options"
                title={t('gallery.deleteZoneTitle')}
                description={t('gallery.deleteZoneDescription')}
              >
                {gallery.authorUid !== user?.uid && (
                  <Field
                    label={t('gallery.deleteReasonLabel')}
                    required
                    className="mt-4"
                    error={feedback.fieldError('reason')}
                  >
                    <Textarea
                      name="reason"
                      value={deleteReason}
                      onChange={(event) => setDeleteReason(event.target.value)}
                      maxLength={CONTENT_LIMITS.gallery.reviewNote}
                      rows={3}
                    />
                  </Field>
                )}
                <Button
                  variant="danger"
                  className="mt-4"
                  type="button"
                  onClick={handleDelete}
                  disabled={isDeleting}
                >
                  <Trash2 size={16} />
                  {isDeleting ? t('gallery.deletingGallery') : t('gallery.deleteGallery')}
                </Button>
              </BookDangerZone>
            )}
          </form>
        </BookEditorShell>
      )}
    </FormModal>
  )
}

export default GalleryEdit
