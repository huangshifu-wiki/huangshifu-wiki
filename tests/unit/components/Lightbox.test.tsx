import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Lightbox } from '@/src/components/Lightbox'

describe('Lightbox', () => {
  it('图片加载失败时直接显示错误提示与原因并禁用缩放控件', () => {
    render(
      <Lightbox
        open
        images={[{ id: '1', url: 'https://example.com/broken.jpg', name: '破损图片' }]}
        initialIndex={0}
        onClose={vi.fn()}
      />
    )

    const dialog = screen.getByRole('dialog', { name: '图片查看器 1 / 1' })
    expect(within(dialog).getByRole('status', { name: '加载中' })).toBeInTheDocument()

    fireEvent.error(dialog.querySelector('img')!)

    const alert = within(dialog).getByRole('alert')
    expect(alert).toHaveTextContent('图片无法加载')
    expect(alert).toHaveTextContent('图片资源不存在或网络异常')
    expect(within(dialog).queryByRole('status', { name: '加载中' })).toBeNull()
    expect(dialog.querySelector('img')).toBeNull()
    expect(within(dialog).getByRole('button', { name: '放大' })).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: '缩小' })).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: '实际大小' })).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: '适应屏幕' })).toBeDisabled()
  })

  it('断网时图片加载失败会提示网络连接已断开', () => {
    const onLineSpy = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    try {
      render(
        <Lightbox
          open
          images={[{ id: '1', url: 'https://example.com/offline.jpg', name: '断网图片' }]}
          initialIndex={0}
          onClose={vi.fn()}
        />
      )

      const dialog = screen.getByRole('dialog', { name: '图片查看器 1 / 1' })
      fireEvent.error(dialog.querySelector('img')!)

      const alert = within(dialog).getByRole('alert')
      expect(alert).toHaveTextContent('图片无法加载')
      expect(alert).toHaveTextContent('网络连接已断开')
    } finally {
      onLineSpy.mockRestore()
    }
  })

  it('当前图片加载失败后切换到下一张会重置为加载状态', async () => {
    const user = userEvent.setup()
    render(
      <Lightbox
        open
        images={[
          { id: '1', url: 'https://example.com/1.jpg', name: '第一张' },
          { id: '2', url: 'https://example.com/2.jpg', name: '第二张' },
        ]}
        initialIndex={0}
        onClose={vi.fn()}
      />
    )

    const dialog = screen.getByRole('dialog', { name: '图片查看器 1 / 2' })
    fireEvent.error(dialog.querySelector('img')!)
    expect(within(dialog).getByRole('alert')).toHaveTextContent('图片无法加载')

    await user.click(within(dialog).getByRole('button', { name: '下一张' }))

    const nextDialog = screen.getByRole('dialog', { name: '图片查看器 2 / 2' })
    expect(within(nextDialog).queryByRole('alert')).toBeNull()
    expect(within(nextDialog).getByRole('status', { name: '加载中' })).toBeInTheDocument()
    expect(nextDialog.querySelector('img')).toHaveAttribute('src', 'https://example.com/2.jpg')
  })

  it('图片地址为空时直接显示错误状态且不渲染图片', () => {
    render(
      <Lightbox
        open
        images={[{ id: '1', url: '   ', originalUrl: null, name: '空地址' }]}
        initialIndex={0}
        onClose={vi.fn()}
      />
    )

    const dialog = screen.getByRole('dialog', { name: '图片查看器 1 / 1' })
    const alert = within(dialog).getByRole('alert')
    expect(alert).toHaveTextContent('图片无法加载')
    expect(alert).toHaveTextContent('图片地址无效')
    expect(within(dialog).queryByRole('status', { name: '加载中' })).toBeNull()
    expect(dialog.querySelector('img')).toBeNull()
    expect(within(dialog).queryByRole('link', { name: '下载原图' })).toBeNull()
  })

  it('加载失败后关闭并立即重新打开同一张图会重新尝试加载', () => {
    const images = [{ id: '1', url: 'https://example.com/retry-open.jpg', name: '重开图片' }]
    const onClose = vi.fn()
    const view = render(<Lightbox open images={images} initialIndex={0} onClose={onClose} />)

    const dialog = screen.getByRole('dialog', { name: '图片查看器 1 / 1' })
    fireEvent.error(dialog.querySelector('img')!)
    expect(within(dialog).getByRole('alert')).toHaveTextContent('图片无法加载')

    view.rerender(<Lightbox open={false} images={images} initialIndex={0} onClose={onClose} />)
    view.rerender(<Lightbox open images={images} initialIndex={0} onClose={onClose} />)

    const reopenedDialog = screen.getByRole('dialog', { name: '图片查看器 1 / 1' })
    expect(within(reopenedDialog).queryByRole('alert')).toBeNull()
    expect(within(reopenedDialog).getByRole('status', { name: '加载中' })).toBeInTheDocument()
    expect(reopenedDialog.querySelector('img')).toHaveAttribute(
      'src',
      'https://example.com/retry-open.jpg'
    )
  })
})
