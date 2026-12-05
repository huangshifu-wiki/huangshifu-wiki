import { AppError, getErrorMessage } from '../lib/errorHandler'
import { useCallback, useRef, useState } from 'react'
import type { ClientValidationError } from '../lib/clientValidation'

export function findFormControl(owner: HTMLFormElement | null, field: string) {
  const control = owner?.elements.namedItem(field)
  if (control instanceof HTMLElement) return control
  if (control && 'length' in control) {
    for (const item of Array.from(control)) {
      if (item instanceof HTMLElement && !item.hasAttribute('disabled')) return item
    }
  }
  const group = Array.from(owner?.querySelectorAll<HTMLElement>('[data-field]') ?? []).find(
    (node) => node.dataset.field === field
  )
  return (
    group?.querySelector<HTMLElement>(
      'input:not([type=hidden]):not([type=file]):not([disabled]),textarea:not([disabled]),select:not([disabled])'
    ) ??
    group?.querySelector<HTMLElement>('button:not([disabled])') ??
    group
  )
}

/** 控件的 name 与校验键一致；错误由 Field 关联，网络错误保留在操作区。 */
export function useFormFeedback() {
  const formRef = useRef<HTMLFormElement>(null)
  const [issue, setIssue] = useState<ClientValidationError | null>(null)
  const [message, setMessage] = useState('')
  const clear = useCallback(() => {
    setIssue(null)
    setMessage('')
  }, [])
  const reportIssue = useCallback((error: ClientValidationError, control?: HTMLElement) => {
    setMessage('')
    setIssue(error)
    control?.focus()
  }, [])
  const report = useCallback(
    (error: ClientValidationError, form?: HTMLFormElement | null) =>
      reportIssue(error, findFormControl(form ?? formRef.current, error.field)),
    [reportIssue]
  )
  const failure = useCallback(
    (error: unknown, fallback: string) => {
      if (error instanceof AppError && error.fields) {
        for (const [path, errorMessage] of Object.entries(error.fields)) {
          const field = path.split('.')[0]
          const control = findFormControl(formRef.current, field)
          if (control) {
            reportIssue({ field, message: errorMessage }, control)
            return
          }
        }
      }
      setMessage(getErrorMessage(error, fallback))
    },
    [reportIssue]
  )
  const fieldError = useCallback(
    (name: string) => (issue?.field === name ? issue.message : undefined),
    [issue]
  )
  const correct = useCallback(
    (name: string) => setIssue((current) => (current?.field === name ? null : current)),
    []
  )
  const change = useCallback((event: React.FormEvent<HTMLElement>) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    setIssue((current) => {
      if (!current) return current
      if (
        target.getAttribute('name') === current.field ||
        target.closest('[data-field]')?.getAttribute('data-field') === current.field
      ) {
        return null
      }
      return current
    })
  }, [])
  return { failure, formRef, correct, clear, report, change, fieldError, message, setMessage }
}
