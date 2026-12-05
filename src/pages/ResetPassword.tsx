import { useFormFeedback } from '@/src/hooks/useFormFeedback'
import { FormEvent, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AlertCircle, KeyRound } from '@/src/components/icons'
import { confirmPasswordReset } from '../lib/auth'
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../lib/passwordRules'
import { validatePassword, validateRequiredText } from '../lib/clientValidation'
import { CharacterCount } from '../components/CharacterCount'
import { useToast } from '../components/Toast'
import { Button, Field, Input, LinkButton } from '@/src/components/ui'

const ResetPassword = () => {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const feedback = useFormFeedback()
  const { show } = useToast()
  const token = searchParams.get('token')?.trim() || ''
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (loading) return
    feedback.clear()
    const tokenError = validateRequiredText(token, 'token', '重置 token')
    const passwordError = validatePassword(newPassword, 'password', '密码')
    if (tokenError || passwordError) {
      feedback.report((tokenError || passwordError)!, event.currentTarget)
      return
    }

    if (newPassword !== confirmPassword) {
      feedback.report(
        { field: 'confirmPassword', message: '两次输入的密码不一致' },
        event.currentTarget
      )
      return
    }

    try {
      setLoading(true)
      await confirmPasswordReset(token, newPassword)
      show('密码已重置，请使用新密码登录', { duration: 4000 })
      navigate('/login', { replace: true })
    } catch (error) {
      feedback.failure(error, '密码重置失败，请稍后重试')
    } finally {
      setLoading(false)
    }
  }

  if (!token) {
    return (
      <div className="mobile-page-shell flex min-h-[calc(100vh-60px)] items-center justify-center px-6 py-12">
        <section className="theme-panel relative z-10 w-full max-w-md rounded-sm p-6 text-center">
          <div className="mb-4 flex justify-center">
            <AlertCircle size={32} className="text-[var(--color-error)]" />
          </div>
          <h1 className="font-[var(--book-title-font)] text-3xl font-normal tracking-[0.1em] text-text-primary">
            重置密码
          </h1>
          <p className="mt-3 text-sm leading-6 text-text-secondary">重置链接无效</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <LinkButton to="/forgot-password" size="md">
              重新发送邮件
            </LinkButton>
            <LinkButton to="/login" variant="secondary" size="md">
              返回登录
            </LinkButton>
          </div>
        </section>
      </div>
    )
  }

  return (
    <div className="mobile-page-shell flex min-h-[calc(100vh-60px)] items-center justify-center px-6 py-12">
      <section className="theme-panel relative z-10 w-full max-w-md rounded-sm p-6">
        <div className="mb-5 flex items-center gap-2">
          <KeyRound size={20} className="text-brand-gold" />
          <h1 className="font-[var(--book-title-font)] text-3xl font-normal tracking-[0.1em] text-text-primary">
            重置密码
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
            controlId="reset-password-new"
            label="新密码"
            error={feedback.fieldError('password')}
            required
          >
            <Input
              name="password"
              type="password"

              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              placeholder={`新密码（至少 ${PASSWORD_MIN_LENGTH} 位）`}
              className="theme-input"
            />
            <div className="mt-1 flex justify-end">
              <CharacterCount current={newPassword.length} max={PASSWORD_MAX_LENGTH} />
            </div>
          </Field>

          <Field
            controlId="reset-password-confirm"
            label="确认新密码"
            error={feedback.fieldError('confirmPassword')}
            required
          >
            <Input
              name="confirmPassword"
              type="password"

              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              placeholder="确认新密码"
              className="theme-input"
            />
          </Field>

          <Button type="submit" loading={loading} loadingText="提交中..." fullWidth>
            重置密码
          </Button>
          {feedback.message && (
            <p role="alert" className="theme-text-error">
              {feedback.message}
            </p>
          )}
        </form>

        <div className="mt-4">
          <Link to="/login" className="text-sm font-medium text-brand-gold hover:underline">
            返回登录
          </Link>
        </div>
      </section>
    </div>
  )
}

export default ResetPassword
