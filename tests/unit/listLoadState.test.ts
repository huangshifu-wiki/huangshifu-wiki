import { describe, expect, it, vi } from 'vitest'

import { getListLoadState } from '../../src/lib/listLoadState'

describe('getListLoadState', () => {
  it.each([
    { items: [], hasItems: false, isInitialLoading: true },
    { items: [{ id: 'item-1' }], hasItems: true, isInitialLoading: false },
  ])('普通列表请求期间区分首次加载和刷新：$hasItems', ({ items, ...expected }) => {
    const state = getListLoadState({
      items,
      loading: true,
      error: null,
      retry: vi.fn(),
      incremental: null,
    })

    expect(state).toMatchObject({ ...expected, isPending: true })
  })

  it('增量初始错误使用初始错误和增量重试', () => {
    const retry = vi.fn()
    const initialError = new Error('initial')
    const state = getListLoadState({
      items: [],
      loading: false,
      error: new Error('unused'),
      retry: vi.fn(),
      incremental: {
        isInitialLoading: false,
        error: initialError,
        initialError,
        retry,
      },
    })

    expect(state.error).toBe(initialError)
    expect(state.loadMoreError).toBeNull()
    expect(state.retry).toBe(retry)
  })

  it('增量追加错误不提升为列表错误', () => {
    const loadMoreError = new Error('more')
    const state = getListLoadState({
      items: [{ id: 'item-1' }],
      loading: false,
      error: loadMoreError,
      retry: vi.fn(),
      incremental: {
        isInitialLoading: false,
        error: loadMoreError,
        initialError: null,
        retry: vi.fn(),
      },
    })

    expect(state.error).toBeNull()
    expect(state.loadMoreError).toBe(loadMoreError)
  })
})
