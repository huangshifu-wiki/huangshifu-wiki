import { useLayoutEffect, useState } from 'react'

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

// 避免浏览器地址栏微调或高 DPR 舍入误判为软键盘弹出
const KEYBOARD_MIN_INSET = 80

function isEditableElement(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false
  if (element.isContentEditable) return true
  if (element instanceof HTMLTextAreaElement) return !element.disabled && !element.readOnly
  if (element instanceof HTMLInputElement) {
    return (
      !element.disabled &&
      !element.readOnly &&
      !NON_TEXT_INPUT_TYPES.has((element.type || 'text').toLowerCase())
    )
  }
  return false
}

/** 键盘占屏时为贴底表面提供可用高度，不移动阅读页，也不改变用户缩放。 */
export function useKeyboardViewport(enabled: boolean) {
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const viewport = window.visualViewport
    if (!enabled || !viewport) return
    const root = document.documentElement
    let frameId: number | null = null
    let applied = false
    let lastInset = -1
    let lastHeight = -1
    const cancelFrame = () => {
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId)
        frameId = null
      }
    }
    const clear = () => {
      cancelFrame()
      if (!applied) return
      applied = false
      lastInset = -1
      lastHeight = -1
      root.style.removeProperty('--keyboard-inset')
      root.style.removeProperty('--mobile-visible-height')
      root.style.removeProperty('--mobile-safe-bottom')
      setOpen(false)
    }
    const measure = () => {
      const inset = Math.max(0, window.innerHeight - viewport.offsetTop - viewport.height)
      if (inset < KEYBOARD_MIN_INSET || viewport.scale !== 1) return clear()
      if (applied && inset === lastInset && viewport.height === lastHeight) return
      applied = true
      lastInset = inset
      lastHeight = viewport.height
      root.style.setProperty('--keyboard-inset', `${inset}px`)
      root.style.setProperty('--mobile-visible-height', `${viewport.height}px`)
      root.style.setProperty('--mobile-safe-bottom', '0px')
      setOpen(true)
    }
    const scheduleMeasure = () => {
      if (frameId !== null) return
      frameId = window.requestAnimationFrame(() => {
        frameId = null
        measure()
      })
    }
    const stop = () => {
      viewport.removeEventListener('resize', scheduleMeasure)
      viewport.removeEventListener('scroll', scheduleMeasure)
      clear()
    }
    const focus = () => {
      if (!isEditableElement(document.activeElement)) {
        stop()
        return
      }
      viewport.addEventListener('resize', scheduleMeasure)
      viewport.addEventListener('scroll', scheduleMeasure)
      measure()
    }
    const handleFocusOut = (event: FocusEvent) => {
      // 在两个输入框之间切换焦点时不闪烁隐藏/显示底栏与播放器
      if (isEditableElement(event.relatedTarget as Element | null)) return
      stop()
    }
    focus()
    document.addEventListener('focusin', focus)
    document.addEventListener('focusout', handleFocusOut)
    window.addEventListener('orientationchange', stop)
    return () => {
      document.removeEventListener('focusin', focus)
      document.removeEventListener('focusout', handleFocusOut)
      window.removeEventListener('orientationchange', stop)
      stop()
    }
  }, [enabled])
  return enabled && open
}
