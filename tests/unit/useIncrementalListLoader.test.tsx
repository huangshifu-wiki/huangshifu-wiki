// @vitest-environment jsdom
import React, { useState } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { act, render, renderHook, screen, waitFor } from '@testing-library/react'

import { useIncrementalListLoader } from '../../src/hooks/useIncrementalListLoader'

type Item = { id: string }
type PageResult = { items: Item[]; total: number }

let resolvePage: ((result: PageResult) => void) | null = null
let batchIndex = 0

const Harness = ({ preserve }: { preserve: boolean }) => {
  const [resetKey, setResetKey] = useState('A')
  const { items, loadingInitial } = useIncrementalListLoader<Item>({
    enabled: true,
    pageSize: 10,
    resetKey,
    preserveItemsOnReset: preserve,
    fetchPage: () => {
      const batch = batchIndex === 0 ? [{ id: 'a' }] : [{ id: 'b' }]
      batchIndex += 1
      return new Promise<PageResult>((resolve) => {
        resolvePage = resolve
      })
    },
    getItemKey: (item) => item.id,
  })
  return (
    <div>
      <button onClick={() => setResetKey((k) => (k === 'A' ? 'B' : 'A'))}>switch</button>
      <span data-testid="items">{items.map((i) => i.id).join(',')}</span>
      <span data-testid="loading">{String(loadingInitial)}</span>
    </div>
  )
}

const settle = (items: Item[]) => {
  resolvePage?.({ items, total: items.length })
  resolvePage = null
}

describe('useIncrementalListLoader preserveItemsOnReset', () => {
  beforeEach(() => {
    resolvePage = null
    batchIndex = 0
  })

  it('preserve=true 时重置不清空旧列表，新数据落地后整体替换', async () => {
    render(<Harness preserve />)
    await act(async () => {
      settle([{ id: 'a' }])
    })
    await waitFor(() => expect(screen.getByTestId('items')).toHaveTextContent('a'))

    screen.getByRole('button', { name: 'switch' }).click()
    // 等待 reset effect 生效（新批次尚未落地）
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('true'))
    // 旧列表仍可见
    expect(screen.getByTestId('items')).toHaveTextContent('a')

    await act(async () => {
      settle([{ id: 'b' }])
    })
    await waitFor(() => expect(screen.getByTestId('items')).toHaveTextContent('b'))
  })

  it('preserve=false（默认）时重置立即清空列表', async () => {
    render(<Harness preserve={false} />)
    await act(async () => {
      settle([{ id: 'a' }])
    })
    await waitFor(() => expect(screen.getByTestId('items')).toHaveTextContent('a'))

    screen.getByRole('button', { name: 'switch' }).click()
    // 等待 reset effect 生效（新批次尚未落地）
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('true'))
    // 旧列表已被清空
    expect(screen.getByTestId('items')).toHaveTextContent('')

    await act(async () => {
      settle([{ id: 'b' }])
    })
    await waitFor(() => expect(screen.getByTestId('items')).toHaveTextContent('b'))
  })

  it('重新启用后首批加载失败时不恢复停用前的条目和总数', async () => {
    const { result, rerender } = renderHook(
      ({ enabled, filter }) =>
        useIncrementalListLoader<Item>({
          enabled,
          pageSize: 10,
          resetKey: filter,
          preserveItemsOnReset: true,
          fetchPage: async () => {
            if (filter === 'B') throw new Error('筛选失败')
            return { items: [{ id: 'A' }], total: 12 }
          },
          getItemKey: (item) => item.id,
        }),
      { initialProps: { enabled: true, filter: 'A' } }
    )
    await waitFor(() => expect(result.current.items).toEqual([{ id: 'A' }]))

    rerender({ enabled: false, filter: 'B' })
    rerender({ enabled: true, filter: 'B' })

    await waitFor(() => expect(result.current.initialError).toEqual(new Error('筛选失败')))
    expect(result.current.items).toEqual([])
    expect(result.current.total).toBe(0)
  })
})

let failInitialRequest = true

describe('useIncrementalListLoader error states', () => {
  beforeEach(() => {
    failInitialRequest = true
  })

  it('初次加载失败时暴露初次错误，重试成功后清除错误', async () => {
    const { result } = renderHook(() =>
      useIncrementalListLoader<Item>({
        enabled: true,
        pageSize: 10,
        resetKey: 'error-case',
        fetchPage: async () => {
          if (failInitialRequest) throw new Error('initial request failed')
          return { items: [{ id: 'recovered' }], total: 1 }
        },
        getItemKey: (item) => item.id,
      })
    )

    await waitFor(() => expect(result.current.initialError).toBeInstanceOf(Error))
    expect(result.current.error).toBeInstanceOf(Error)
    expect(result.current.items).toEqual([])

    failInitialRequest = false
    await act(async () => {
      await result.current.retry()
    })

    await waitFor(() => expect(result.current.items).toEqual([{ id: 'recovered' }]))
    expect(result.current.initialError).toBeNull()
    expect(result.current.error).toBeNull()
  })
})
