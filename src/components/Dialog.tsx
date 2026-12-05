import { useMobileLayer } from '@/src/hooks/useMobileLayer'
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { ConfirmModal } from './Modal'
import { Field, Input, Textarea } from '@/src/components/ui'

type DialogVariant = 'danger' | 'warning' | 'info'

type ConfirmOptions = {
  title: string
  message: string
  confirmText?: string
  cancelText?: string | null
  variant?: DialogVariant
}

type PromptOptions = ConfirmOptions & {
  validate?: (value: string) => string | undefined
  defaultValue?: string
  placeholder?: string
  inputType?: 'text' | 'password'
  multiline?: boolean
  maxLength?: number
  onConfirm?: (value: string) => Promise<boolean>
}

type DialogContextValue = {
  confirm: (options: ConfirmOptions) => Promise<boolean>
  prompt: (options: PromptOptions) => Promise<string | null>
}

type ConfirmState = ConfirmOptions & {
  open: boolean
}

type PromptState = PromptOptions & {
  open: boolean
  error?: string
  value: string
  loading: boolean
}

const DialogContext = createContext<DialogContextValue | undefined>(undefined)

export const DialogProvider = ({ children }: { children: React.ReactNode }) => {
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null)
  const [promptState, setPromptState] = useState<PromptState | null>(null)
  const confirmResolveRef = useRef<((value: boolean) => void) | null>(null)
  const promptResolveRef = useRef<((value: string | null) => void) | null>(null)

  const closeConfirm = useCallback((result: boolean) => {
    confirmResolveRef.current?.(result)
    confirmResolveRef.current = null
    setConfirmState(null)
  }, [])

  const closePrompt = useCallback((result: string | null) => {
    promptResolveRef.current?.(result)
    promptResolveRef.current = null
    setPromptState(null)
  }, [])

  const [requestNumber, nextRequest] = useState(0)
  const sheet = useMobileLayer('sheet', `confirmation-${requestNumber}`)
  const sheetRef = useRef(sheet)
  sheetRef.current = sheet
  const pendingResult = useRef<(() => void) | null>(null)
  const previousOpen = useRef(false)
  useLayoutEffect(() => {
    if (!sheet.open && previousOpen.current) {
      const finish = pendingResult.current
      pendingResult.current = null
      if (finish || !promptState?.loading) nextRequest((n) => n + 1)
      if (finish) finish()
      else if (promptState?.loading) sheet.setOpen(true)
      else {
        closeConfirm(false)
        closePrompt(null)
      }
    }
    previousOpen.current = sheet.open
  }, [sheet.open, closeConfirm, closePrompt, promptState?.loading])
  const finish = (action: () => void) => {
    if (!sheetRef.current.open) {
      action()
      return
    }
    if (pendingResult.current) return
    pendingResult.current = action
    sheetRef.current.setOpen(false)
  }
  const confirm = useCallback((options: ConfirmOptions) => {
    pendingResult.current = null
    confirmResolveRef.current?.(false)
    promptResolveRef.current?.(null)
    promptResolveRef.current = null
    setPromptState(null)
    setConfirmState({ ...options, open: true })
    sheetRef.current.setOpen(true)
    return new Promise<boolean>((resolve) => {
      confirmResolveRef.current = resolve
    })
  }, [])

  const prompt = useCallback((options: PromptOptions) => {
    pendingResult.current = null
    promptResolveRef.current?.(null)
    confirmResolveRef.current?.(false)
    confirmResolveRef.current = null
    setConfirmState(null)
    setPromptState({ ...options, open: true, value: options.defaultValue ?? '', loading: false })
    sheetRef.current.setOpen(true)
    return new Promise<string | null>((resolve) => {
      promptResolveRef.current = resolve
    })
  }, [])

  const value = useMemo(() => ({ confirm, prompt }), [confirm, prompt])

  useEffect(() => {
    return () => {
      confirmResolveRef.current?.(false)
      promptResolveRef.current?.(null)
    }
  }, [])

  const setPromptLoading = (loading: boolean) =>
    setPromptState((prev) => (prev ? { ...prev, loading } : prev))

  const handlePromptValueChange = (
    event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    setPromptState((prev) =>
      prev ? { ...prev, value: event.target.value, error: undefined } : prev
    )
  }

  const promptField = promptState?.multiline ? (
    <Textarea
      value={promptState.value}
      onChange={handlePromptValueChange}
      placeholder={promptState.placeholder}
      maxLength={promptState.maxLength}
      disabled={promptState.loading}
      className="min-h-24"
    />
  ) : promptState ? (
    <Input
      type={promptState.inputType ?? 'text'}
      value={promptState.value}
      onChange={handlePromptValueChange}
      placeholder={promptState.placeholder}
      maxLength={promptState.maxLength}
      disabled={promptState.loading}
      autoComplete={promptState.inputType === 'password' ? 'current-password' : undefined}
    />
  ) : null

  return (
    <DialogContext.Provider value={value}>
      {children}
      <ConfirmModal
        open={Boolean(confirmState?.open)}
        onClose={() => finish(() => closeConfirm(false))}
        onConfirm={() => finish(() => closeConfirm(true))}
        title={confirmState?.title ?? ''}
        message={confirmState?.message ?? ''}
        confirmText={confirmState?.confirmText}
        cancelText={confirmState?.cancelText}
        variant={confirmState?.variant}
      />
      {promptState && (
        <ConfirmModal
          open={promptState.open}
          onClose={() => finish(() => closePrompt(null))}
          onConfirm={async () => {
            const error = promptState.validate?.(promptState.value)
            if (error) {
              setPromptState((prev) => (prev ? { ...prev, error } : prev))
              return
            }
            if (promptState.onConfirm) {
              setPromptLoading(true)
              try {
                const shouldClose = await promptState.onConfirm(promptState.value)
                if (shouldClose) {
                  finish(() => closePrompt(promptState.value))
                } else {
                  setPromptLoading(false)
                }
              } catch {
                setPromptLoading(false)
              }
            } else {
              finish(() => closePrompt(promptState.value))
            }
          }}
          title={promptState.title}
          message={promptState.message}
          confirmText={promptState.confirmText ?? '确认'}
          cancelText={promptState.cancelText}
          variant={promptState.variant}
          loading={promptState.loading}
          initialFocus="firstField"
        >
          <Field label={promptState.placeholder || promptState.message} error={promptState.error}>
            {promptField}
          </Field>
        </ConfirmModal>
      )}
    </DialogContext.Provider>
  )
}

export const useDialog = () => {
  const context = useContext(DialogContext)
  if (!context) {
    throw new Error('useDialog must be used within DialogProvider')
  }
  return context
}
