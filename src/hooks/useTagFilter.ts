import { useLayoutEffect, useMemo, useRef } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { normalizeTagFilter, type TagFilter, type TagFilterMode } from '../lib/tagFilters'

interface TagFilterOptions {
  tagParam: string
  modeParam: string
  pageParams: readonly string[]
}

export function useTagFilter({ tagParam, modeParam, pageParams }: TagFilterOptions) {
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()
  const layer = location.state?.mobileLayer
  const inside = layer?.kind === 'tags' || searchParams.get('panel') === 'tags'
  const transfer = useRef<{ key: string; params: URLSearchParams } | null>(null)
  const pageParamsKey = pageParams.join('\0')
  const pageParamsRef = useRef(pageParams)
  pageParamsRef.current = pageParams
  const locationStateRef = useRef(location.state)
  locationStateRef.current = location.state
  const tagOriginKey = location.state?.tagOriginKey as string | undefined
  useLayoutEffect(() => {
    const saved = transfer.current
    if (!inside && saved && (location.key === saved.key || tagOriginKey === saved.key)) {
      transfer.current = null
      const next = new URLSearchParams(searchParams)
      for (const key of [tagParam, modeParam, ...pageParamsRef.current]) {
        next.delete(key)
        for (const value of saved.params.getAll(key)) next.append(key, value)
      }
      if (next.toString() !== searchParams.toString())
        setSearchParams(next, {
          replace: true,
          state: { ...locationStateRef.current, tagOriginKey: saved.key },
        })
    }
  }, [
    inside,
    location.key,
    tagOriginKey,
    searchParams,
    tagParam,
    modeParam,
    pageParamsKey,
    setSearchParams,
  ])
  const normalized = normalizeTagFilter(searchParams.getAll(tagParam), searchParams.get(modeParam))
  const tagsKey = JSON.stringify(normalized.tags)
  const { mode } = normalized
  const filter = useMemo(() => normalized, [tagsKey, mode])

  const update = (change: (current: TagFilter) => TagFilter) => {
    setSearchParams(
      (prev) => {
        const current = normalizeTagFilter(prev.getAll(tagParam), prev.get(modeParam))
        const nextFilter = change(current)
        const next = new URLSearchParams(prev)
        next.delete(tagParam)
        next.delete(modeParam)
        for (const tag of nextFilter.tags) next.append(tagParam, tag)
        if (nextFilter.mode === 'all') next.set(modeParam, 'all')
        for (const param of pageParams) next.delete(param)
        if (layer?.kind === 'tags') transfer.current = { key: layer.ownerKey, params: next }
        return next
      },
      inside ? { replace: true, state: location.state } : undefined
    )
  }

  return {
    filter,
    toggleTag: (tag: string) =>
      update((current) => ({
        ...current,
        tags: current.tags.includes(tag)
          ? current.tags.filter((item) => item !== tag)
          : [...current.tags, tag],
      })),
    setMode: (mode: TagFilterMode) => {
      if (mode !== filter.mode) update((current) => ({ ...current, mode }))
    },
    clear: () => update(() => ({ tags: [], mode: 'any' })),
  }
}
