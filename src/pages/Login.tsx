import { useEffect } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { AuthForm } from '../components/AuthForm'
import { SmartBackLink } from '../components/SmartBackLink'
import { useAuth } from '../context/AuthContext'
import { usePublicFeatures } from '../hooks/usePublicFeatures'

function getSafeRedirectTarget(redirect: string | null): string {
  if (!redirect || !redirect.startsWith('/') || redirect.startsWith('//')) {
    return '/'
  }

  return redirect
}

const Login = () => {
  const { user, loading, ensureInitialized } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const redirectTarget = getSafeRedirectTarget(searchParams.get('redirect'))
  const { features, loading: featuresLoading } = usePublicFeatures()

  useEffect(() => {
    void ensureInitialized()
  }, [ensureInitialized])

  if (!loading && user) {
    return <Navigate to={redirectTarget} replace />
  }

  return (
    <div className="mobile-page-shell flex min-h-[calc(100vh-60px)] items-center justify-center px-6 py-12">
      <div className="theme-panel relative z-10 w-full max-w-md rounded p-6 sm:p-8">
        <SmartBackLink fallbackTo="/" fallbackLabel="返回首页" className="mobile-page-back-link" />
        <AuthForm
          initialMode={
            searchParams.get('mode') === 'register' &&
            !featuresLoading &&
            features.registrationEnabled
              ? 'register'
              : 'login'
          }
          autoFocus
          allowRegister={!featuresLoading && features.registrationEnabled}
          onAuthSuccess={() => {
            navigate(redirectTarget, { replace: true })
          }}
        />
      </div>
    </div>
  )
}

export default Login
