// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createAppApi, closeAppApi, renderAppAt } from '../../setup/localApp'
import type { LocalApi } from '../../setup/localApi'
let api: LocalApi
beforeEach(async () => {
  api = await createAppApi()
  api.json('/api/admin/music', { data: [], total: 0 })
  api.json('/api/admin/albums', {
    data: [{ docId: 'album-1', slug: '17', title: '山海', cover: '' }],
    total: 1,
  })
})
afterEach(async () => closeAppApi(api))

async function openCoverManager() {
  renderAppAt('/admin/music?musicTab=albums')
  fireEvent.click(await screen.findByRole('button', { name: '封面' }, { timeout: 5000 }))
}
it('封面列表失败可以重试，错误不伪装成空态', async () => {
  api.json('/api/albums/album-1/covers', { error: '封面服务不可用' }, 503)
  await openCoverManager()
  expect(await screen.findByText('封面服务不可用', {}, { timeout: 5000 })).toBeVisible()
  expect(screen.queryByText('暂无额外封面')).toBeNull()
  api.json('/api/albums/album-1/covers', { covers: [] })
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }))
  expect(await screen.findByText('暂无额外封面')).toBeVisible()
})
it('文件类型错误时原位保留上传入口，不创建上传会话', async () => {
  api.json('/api/albums/album-1/covers', { covers: [] })
  await openCoverManager()
  const input = await screen.findByLabelText('封面图片文件', {}, { timeout: 5000 })
  fireEvent.change(input, {
    target: { files: [new File(['svg'], 'cover.svg', { type: 'image/svg+xml' })] },
  })
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '请选择 JPG、PNG、WEBP、GIF、BMP、AVIF、HEIC/HEIF、TIFF 图片'
  )
  expect(screen.getByRole('button', { name: '上传新封面' })).toBeEnabled()
  expect(api.requests).not.toContain('/api/uploads/sessions')
})
