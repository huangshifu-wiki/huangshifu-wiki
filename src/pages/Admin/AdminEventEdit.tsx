import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { clsx } from 'clsx'
import { Calendar, Image as ImageIcon, Plus, Trash2, Upload, X } from '@/src/components/icons'
import MarkdownEditor from '../../components/MarkdownEditor'
import {
  BookEditorSection,
  BookEditorShell,
  bookCompactInputClass,
  bookPanelClass,
} from '../../components/BookEditor'
import { FormModal } from '../../components/Modal/FormModal'
import { SmartImage } from '../../components/SmartImage'
import { CoverPlaceholder } from '../../components/CoverPlaceholder'
import { UploadProgressOverlay } from '../../components/UploadProgressOverlay'
import { LinkRowsEditor } from '../../components/LinkRowsEditor'
import { useDialog } from '../../components/Dialog'
import { useToast } from '../../components/Toast'
import { apiGet, apiPost, apiPut, invalidateApiCacheByPrefix } from '../../lib/apiClient'
import { getErrorMessage } from '../../lib/errorHandler'
import { CONTENT_LIMITS } from '../../lib/contentLimits'
import { normalizeContentLinks, validateContentLinks } from '../../lib/contentLinks'
import { splitTagsInput } from '../../lib/contentUtils'
import { useTagSuggestions } from '../../hooks/useTagSuggestions'
import { useFileDropZone } from '../../hooks/useFileDropZone'
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard'
import { useContentEditorNavigation } from '../../hooks/useContentEditorNavigation'
import {
  EVENT_ALLOWED_IMAGE_TYPES,
  EVENT_IMAGE_ACCEPT,
  isEventTicketPrice,
} from '../../lib/eventFormat'
import { validateMaxLength, validateRequiredText, validateTags } from '../../lib/clientValidation'
import { formatUploadLimitWithSize, UPLOAD_MAX_FILE_SIZE_BYTES } from '../../lib/uploadLimits'
import { uploadImageWithStrategy } from '../../services/imageService'
import type {
  AdminEventDetailResponse,
  EventDetailResponse,
  EventCreateResponse,
} from '../../types/api'
import type {
  ContentLink,
  EventItem,
  EventPosterItem,
  EventSaleTime,
  EventTicketPrice,
  EventTimeSlot,
  EventTimeStatus,
} from '../../types/entities'
import { Button, IconButton, Input, LoadErrorState, TagInput } from '@/src/components/ui'
import { runInBatches } from '../../utils/asyncBatch'
import { hasFormChanges } from '../../utils/formDirty'
import { getCoverImageSrc } from '../../utils/imageFormat'

type EditablePoster = {
  clientId: string
  imageId?: string
  assetId?: string
  url: string
  name: string
  uploadStatus?: UploadStatus
  progress?: number
  error?: string
  previewUrl?: string
}

type UploadStatus = 'uploading' | 'processing' | 'ready' | 'error'

type CoverUploadState = {
  previewUrl: string
  progress: number
  status: UploadStatus
  error?: string
}

type QueuedPosterUpload = {
  clientId: string
  file: File
  previewUrl: string
}

type PosterUploadResult = 'uploaded' | 'failed' | 'cancelled'
type PosterSaveInstruction = { imageId: string } | { assetId: string }

type EditableTicketPrice = {
  description: string
  price: string
}

type JsonField =
  'timeSlots' | 'ticketPrices' | 'saleTimes' | 'lineup' | 'externalLinks' | 'relatedLinks'

type JsonEditorState = {
  mode: 'form' | 'json'
}

type EventDraft = {
  title: string
  location: string
  content: string
  timeSlots: EventTimeSlot[]
  timeStatus: EventTimeStatus | null
  ticketPrices: EditableTicketPrice[]
  saleTimes: EventSaleTime[]
  lineup: string[]
  tagsText: string
  externalLinks: ContentLink[]
  relatedLinks: ContentLink[]
  coverAssetId: string | null
  coverUrl: string | null
  posters: EditablePoster[]
}

const JSON_FIELDS: JsonField[] = [
  'timeSlots',
  'ticketPrices',
  'saleTimes',
  'lineup',
  'externalLinks',
  'relatedLinks',
]

const createJsonEditorStates = (): Record<JsonField, JsonEditorState> =>
  Object.fromEntries(JSON_FIELDS.map((field) => [field, { mode: 'form' }])) as Record<
    JsonField,
    JsonEditorState
  >

const createEmptyTicketPrice = (): EditableTicketPrice => ({ description: '', price: '' })

const createEmptyDraft = (): EventDraft => ({
  title: '',
  location: '',
  content: '',
  timeSlots: [],
  timeStatus: 'pending',
  ticketPrices: [createEmptyTicketPrice()],
  saleTimes: [],
  lineup: [''],
  tagsText: '',
  externalLinks: [],
  relatedLinks: [],
  coverAssetId: null,
  coverUrl: null,
  posters: [],
})

const toEditablePoster = (poster: EventPosterItem, clone = false): EditablePoster => ({
  clientId: clone ? `clone-poster-${poster.id}` : poster.id,
  ...(clone ? {} : { imageId: poster.id }),
  assetId: poster.assetId || undefined,
  url: poster.url,
  name: poster.name,
})

const toEditableTicketPrice = (ticketPrice: unknown): EditableTicketPrice => {
  if (typeof ticketPrice === 'string') {
    return { description: ticketPrice, price: '' }
  }
  if (isEventTicketPrice(ticketPrice)) {
    return { description: ticketPrice.description || '', price: String(ticketPrice.price) }
  }
  return createEmptyTicketPrice()
}

const createDraftFromEvent = (event: EventItem, options?: { clone?: boolean }) => {
  const clone = options?.clone === true
  const rawCoverUrl = getCoverImageSrc(event)
  const cloneCoverUrl = event.coverAssetId && rawCoverUrl ? rawCoverUrl : null
  const posters = clone
    ? event.posters
        .filter((poster) => Boolean(poster.assetId))
        .map((poster) => toEditablePoster(poster, true))
    : event.posters.map((poster) => toEditablePoster(poster, false))
  const skippedLegacyCover = clone && Boolean(rawCoverUrl) && !cloneCoverUrl
  const skippedLegacyPosterCount = clone ? event.posters.length - posters.length : 0

  return {
    draft: {
      title: event.title,
      location: event.location || '',
      content: event.content || '',
      timeSlots: event.timeStatus ? [] : event.timeSlots.map((slot) => ({ ...slot })),
      timeStatus: event.timeStatus ?? (event.timeSlots.length ? null : 'pending'),
      ticketPrices: event.ticketPrices.length
        ? event.ticketPrices.map(toEditableTicketPrice)
        : [createEmptyTicketPrice()],
      saleTimes: event.saleTimes.map((item) => ({ ...item })),
      lineup: event.lineup.length ? [...event.lineup] : [''],
      tagsText: (event.tags || []).join(', '),
      externalLinks: event.externalLinks.map((link) => ({ ...link })),
      relatedLinks: event.relatedLinks.map((link) => ({ ...link })),
      coverAssetId: clone ? (cloneCoverUrl ? event.coverAssetId : null) : event.coverAssetId,
      coverUrl: clone ? cloneCoverUrl : rawCoverUrl,
      posters,
    } satisfies EventDraft,
    skippedLegacyMediaCount: (skippedLegacyCover ? 1 : 0) + skippedLegacyPosterCount,
  }
}

const normalizeStringList = (items: string[]) => items.map((item) => item.trim()).filter(Boolean)

const toEventTicketPriceInput = (item: EditableTicketPrice): EventTicketPrice | null => {
  const description = item.description.trim()
  const price = item.price.trim()
  if (!description && !price) return null

  const numericPrice = Number(price)
  if (price === '' || !Number.isFinite(numericPrice) || numericPrice < 0) return null

  return {
    ...(description ? { description } : {}),
    price: numericPrice,
  }
}

const normalizeTicketPrices = (items: EditableTicketPrice[]) =>
  items
    .filter((item) => item.description.trim() || item.price.trim())
    .flatMap((item) => {
      const ticketPrice = toEventTicketPriceInput(item)
      return ticketPrice ? [ticketPrice] : []
    })

const hasInvalidTicketPrice = (items: EditableTicketPrice[]) =>
  items.some((item) => {
    const price = item.price.trim()
    if (!item.description.trim() && !price) return false
    return !toEventTicketPriceInput(item)
  })

const normalizeSaleTimes = (items: EventSaleTime[]) =>
  items
    .map((item) => ({ time: item.time.trim(), note: item.note?.trim() || undefined }))
    .filter((item) => item.time)

const EVENT_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const EVENT_DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/

const normalizeTimeSlots = (items: EventTimeSlot[]) =>
  items
    .map((item) => ({
      type: item.type,
      start: item.start.trim(),
      end: item.end?.trim() || undefined,
    }))
    .filter((item) => item.start)

const stringifyJson = (value: unknown) => JSON.stringify(value, null, 2)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const jsonValueFromDraft = (draft: EventDraft, field: JsonField) => {
  if (field === 'ticketPrices') {
    return draft.ticketPrices
      .map((item) => {
        const ticketPrice = toEventTicketPriceInput(item)
        if (ticketPrice) return ticketPrice
        return {
          ...(item.description.trim() ? { description: item.description.trim() } : {}),
          price: item.price.trim(),
        }
      })
      .filter((item) => item.description || item.price !== '')
  }
  if (field === 'lineup') return normalizeStringList(draft.lineup)
  return draft[field]
}

const normalizeJsonTimeSlots = (value: unknown): EventTimeSlot[] => {
  if (!Array.isArray(value)) throw new Error('时间段必须是数组')
  return value.map((item) => {
    if (!isRecord(item)) throw new Error('时间段每一项必须是对象')
    const type = item.type === 'date' || item.type === 'datetime' ? item.type : null
    if (!type || typeof item.start !== 'string') {
      throw new Error('时间段必须包含 type 和 start')
    }
    return {
      type,
      start: item.start,
      ...(typeof item.end === 'string' && item.end ? { end: item.end } : {}),
    }
  })
}

const normalizeJsonTicketPrices = (value: unknown): EditableTicketPrice[] => {
  if (!Array.isArray(value)) throw new Error('票价必须是数组')
  if (value.length === 0) return [createEmptyTicketPrice()]
  return value.map((item) => {
    if (!isEventTicketPrice(item)) {
      throw new Error('票价 price 必须是非负数字')
    }
    return {
      description: item.description || '',
      price: String(item.price),
    }
  })
}

const normalizeJsonSaleTimes = (value: unknown): EventSaleTime[] => {
  if (!Array.isArray(value)) throw new Error('起售时间必须是数组')
  return value.map((item) => {
    if (!isRecord(item) || typeof item.time !== 'string') {
      throw new Error('起售时间每一项必须包含 time')
    }
    return {
      time: item.time,
      ...(typeof item.note === 'string' && item.note ? { note: item.note } : {}),
    }
  })
}

const normalizeJsonLineup = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error('阵容必须是字符串数组')
  }
  return value.length ? value : ['']
}

const normalizeJsonExternalLinks = (value: unknown): ContentLink[] => {
  if (!Array.isArray(value)) throw new Error('外部链接必须是数组')
  return value.map((item) => {
    if (!isRecord(item) || typeof item.label !== 'string' || typeof item.url !== 'string') {
      throw new Error('外部链接每一项必须包含 label 和 url')
    }
    return { label: item.label, url: item.url }
  })
}

const JSON_FIELD_NORMALIZERS = {
  timeSlots: (value: unknown) => ({ timeSlots: normalizeJsonTimeSlots(value) }),
  ticketPrices: (value: unknown) => ({ ticketPrices: normalizeJsonTicketPrices(value) }),
  saleTimes: (value: unknown) => ({ saleTimes: normalizeJsonSaleTimes(value) }),
  lineup: (value: unknown) => ({ lineup: normalizeJsonLineup(value) }),
  externalLinks: (value: unknown) => ({ externalLinks: normalizeJsonExternalLinks(value) }),
  relatedLinks: (value: unknown) => ({ relatedLinks: normalizeJsonExternalLinks(value) }),
} satisfies Record<JsonField, (value: unknown) => Partial<EventDraft>>

const POSTER_UPLOAD_CONCURRENCY = 3

const isBusyUploadStatus = (status?: UploadStatus) =>
  status === 'uploading' || status === 'processing'

const toUploadProgress = (progress: number) => {
  const normalized = Math.max(1, Math.min(100, Math.round(progress)))
  return normalized >= 100 ? 95 : Math.min(normalized, 95)
}

type AdminEventEditProps = (
  { eventId?: string; cloneFromEventId?: never } | { eventId?: never; cloneFromEventId: string }
) & {
  presentation?: 'short' | 'task'
  onClose?: () => void
  onSaved?: () => void
}

const AdminEventEdit = ({
  eventId,
  cloneFromEventId,
  onClose,
  onSaved,
  presentation,
}: AdminEventEditProps) => {
  const isCreating = !eventId
  const sourceEventId = eventId || cloneFromEventId
  const { closeEditor: closeRouteEditor, navigateAfterSave } = useContentEditorNavigation()
  const { show } = useToast()
  const { confirm } = useDialog()
  const tagSuggestions = useTagSuggestions('event')
  const [draft, setDraft] = useState<EventDraft>(createEmptyDraft)
  const [loading, setLoading] = useState(Boolean(sourceEventId))
  const [loadError, setLoadError] = useState<unknown | null>(null)
  const [saving, setSaving] = useState(false)
  const [coverUpload, setCoverUpload] = useState<CoverUploadState | null>(null)
  // 基线在加载/新建初始化后建立，避免异步回填误判未保存修改。
  const [baseline, setBaseline] = useState<EventDraft | null>(null)
  const hasDraftChanges = useMemo(
    () => baseline !== null && draft !== baseline && hasFormChanges(draft, baseline),
    [draft, baseline]
  )
  const isDirty = hasDraftChanges || coverUpload !== null
  const guard = useUnsavedChangesGuard(isDirty)
  const closeEditor = async () => {
    if (saving) return
    if (!onClose) {
      closeRouteEditor()
      return
    }
    if (
      isDirty &&
      !(await confirm({
        title: '放弃编辑？',
        message: '活动修改尚未保存，关闭后将丢失这些更改。',
        confirmText: '放弃修改',
        variant: 'warning',
      }))
    ) {
      return
    }
    guard.markClean()
    onClose()
  }
  const [draggingPosterIndex, setDraggingPosterIndex] = useState<number | null>(null)
  const [jsonEditors, setJsonEditors] = useState(createJsonEditorStates)
  const coverInputRef = useRef<HTMLInputElement>(null)
  const postersInputRef = useRef<HTMLInputElement>(null)
  const objectUrlsRef = useRef<Set<string>>(new Set())
  const coverUploadControllerRef = useRef<AbortController | null>(null)
  const posterUploadControllersRef = useRef<Map<string, AbortController>>(new Map())
  const cancelledPosterUploadsRef = useRef<Set<string>>(new Set())
  const unmountedRef = useRef(false)

  const createObjectUrl = (file: File) => {
    const url = URL.createObjectURL(file)
    objectUrlsRef.current.add(url)
    return url
  }

  const revokeObjectUrl = (url?: string | null) => {
    if (!url || !objectUrlsRef.current.has(url)) return
    URL.revokeObjectURL(url)
    objectUrlsRef.current.delete(url)
  }

  useEffect(() => {
    unmountedRef.current = false
    return () => {
      unmountedRef.current = true
      coverUploadControllerRef.current?.abort()
      posterUploadControllersRef.current.forEach((controller) => controller.abort())
      objectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
      objectUrlsRef.current.clear()
    }
  }, [])

  useEffect(() => {
    coverUploadControllerRef.current?.abort()
    posterUploadControllersRef.current.forEach((controller) => controller.abort())
    posterUploadControllersRef.current.clear()
    setCoverUpload(null)
    setJsonEditors(createJsonEditorStates())

    if (!sourceEventId) {
      const next = createEmptyDraft()
      setDraft(next)
      setBaseline(next)
      setLoadError(null)
      setLoading(false)
      return
    }

    let cancelled = false
    setBaseline(null)
    setLoading(true)
    setLoadError(null)
    apiGet<AdminEventDetailResponse>(`/api/admin/events/${sourceEventId}`)
      .then((data) => {
        if (cancelled) return
        const { draft: next, skippedLegacyMediaCount } = createDraftFromEvent(data.item, {
          clone: isCreating,
        })
        setDraft(next)
        setBaseline(next)
        if (skippedLegacyMediaCount > 0) {
          show(`已跳过 ${skippedLegacyMediaCount} 张未绑定媒体资源的历史图片，请按需重新上传`, {
            variant: 'info',
          })
        }
      })
      .catch((error) => {
        if (cancelled) return
        console.error('Fetch event for edit failed:', error)
        setLoadError(error)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [sourceEventId, isCreating])

  const patchDraft = (patch: Partial<EventDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }))
  }

  const updatePosterUpload = (clientId: string, patch: Partial<EditablePoster>) => {
    setDraft((prev) => ({
      ...prev,
      posters: prev.posters.map((poster) =>
        poster.clientId === clientId ? { ...poster, ...patch } : poster
      ),
    }))
  }

  const removePoster = (clientId: string) => {
    const controller = posterUploadControllersRef.current.get(clientId)
    if (controller) {
      controller.abort()
      posterUploadControllersRef.current.delete(clientId)
    }
    setDraft((prev) => {
      const removed = prev.posters.find((poster) => poster.clientId === clientId)
      if (isBusyUploadStatus(removed?.uploadStatus)) {
        cancelledPosterUploadsRef.current.add(clientId)
      }
      revokeObjectUrl(removed?.previewUrl)
      return {
        ...prev,
        posters: prev.posters.filter((poster) => poster.clientId !== clientId),
      }
    })
  }

  const openJsonEditor = (field: JsonField) => {
    setJsonEditors((prev) => ({
      ...prev,
      [field]: { mode: 'json' },
    }))
  }

  const closeJsonEditor = (field: JsonField) => {
    setJsonEditors((prev) => ({
      ...prev,
      [field]: { mode: 'form' },
    }))
  }

  const getJsonEditorText = (field: JsonField) => stringifyJson(jsonValueFromDraft(draft, field))

  const applyJsonEditor = (field: JsonField, text: string) => {
    try {
      const value = JSON.parse(text) as unknown
      const patch = JSON_FIELD_NORMALIZERS[field](value)
      if (field === 'timeSlots') {
        const timeSlots = 'timeSlots' in patch ? (patch.timeSlots ?? []) : []
        patchDraft({
          ...patch,
          timeStatus: timeSlots.length ? null : (draft.timeStatus ?? 'pending'),
        })
      } else {
        patchDraft(patch)
      }
      setJsonEditors((prev) => ({
        ...prev,
        [field]: { mode: 'form' },
      }))
      return null
    } catch (error) {
      return error instanceof Error ? error.message : 'JSON 格式无效'
    }
  }

  const validateImageFile = (file: File) => {
    if (!EVENT_ALLOWED_IMAGE_TYPES.includes(file.type)) {
      throw new Error('请选择 jpg、png、gif、webp 或 bmp 图片')
    }
    if (file.size > UPLOAD_MAX_FILE_SIZE_BYTES) {
      throw new Error(`图片大小不能超过 ${formatUploadLimitWithSize()}`)
    }
  }

  const uploadImageFile = async (
    file: File,
    options: { onProgress?: (progress: number) => void; signal?: AbortSignal } = {}
  ) => {
    validateImageFile(file)
    return uploadImageWithStrategy(file, {
      type: 'cover',
      reuseExisting: false,
      onProgress: options.onProgress,
      signal: options.signal,
    })
  }

  const startCoverUpload = async (file: File) => {
    let previewUrl = ''
    let controller: AbortController | null = null
    try {
      validateImageFile(file)
      coverUploadControllerRef.current?.abort()
      if (coverUpload) revokeObjectUrl(coverUpload.previewUrl)
      previewUrl = createObjectUrl(file)
      controller = new AbortController()
      coverUploadControllerRef.current = controller
      setCoverUpload({ previewUrl, progress: 1, status: 'uploading' })

      const result = await uploadImageFile(file, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (
            !controller ||
            controller.signal.aborted ||
            coverUploadControllerRef.current !== controller ||
            unmountedRef.current
          ) {
            return
          }
          setCoverUpload((prev) =>
            prev?.previewUrl === previewUrl
              ? {
                  ...prev,
                  progress: toUploadProgress(progress),
                  status: progress >= 100 ? 'processing' : 'uploading',
                }
              : prev
          )
        },
      })
      if (
        controller.signal.aborted ||
        coverUploadControllerRef.current !== controller ||
        unmountedRef.current
      ) {
        revokeObjectUrl(previewUrl)
        return
      }
      setCoverUpload((prev) =>
        prev?.previewUrl === previewUrl ? { ...prev, progress: 100, status: 'ready' } : prev
      )
      patchDraft({ coverAssetId: result.assetId, coverUrl: result.url })
      window.setTimeout(() => {
        revokeObjectUrl(previewUrl)
        if (unmountedRef.current) return
        setCoverUpload((prev) => (prev?.previewUrl === previewUrl ? null : prev))
      }, 600)
      show('封面已上传')
    } catch (error) {
      if (
        !controller ||
        controller.signal.aborted ||
        coverUploadControllerRef.current !== controller ||
        unmountedRef.current
      ) {
        revokeObjectUrl(previewUrl)
        return
      }
      if (previewUrl) {
        setCoverUpload({
          previewUrl,
          progress: 0,
          status: 'error',
          error: getErrorMessage(error, '上传封面失败'),
        })
      }
      show(getErrorMessage(error, '上传封面失败'), { variant: 'error' })
    } finally {
      if (controller && coverUploadControllerRef.current === controller) {
        coverUploadControllerRef.current = null
      }
    }
  }

  const handleCoverChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) void startCoverUpload(file)
  }

  const uploadPoster = async ({
    clientId,
    file,
    previewUrl,
  }: QueuedPosterUpload): Promise<PosterUploadResult> => {
    if (unmountedRef.current) {
      revokeObjectUrl(previewUrl)
      return 'cancelled'
    }
    if (cancelledPosterUploadsRef.current.delete(clientId)) {
      revokeObjectUrl(previewUrl)
      return 'cancelled'
    }

    const controller = new AbortController()
    posterUploadControllersRef.current.set(clientId, controller)
    try {
      const result = await uploadImageFile(file, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (
            controller.signal.aborted ||
            cancelledPosterUploadsRef.current.has(clientId) ||
            unmountedRef.current
          ) {
            return
          }
          updatePosterUpload(clientId, {
            progress: toUploadProgress(progress),
            uploadStatus: progress >= 100 ? 'processing' : 'uploading',
          })
        },
      })

      if (
        controller.signal.aborted ||
        unmountedRef.current ||
        cancelledPosterUploadsRef.current.delete(clientId)
      ) {
        revokeObjectUrl(previewUrl)
        return 'cancelled'
      }
      setDraft((prev) => ({
        ...prev,
        posters: prev.posters.map((poster) => {
          if (poster.clientId !== clientId) return poster
          return {
            ...poster,
            assetId: result.assetId,
            url: result.url,
            uploadStatus: 'ready',
            progress: 100,
            error: undefined,
            previewUrl: undefined,
          }
        }),
      }))
      revokeObjectUrl(previewUrl)
      return 'uploaded'
    } catch (error) {
      if (controller.signal.aborted) {
        cancelledPosterUploadsRef.current.delete(clientId)
        revokeObjectUrl(previewUrl)
        return 'cancelled'
      }
      if (unmountedRef.current) {
        cancelledPosterUploadsRef.current.delete(clientId)
        revokeObjectUrl(previewUrl)
        return 'cancelled'
      }
      cancelledPosterUploadsRef.current.delete(clientId)
      updatePosterUpload(clientId, {
        uploadStatus: 'error',
        progress: 0,
        error: getErrorMessage(error, '上传海报失败'),
      })
      return 'failed'
    } finally {
      cancelledPosterUploadsRef.current.delete(clientId)
      posterUploadControllersRef.current.delete(clientId)
    }
  }

  const uploadPosterQueue = async (items: QueuedPosterUpload[]) => {
    let successCount = 0
    let failedCount = 0

    await runInBatches(items, POSTER_UPLOAD_CONCURRENCY, async (item) => {
      const result = await uploadPoster(item)
      if (result === 'uploaded') {
        successCount += 1
      } else if (result === 'failed') {
        failedCount += 1
      }
    })

    if (unmountedRef.current) return
    if (successCount > 0 && failedCount === 0) {
      show(`已上传 ${successCount} 张海报`)
    } else if (successCount > 0 || failedCount > 0) {
      show(`海报上传完成：成功 ${successCount} 张，失败 ${failedCount} 张`, {
        variant: failedCount > 0 ? 'error' : 'success',
      })
    }
  }

  const appendPosterFiles = (files: File[]) => {
    const queued: QueuedPosterUpload[] = []
    const placeholders: EditablePoster[] = []
    const invalidMessages: string[] = []

    for (const file of files) {
      try {
        validateImageFile(file)
        const previewUrl = createObjectUrl(file)
        const clientId = `poster-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        cancelledPosterUploadsRef.current.delete(clientId)
        queued.push({ clientId, file, previewUrl })
        placeholders.push({
          clientId,
          url: previewUrl,
          previewUrl,
          name: file.name,
          uploadStatus: 'uploading',
          progress: 1,
        })
      } catch (error) {
        invalidMessages.push(`${file.name}: ${error instanceof Error ? error.message : '文件无效'}`)
      }
    }

    if (placeholders.length > 0) {
      setDraft((prev) => ({ ...prev, posters: [...prev.posters, ...placeholders] }))
      void uploadPosterQueue(queued)
    }

    if (invalidMessages.length > 0) {
      show(invalidMessages[0] || '部分图片无法上传', { variant: 'error' })
    }
  }

  const handlePostersChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    appendPosterFiles(files)
  }

  const handleDroppedFiles = (files: File[], zone: string | null) => {
    if (zone === 'cover') {
      if (files.length !== 1) {
        show('封面区域一次只能拖入一张图片，多张请拖到其他区域上传为海报', { variant: 'error' })
        return
      }
      void startCoverUpload(files[0])
      return
    }
    appendPosterFiles(files)
  }

  const { isDraggingFiles, activeZone, rootHandlers } = useFileDropZone({
    enabled: !saving,
    onFiles: handleDroppedFiles,
  })

  const reorderPosters = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex) return

    const nextPosters = [...draft.posters]
    const [moved] = nextPosters.splice(fromIndex, 1)
    if (!moved) return
    nextPosters.splice(toIndex, 0, moved)
    patchDraft({ posters: nextPosters })
  }

  const handlePosterDragStart = (event: React.DragEvent<HTMLDivElement>, index: number) => {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(index))
    setDraggingPosterIndex(index)
  }

  const handlePosterDrop = (targetIndex: number) => {
    if (draggingPosterIndex === null) return

    const sourceIndex = draggingPosterIndex
    setDraggingPosterIndex(null)
    reorderPosters(sourceIndex, targetIndex)
  }

  const updateTimeStatus = (timeStatus: EventTimeStatus | null) => {
    if (timeStatus) {
      patchDraft({ timeStatus, timeSlots: [] })
      return
    }

    patchDraft({
      timeStatus: null,
      timeSlots: draft.timeSlots.length
        ? draft.timeSlots
        : [{ type: 'datetime', start: '', end: '' }],
    })
  }

  const updateTimeSlot = (index: number, patch: Partial<EventTimeSlot>) => {
    const next = draft.timeSlots.map((slot, currentIndex) =>
      currentIndex === index
        ? {
            ...slot,
            ...patch,
            end: patch.type && patch.type !== slot.type ? '' : (patch.end ?? slot.end),
          }
        : slot
    )
    const hasTime = next.some((slot) => slot.start.trim())
    const timeStatus = hasTime
      ? null
      : patch.start !== undefined
        ? (draft.timeStatus ?? 'pending')
        : draft.timeStatus
    patchDraft({ timeSlots: next, timeStatus })
  }

  const removeTimeSlot = (index: number) => {
    const timeSlots = draft.timeSlots.filter((_, currentIndex) => currentIndex !== index)
    patchDraft({
      timeSlots,
      timeStatus: timeSlots.some((slot) => slot.start.trim()) ? null : 'pending',
    })
  }

  const save = async () => {
    if (saving || loading || loadError || baseline === null) return
    const hasPendingUploads =
      isBusyUploadStatus(coverUpload?.status) ||
      draft.posters.some((poster) => isBusyUploadStatus(poster.uploadStatus))
    const hasFailedUploads =
      coverUpload?.status === 'error' ||
      draft.posters.some((poster) => poster.uploadStatus === 'error')
    const hasUnsavedPoster = draft.posters.some((poster) => !poster.imageId && !poster.assetId)
    const normalizedTimeSlots = normalizeTimeSlots(draft.timeSlots)
    const validationError =
      validateRequiredText(draft.title, 'title', '活动标题') ||
      validateMaxLength(draft.title, 'title', '活动标题', CONTENT_LIMITS.event.title) ||
      validateMaxLength(draft.location, 'location', '活动地点', CONTENT_LIMITS.event.location) ||
      validateMaxLength(draft.content, 'content', '活动内容', CONTENT_LIMITS.event.content) ||
      validateTags(
        splitTagsInput(draft.tagsText),
        'tags',
        '标签',
        CONTENT_LIMITS.event.tags,
        CONTENT_LIMITS.event.tag
      ) ||
      (draft.lineup.length > CONTENT_LIMITS.event.lineup
        ? { field: 'lineup', message: `阵容最多${CONTENT_LIMITS.event.lineup}项` }
        : draft.lineup.some((item) => item.trim().length > CONTENT_LIMITS.event.lineupItem)
          ? {
              field: 'lineup',
              message: `阵容单项长度不能超过${CONTENT_LIMITS.event.lineupItem}个字符`,
            }
          : null) ||
      (draft.ticketPrices.length > CONTENT_LIMITS.event.ticketPrices
        ? { field: 'ticketPrices', message: `票价最多${CONTENT_LIMITS.event.ticketPrices}项` }
        : null) ||
      (draft.timeSlots.length > CONTENT_LIMITS.event.timeSlots
        ? { field: 'timeSlots', message: `时间最多${CONTENT_LIMITS.event.timeSlots}项` }
        : null) ||
      (draft.saleTimes.length > CONTENT_LIMITS.event.saleTimes
        ? { field: 'saleTimes', message: `起售时间最多${CONTENT_LIMITS.event.saleTimes}项` }
        : null)
    if (validationError) {
      show(validationError.message, { variant: 'error' })
      return
    }
    if (!normalizedTimeSlots.length && !draft.timeStatus) {
      show('活动必须至少填写一个时间，或标记为待定/推迟', { variant: 'error' })
      return
    }
    if (normalizedTimeSlots.length && draft.timeStatus) {
      show('明确时间与待定/推迟状态不能同时设置', { variant: 'error' })
      return
    }
    const invalidTimeSlot = draft.timeSlots.find((slot) => {
      const start = slot.start.trim()
      const end = slot.end?.trim()
      if (!start) return false
      const pattern = slot.type === 'datetime' ? EVENT_DATETIME_PATTERN : EVENT_DATE_PATTERN
      return !pattern.test(start) || Boolean(end && (!pattern.test(end) || end < start))
    })
    if (invalidTimeSlot) {
      show('活动时间必须是有效日期，且结束时间不能早于开始时间', { variant: 'error' })
      return
    }
    const invalidSaleTime = draft.saleTimes.find(
      (item) => item.time.trim() && !EVENT_DATETIME_PATTERN.test(item.time.trim())
    )
    if (invalidSaleTime) {
      show('起售时间必须是有效日期时间', { variant: 'error' })
      return
    }
    const linkRules = {
      labelLimit: CONTENT_LIMITS.event.externalLinkLabel,
      maxItems: CONTENT_LIMITS.event.externalLinks,
      allowInternalPath: false,
    }
    const linksError =
      validateContentLinks(draft.externalLinks, {
        ...linkRules,
        field: 'externalLinks',
        label: '外部链接',
      }) ||
      validateContentLinks(draft.relatedLinks, {
        ...linkRules,
        field: 'relatedLinks',
        label: '其他相关链接',
      })
    if (linksError) {
      show(linksError.message, { variant: 'error' })
      return
    }

    if (hasPendingUploads) {
      show('请等待图片上传完成后再保存', { variant: 'error' })
      return
    }
    if (hasFailedUploads || hasUnsavedPoster) {
      show('请先删除或重新上传失败的图片', { variant: 'error' })
      return
    }
    if (hasInvalidTicketPrice(draft.ticketPrices)) {
      show('票价必须填写有效的非负数字', { variant: 'error' })
      return
    }
    if (JSON_FIELDS.some((field) => jsonEditors[field].mode === 'json')) {
      show('请先应用或关闭 JSON 编辑内容', { variant: 'error' })
      return
    }

    const payload = {
      title: draft.title.trim(),
      location: draft.location.trim(),
      content: draft.content,
      timeSlots: normalizedTimeSlots,
      timeStatus: normalizedTimeSlots.length ? null : draft.timeStatus,
      ticketPrices: normalizeTicketPrices(draft.ticketPrices),
      saleTimes: normalizeSaleTimes(draft.saleTimes),
      lineup: normalizeStringList(draft.lineup),
      tags: splitTagsInput(draft.tagsText),
      externalLinks: normalizeContentLinks(draft.externalLinks),
      relatedLinks: normalizeContentLinks(draft.relatedLinks),
      coverAssetId: draft.coverAssetId,
      posters: draft.posters.flatMap<PosterSaveInstruction>((poster) => {
        if (poster.imageId) return [{ imageId: poster.imageId }]
        if (poster.assetId) return [{ assetId: poster.assetId }]
        return []
      }),
    }

    setSaving(true)
    try {
      if (isCreating) {
        await apiPost<EventCreateResponse>('/api/events', payload)
      } else {
        await apiPut<EventDetailResponse>(`/api/events/${eventId}`, payload)
      }
      invalidateApiCacheByPrefix('/api/events')
      invalidateApiCacheByPrefix('/api/admin/events')
      invalidateApiCacheByPrefix('/api/ticket-listings')
      show('活动已保存', { variant: 'success' })
      guard.markClean()
      if (onSaved) onSaved()
      else navigateAfterSave('/admin/events')
    } catch (error) {
      show(getErrorMessage(error, '保存活动失败'), { variant: 'error' })
    } finally {
      setSaving(false)
    }
  }

  const isCoverUploading = isBusyUploadStatus(coverUpload?.status)
  const hasPendingUploads =
    isCoverUploading || draft.posters.some((poster) => isBusyUploadStatus(poster.uploadStatus))
  const coverDisplayUrl =
    coverUpload && coverUpload.status !== 'error' ? coverUpload.previewUrl : draft.coverUrl

  const content = loading ? null : (
    <>
      {isDraggingFiles && activeZone !== 'cover'
        ? createPortal(
            <div className="pointer-events-none fixed inset-0 z-[1100] flex items-center justify-center bg-[color-mix(in_srgb,var(--color-bg-antique)_82%,transparent)] px-4">
              <div className="w-full max-w-3xl rounded border-2 border-dashed border-brand-gold bg-[var(--book-panel-bg-strong)] px-8 py-12 text-center shadow-[var(--book-panel-shadow)]">
                <p className="text-lg font-bold text-text-primary">松开鼠标上传为海报</p>
                <p className="mt-2 text-sm text-text-muted">把单张图片拖到封面区域可上传为封面</p>
              </div>
            </div>,
            document.body
          )
        : null}

      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-7">
          <BookEditorSection
            title="基本信息"
            className="border-t-0 pt-0"
            eyebrow={
              <span className="inline-flex items-center gap-1">
                <Calendar size={14} /> Event
              </span>
            }
          >
            <div className="grid gap-4">
              <label className="grid gap-1">
                <span className="text-xs text-text-muted">
                  活动标题 <span className="theme-text-error">*</span>
                </span>
                <input
                  value={draft.title}
                  onChange={(event) => patchDraft({ title: event.target.value })}
                  maxLength={CONTENT_LIMITS.event.title}
                  placeholder="活动标题"
                  className={bookCompactInputClass}
                />
              </label>
              <label className="grid gap-1">
                <span className="text-xs text-text-muted">地点</span>
                <input
                  value={draft.location}
                  onChange={(event) => patchDraft({ location: event.target.value })}
                  maxLength={CONTENT_LIMITS.event.location}
                  placeholder="地点"
                  className={bookCompactInputClass}
                />
              </label>
              <TagInput
                id="event-tags"
                value={splitTagsInput(draft.tagsText)}
                onChange={(tags) => patchDraft({ tagsText: tags.join(', ') })}
                suggestions={tagSuggestions}
                placeholder="输入标签后按回车添加"
              />
            </div>
          </BookEditorSection>

          <BookEditorSection title="活动内容">
            <MarkdownEditor
              value={draft.content}
              onChange={(content) => patchDraft({ content })}
              height="420px"
              placeholder="输入 Markdown 内容"
              maxLength={CONTENT_LIMITS.event.content}
              variant="book"
            />
          </BookEditorSection>

          <JsonEditableSection
            title="时间段"
            field="timeSlots"
            state={jsonEditors.timeSlots}
            getJsonText={getJsonEditorText}
            onOpenJson={openJsonEditor}
            onCloseJson={closeJsonEditor}
            onApplyJson={applyJsonEditor}
          >
            <label className="grid gap-1">
              <span className="text-xs text-text-muted">时间状态</span>
              <select
                aria-label="时间状态"
                value={draft.timeStatus ?? ''}
                onChange={(event) =>
                  updateTimeStatus(
                    event.target.value === '' ? null : (event.target.value as EventTimeStatus)
                  )
                }
                className={bookCompactInputClass}
              >
                <option value="">有明确时间</option>
                <option value="pending">待定</option>
                <option value="postponed">推迟</option>
              </select>
            </label>
            <ListHeader
              title="时间段"
              onAdd={() =>
                patchDraft({
                  timeSlots: [...draft.timeSlots, { type: 'datetime', start: '', end: '' }],
                  timeStatus: null,
                })
              }
            />
            <div className="space-y-3">
              {draft.timeSlots.map((slot, index) => (
                <div
                  key={index}
                  className="grid min-w-0 gap-2 md:grid-cols-[120px_minmax(0,1fr)_minmax(0,1fr)_auto]"
                >
                  <select
                    value={slot.type}
                    onChange={(event) =>
                      updateTimeSlot(index, {
                        type: event.target.value as EventTimeSlot['type'],
                      })
                    }
                    className={bookCompactInputClass}
                  >
                    <option value="datetime">日期时间</option>
                    <option value="date">仅日期</option>
                  </select>
                  <Input
                    type={slot.type === 'date' ? 'date' : 'datetime-local'}
                    value={slot.start}
                    onChange={(event) => updateTimeSlot(index, { start: event.target.value })}
                  />
                  <Input
                    type={slot.type === 'date' ? 'date' : 'datetime-local'}
                    value={slot.end || ''}
                    onChange={(event) => updateTimeSlot(index, { end: event.target.value })}
                  />
                  <IconButton
                    variant="secondary"
                    aria-label="删除时间段"
                    title="删除时间段"
                    onClick={() => removeTimeSlot(index)}
                  >
                    <Trash2 size={14} />
                  </IconButton>
                </div>
              ))}
            </div>
          </JsonEditableSection>

          <TicketPriceEditor
            values={draft.ticketPrices}
            onChange={(ticketPrices) => patchDraft({ ticketPrices })}
            field="ticketPrices"
            state={jsonEditors.ticketPrices}
            getJsonText={getJsonEditorText}
            onOpenJson={openJsonEditor}
            onCloseJson={closeJsonEditor}
            onApplyJson={applyJsonEditor}
          />
          <StringListEditor
            title="阵容"
            field="lineup"
            values={draft.lineup}
            placeholder="阵容成员"
            onChange={(lineup) => patchDraft({ lineup })}
            state={jsonEditors.lineup}
            getJsonText={getJsonEditorText}
            onOpenJson={openJsonEditor}
            onCloseJson={closeJsonEditor}
            onApplyJson={applyJsonEditor}
          />

          <JsonEditableSection
            title="起售时间"
            field="saleTimes"
            state={jsonEditors.saleTimes}
            getJsonText={getJsonEditorText}
            onOpenJson={openJsonEditor}
            onCloseJson={closeJsonEditor}
            onApplyJson={applyJsonEditor}
          >
            <ListHeader
              title="起售时间"
              onAdd={() => patchDraft({ saleTimes: [...draft.saleTimes, { time: '', note: '' }] })}
            />
            <div className="space-y-3">
              {draft.saleTimes.map((item, index) => (
                <div
                  key={index}
                  className="grid min-w-0 gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
                >
                  <Input
                    type="datetime-local"
                    value={item.time}
                    onChange={(event) =>
                      patchDraft({
                        saleTimes: draft.saleTimes.map((saleTime, currentIndex) =>
                          currentIndex === index
                            ? { ...saleTime, time: event.target.value }
                            : saleTime
                        ),
                      })
                    }
                  />
                  <input
                    value={item.note || ''}
                    onChange={(event) =>
                      patchDraft({
                        saleTimes: draft.saleTimes.map((saleTime, currentIndex) =>
                          currentIndex === index
                            ? { ...saleTime, note: event.target.value }
                            : saleTime
                        ),
                      })
                    }
                    placeholder="备注，可选"
                    className={bookCompactInputClass}
                  />
                  <IconButton
                    variant="secondary"
                    aria-label="删除起售时间"
                    title="删除起售时间"
                    onClick={() =>
                      patchDraft({
                        saleTimes: draft.saleTimes.filter(
                          (_, currentIndex) => currentIndex !== index
                        ),
                      })
                    }
                  >
                    <Trash2 size={14} />
                  </IconButton>
                </div>
              ))}
            </div>
          </JsonEditableSection>

          <EventLinksEditor
            title="外部链接"
            field="externalLinks"
            values={draft.externalLinks}
            onChange={(externalLinks) => patchDraft({ externalLinks })}
            state={jsonEditors.externalLinks}
            getJsonText={getJsonEditorText}
            onOpenJson={openJsonEditor}
            onCloseJson={closeJsonEditor}
            onApplyJson={applyJsonEditor}
          />

          <EventLinksEditor
            title="其他相关链接"
            field="relatedLinks"
            values={draft.relatedLinks}
            onChange={(relatedLinks) => patchDraft({ relatedLinks })}
            state={jsonEditors.relatedLinks}
            getJsonText={getJsonEditorText}
            onOpenJson={openJsonEditor}
            onCloseJson={closeJsonEditor}
            onApplyJson={applyJsonEditor}
          />
        </div>

        <aside className="grid min-w-0 gap-5 md:grid-cols-2 xl:block xl:space-y-5">
          <section
            data-file-drop-zone="cover"
            className={clsx(
              'min-w-0 p-5',
              bookPanelClass,
              activeZone === 'cover' && '!border-dashed !border-brand-gold'
            )}
          >
            <h2 className="mb-4 flex items-center gap-2 text-[0.9375rem] font-semibold tracking-[0.08em] text-text-primary">
              <ImageIcon size={16} className="text-brand-gold" />
              封面
            </h2>
            <div className="relative mb-3 aspect-[4/3] overflow-hidden rounded border border-[var(--book-ink-line)] bg-[var(--book-panel-bg)]">
              {coverDisplayUrl ? (
                <SmartImage
                  src={coverDisplayUrl}
                  alt="封面"
                  className="h-full w-full object-cover"
                />
              ) : (
                <CoverPlaceholder icon={<ImageIcon size={20} />} label="无封面" />
              )}
              {coverUpload && coverUpload.status !== 'error' && (
                <UploadProgressOverlay
                  label={coverUpload.status === 'ready' ? '封面上传完成' : '封面上传中'}
                  progress={coverUpload.progress}
                  status={coverUpload.status}
                />
              )}
              {activeZone === 'cover' && (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 rounded border-2 border-dashed border-brand-gold bg-[var(--book-panel-bg-strong)]/85 text-center">
                  <p className="text-sm font-bold text-text-primary">松开鼠标上传为封面</p>
                  <p className="text-xs text-text-muted">封面只接收单张图片</p>
                </div>
              )}
            </div>
            {coverUpload?.status === 'error' && (
              <UploadErrorMessage
                message={coverUpload.error || '封面上传失败'}
                onDismiss={() => {
                  revokeObjectUrl(coverUpload.previewUrl)
                  setCoverUpload(null)
                }}
              />
            )}
            <div className="flex gap-2">
              <Button
                variant="secondary"
                className="flex-1"
                type="button"
                onClick={() => coverInputRef.current?.click()}
                disabled={saving || isCoverUploading}
              >
                <Upload size={14} />
                {isCoverUploading ? '上传中...' : '上传'}
              </Button>
              {draft.coverUrl && (
                <IconButton
                  variant="secondary"
                  type="button"
                  aria-label="清除封面"
                  onClick={() => {
                    coverUploadControllerRef.current?.abort()
                    coverUploadControllerRef.current = null
                    if (coverUpload) revokeObjectUrl(coverUpload.previewUrl)
                    setCoverUpload(null)
                    patchDraft({ coverAssetId: null, coverUrl: null })
                  }}
                >
                  <X size={14} />
                </IconButton>
              )}
            </div>
            <input
              ref={coverInputRef}
              type="file"
              accept={EVENT_IMAGE_ACCEPT}
              className="hidden"
              onChange={handleCoverChange}
            />
          </section>

          <section className={clsx('min-w-0 p-5', bookPanelClass)}>
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                <ImageIcon size={16} className="text-brand-gold" />
                海报
              </h2>
              <Button
                variant="secondary"
                size="sm"
                type="button"
                onClick={() => postersInputRef.current?.click()}
                disabled={saving}
              >
                <Upload size={13} />
                上传
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {draft.posters.map((poster, index) => (
                <div
                  key={poster.clientId}
                  draggable={!isBusyUploadStatus(poster.uploadStatus)}
                  onDragStart={(event) => handlePosterDragStart(event, index)}
                  onDragEnd={() => setDraggingPosterIndex(null)}
                  onDragOver={(event) => {
                    event.preventDefault()
                    event.dataTransfer.dropEffect = 'move'
                  }}
                  onDrop={(event) => {
                    event.preventDefault()
                    handlePosterDrop(index)
                  }}
                  className={clsx(
                    'group relative aspect-[3/4] cursor-grab overflow-hidden rounded border border-[var(--book-ink-line)] bg-[var(--book-panel-bg)] active:cursor-grabbing',
                    draggingPosterIndex === index && 'opacity-60'
                  )}
                >
                  <SmartImage
                    src={poster.url}
                    alt={poster.name}
                    className="h-full w-full object-cover"
                  />
                  {poster.uploadStatus && poster.uploadStatus !== 'ready' && (
                    <UploadProgressOverlay
                      label={
                        poster.uploadStatus === 'error'
                          ? '海报上传失败'
                          : poster.uploadStatus === 'processing'
                            ? '海报处理中'
                            : '海报上传中'
                      }
                      progress={poster.progress || 0}
                      status={poster.uploadStatus}
                      error={poster.error}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => removePoster(poster.clientId)}
                    className="absolute right-1 top-1 rounded bg-[var(--book-panel-bg-strong)] p-1 text-text-muted shadow-[0_6px_18px_rgba(42,37,32,0.08)] hover:text-[var(--color-error)]"
                    aria-label="删除海报"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
            {!draft.posters.length && <p className="text-sm text-text-muted">暂无海报</p>}
            <input
              ref={postersInputRef}
              type="file"
              multiple
              accept={EVENT_IMAGE_ACCEPT}
              className="hidden"
              onChange={handlePostersChange}
            />
          </section>
        </aside>
      </div>
    </>
  )

  return (
    <FormModal
      open
      presentation={presentation}
      onClose={() => void closeEditor()}
      title={isCreating ? '新增活动' : '编辑活动'}
      subtitle="维护活动正文、时间、票务、链接与图片资源。"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
      submitText="保存"
      submitDisabled={loading || Boolean(loadError) || hasPendingUploads}
      loading={saving}
      maxWidth="max-w-6xl"
    >
      {loading ? (
        <div role="status" className="py-12 text-center text-text-muted">
          正在加载活动...
        </div>
      ) : loadError ? (
        <LoadErrorState error={loadError} />
      ) : (
        <BookEditorShell embedded {...rootHandlers}>
          {content}
        </BookEditorShell>
      )}
    </FormModal>
  )
}

const ListHeader = ({ title, onAdd }: { title: string; onAdd: () => void }) => (
  <div className="mb-4 flex justify-end">
    <Button variant="secondary" size="sm" type="button" onClick={onAdd} aria-label={`添加${title}`}>
      <Plus size={13} />
      添加
    </Button>
  </div>
)

const UploadErrorMessage = ({ message, onDismiss }: { message: string; onDismiss: () => void }) => (
  <div className="mb-3 flex items-center justify-between gap-2 rounded border theme-border-error-soft theme-bg-error-soft px-3 py-2 text-xs theme-text-error">
    <span className="min-w-0 break-words">{message}</span>
    <button
      type="button"
      onClick={onDismiss}
      className="shrink-0 rounded p-1 text-text-muted hover:text-brand-gold"
      aria-label="关闭上传错误"
    >
      <X size={12} />
    </button>
  </div>
)

const JsonEditableSection = ({
  title,
  field,
  state,
  getJsonText,
  onOpenJson,
  onCloseJson,
  onApplyJson,
  children,
}: {
  title: string
  field: JsonField
  state: JsonEditorState
  getJsonText: (field: JsonField) => string
  onOpenJson: (field: JsonField) => void
  onCloseJson: (field: JsonField) => void
  onApplyJson: (field: JsonField, text: string) => string | null
  children: React.ReactNode
}) => {
  const [jsonText, setJsonText] = useState('')
  const [jsonError, setJsonError] = useState<string | null>(null)

  const applyJson = () => {
    const error = onApplyJson(field, jsonText)
    setJsonError(error)
  }

  const openJson = () => {
    setJsonText(getJsonText(field))
    setJsonError(null)
    onOpenJson(field)
  }

  return (
    <BookEditorSection title={title}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <span className="text-sm text-text-muted">
          {state.mode === 'json' ? '正在编辑原始 JSON' : '表单模式'}
        </span>
        {state.mode === 'json' ? (
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" type="button" onClick={applyJson}>
              应用 JSON
            </Button>
            <Button variant="secondary" size="sm" type="button" onClick={() => onCloseJson(field)}>
              表单
            </Button>
          </div>
        ) : (
          <Button variant="secondary" size="sm" type="button" onClick={openJson}>
            JSON
          </Button>
        )}
      </div>
      {state.mode === 'json' ? (
        <div className="space-y-2">
          <textarea
            value={jsonText}
            onChange={(event) => {
              setJsonText(event.target.value)
              setJsonError(null)
            }}
            spellCheck={false}
            className={`${bookCompactInputClass} min-h-[180px] font-mono text-xs`}
          />
          {jsonError && <p className="text-xs theme-text-error">{jsonError}</p>}
        </div>
      ) : (
        children
      )}
    </BookEditorSection>
  )
}

const TicketPriceEditor = ({
  values,
  onChange,
  field,
  state,
  getJsonText,
  onOpenJson,
  onCloseJson,
  onApplyJson,
}: {
  values: EditableTicketPrice[]
  onChange: (values: EditableTicketPrice[]) => void
  field: JsonField
  state: JsonEditorState
  getJsonText: (field: JsonField) => string
  onOpenJson: (field: JsonField) => void
  onCloseJson: (field: JsonField) => void
  onApplyJson: (field: JsonField, text: string) => string | null
}) => {
  const priceRefs = useRef<Array<HTMLInputElement | null>>([])
  const focusPrice = (index: number) => {
    window.requestAnimationFrame(() => priceRefs.current[index]?.focus())
  }
  const insertItem = (index: number) => {
    const next = [...values]
    next.splice(index, 0, { description: '', price: '' })
    onChange(next)
    focusPrice(index)
  }
  const updateItem = (index: number, patch: Partial<EditableTicketPrice>) => {
    onChange(
      values.map((item, currentIndex) => (currentIndex === index ? { ...item, ...patch } : item))
    )
  }

  return (
    <JsonEditableSection
      title="票价"
      field={field}
      state={state}
      getJsonText={getJsonText}
      onOpenJson={onOpenJson}
      onCloseJson={onCloseJson}
      onApplyJson={onApplyJson}
    >
      <ListHeader title="票价" onAdd={() => insertItem(values.length)} />
      <div className="space-y-3">
        {values.map((value, index) => (
          <div key={index} className="grid min-w-0 gap-2 md:grid-cols-[minmax(0,1fr)_160px_auto]">
            <input
              value={value.description}
              onChange={(event) => updateItem(index, { description: event.target.value })}
              maxLength={CONTENT_LIMITS.event.ticketPriceDescription}
              placeholder="描述，可选"
              className={bookCompactInputClass}
            />
            <input
              ref={(element) => {
                priceRefs.current[index] = element
              }}
              type="number"
              min="0"
              step="0.01"
              value={value.price}
              onChange={(event) => updateItem(index, { price: event.target.value })}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                event.preventDefault()
                insertItem(index + 1)
              }}
              placeholder="价格"
              className={bookCompactInputClass}
            />
            <IconButton
              variant="secondary"
              aria-label="删除票价"
              title="删除票价"
              onClick={() => onChange(values.filter((_, currentIndex) => currentIndex !== index))}
            >
              <Trash2 size={14} />
            </IconButton>
          </div>
        ))}
      </div>
    </JsonEditableSection>
  )
}

const EventLinksEditor = ({
  title,
  field,
  values,
  onChange,
  state,
  getJsonText,
  onOpenJson,
  onCloseJson,
  onApplyJson,
}: {
  title: string
  field: JsonField
  values: ContentLink[]
  onChange: (values: ContentLink[]) => void
  state: JsonEditorState
  getJsonText: (field: JsonField) => string
  onOpenJson: (field: JsonField) => void
  onCloseJson: (field: JsonField) => void
  onApplyJson: (field: JsonField, text: string) => string | null
}) => (
  <JsonEditableSection
    title={title}
    field={field}
    state={state}
    getJsonText={getJsonText}
    onOpenJson={onOpenJson}
    onCloseJson={onCloseJson}
    onApplyJson={onApplyJson}
  >
    <LinkRowsEditor
      title={title}
      values={values}
      labelMaxLength={CONTENT_LIMITS.event.externalLinkLabel}
      urlPlaceholder="https://"
      onChange={onChange}
    />
  </JsonEditableSection>
)

const StringListEditor = ({
  title,
  field,
  values,
  placeholder,
  onChange,
  state,
  getJsonText,
  onOpenJson,
  onCloseJson,
  onApplyJson,
}: {
  title: string
  field: JsonField
  values: string[]
  placeholder: string
  onChange: (values: string[]) => void
  state: JsonEditorState
  getJsonText: (field: JsonField) => string
  onOpenJson: (field: JsonField) => void
  onCloseJson: (field: JsonField) => void
  onApplyJson: (field: JsonField, text: string) => string | null
}) => {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([])
  const duplicateIndices = new Set<number>()
  if (field === 'lineup') {
    const firstIndexByValue = new Map<string, number>()
    values.forEach((value, index) => {
      const normalizedValue = value.trim()
      if (!normalizedValue) return
      const firstIndex = firstIndexByValue.get(normalizedValue)
      if (firstIndex === undefined) {
        firstIndexByValue.set(normalizedValue, index)
      } else {
        duplicateIndices.add(firstIndex)
        duplicateIndices.add(index)
      }
    })
  }

  const focusInput = (index: number) => {
    window.requestAnimationFrame(() => inputRefs.current[index]?.focus())
  }
  const insertItem = (index: number) => {
    const next = [...values]
    next.splice(index, 0, '')
    onChange(next)
    focusInput(index)
  }
  const appendItem = () => insertItem(values.length)

  return (
    <JsonEditableSection
      title={title}
      field={field}
      state={state}
      getJsonText={getJsonText}
      onOpenJson={onOpenJson}
      onCloseJson={onCloseJson}
      onApplyJson={onApplyJson}
    >
      <ListHeader title={title} onAdd={appendItem} />
      <div className="space-y-3">
        {values.map((value, index) => {
          const isDuplicate = duplicateIndices.has(index)
          return (
            <div key={index} className="grid min-w-0 gap-2 md:grid-cols-[minmax(0,1fr)_auto]">
              <input
                ref={(element) => {
                  inputRefs.current[index] = element
                }}
                value={value}
                onChange={(event) =>
                  onChange(
                    values.map((item, currentIndex) =>
                      currentIndex === index ? event.target.value : item
                    )
                  )
                }
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                  event.preventDefault()
                  insertItem(index + 1)
                }}
                placeholder={placeholder}
                className={clsx(
                  bookCompactInputClass,
                  isDuplicate &&
                    '!border-[var(--color-warning)] focus:!border-[var(--color-warning)]'
                )}
              />
              <IconButton
                variant="secondary"
                aria-label={`删除${title}`}
                title={`删除${title}`}
                onClick={() => onChange(values.filter((_, currentIndex) => currentIndex !== index))}
              >
                <Trash2 size={14} />
              </IconButton>
            </div>
          )
        })}
      </div>
    </JsonEditableSection>
  )
}

export default AdminEventEdit
