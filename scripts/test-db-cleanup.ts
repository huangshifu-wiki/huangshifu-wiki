#!/usr/bin/env tsx
/**
 * 测试数据库清理脚本
 *
 * 功能：
 * 1. 安全检查：确保只清理测试数据库
 * 2. 删除所有数据（保留表结构）
 * 3. 可选：完全删除数据库
 *
 * 使用方法：
 *   npm run test:db:cleanup
 *   或者：tsx scripts/test-db-cleanup.ts
 *
 * 参数：
 *   --drop-db: 完全删除数据库（危险操作）
 *   --force: 跳过普通清理确认，不跳过数据库目标校验
 *
 * 环境变量：
 *   - 从 .env.test 文件加载测试数据库配置
 */

import { execFileSync } from 'child_process'
import readline from 'readline'
import { createPrismaClient } from '../src/server/prismaClient'
import {
  loadTestDatabaseTarget,
  testDatabaseChildEnv,
  type TestDatabaseTarget,
} from './test-db-guard'

const shouldDropDb = process.argv.includes('--drop-db')
const shouldForce = process.argv.includes('--force')

// 用户确认
async function confirmAction(): Promise<boolean> {
  if (shouldForce) {
    return true
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  return new Promise((resolve) => {
    const action = shouldDropDb ? '删除数据库' : '清空所有数据'
    rl.question(`⚠️  确定要${action}吗？此操作不可逆！(yes/no): `, (answer) => {
      rl.close()
      resolve(answer.toLowerCase() === 'yes' || answer.toLowerCase() === 'y')
    })
  })
}

// 清空所有表数据（保留表结构）
async function truncateAllTables() {
  console.log('📦 清空所有表数据...\n')

  try {
    // 使用 Prisma 的 executeRaw 来清空所有表
    // 注意：这需要按依赖顺序清空表

    const prisma = createPrismaClient()

    // 获取所有表名
    const tables: Array<{ tablename: string }> = await prisma.$queryRaw`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
    `

    console.log(`找到 ${tables.length} 个表`)

    // 禁用外键检查，清空所有表
    await prisma.$executeRawUnsafe(`SET session_replication_role = 'replica';`)

    for (const { tablename } of tables) {
      console.log(`  清空表: ${tablename}`)
      await prisma.$executeRawUnsafe(
        `TRUNCATE TABLE public."${tablename.replace(/"/g, '""')}" CASCADE;`
      )
    }

    // 重新启用外键检查
    await prisma.$executeRawUnsafe(`SET session_replication_role = 'origin';`)

    await prisma.$disconnect()

    console.log('\n✅ 所有表数据已清空\n')
  } catch (error) {
    console.error('❌ 清空表数据失败:', error)
    process.exit(1)
  }
}

// 删除数据库
async function dropDatabase(target: TestDatabaseTarget) {
  console.log('📦 删除测试数据库...\n')

  try {
    const env = testDatabaseChildEnv()
    if (target.dbPassword) env.PGPASSWORD = target.dbPassword
    const parameters = new URL(target.connectionString).searchParams
    for (const [parameter, variable] of [
      ['sslmode', 'PGSSLMODE'],
      ['sslrootcert', 'PGSSLROOTCERT'],
      ['connect_timeout', 'PGCONNECT_TIMEOUT'],
      ['application_name', 'PGAPPNAME'],
    ]) {
      const value = parameters.get(parameter)
      if (value !== null) env[variable] = value
    }
    // 断开所有连接
    execFileSync(
      'psql',
      [
        '-h',
        target.host,
        '-p',
        target.port,
        '-U',
        target.user,
        '-d',
        'postgres',
        '-c',
        `SELECT pg_terminate_backend(pg_stat_activity.pid) FROM pg_stat_activity WHERE pg_stat_activity.datname = '${target.database}' AND pid <> pg_backend_pid();`,
      ],
      {
        env,
        stdio: 'pipe',
      }
    )

    // 删除数据库
    execFileSync(
      'dropdb',
      ['-h', target.host, '-p', target.port, '-U', target.user, target.database],
      {
        env,
        stdio: 'inherit',
      }
    )

    console.log(`\n✅ 数据库 "${target.database}" 已删除\n`)
  } catch (error) {
    console.error('❌ 删除数据库失败:', error)
    console.error('\n请确保：')
    console.error('1. PostgreSQL 服务正在运行')
    console.error('2. 数据库用户有删除数据库的权限')
    console.error('3. 没有其他连接正在使用该数据库')
    process.exit(1)
  }
}

// 主函数
async function main() {
  try {
    const action = shouldDropDb ? '删除测试数据库' : '清空测试数据库'
    const target = await loadTestDatabaseTarget(action)
    console.log(`${action}：${target.endpoint}\n`)
    const confirmed = await confirmAction()

    if (!confirmed) {
      console.log('❌ 操作已取消\n')
      process.exit(0)
    }

    if (shouldDropDb) {
      await dropDatabase(target)
    } else {
      await truncateAllTables()
    }

    console.log('========================================')
    console.log('✅ 测试数据库清理完成！')
    console.log('========================================')

    if (!shouldDropDb) {
      console.log('\n提示：')
      console.log('  - 数据库表结构保留，仅清空数据')
      console.log('  - 使用 --drop-db 参数可以完全删除数据库')
      console.log('  - 使用 npm run test:db:init 重新初始化\n')
    }
  } catch (error) {
    console.error('❌ 清理失败:', error)
    process.exit(1)
  }
}

main()
