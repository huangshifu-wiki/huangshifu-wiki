import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useRouteActive } from '../lib/routeActivity'

const MAX_REFRESH_KEYS = 20
const refreshKeys = new Set<string>()
export const markEditorOrigin = (key: string) => {
  refreshKeys.delete(key)
  refreshKeys.add(key)
  if (refreshKeys.size > MAX_REFRESH_KEYS) {
    const oldest = refreshKeys.values().next().value
    if (oldest !== undefined) refreshKeys.delete(oldest)
  }
}
export function useEditorOrigin(refresh: () => void) {
  const location = useLocation()
  const navigate = useNavigate()
  const active = useRouteActive()
  const callback = useRef(refresh)
  callback.current = refresh
  // 桌面弹层返回背景页时 active 与 location.key 均不变，需在重渲染后消费刷新标记
  useEffect(() => {
    if (active && refreshKeys.delete(location.key)) callback.current()
  })
  return (path: string) => navigate(path, { state: { editorBackground: location } })
}
