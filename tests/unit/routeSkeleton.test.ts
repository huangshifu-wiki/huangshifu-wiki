import { describe, expect, it } from 'vitest'

import { getRouteSkeletonVariant } from '../../src/lib/routeSkeleton'

describe('getRouteSkeletonVariant', () => {
  it.each([
    ['/music', '?panel=tags', 'task'],
    ['/videos', '?videoId=17', 'detail'],
    ['/videos', '?page=2', 'videos'],
  ])('按查询参数选择当前表面 %s%s', (path, search, variant) => {
    expect(getRouteSkeletonVariant(path, search)).toBe(variant)
  })
  it.each([
    ['/', 'home'],
    ['/music', 'music'],
    ['/music/123', 'detail'],
    ['/gallery', 'gallery'],
    ['/gallery/123/edit', 'task'],
    ['/events', 'events'],
    ['/events/123', 'detail'],
    ['/wiki', 'wiki'],
    ['/wiki/intro/history', 'wiki'],
    ['/forum', 'forum'],
    ['/forum/123/edit', 'task'],
    ['/forumatic', 'default'],
    ['/settings', 'directory'],
  ] as const)('maps %s to %s', (pathname, expectedVariant) => {
    expect(getRouteSkeletonVariant(pathname)).toBe(expectedVariant)
  })
})
