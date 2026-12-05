import { useFormFeedback } from '@/src/hooks/useFormFeedback'
import { useEffect, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { CharacterCount } from '../components/CharacterCount'
import { PageSkeleton } from '../components/PageSkeleton'
import { useToast } from '../components/Toast'
import { Button, Field, Input } from '@/src/components/ui'
import { useAuth } from '../context/AuthContext'
import { PROFILE_DISPLAY_NAME_MAX_LENGTH } from '../lib/contentLimits'
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../lib/passwordRules'
import { clearSetupStatusCache, getSetupStatus, initializeSetup } from '../lib/setup'
import {
  validateEmail,
  validateMaxLength,
  validatePassword,
  validateRequiredText,
} from '../lib/clientValidation'

const Setup = () => {
  const navigate = useNavigate()
  const { refreshAuth } = useAuth()
  const feedback = useFormFeedback()
  const { show } = useToast()
  const [statusLoading, setStatusLoading] = useState(true)
  const [requiresSetup, setRequiresSetup] = useState<boolean | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [email, setEmail] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')

  useEffect(() => {
    let cancelled = false

    getSetupStatus()
      .then((status) => {
        if (cancelled) return
        setRequiresSetup(status.requiresSetup)
      })
      .catch((error) => {
        console.error('Failed to load setup status:', error)
        if (cancelled) return
        show(error instanceof Error ? error.message : '初始化状态加载失败', { variant: 'error' })
      })
      .finally(() => {
        if (!cancelled) {
          setStatusLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [show])

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitting) return
    feedback.clear()
    const validationError =
      validateEmail(email, 'email', '邮箱') ||
      validateRequiredText(displayName, 'displayName', '显示名称') ||
      validateMaxLength(displayName, 'displayName', '显示名称', PROFILE_DISPLAY_NAME_MAX_LENGTH) ||
      validatePassword(password, 'password', '密码')
    if (validationError) {
      feedback.report(validationError, event.currentTarget)
      return
    }

    try {
      setSubmitting(true)
      await initializeSetup({
        email: email.trim(),
        displayName: displayName.trim(),
        password,
      })
      clearSetupStatusCache()
      window.dispatchEvent(new Event('hsf:setup-complete'))
      await refreshAuth()
      navigate('/admin', { replace: true })
    } catch (error) {
      console.error('Setup failed:', error)
      feedback.failure(error, '初始化失败，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  if (statusLoading) {
    return <PageSkeleton />
  }

  if (requiresSetup === false) {
    return <Navigate to="/login" replace />
  }

  return (
    <div className="mobile-page-shell flex min-h-screen items-center justify-center px-6 py-12">
      <div className="theme-panel relative z-10 w-full max-w-md rounded-sm p-6 sm:p-8">
        <div className="mb-6">
          <h1 className="font-[var(--book-title-font)] text-3xl font-normal tracking-[0.1em] text-text-primary">
            初始化超级管理员
          </h1>
        </div>

        <form
          ref={feedback.formRef}
          noValidate
          onChange={feedback.change}
          onSubmit={handleSubmit}
          className="space-y-3"
        >
          <Field
            controlId="setup-email"
            label="管理员邮箱"
            error={feedback.fieldError('email')}
            required
          >
            <Input
              name="email"
              type="email"

              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="管理员邮箱"
              autoFocus
              className="theme-input"
            />
          </Field>

          <Field
            controlId="setup-display-name"
            label="显示名称"
            error={feedback.fieldError('displayName')}
            required
          >
            <Input
              name="displayName"
              type="text"

              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder="显示名称"
              maxLength={PROFILE_DISPLAY_NAME_MAX_LENGTH}
              className="theme-input"
            />
            <div className="mt-1 flex justify-end">
              <CharacterCount current={displayName.length} max={PROFILE_DISPLAY_NAME_MAX_LENGTH} />
            </div>
          </Field>

          <Field
            controlId="setup-password"
            label="登录密码"
            error={feedback.fieldError('password')}
            required
          >
            <Input
              name="password"
              type="password"

              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={`登录密码（至少 ${PASSWORD_MIN_LENGTH} 位）`}
              className="theme-input"
            />
            <div className="mt-1 flex justify-end">
              <CharacterCount current={password.length} max={PASSWORD_MAX_LENGTH} />
            </div>
          </Field>

          <Button type="submit" loading={submitting} fullWidth>
            {submitting ? '初始化中' : '创建超级管理员'}
          </Button>
          {feedback.message && (
            <p role="alert" className="theme-text-error">
              {feedback.message}
            </p>
          )}
        </form>
      </div>
    </div>
  )
}

export default Setup
