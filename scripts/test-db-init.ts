#!/usr/bin/env tsx
/**
 * 测试数据库初始化脚本
 *
 * 功能：
 * 1. 创建测试数据库（如果不存在）
 * 2. 运行数据库迁移
 * 3. 可选：运行种子数据
 *
 * 使用方法：
 *   npm run test:db:init
 *   或者：tsx scripts/test-db-init.ts
 *
 * 环境变量：
 *   - 从 .env.test 文件加载测试数据库配置
 *   - 确保测试数据库与开发数据库隔离
 */

import { execFileSync } from 'child_process'
import path from 'path'
import { fileURLToPath } from 'url'
import {
  loadTestDatabaseTarget,
  testDatabaseChildEnv,
  testDatabasePgUrl,
  type TestDatabaseTarget,
} from './test-db-guard'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const npxCommand = process.platform === 'win32' ? 'npx.cmd' : 'npx'

function getExecErrorMessage(error: unknown): string {
  if (
    error &&
    typeof error === 'object' &&
    'stderr' in error &&
    Buffer.isBuffer((error as { stderr?: unknown }).stderr)
  ) {
    return ((error as { stderr: Buffer }).stderr.toString() || '').trim()
  }

  return error instanceof Error ? error.message : String(error)
}

function runPrismaCommand(
  args: string[],
  options?: { stdio?: 'inherit' | 'pipe'; input?: string; databaseUrl?: string }
) {
  execFileSync(npxCommand, ['prisma', ...args], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...testDatabaseChildEnv(),
      NODE_ENV: 'test',
      ...(options?.databaseUrl ? { DATABASE_URL: options.databaseUrl } : {}),
    },
    stdio: options?.stdio ?? 'inherit',
    input: options?.input,
  })
}

// 创建数据库（如果不存在）
function createDatabaseIfNotExists(target: TestDatabaseTarget) {
  console.log('📦 步骤 1: 检查并创建测试数据库...')

  try {
    const adminUrl = new URL(target.connectionString)
    adminUrl.pathname = '/postgres'

    console.log(`📝 创建数据库 "${target.database}"（若不存在）...`)
    runPrismaCommand(['db', 'execute', '--stdin'], {
      stdio: 'pipe',
      databaseUrl: adminUrl.href,
      input: `CREATE DATABASE "${target.database}";`,
    })
    console.log(`✅ 数据库 "${target.database}" 创建成功\n`)
  } catch (error) {
    const message = getExecErrorMessage(error)
    if (message.includes('already exists')) {
      console.log(`✅ 数据库 "${target.database}" 已存在\n`)
      return
    }

    console.error('❌ 创建数据库失败:', error)
    console.error('\n请确保：')
    console.error('1. PostgreSQL 服务正在运行')
    console.error('2. 数据库用户有创建数据库的权限')
    console.error('3. 能够连接到 postgres 管理库')
    process.exit(1)
  }
}

// 运行数据库迁移
function runMigrations() {
  console.log('📦 步骤 2: 运行数据库迁移...')

  try {
    runPrismaCommand(['migrate', 'deploy'])
    console.log('✅ 数据库迁移完成\n')
  } catch (error) {
    console.error('❌ 数据库迁移失败:', error)
    process.exit(1)
  }
}

// 生成 Prisma Client
function generatePrismaClient() {
  console.log('📦 步骤 3: 生成 Prisma Client...')

  try {
    runPrismaCommand(['generate'])
    console.log('✅ Prisma Client 生成完成\n')
  } catch (error) {
    console.error('❌ Prisma Client 生成失败:', error)
    process.exit(1)
  }
}

// 可选：运行种子数据
function runSeed(connectionString: string) {
  const shouldSeed = process.argv.includes('--seed')

  if (!shouldSeed) {
    console.log('ℹ️  跳过种子数据（使用 --seed 参数运行种子数据）\n')
    return
  }

  console.log('📦 步骤 4: 运行种子数据...')

  try {
    runPrismaCommand(['db', 'seed'], { databaseUrl: testDatabasePgUrl(connectionString) })
    console.log('✅ 种子数据完成\n')
  } catch (error) {
    console.error('❌ 种子数据失败:', error)
    process.exit(1)
  }
}

// 主函数
async function main() {
  try {
    const target = await loadTestDatabaseTarget('初始化测试数据库', 'prisma-cli')
    console.log(`测试数据库初始化：${target.endpoint}\n`)
    createDatabaseIfNotExists(target)
    generatePrismaClient()
    runMigrations()
    runSeed(target.connectionString)

    console.log('========================================')
    console.log('✅ 测试数据库初始化完成！')
    console.log('========================================')
    console.log('\n下一步：')
    console.log('  - 运行测试: npm run test')
    console.log('  - 运行测试（监视模式）: npm run test:watch')
    console.log('  - 清理测试数据库: npm run test:db:cleanup\n')
  } catch (error) {
    console.error('❌ 初始化失败:', error)
    process.exit(1)
  }
}

main()
