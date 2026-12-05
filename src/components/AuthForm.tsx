import { useFormFeedback } from '@/src/hooks/useFormFeedback'
import { useEffect, useRef, useState } from 'react'
import { login, loginWithWeChat, register, requestPasswordReset } from '../lib/auth'
import { useTurnstileChallenge } from '../hooks/useTurnstileChallenge'
import { PROFILE_DISPLAY_NAME_MAX_LENGTH } from '../lib/contentLimits'
import { useI18n } from '../lib/i18n'
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../lib/passwordRules'
import {
  validateEmail,
  validateMaxLength,
  validatePassword,
  validateRequiredText,
  validateUrl,
} from '../lib/clientValidation'
import { CharacterCount } from './CharacterCount'
import { TurnstileWidget } from './TurnstileWidget'
import { useToast } from './Toast'
import { Button, Field, Input } from '@/src/components/ui'
import type { AuthMode } from './Navbar/types'

interface AuthFormProps {
  initialMode?: AuthMode
  autoFocus?: boolean
  onAuthSuccess: () => void
  allowRegister?: boolean
}

export const AuthForm = ({
  initialMode = 'login',
  autoFocus = false,
  onAuthSuccess,
  allowRegister = true,
}: AuthFormProps) => {
  const [authMode, setAuthMode] = useState<AuthMode>(
    initialMode === 'register' && !allowRegister ? 'login' : initialMode
  )
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [wechatCode, setWechatCode] = useState('')
  const [wechatPhotoURL, setWechatPhotoURL] = useState('')
  const [authLoading, setAuthLoading] = useState(false)
  const feedback = useFormFeedback()
  const { show } = useToast()
  const { t } = useI18n()
  const turnstile = useTurnstileChallenge()
  const isRegisterMode = authMode === 'register' && allowRegister
  const isForgotPasswordMode = authMode === 'forgot-password'
  const requiresTurnstile = turnstile.enabled && (isRegisterMode || isForgotPasswordMode)

  const previousInitialModeRef = useRef(initialMode)

  useEffect(() => {
    const initialModeChanged = previousInitialModeRef.current !== initialMode
    previousInitialModeRef.current = initialMode
    setAuthMode((current) => {
      if (initialModeChanged) {
        return initialMode === 'register' && !allowRegister ? 'login' : initialMode
      }
      if (current === 'register' && !allowRegister) return 'login'
      return current
    })
  }, [allowRegister, initialMode])

  // 切换模式后旧 token 已被消费，清空并重置挂件
  useEffect(() => {
    feedback.clear()
    turnstile.reset()
  }, [authMode, feedback.clear, turnstile.reset])

  const handleAuthSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (authLoading) return
    feedback.clear()

    const validationError =
      authMode === 'wechat'
        ? validateRequiredText(wechatCode, 'wechatCode', '微信登录码') ||
          validateMaxLength(wechatCode, 'wechatCode', '微信登录码', 256) ||
          validateUrl(wechatPhotoURL, 'wechatPhotoURL', '头像地址')
        : validateEmail(email, 'email', '邮箱') ||
          (isRegisterMode
            ? validatePassword(password, 'password', '密码') ||
              validateMaxLength(
                displayName,
                'displayName',
                '显示名称',
                PROFILE_DISPLAY_NAME_MAX_LENGTH
              )
            : isForgotPasswordMode
              ? null
              : validateRequiredText(password, 'password', '密码'))
    if (validationError) {
      feedback.report(validationError, e.currentTarget)
      return
    }
    if (requiresTurnstile && turnstile.blocked) {
      feedback.setMessage('请先完成人机验证')
      return
    }
    const normalizedEmail = email.trim()
    const normalizedDisplayName = displayName.trim()

    try {
      setAuthLoading(true)
      if (authMode === 'login') {
        await login(normalizedEmail, password)
        onAuthSuccess()
      } else if (isRegisterMode) {
        const result = await register(
          normalizedEmail,
          password,
          normalizedDisplayName,
          turnstile.token ?? undefined
        )
        setPassword('')
        turnstile.reset()
        show(
          result.verificationEmailSent
            ? '注册成功，验证邮件已发送，可登录后在设置中查看状态'
            : '注册成功，请使用邮箱和密码登录',
          { duration: 4000 }
        )
      } else if (authMode === 'forgot-password') {
        const result = await requestPasswordReset(normalizedEmail, turnstile.token ?? undefined)
        setAuthMode('login')
        show(result.message || '如果该邮箱存在，我们会发送一封密码重置邮件', { duration: 5000 })
      } else {
        await loginWithWeChat(wechatCode.trim(), {
          displayName: normalizedDisplayName || undefined,
          photoURL: wechatPhotoURL.trim() || undefined,
        })
        onAuthSuccess()
      }
    } catch (error) {
      console.error('Auth failed:', error)
      turnstile.reset()
      feedback.failure(error, t('auth.loginFailed'))
    } finally {
      setAuthLoading(false)
    }
  }

  return (
    <>
      <div className="mb-5">
        <h1 className="font-[var(--book-title-font)] text-3xl font-normal tracking-[0.1em] text-text-primary">
          {authMode === 'wechat'
            ? t('auth.wechatLogin')
            : authMode === 'forgot-password'
              ? t('auth.passwordReset')
              : authMode === 'login'
                ? t('auth.accountLogin')
                : t('auth.accountRegister')}
        </h1>
      </div>

      <form
        ref={feedback.formRef}
        noValidate
        onChange={feedback.change}
        onSubmit={handleAuthSubmit}
        className="space-y-3.5"
      >
        {(isRegisterMode || authMode === 'wechat') && (
          <Field
            controlId="auth-display-name"
            label={t('auth.labelDisplayName')}
            error={feedback.fieldError('displayName')}
          >
            <Input
              name="displayName"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={
                authMode === 'wechat'
                  ? t('auth.placeholderWechatDisplayName')
                  : t('auth.placeholderDisplayName')
              }
              autoFocus={autoFocus}
              maxLength={isRegisterMode ? PROFILE_DISPLAY_NAME_MAX_LENGTH : undefined}
              className="theme-input"
            />
            {isRegisterMode && (
              <div className="mt-1 flex justify-end">
                <CharacterCount
                  current={displayName.length}
                  max={PROFILE_DISPLAY_NAME_MAX_LENGTH}
                />
              </div>
            )}
          </Field>
        )}
        {authMode === 'wechat' ? (
          <>
            <Field
              controlId="auth-wechat-code"
              label={t('auth.labelWechatCode')}
              error={feedback.fieldError('wechatCode')}
              required
            >
              <Input
                name="wechatCode"
                type="text"

                value={wechatCode}
                onChange={(e) => setWechatCode(e.target.value)}
                placeholder={t('auth.placeholderWechatCode')}
                autoFocus={autoFocus}
                className="theme-input"
              />
            </Field>
            <Field
              controlId="auth-wechat-photo"
              label={t('auth.labelPhotoURL')}
              error={feedback.fieldError('wechatPhotoURL')}
            >
              <Input
                name="wechatPhotoURL"
                type="url"
                value={wechatPhotoURL}
                onChange={(e) => setWechatPhotoURL(e.target.value)}
                placeholder={t('auth.placeholderPhotoURL')}
                className="theme-input"
              />
            </Field>
            <p className="text-xs leading-relaxed text-text-muted">{t('auth.mockCodeHint')}</p>
          </>
        ) : (
          <>
            <Field
              controlId="auth-email"
              label={t('auth.labelEmail')}
              error={feedback.fieldError('email')}
              required
            >
              <Input
                name="email"
                type="email"

                autoComplete={authMode === 'login' ? 'username' : 'email'}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t('auth.placeholderEmail')}
                autoFocus={autoFocus}
                className="theme-input"
              />
            </Field>
            {!isForgotPasswordMode && (
              <Field
                controlId="auth-password"
                label={t('auth.labelPassword')}
                error={feedback.fieldError('password')}
                required
              >
                <Input
                  name="password"
                  type="password"

                  minLength={isRegisterMode ? PASSWORD_MIN_LENGTH : undefined}
                  maxLength={isRegisterMode ? PASSWORD_MAX_LENGTH : undefined}
                  autoComplete={isRegisterMode ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    isRegisterMode
                      ? t('auth.placeholderRegisterPassword')
                      : t('auth.placeholderPassword')
                  }
                  className="theme-input"
                />
                {isRegisterMode && (
                  <div className="mt-1 flex justify-end">
                    <CharacterCount current={password.length} max={PASSWORD_MAX_LENGTH} />
                  </div>
                )}
              </Field>
            )}
          </>
        )}

        {requiresTurnstile && (
          <TurnstileWidget
            siteKey={turnstile.siteKey}
            onToken={turnstile.setToken}
            onLoadError={turnstile.markLoadFailed}
            resetSignal={turnstile.resetSignal}
          />
        )}

        <Button type="submit" loading={authLoading} fullWidth>
          {authLoading
            ? authMode === 'login'
              ? t('auth.loggingIn')
              : authMode === 'register'
                ? t('auth.registering')
                : authMode === 'forgot-password'
                  ? t('auth.sendingResetEmail')
                  : t('auth.loggingIn')
            : authMode === 'login'
              ? t('auth.login')
              : authMode === 'register'
                ? t('auth.register')
                : authMode === 'forgot-password'
                  ? t('auth.sendResetEmail')
                  : t('auth.wechatLogin')}
        </Button>
        {feedback.message && (
          <p role="alert" className="theme-text-error">
            {feedback.message}
          </p>
        )}
      </form>

      {isForgotPasswordMode ? (
        <div className="mt-4 flex items-center justify-start text-sm pb-safe">
          <Button
            variant="ghost"
            size="sm"
            type="button"
            onClick={() => setAuthMode('login')}
            className="h-auto min-h-0 p-0 text-brand-gold hover:bg-transparent hover:underline"
          >
            {t('auth.backToLogin')}
          </Button>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm pb-safe">
          {(allowRegister || authMode !== 'login') && (
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}
              className="h-auto min-h-0 p-0 text-brand-gold hover:bg-transparent hover:underline"
            >
              {authMode === 'login' ? t('auth.noAccountGoRegister') : t('auth.hasAccountGoLogin')}
            </Button>
          )}
          {authMode === 'login' && (
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={() => setAuthMode('forgot-password')}
              className="h-auto min-h-0 p-0 text-brand-gold hover:bg-transparent hover:underline"
            >
              {t('auth.forgotPassword')}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            type="button"
            onClick={() => setAuthMode(authMode === 'wechat' ? 'login' : 'wechat')}
            className="h-auto min-h-0 p-0 text-brand-gold hover:bg-transparent hover:underline"
          >
            {authMode === 'wechat' ? t('auth.switchToAccount') : t('auth.switchToWechat')}
          </Button>
        </div>
      )}
    </>
  )
}
