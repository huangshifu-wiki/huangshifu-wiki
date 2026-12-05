import { useContext, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  UNSAFE_LocationContext,
  UNSAFE_NavigationContext,
  useLocation,
  useNavigate,
} from 'react-router-dom'
import { useNavigationMode } from './useNavigationMode'

export type MobileLayerKind = 'sheet' | 'tags' | 'map' | 'match' | 'markdown' | 'avatar'
type Layer = { ownerKey: string; kind: MobileLayerKind; triggerId: string }
// 刷新后的同名 React 树不能接管前一文档中的临时历史条目。
const documentId = Math.random().toString(36).slice(2)
const owners = new Set<string>()
export const isLiveMobileLayer = (layer?: Layer) => Boolean(layer && owners.has(layer.triggerId))

/** 层只记录发起控件和来源条目，表单、文件仍归已挂载的父组件。 */
export function useDiscardStaleLayer() {
  const location = useLocation()
  const navigate = useNavigate()
  const previousKey = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    const layer = location.state?.mobileLayer as Layer | undefined
    const from = previousKey.current
    previousKey.current = location.key
    if (!layer || isLiveMobileLayer(layer)) return
    // 前进到已消费的子层时回到原条目；刷新没有活跃父实例，只清除标记。
    if (from === layer.ownerKey) {
      navigate(-1)
      return
    }
    const { mobileLayer: discarded, ...state } = location.state
    navigate(
      { pathname: location.pathname, search: location.search, hash: location.hash },
      { replace: true, state }
    )
  }, [location, navigate])
}

export function useMobileLayer(kind: MobileLayerKind, scope = '') {
  const router = useContext(UNSAFE_NavigationContext)
  const snapshot = useContext(UNSAFE_LocationContext)
  const location = snapshot?.location
  const mobile = useNavigationMode() === 'mobile'
  const id = useId()
  const triggerId = `${documentId}:${kind}-${scope}-${id}`
  const [localOpen, setLocalOpen] = useState(false)
  const trigger = useRef<HTMLElement | null>(null)
  const state = location?.state
  const layer = state?.mobileLayer as Layer | undefined
  const owned = layer?.triggerId === triggerId
  const direct = kind === 'tags' && new URLSearchParams(location?.search).get('panel') === 'tags'
  const entries = useRef(new Set<string>())
  const covered = layer && entries.current.has(layer.ownerKey)
  const open = Boolean(owned || covered || (mobile && direct) || localOpen)
  useLayoutEffect(() => {
    if (open && location) entries.current.add(location.key)
    else entries.current.clear()
  }, [open, location])
  const previous = useRef(false)
  useLayoutEffect(() => {
    owners.add(triggerId)
    return () => {
      owners.delete(triggerId)
    }
  }, [triggerId])
  useLayoutEffect(() => {
    if (!open && previous.current) trigger.current?.focus({ preventScroll: true })
    previous.current = open
  }, [open])
  function setOpen(next: boolean, full = false) {
    if (next === open) return
    if (!router || !location || (!mobile && !owned)) {
      setLocalOpen(next)
      return
    }
    if (next) {
      const active = document.activeElement
      trigger.current =
        active instanceof HTMLElement &&
        active !== document.body &&
        active !== document.documentElement
          ? active
          : null
      let search = location.search
      if (full && kind === 'tags') {
        const params = new URLSearchParams(search)
        params.set('panel', 'tags')
        search = params.toString()
      }
      const mobileLayer: Layer = { ownerKey: location.key, kind, triggerId }
      router.navigator.push(
        { pathname: location.pathname, hash: location.hash, search },
        { ...state, mobileLayer }
      )
    } else if (owned) router.navigator.go(-1)
    else if (direct) {
      const params = new URLSearchParams(location.search)
      params.delete('panel')
      router.navigator.replace(
        { pathname: location.pathname, hash: location.hash, search: params.toString() },
        state
      )
    } else setLocalOpen(false)
  }
  return { open, setOpen, full: direct }
}
