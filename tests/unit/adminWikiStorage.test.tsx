// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { closeAppApi, createAppApi, readBody, renderAppAt } from '../setup/localApp'
import type { LocalApi } from '../setup/localApi'

let api: LocalApi

afterEach(async () => closeAppApi(api))

it('使用选中的 ImageMap 目标预览，并展示 Wiki 页面实际将替换的链接', async () => {
  api = await createAppApi()
  api.handlers.set('/api/admin/wiki-links/sync-with-imagemap', async (req, res) => {
    const body = await readBody(req)
    res.setHeader('Content-Type', 'application/json')
    if (req.method !== 'POST' || body.targetStorage !== 'local' || body.dryRun !== true) {
      res.statusCode = 400
      res.end(JSON.stringify({ error: '请求没有选择本地预览' }))
      return
    }
    res.end(
      JSON.stringify({
        message: '预览同步完成',
        result: {
          totalPages: 1,
          successCount: 1,
          failCount: 0,
          skipCount: 0,
          executionTime: 1,
          results: [
            {
              slug: 'example',
              title: '示例页面',
              success: true,
              replaceResult: {
                replaced: true,
                replaceCount: 1,
                replacements: [
                  {
                    oldUrl: 'https://cdn.example.test/wiki/poster.webp',
                    newUrl: '/uploads/wiki/poster.webp',
                    type: 'image',
                  },
                ],
              },
            },
          ],
        },
      })
    )
  })

  renderAppAt('/admin/markdown_links')
  fireEvent.change(await screen.findByLabelText('目标存储'), { target: { value: 'local' } })
  fireEvent.click(screen.getByRole('button', { name: '预览 ImageMap 同步' }))
  expect(await screen.findByText('预览更新结果')).toBeVisible()
  fireEvent.click(screen.getByText('示例页面：1 处'))
  expect(
    screen.getByText('https://cdn.example.test/wiki/poster.webp → /uploads/wiki/poster.webp')
  ).toBeVisible()
})
