import { useCallback } from 'react'
import { createPath, useLocation, useNavigate, type Path } from 'react-router-dom'
import { useToast } from '../components/Toast'
import { useNavigationMode } from './useNavigationMode'

export const loginPathFor = (location: Path) =>
  `/login?redirect=${encodeURIComponent(createPath(location))}`

/** 只在访客主动操作时进入手机登录页，登录后由本人重新发起写入。 */
export function useLoginRequired() {
  const location = useLocation()
  const navigate = useNavigate()
  const mobile = useNavigationMode() === 'mobile'
  const { show } = useToast()
  return useCallback(
    (message: string) => {
      if (mobile) navigate(loginPathFor(location))
      else show(message, { variant: 'error' })
    },
    [location, mobile, navigate, show]
  )
}
