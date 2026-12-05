import { useState, useEffect } from 'react'
import { ChevronUp } from '@/src/components/icons'
import { IconButton } from '@/src/components/ui'
import { useRouteActive } from '../lib/routeActivity'

export default function BackToTop() {
  const active = useRouteActive()
  const [isVisible, setIsVisible] = useState(false)

  useEffect(() => {
    if (!active) return
    const toggleVisibility = () => {
      setIsVisible(window.scrollY > 300)
    }

    window.addEventListener('scroll', toggleVisibility, { passive: true })
    return () => window.removeEventListener('scroll', toggleVisibility)
  }, [active])

  const scrollToTop = () => {
    window.scrollTo({
      top: 0,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'instant'
        : 'smooth',
    })
  }

  if (!isVisible) return null

  return (
    <IconButton
      type="button"
      size="lg"
      onClick={scrollToTop}
      aria-label="返回顶部"
      className="
				mx-auto my-3 md:fixed md:right-6 md:bottom-24 md:z-[140] md:m-0
				w-12 h-12
				bg-brand-gold text-white rounded-full
				shadow-lg hover:bg-brand-gold-light
				transition-all duration-300
				cursor-pointer flex items-center justify-center touch-target-lg
				back-to-top-button
			"
    >
      <ChevronUp size={20} />
    </IconButton>
  )
}
