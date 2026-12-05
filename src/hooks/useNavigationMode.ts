import { useSyncExternalStore } from 'react'

// 与底栏的 Tailwind md 断点一致，不受顶栏容器宽度影响。
const DESKTOP_QUERY = '(min-width: 48rem)'

let desktopMedia: MediaQueryList | undefined
const subscribers = new Set<() => void>()

function notify() {
  for (const subscriber of subscribers) subscriber()
}

function subscribe(subscriber: () => void) {
  if (!desktopMedia) {
    desktopMedia = window.matchMedia(DESKTOP_QUERY)
    desktopMedia.addEventListener('change', notify)
  }
  subscribers.add(subscriber)
  return () => {
    subscribers.delete(subscriber)
    if (subscribers.size === 0) {
      desktopMedia?.removeEventListener('change', notify)
      desktopMedia = undefined
    }
  }
}

export const isDesktopViewport = () =>
  desktopMedia?.matches ?? window.matchMedia(DESKTOP_QUERY).matches
const getServerDesktop = () => true

export function useNavigationMode(): 'mobile' | 'desktop' {
  return useSyncExternalStore(subscribe, isDesktopViewport, getServerDesktop) ? 'desktop' : 'mobile'
}
