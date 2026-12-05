import { act } from '@testing-library/react'
import { vi } from 'vitest'

export function viewport(width: number) {
  const query = '(min-width: 48rem)'
  const media = Object.assign(new EventTarget(), { matches: width >= 768, media: query })
  const matchMedia = window.matchMedia
  const stub = vi
    .spyOn(window, 'matchMedia')
    .mockImplementation((value) =>
      value === query ? (media as MediaQueryList) : matchMedia(value)
    )
  return {
    resize(width: number) {
      const matches = width >= 768
      if (media.matches === matches) return
      media.matches = matches
      act(() => media.dispatchEvent(Object.assign(new Event('change'), { matches, media: query })))
    },
    restore: () => stub.mockRestore(),
  }
}
