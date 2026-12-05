// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createAppApi, closeAppApi, renderAppAt, readBody } from '../setup/localApp'
import type { LocalApi } from '../setup/localApi'
const endpoint = '/api/auth/password-reset/confirm'
let api: LocalApi
beforeEach(async () => {
  api = await createAppApi(null)
  renderAppAt('/reset-password?token=reset-token')
})
afterEach(async () => closeAppApi(api))
async function fill(first: string, confirm: string) {
  const input = await screen.findByLabelText(/^新密码/)
  const repeated = screen.getByLabelText(/^确认新密码/)
  fireEvent.change(input, { target: { value: first } })
  fireEvent.change(repeated, { target: { value: confirm } })
  fireEvent.click(screen.getByRole('button', { name: '重置密码' }))
  return { input, repeated }
}
it.each([
  ['short', 'short', 'input', '密码至少8个字符'],
  ['NewPassword123!', 'DifferentPassword123!', 'repeated', '两次输入的密码不一致'],
] as const)('拒绝无效输入：%s / %s', async (first, confirm, key, message) => {
  const fields = await fill(first, confirm)
  expect(screen.getByRole('alert')).toHaveTextContent(message)
  expect(fields[key]).toHaveAccessibleDescription(message)
  expect(fields[key]).toHaveFocus()
  expect(api.requests).not.toContain(endpoint)
})
it('重置成功后可以用新密码登录', async () => {
  let password = 'old'
  api.handlers.set(endpoint, async (req, res) => {
    const body = await readBody(req)
    if (body.token === 'reset-token') password = body.newPassword
    res.end(JSON.stringify({ success: true }))
  })
  await fill('NewPassword123!', 'NewPassword123!')
  expect(await screen.findByRole('textbox', { name: '邮箱' })).toBeVisible()
  expect(window.location.pathname).toBe('/login')
  expect(password).toBe('NewPassword123!')
})
