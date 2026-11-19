import { spawnSync } from 'node:child_process'
import { expect, it } from 'vitest'

const testFile = 'tests/integration/setup.test.ts'
const listTests = [
  'node_modules/vitest/vitest.mjs',
  'list',
  '--filesOnly',
  '--config',
  'vitest.integration.config.ts',
  testFile,
]
const trusted = 'postgresql://probe:never-print-probe@localhost:5432/huangshifu_wiki_test'
const unexpected = 'postgresql://probe:never-print-probe@guard-probe.invalid:5432/huangshifu_wiki'
const confirmationError = '需要在交互式终端人工确认'

it.each([
  {
    name: '标准测试库支持严格 TLS 和应用名且无需确认',
    url: `${trusted}?sslmode=require&sslaccept=strict&sslcert=test-ca.pem&application_name=integration`,
    args: listTests,
    success: true,
  },
  {
    name: '继承开发库时拒绝进入集成测试',
    url: trusted.replace('huangshifu_wiki_test', 'huangshifu_wiki'),
    args: listTests,
    error: confirmationError,
    target: 'localhost:5432/huangshifu_wiki',
  },
  {
    name: '强制清理不能绕过终端确认',
    url: unexpected,
    args: ['--import', 'tsx', 'scripts/test-db-cleanup.ts', '--force', '--drop-db'],
    error: confirmationError,
    target: 'guard-probe.invalid:5432/huangshifu_wiki',
    input: 'CONFIRM guard-probe.invalid:5432/huangshifu_wiki\n',
  },
  {
    name: '初始化时也拒绝未确认的库',
    url: unexpected,
    args: ['--import', 'tsx', 'scripts/test-db-init.ts'],
    error: confirmationError,
    target: 'guard-probe.invalid:5432/huangshifu_wiki',
  },
  {
    name: '拒绝可覆盖主机的查询参数',
    url: `${trusted}?host=192.0.2.1`,
    args: listTests,
    error: '测试数据库连接配置无效或不受支持',
  },
])('$name', ({ url, args, success, error, target, input }) => {
  const result = spawnSync(process.execPath, args, {
    env: {
      ...process.env,
      DATABASE_URL: url,
      DEBUG: success ? 'vite:config' : '',
      DOTENV_CONFIG_QUIET: 'true',
    },
    encoding: 'utf8',
    input: input ?? '',
    timeout: 8000,
  })
  if (result.error) throw result.error
  const output = result.stdout + result.stderr
  expect(output).not.toContain('never-print-probe')
  expect(output).not.toContain('请输入 CONFIRM')
  expect(output).not.toContain('检查并创建测试数据库')
  expect(output).not.toContain('📦 删除测试数据库')
  if (success) {
    expect(result.status).toBe(0)
    expect(result.stdout).toContain(testFile)
  } else {
    expect(result.status).toBeGreaterThan(0)
    expect(result.stderr).toContain(error)
    if (target) expect(result.stderr).toContain(target)
    expect(result.stdout).not.toContain(testFile)
  }
})
