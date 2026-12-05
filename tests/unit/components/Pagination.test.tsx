import { createRef, useState } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import Pagination from '../../../src/components/Pagination'
import { viewport } from '../../setup/viewport'

const initialInnerHeight = window.innerHeight

afterEach(() => {
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    value: initialInnerHeight,
  })
  vi.restoreAllMocks()
})

describe('Pagination', () => {
  it.each([
    { device: '桌面', width: 1280, panelWidth: 600, bottom: 0, anchorY: 900 },
    { device: '手机', width: 360, panelWidth: 328, bottom: 108, anchorY: 680 },
  ])(
    '$device分页在列表末尾被遮挡时停靠，到达后回到列表末尾',
    ({ width, panelWidth, bottom, anchorY }) => {
      viewport(width)
      let anchorTop = anchorY
      let scheduledFrame: FrameRequestCallback | null = null
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
        scheduledFrame = callback
        return 1
      })
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
        if (this.hasAttribute('data-pagination-anchor')) {
          return new DOMRect(16, anchorTop, panelWidth, 86)
        }
        if (this.getAttribute('aria-label') === '分页导航') {
          return new DOMRect(16, anchorTop, panelWidth, 86)
        }
        return new DOMRect()
      })

      render(
        <div data-bottom-navigation="visible">
          <style>{`.pagination-panel { bottom: ${bottom}px; }`}</style>
          <Pagination page={3} totalPages={10} onPageChange={vi.fn()} />
        </div>
      )

      const navigation = screen.getByRole('navigation', { name: '分页导航' })
      expect(navigation).toHaveClass('pagination-panel', 'fixed')
      expect(navigation).toHaveAttribute('data-state', 'docked')
      expect(navigation).toHaveStyle({
        left: '16px',
        width: `${panelWidth}px`,
        bottom: `${bottom}px`,
      })
      expect(navigation).toHaveClass('border-b-transparent', 'rounded-b-none')
      expect(navigation).not.toHaveClass('border-b-0')
      expect(document.querySelector('[data-pagination-anchor]')).toHaveStyle({ height: '86px' })

      anchorTop = 550
      fireEvent.scroll(window)
      act(() => scheduledFrame?.(0))

      const inlineNavigation = screen.getByRole('navigation', { name: '分页导航' })
      expect(inlineNavigation).toHaveClass('pagination-panel', 'static')
      expect(inlineNavigation).not.toHaveClass('border-b-transparent', 'rounded-b-none')
      expect(inlineNavigation).toHaveAttribute('data-state', 'inline')
    }
  )
  it('同一分组只停靠视口下方最近的分页', () => {
    let firstAnchorTop = 1100
    let secondAnchorTop = 900
    let scheduledFrame: FrameRequestCallback | null = null
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      scheduledFrame = callback
      return 1
    })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      const anchors = Array.from(document.querySelectorAll('[data-pagination-anchor]'))
      const anchorIndex = anchors.indexOf(this as Element)
      if (anchorIndex === 0) return new DOMRect(24, firstAnchorTop, 600, 86)
      if (anchorIndex === 1) return new DOMRect(24, secondAnchorTop, 600, 86)

      const navigations = Array.from(document.querySelectorAll('[aria-label="分页导航"]'))
      const navigationIndex = navigations.indexOf(this as Element)
      if (navigationIndex >= 0) {
        const isFirstNavigation = this.textContent?.includes('第 1 / 2 页')
        return new DOMRect(24, isFirstNavigation ? firstAnchorTop : secondAnchorTop, 600, 86)
      }
      return new DOMRect()
    })

    render(
      <>
        <Pagination
          page={1}
          totalPages={2}
          onPageChange={vi.fn()}
          dockGroup="search-results-test"
        />
        <Pagination
          page={1}
          totalPages={3}
          onPageChange={vi.fn()}
          dockGroup="search-results-test"
        />
      </>
    )

    const firstNavigation = screen.getByText('第 1 / 2 页').closest('[aria-label="分页导航"]')
    const secondNavigation = screen.getByText('第 1 / 3 页').closest('[aria-label="分页导航"]')
    expect(firstNavigation).toHaveAttribute('data-state', 'inline')
    expect(secondNavigation).toHaveAttribute('data-state', 'docked')
    expect(document.querySelectorAll('[data-pagination-anchor]')[1]).toHaveStyle({ height: '86px' })

    firstAnchorTop = 750
    secondAnchorTop = 650
    fireEvent.scroll(window)
    act(() => scheduledFrame?.(0))

    const updatedFirstNavigation = screen
      .getByText('第 1 / 2 页')
      .closest('[aria-label="分页导航"]')
    const updatedSecondNavigation = screen
      .getByText('第 1 / 3 页')
      .closest('[aria-label="分页导航"]')
    expect(updatedFirstNavigation).toHaveAttribute('data-state', 'docked')
    expect(updatedSecondNavigation).toHaveAttribute('data-state', 'inline')
    expect(document.querySelectorAll('[data-pagination-anchor]')[0]).toHaveStyle({ height: '86px' })
  })
  it('仅停靠当前可见区块并显示所属类别', () => {
    let firstSectionTop = 100
    let firstSectionBottom = 1400
    let secondSectionTop = 1600
    let secondSectionBottom = 1900
    let firstAnchorTop = 1500
    let secondAnchorTop = 2000
    let scheduledFrame: FrameRequestCallback | null = null
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      scheduledFrame = callback
      return 1
    })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      if (this.matches('[data-section="first"]')) {
        return new DOMRect(24, firstSectionTop, 600, firstSectionBottom - firstSectionTop)
      }
      if (this.matches('[data-section="second"]')) {
        return new DOMRect(24, secondSectionTop, 600, secondSectionBottom - secondSectionTop)
      }
      if (this.hasAttribute('data-pagination-anchor')) {
        const section = this.closest('[data-section]')?.getAttribute('data-section')
        const top = section === 'first' ? firstAnchorTop : secondAnchorTop
        return new DOMRect(24, top, 600, 86)
      }
      if (this.getAttribute('aria-label') === '百科页面分页导航') {
        return new DOMRect(24, firstAnchorTop, 600, 86)
      }
      if (this.getAttribute('aria-label') === '社区帖子分页导航') {
        return new DOMRect(24, secondAnchorTop, 600, 86)
      }
      return new DOMRect()
    })

    const firstSectionRef = createRef<HTMLElement>()
    const secondSectionRef = createRef<HTMLElement>()
    render(
      <>
        <section ref={firstSectionRef} data-section="first">
          <Pagination
            page={1}
            totalPages={2}
            onPageChange={vi.fn()}
            dockGroup="search-results-context-test"
            dockLabel="百科页面"
            dockSectionRef={firstSectionRef}
          />
        </section>
        <section ref={secondSectionRef} data-section="second">
          <Pagination
            page={1}
            totalPages={2}
            onPageChange={vi.fn()}
            dockGroup="search-results-context-test"
            dockLabel="社区帖子"
            dockSectionRef={secondSectionRef}
          />
        </section>
      </>
    )

    expect(screen.getByRole('navigation', { name: '百科页面分页导航' })).toHaveAttribute(
      'data-state',
      'docked'
    )
    expect(screen.getByRole('navigation', { name: '社区帖子分页导航' })).toHaveAttribute(
      'data-state',
      'inline'
    )
    expect(screen.getByRole('navigation', { name: '百科页面分页导航' })).toHaveTextContent(
      '百科页面'
    )

    firstSectionBottom = -10
    secondSectionTop = 100
    secondSectionBottom = 1400
    firstAnchorTop = -100
    secondAnchorTop = 1500
    fireEvent.scroll(window)
    act(() => scheduledFrame?.(0))

    expect(screen.getByRole('navigation', { name: '百科页面分页导航' })).toHaveAttribute(
      'data-state',
      'inline'
    )
    expect(screen.getByRole('navigation', { name: '社区帖子分页导航' })).toHaveAttribute(
      'data-state',
      'docked'
    )
  })
  it('在悬浮与原位边界附近保持稳定，不来回闪烁', () => {
    let anchorTop = 900
    let scheduledFrame: FrameRequestCallback | null = null
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      scheduledFrame = callback
      return 1
    })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      if (this.hasAttribute('data-pagination-anchor')) return new DOMRect(24, anchorTop, 600, 86)
      if (this.getAttribute('aria-label') === '分页导航') {
        const height = this.getAttribute('data-state') === 'docked' ? 44 : 56
        return new DOMRect(24, anchorTop, 600, height)
      }
      return new DOMRect()
    })

    render(<Pagination page={3} totalPages={10} onPageChange={vi.fn()} />)
    expect(screen.getByRole('navigation', { name: '分页导航' })).toHaveAttribute(
      'data-state',
      'docked'
    )

    anchorTop = 748
    fireEvent.scroll(window)
    act(() => scheduledFrame?.(0))
    expect(screen.getByRole('navigation', { name: '分页导航' })).toHaveAttribute(
      'data-state',
      'docked'
    )

    anchorTop = 735
    fireEvent.scroll(window)
    act(() => scheduledFrame?.(0))
    expect(screen.getByRole('navigation', { name: '分页导航' })).toHaveAttribute(
      'data-state',
      'inline'
    )

    anchorTop = 750
    fireEvent.scroll(window)
    act(() => scheduledFrame?.(0))
    expect(screen.getByRole('navigation', { name: '分页导航' })).toHaveAttribute(
      'data-state',
      'inline'
    )

    anchorTop = 765
    fireEvent.scroll(window)
    act(() => scheduledFrame?.(0))
    expect(screen.getByRole('navigation', { name: '分页导航' })).toHaveAttribute(
      'data-state',
      'docked'
    )
  })
  it('总页数暂不可用后重新显示时重建停靠状态', () => {
    let anchorTop = 900
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      if (this.hasAttribute('data-pagination-anchor')) return new DOMRect(24, anchorTop, 600, 86)
      if (this.getAttribute('aria-label') === '分页导航') {
        return new DOMRect(24, anchorTop, 600, 86)
      }
      return new DOMRect()
    })

    const onPageChange = vi.fn()
    const { rerender } = render(<Pagination page={1} totalPages={10} onPageChange={onPageChange} />)
    expect(screen.getByRole('navigation', { name: '分页导航' })).toHaveAttribute(
      'data-state',
      'docked'
    )

    rerender(<Pagination page={1} totalPages={0} onPageChange={onPageChange} />)
    expect(screen.queryByRole('navigation', { name: '分页导航' })).not.toBeInTheDocument()

    anchorTop = 600
    rerender(<Pagination page={1} totalPages={10} onPageChange={onPageChange} />)
    expect(screen.getByRole('navigation', { name: '分页导航' })).toHaveAttribute(
      'data-state',
      'inline'
    )
  })

  it('保持粘滞导航契约并传递翻页目标', async () => {
    const user = userEvent.setup()
    const onPageChange = vi.fn()

    render(<Pagination page={3} totalPages={10} onPageChange={onPageChange} />)

    expect(screen.getByRole('navigation', { name: '分页导航' })).toHaveClass(
      'pagination-panel',
      'static'
    )

    await user.click(screen.getByRole('button', { name: '下一页' }))
    expect(onPageChange).toHaveBeenLastCalledWith(4)

    await user.click(screen.getByRole('button', { name: '第 2 页' }))
    expect(onPageChange).toHaveBeenLastCalledWith(2)

    await user.click(screen.getByRole('button', { name: '末页' }))
    expect(onPageChange).toHaveBeenLastCalledWith(10)
  })

  it('在第一页和末页禁用越界操作', () => {
    const onPageChange = vi.fn()
    const { rerender } = render(<Pagination page={1} totalPages={10} onPageChange={onPageChange} />)

    expect(screen.getByRole('button', { name: '首页' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '上一页' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '下一页' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '末页' })).toBeEnabled()

    rerender(<Pagination page={10} totalPages={10} onPageChange={onPageChange} />)

    expect(screen.getByRole('button', { name: '首页' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '上一页' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '末页' })).toBeDisabled()
  })

  it('手机可直接选择首末页，也可逐页翻页', async () => {
    viewport(320)
    const user = userEvent.setup()

    function ListPagination() {
      const [page, setPage] = useState(3)
      return <Pagination page={page} totalPages={1200} onPageChange={setPage} />
    }

    render(<ListPagination />)
    const jump = screen.getByRole('combobox', { name: '跳转页码' })
    const previous = screen.getByRole('button', { name: '上一页' })
    const next = screen.getByRole('button', { name: '下一页' })
    expect(jump).toHaveDisplayValue('3 / 1200')
    await user.selectOptions(jump, '1200')
    expect(jump).toHaveDisplayValue('1200 / 1200')
    expect(next).toBeDisabled()
    await user.selectOptions(jump, '1')
    expect(previous).toBeDisabled()
    await user.click(next)
    expect(jump).toHaveDisplayValue('2 / 1200')
  })

  it.each([320, 1280])('视口 %i 可选择每页条数', async (width) => {
    viewport(width)
    const user = userEvent.setup()
    const onPageSizeChange = vi.fn()

    render(
      <Pagination
        page={1}
        totalPages={10}
        onPageChange={vi.fn()}
        pageSize={20}
        onPageSizeChange={onPageSizeChange}
        pageSizeOptions={[10, 20, 50]}
        showPageSizeSelector
      />
    )

    await user.selectOptions(screen.getByRole('combobox', { name: '每页显示条数' }), '50')
    expect(onPageSizeChange).toHaveBeenCalledWith(50)
  })

  it('总页数为 0 或 1 时不渲染导航', () => {
    const { rerender } = render(<Pagination page={1} totalPages={0} onPageChange={vi.fn()} />)
    expect(screen.queryByRole('navigation', { name: '分页导航' })).not.toBeInTheDocument()

    rerender(<Pagination page={1} totalPages={1} onPageChange={vi.fn()} />)
    expect(screen.queryByRole('navigation', { name: '分页导航' })).not.toBeInTheDocument()
  })
})
