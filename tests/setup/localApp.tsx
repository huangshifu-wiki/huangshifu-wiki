import { cleanup, render } from '@testing-library/react'
import type { IncomingMessage } from 'node:http'
import { vi } from 'vitest'
import App from '../../src/App'
import { ToastProvider } from '../../src/components/Toast'
import { resetBackLinkOriginForTests } from '../../src/components/SmartBackLink'
import { resetUnsavedChangesGuardForTests } from '../../src/hooks/useUnsavedChangesGuard'
import { clearApiCache } from '../../src/lib/apiClient'
import { resetAuthStateForTests } from '../../src/lib/auth'
import { createLocalApi, type LocalApi } from './localApi'

/** 挂载真实应用。身份、功能开关与记录均从本机 HTTP 读取。 */
export async function createAppApi(role: 'admin' | 'super_admin' | 'user' | null = 'admin') {
  const api = await createLocalApi()
  vi.stubGlobal('fetch', api.fetch)
  if (!globalThis.ResizeObserver)
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
  api.json('/api/auth/me', {
    user: role ? { uid: 'editor-1', publicId: '12', displayName: '编辑', role } : null,
  })
  api.json('/api/users/me', { profile: role ? { role, displayName: '编辑' } : null })
  api.json('/api/setup/status', { initialized: true, requiresSetup: false })
  api.json('/api/config/features', { registrationEnabled: true, semanticSearch: true })
  api.json('/api/announcements/latest', { announcement: null })
  api.json('/api/notifications', { notifications: [], unreadCount: 0 })
  api.json('/api/admin/review-queue/count', { count: 0 })
  return api
}

export function renderAppAt(path: string) {
  window.history.replaceState(null, '', path)
  return render(
    <ToastProvider>
      <App />
    </ToastProvider>
  )
}
export async function closeAppApi(api: LocalApi) {
  cleanup()
  await api.close()
  vi.unstubAllGlobals()
  clearApiCache()
  resetAuthStateForTests()
  resetBackLinkOriginForTests()
  resetUnsavedChangesGuardForTests()
  window.history.replaceState(null, '', '/')
}
export async function readBody(req: IncomingMessage) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString())
}
