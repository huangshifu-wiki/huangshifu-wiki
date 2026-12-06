import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertCircle,
  ZoomIn,
  ZoomOut,
  Maximize,
  ChevronLeft,
  ChevronRight,
  Download,
  X,
} from '@/src/components/icons'
import { Spinner } from '@/src/components/ui'
import { useFloatingPresence } from '../hooks/useFloatingPresence'
import { getFitScale as getFitScaleUtil, computeNextScale } from '../utils/lightbox'
import { isBackdropClick } from '../utils/modal'
import { useRouteActive } from '../lib/routeActivity'

interface LightboxImage {
  id: string
  url: string
  originalUrl?: string | null
  name?: string | null
}

interface LightboxProps {
  open: boolean
  images: LightboxImage[]
  initialIndex: number
  onClose: () => void
}

type ImageLoadState =
  { status: 'loading' } | { status: 'loaded' } | { status: 'error'; reason: string }

const LOADING_IMAGE_STATE: ImageLoadState = { status: 'loading' }
const LOADED_IMAGE_STATE: ImageLoadState = { status: 'loaded' }
const INVALID_IMAGE_URL_STATE: ImageLoadState = { status: 'error', reason: '图片地址无效' }

const TOOLBAR_BUTTON_CLASS =
  'text-white/70 hover:text-white disabled:opacity-35 disabled:cursor-not-allowed h-8 flex items-center justify-center transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black rounded'

const MIN_PIXEL_SCALE = 0.05
const MAX_PIXEL_SCALE = 5
const ZOOM_RATIO = 0.1

export const Lightbox = ({ open, images, initialIndex, onClose }: LightboxProps) => {
  const active = useRouteActive()
  const activeRef = useRef(active)
  activeRef.current = active
  const presence = useFloatingPresence(open)
  const [activeIndex, setActiveIndex] = useState(initialIndex)
  const openingIndex = open ? initialIndex : null
  const [previousOpeningIndex, setPreviousOpeningIndex] = useState(openingIndex)
  const [pixelScale, setPixelScale] = useState(1)
  const [translateX, setTranslateX] = useState(0)
  const [translateY, setTranslateY] = useState(0)
  const [imageLoadState, setImageLoadState] = useState<ImageLoadState>(LOADING_IMAGE_STATE)
  const [openSession, setOpenSession] = useState(0)
  const [imageNaturalWidth, setImageNaturalWidth] = useState(0)
  const [imageNaturalHeight, setImageNaturalHeight] = useState(0)
  const [isDragging, setIsDragging] = useState(false)

  const containerRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const triggerElementRef = useRef<HTMLElement | null>(null)
  const lightboxStateKey = useRef<string | null>(null)
  const previousBodyOverflowRef = useRef<string | null>(null)

  // Drag refs (avoid stale closures during high-frequency events)
  const dragStartX = useRef(0)
  const dragStartY = useRef(0)
  const initialTranslateXRef = useRef(0)
  const initialTranslateYRef = useRef(0)
  const translateXRef = useRef(0)
  const translateYRef = useRef(0)
  const pixelScaleRef = useRef(1)
  const imageRef = useRef<HTMLImageElement>(null)

  // Pinch refs
  const isPinching = useRef(false)
  const initialPinchDistance = useRef(0)
  const initialPinchScale = useRef(1)

  // 在提交 img.src 前同步打开位置，避免浏览器请求上次查看的图片。
  if (openingIndex !== previousOpeningIndex) {
    setPreviousOpeningIndex(openingIndex)
    if (openingIndex !== null) setActiveIndex(openingIndex)
  }

  const resolvedActiveIndex =
    openingIndex !== previousOpeningIndex && openingIndex !== null ? openingIndex : activeIndex
  const activeImage = images[resolvedActiveIndex]
  const currentImageUrl = (activeImage?.originalUrl || activeImage?.url || '').trim()

  // 切图、图片地址变化或重新打开时同步重置加载与变换状态，避免重复挂载 img。
  const imageSessionKey = open ? `${resolvedActiveIndex}:${currentImageUrl}` : null
  const [previousImageSessionKey, setPreviousImageSessionKey] = useState<string | null>(
    imageSessionKey
  )
  if (imageSessionKey !== previousImageSessionKey) {
    setPreviousImageSessionKey(imageSessionKey)
    if (imageSessionKey !== null) {
      setImageLoadState(LOADING_IMAGE_STATE)
      setImageNaturalWidth(0)
      setImageNaturalHeight(0)
      setPixelScale(1)
      setTranslateX(0)
      setTranslateY(0)
      setIsDragging(false)
      if (previousImageSessionKey === null) {
        setOpenSession((session) => session + 1)
      }
    }
  }

  const effectiveLoadState = currentImageUrl ? imageLoadState : INVALID_IMAGE_URL_STATE
  const isImageLoading = effectiveLoadState.status === 'loading'
  const isImageLoaded = effectiveLoadState.status === 'loaded'

  const applyLoadedImage = useCallback((img: HTMLImageElement) => {
    setImageNaturalWidth(img.naturalWidth)
    setImageNaturalHeight(img.naturalHeight)
    setImageLoadState(LOADED_IMAGE_STATE)
    const fit = getFitScaleUtil(
      img.naturalWidth,
      img.naturalHeight,
      window.innerWidth,
      window.innerHeight
    )
    setPixelScale(fit)
    setTranslateX(0)
    setTranslateY(0)
  }, [])

  // 兜底：缓存命中时图片可能在监听挂上前已完成加载，同步切到已加载状态。
  useLayoutEffect(() => {
    if (!open || imageLoadState.status !== 'loading' || !currentImageUrl) return
    const img = imageRef.current
    if (img && img.complete && img.naturalWidth > 0) {
      applyLoadedImage(img)
    }
  }, [open, imageLoadState.status, currentImageUrl, openSession, applyLoadedImage])

  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const getFitScale = useCallback(() => {
    return getFitScaleUtil(
      imageNaturalWidth,
      imageNaturalHeight,
      window.innerWidth,
      window.innerHeight
    )
  }, [imageNaturalWidth, imageNaturalHeight])

  const close = useCallback(() => {
    const key = lightboxStateKey.current
    lightboxStateKey.current = null
    if (key && window.history.state?.[key]) window.history.back()
    onCloseRef.current()
  }, [])

  const prev = useCallback(() => {
    if (images.length <= 1) return
    setActiveIndex((idx) => (idx - 1 + images.length) % images.length)
  }, [images.length])

  const next = useCallback(() => {
    if (images.length <= 1) return
    setActiveIndex((idx) => (idx + 1) % images.length)
  }, [images.length])

  const prevRef = useRef(prev)
  prevRef.current = prev
  const nextRef = useRef(next)
  nextRef.current = next
  const closeRef = useRef(close)
  closeRef.current = close

  useEffect(() => {
    if (!active || !open || !presence.mounted) return
    triggerElementRef.current = document.activeElement as HTMLElement
    closeButtonRef.current?.focus()
    previousBodyOverflowRef.current = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    if (!lightboxStateKey.current) {
      const key = `lightbox-${Date.now()}`
      lightboxStateKey.current = key
      window.history.pushState({ ...window.history.state, [key]: true, lightboxOpen: true }, '', '')
    }

    const handlePopstate = (e: PopStateEvent) => {
      if (lightboxStateKey.current && !e.state?.[lightboxStateKey.current]) {
        lightboxStateKey.current = null
        onCloseRef.current()
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      switch (e.key) {
        case 'ArrowLeft':
        case 'ArrowUp':
          e.preventDefault()
          prevRef.current()
          break
        case 'ArrowRight':
        case 'ArrowDown':
          e.preventDefault()
          nextRef.current()
          break
        case 'Escape':
          e.preventDefault()
          closeRef.current()
          break
        case 'Tab': {
          const focusableElements = containerRef.current?.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
          if (!focusableElements || focusableElements.length === 0) return
          const firstElement = focusableElements[0]
          const lastElement = focusableElements[focusableElements.length - 1]
          if (e.shiftKey && document.activeElement === firstElement) {
            e.preventDefault()
            lastElement?.focus()
          } else if (!e.shiftKey && document.activeElement === lastElement) {
            e.preventDefault()
            firstElement?.focus()
          }
          break
        }
      }
    }

    window.addEventListener('popstate', handlePopstate)
    document.addEventListener('keydown', handleKeyDown)

    return () => {
      window.removeEventListener('popstate', handlePopstate)
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = previousBodyOverflowRef.current ?? ''
      previousBodyOverflowRef.current = null
      if (activeRef.current && triggerElementRef.current?.isConnected)
        triggerElementRef.current.focus({ preventScroll: true })
    }
  }, [active, open, presence.mounted])

  // Keep refs in sync with state (for non-drag updates)
  useEffect(() => {
    pixelScaleRef.current = pixelScale
  }, [pixelScale])
  useEffect(() => {
    translateXRef.current = translateX
    translateYRef.current = translateY
  }, [translateX, translateY])

  // Apply transform to DOM directly (used during drag to avoid re-renders)
  const applyTransform = useCallback((tx: number, ty: number, ps: number) => {
    const img = imageRef.current
    if (img) {
      img.style.transform = `scale(${ps}) translate(${tx / ps}px, ${ty / ps}px)`
    }
  }, [])

  // Wheel zoom
  const handleWheel = useCallback(
    (e: React.WheelEvent) => {
      if (!isImageLoaded) return
      e.preventDefault()
      setPixelScale((scale) =>
        computeNextScale(scale, e.deltaY < 0, ZOOM_RATIO, MIN_PIXEL_SCALE, MAX_PIXEL_SCALE)
      )
    },
    [isImageLoaded]
  )

  // Mouse drag — use refs + direct DOM to avoid re-renders on every pixel
  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    setIsDragging(true)
    dragStartX.current = e.clientX
    dragStartY.current = e.clientY
    initialTranslateXRef.current = translateXRef.current
    initialTranslateYRef.current = translateYRef.current
  }, [])

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (!isDragging) return
      e.preventDefault()
      const dx = e.clientX - dragStartX.current
      const dy = e.clientY - dragStartY.current
      const tx = initialTranslateXRef.current + dx
      const ty = initialTranslateYRef.current + dy
      translateXRef.current = tx
      translateYRef.current = ty
      applyTransform(tx, ty, pixelScaleRef.current)
    },
    [isDragging, applyTransform]
  )

  const handleMouseUp = useCallback(() => {
    if (isDragging) {
      setIsDragging(false)
      setTranslateX(translateXRef.current)
      setTranslateY(translateYRef.current)
    }
  }, [isDragging])

  // Touch handling
  const getPinchDistance = (touches: React.TouchList) => {
    const touch0 = touches[0]
    const touch1 = touches[1]
    const dx = touch0.clientX - touch1.clientX
    const dy = touch0.clientY - touch1.clientY
    return Math.sqrt(dx * dx + dy * dy)
  }

  const handleTouchStart = useCallback((e: React.TouchEvent<HTMLImageElement>) => {
    if (e.touches.length === 2) {
      isPinching.current = true
      initialPinchDistance.current = getPinchDistance(e.touches)
      initialPinchScale.current = pixelScaleRef.current
    } else if (e.touches.length === 1) {
      const touch = e.touches[0]
      setIsDragging(true)
      dragStartX.current = touch.clientX
      dragStartY.current = touch.clientY
      initialTranslateXRef.current = translateXRef.current
      initialTranslateYRef.current = translateYRef.current
    }
  }, [])

  const handleTouchMove = useCallback(
    (e: React.TouchEvent<HTMLImageElement>) => {
      if (e.touches.length === 2 && isPinching.current) {
        e.preventDefault()
        const distance = getPinchDistance(e.touches)
        const pinchScale = distance / initialPinchDistance.current
        const newScale = Math.min(
          MAX_PIXEL_SCALE,
          Math.max(MIN_PIXEL_SCALE, initialPinchScale.current * pinchScale)
        )
        setPixelScale(newScale)
      } else if (e.touches.length === 1 && isDragging) {
        e.preventDefault()
        const touch = e.touches[0]
        const dx = touch.clientX - dragStartX.current
        const dy = touch.clientY - dragStartY.current
        const tx = initialTranslateXRef.current + dx
        const ty = initialTranslateYRef.current + dy
        translateXRef.current = tx
        translateYRef.current = ty
        applyTransform(tx, ty, pixelScaleRef.current)
      }
    },
    [isDragging, applyTransform]
  )

  const handleTouchEnd = useCallback(() => {
    isPinching.current = false
    if (isDragging) {
      setIsDragging(false)
      setTranslateX(translateXRef.current)
      setTranslateY(translateYRef.current)
    }
  }, [isDragging])

  const onImageLoad = useCallback(
    (e: React.SyntheticEvent<HTMLImageElement>) => {
      if (e.currentTarget !== imageRef.current) return
      applyLoadedImage(e.currentTarget)
    },
    [applyLoadedImage]
  )

  const onImageError = useCallback((e: React.SyntheticEvent<HTMLImageElement>) => {
    if (e.currentTarget !== imageRef.current) return
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false
    setImageLoadState({
      status: 'error',
      reason: offline ? '网络连接已断开' : '图片资源不存在或网络异常',
    })
    setIsDragging(false)
  }, [])

  // Toolbar actions
  const zoomIn = useCallback(() => {
    setPixelScale((s) => computeNextScale(s, true, ZOOM_RATIO, MIN_PIXEL_SCALE, MAX_PIXEL_SCALE))
  }, [])

  const zoomOut = useCallback(() => {
    setPixelScale((s) => computeNextScale(s, false, ZOOM_RATIO, MIN_PIXEL_SCALE, MAX_PIXEL_SCALE))
  }, [])

  const zoomToFit = useCallback(() => {
    setPixelScale(getFitScale())
    setTranslateX(0)
    setTranslateY(0)
  }, [getFitScale])

  const zoomToActual = useCallback(() => {
    setPixelScale(1)
    setTranslateX(0)
    setTranslateY(0)
  }, [])

  const displayScale = isImageLoaded ? Math.round(pixelScale * 100) : null

  if (!presence.mounted || !images || images.length === 0) {
    return null
  }

  const overlay = (
    <div
      ref={containerRef}
      className="floating-overlay fixed inset-0 z-[10000] flex items-center justify-center bg-black/95 select-none"
      data-state={presence.state}
      onWheel={handleWheel}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      role="dialog"
      aria-modal="true"
      aria-label={`图片查看器 ${resolvedActiveIndex + 1} / ${images.length}`}
      aria-hidden={!open}
      onClick={(event) => {
        if (isBackdropClick(event)) close()
      }}
    >
      {/* Close button */}
      <button
        type="button"
        ref={closeButtonRef}
        onClick={close}
        className="absolute top-4 right-4 z-30 p-2 rounded bg-white/10 text-white hover:bg-white/20 transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
        aria-label="关闭"
      >
        <X size={24} />
      </button>

      {/* Image counter */}
      <div
        className="absolute top-4 left-1/2 -translate-x-1/2 text-white/60 text-sm z-30"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {resolvedActiveIndex + 1} / {images.length}
      </div>

      {/* Prev / Next buttons */}
      {images.length > 1 && (
        <>
          <button
            type="button"
            onClick={prev}
            className="absolute left-4 top-1/2 -translate-y-1/2 z-30 p-3 rounded bg-white/10 text-white hover:bg-white/20 transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
            aria-label="上一张"
          >
            <ChevronLeft size={28} />
          </button>
          <button
            type="button"
            onClick={next}
            className="absolute right-4 top-1/2 -translate-y-1/2 z-30 p-3 rounded bg-white/10 text-white hover:bg-white/20 transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black"
            aria-label="下一张"
          >
            <ChevronRight size={28} />
          </button>
        </>
      )}

      {/* Loading indicator */}
      {isImageLoading && (
        <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
          <Spinner variant="tail" className="h-10 w-10 text-white" />
        </div>
      )}

      {/* Error state */}
      {effectiveLoadState.status === 'error' && (
        <div
          role="alert"
          className="absolute inset-0 z-20 flex flex-col items-center justify-center px-6 text-center text-white pointer-events-none"
        >
          <AlertCircle size={32} className="mb-3 text-[var(--color-error)]" aria-hidden="true" />
          <p className="text-base font-medium">图片无法加载</p>
          <p className="mt-1.5 text-sm text-white/60">{effectiveLoadState.reason}</p>
        </div>
      )}

      {/* Image container */}
      <div className="relative z-10 flex items-center justify-center pointer-events-none shrink-0">
        {activeImage && currentImageUrl && effectiveLoadState.status !== 'error' && (
          <img
            ref={imageRef}
            key={`${openSession}-${resolvedActiveIndex}-${currentImageUrl}`}
            src={currentImageUrl}
            alt={activeImage.name || ''}
            className={[
              'object-contain pointer-events-auto max-w-none max-h-none shrink-0',
              isDragging ? 'cursor-grabbing' : 'cursor-grab',
            ].join(' ')}
            style={
              isImageLoading
                ? { visibility: 'hidden' }
                : {
                    width: `${imageNaturalWidth}px`,
                    height: `${imageNaturalHeight}px`,
                    transform: `scale(${pixelScale}) translate(${translateX / pixelScale}px, ${translateY / pixelScale}px)`,
                  }
            }
            draggable={false}
            onMouseDown={handleMouseDown}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onLoad={onImageLoad}
            onError={onImageError}
          />
        )}
      </div>

      {/* Bottom toolbar */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-2 bg-black/40 rounded px-4 py-2 z-30">
        <button
          type="button"
          onClick={zoomOut}
          disabled={!isImageLoaded}
          className={`${TOOLBAR_BUTTON_CLASS} w-8`}
          title="缩小"
          aria-label="缩小"
        >
          <ZoomOut size={20} />
        </button>

        <div className="text-white/80 text-sm min-w-[60px] text-center font-mono">
          {displayScale !== null ? `${displayScale}%` : '-'}
        </div>

        <button
          type="button"
          onClick={zoomIn}
          disabled={!isImageLoaded}
          className={`${TOOLBAR_BUTTON_CLASS} w-8`}
          title="放大"
          aria-label="放大"
        >
          <ZoomIn size={20} />
        </button>

        <div className="w-px h-5 bg-white/20 mx-1" />

        <button
          type="button"
          onClick={zoomToActual}
          disabled={!isImageLoaded}
          className={`${TOOLBAR_BUTTON_CLASS} px-2 text-sm font-medium`}
          title="实际大小 (1:1)"
          aria-label="实际大小"
        >
          1:1
        </button>

        <button
          type="button"
          onClick={zoomToFit}
          disabled={!isImageLoaded}
          className={`${TOOLBAR_BUTTON_CLASS} w-8`}
          title="适应屏幕"
          aria-label="适应屏幕"
        >
          <Maximize size={18} />
        </button>

        {currentImageUrl ? (
          <a
            href={currentImageUrl}
            download
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--color-theme-text-inverse)] opacity-70 hover:opacity-100 w-8 h-8 flex items-center justify-center transition-opacity cursor-pointer focus-visible:ring-2 focus-visible:ring-[var(--color-theme-text-inverse)] rounded"
            title="下载原图"
            aria-label="下载原图"
          >
            <Download size={20} />
          </a>
        ) : (
          <span
            className="text-[var(--color-theme-text-inverse)] opacity-35 w-8 h-8 flex items-center justify-center cursor-not-allowed rounded"
            title="下载原图"
            aria-label="下载原图"
            aria-disabled="true"
          >
            <Download size={20} />
          </span>
        )}
      </div>
    </div>
  )

  return createPortal(overlay, document.body)
}
