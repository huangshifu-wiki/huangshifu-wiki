import { useMobileLayer } from '@/src/hooks/useMobileLayer'
import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import MDEditor from '@uiw/react-md-editor/nohighlight'
import type { ICommand } from '@uiw/react-md-editor/nohighlight'
import '@uiw/react-md-editor/markdown-editor.css'
import { clsx } from 'clsx'
import { FullscreenSurface, useFieldProps } from '@/src/components/ui'
import { handleMarkdownTextPasteCapture } from '../lib/markdownEditorPaste'
import { useUserPreferences } from '../context/UserPreferencesContext'
import MarkdownRenderer from './MarkdownRenderer'

interface MarkdownEditorProps {
  value: string
  onChange: (value: string) => void
  height?: string
  placeholder?: string
  ariaLabel?: string
  enableWikiLinks?: boolean
  maxLength?: number
  variant?: 'default' | 'book'
  id?: string
  name?: string
}

const FULLSCREEN_BUTTON_LABEL = '全屏编辑'
const FULLSCREEN_BUTTON_HINT = '全屏编辑（Ctrl+0）'

const MarkdownEditor: React.FC<MarkdownEditorProps> = ({
  value,
  onChange,
  height = '400px',
  placeholder = '输入内容...',
  ariaLabel,
  enableWikiLinks = false,
  maxLength,
  variant = 'default',
  id,
  name,
}) => {
  const field = useFieldProps(id)
  const { resolvedTheme } = useUserPreferences()
  const { open: fullscreen, setOpen: setFullscreen } = useMobileLayer('markdown')
  // 两个表面搬运同一编辑器，不重建 textarea、撤销栈或预览滚动区。
  const [host] = useState(() => document.createElement('div'))
  const inlineSlot = useRef<HTMLDivElement>(null)
  const origin = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (!fullscreen) inlineSlot.current?.appendChild(host)
  }, [fullscreen, host])
  const attachFullscreen = useCallback(
    (slot: HTMLDivElement | null) => {
      if (slot) slot.appendChild(host)
    },
    [host]
  )
  const toggle = useRef<() => void>(null)
  toggle.current = () => {
    if (!fullscreen) {
      const focused = document.activeElement
      origin.current =
        focused instanceof HTMLElement && host.contains(focused)
          ? focused
          : host.querySelector('button[data-name="fullscreen"]')
    }
    setFullscreen(!fullscreen)
  }

  // 库首次挂载时缓存快捷键命令，通过 ref 读取当前表面。
  const filterCommand = (command: ICommand, isExtra: boolean): ICommand =>
    isExtra && command.keyCommand === 'fullscreen'
      ? {
          ...command,
          buttonProps: { 'aria-label': FULLSCREEN_BUTTON_LABEL, title: FULLSCREEN_BUTTON_HINT },
          execute: () => toggle.current?.(),
        }
      : command

  // 仅预览模式下库不挂载输入区，命令的 execute 不会被调用；这里在捕获阶段接管，
  // 同时阻止库自己翻转内部 fullscreen 状态导致两边不一致
  const handleShellClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    const button = (event.target as HTMLElement).closest?.('button[data-name="fullscreen"]')
    if (!button) return
    event.stopPropagation()
    toggle.current?.()
  }

  const components = useMemo(
    () => ({
      preview: () => (
        <div className="prose max-w-none font-body leading-relaxed text-text-primary">
          <MarkdownRenderer content={value} enableWikiLinks={enableWikiLinks} />
        </div>
      ),
    }),
    [value, enableWikiLinks]
  )

  const shellProps = {
    onPasteCapture: handleMarkdownTextPasteCapture,
    onClickCapture: handleShellClickCapture,
    'data-color-mode': resolvedTheme === 'dark' ? 'dark' : 'light',
  }

  const editor = (
    <MDEditor
      value={value}
      onChange={(val) => onChange(val || '')}
      height={parseInt(height)}
      // 铺满视口由库的 .w-md-editor-fullscreen 负责，浮层只提供一个不受祖先裁切和层叠限制的挂载点
      fullscreen={fullscreen}
      // 库的 body 滚动锁在重新挂载时会把 hidden 当成原始值永久缓存，滚动锁交给浮层负责
      overflow={false}
      commandsFilter={filterCommand}
      components={components}
      textareaProps={{ ...field, name, placeholder, 'aria-label': ariaLabel, maxLength }}
      visibleDragbar={false}
    />
  )

  return (
    <>
      <div
        ref={inlineSlot}
        className={clsx(
          'overflow-hidden rounded border',
          variant === 'book'
            ? 'border-[var(--book-ink-line)] bg-[var(--book-panel-bg)] shadow-[inset_0_1px_0_rgba(138,109,47,0.05)]'
            : 'border-border bg-surface'
        )}
        style={fullscreen ? { height } : undefined}
      />
      {createPortal(<div {...shellProps}>{editor}</div>, host)}
      <FullscreenSurface
        open={fullscreen}
        onOpenChange={setFullscreen}
        onOpenAutoFocus={(event) => {
          const input = host.querySelector('textarea') ?? host.querySelector('button')
          if (!input) return
          event.preventDefault()
          input.focus({ preventScroll: true })
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (origin.current?.isConnected) {
            origin.current.focus({ preventScroll: true })
          }
        }}
        label={ariaLabel || 'Markdown 编辑器'}
      >
        <div className="markdown-fullscreen-slot" ref={attachFullscreen} />
      </FullscreenSurface>
    </>
  )
}

export default MarkdownEditor
