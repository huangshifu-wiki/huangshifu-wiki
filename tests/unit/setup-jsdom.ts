import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'

process.env.RTL_SKIP_AUTO_CLEANUP = 'true'
Object.defineProperty(window, 'scrollTo', {
  configurable: true,
  writable: true,
  value: () => {},
})

Object.defineProperty(HTMLMediaElement.prototype, 'pause', {
  configurable: true,
  writable: true,
  value: () => {},
})
Object.defineProperty(HTMLMediaElement.prototype, 'play', {
  configurable: true,
  writable: true,
  value: () => Promise.resolve(),
})

const { cleanup, configure } = await import('@testing-library/react')

// 全量并发测试下 React.lazy 路由首次加载可能超过默认 1000ms，放宽异步等待超时避免抖动误红
configure({ asyncUtilTimeout: 10000 })

const flushScheduler = async () => {
  await Promise.resolve()
  await new Promise<void>((resolve) => {
    setImmediate(resolve)
  })
}

afterEach(async () => {
  await flushScheduler()
  cleanup()
  await flushScheduler()
})
