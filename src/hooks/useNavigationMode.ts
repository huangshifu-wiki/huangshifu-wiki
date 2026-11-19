import { useEffect, useState } from 'react'

// 与底栏的 Tailwind md 断点一致，不受顶栏容器宽度影响。
const DESKTOP_QUERY = '(min-width: 48rem)'

export function useNavigationMode(): 'mobile' | 'desktop' {
  const [media] = useState(() => window.matchMedia(DESKTOP_QUERY))
  const [desktop, setDesktop] = useState(media.matches)

  useEffect(() => {
    const sync = () => setDesktop(media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [media])

  return desktop ? 'desktop' : 'mobile'
}
