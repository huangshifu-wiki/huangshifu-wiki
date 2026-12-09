/**
 * 集成测试全局配置
 *
 * 功能：
 * 1. 使用集成测试配置已校验的数据库地址
 * 2. 初始化测试数据库连接
 * 3. 提供全局测试工具函数
 * 4. 测试后清理数据库数据
 */

import { beforeAll, afterAll, beforeEach } from 'vitest'
import type { User } from '@prisma/client'
import { createPrismaClient } from '../../src/server/prismaClient'
import type { SignOptions } from 'jsonwebtoken'
import { getPasswordSaltRounds } from '../../src/server/utils/password'
import { allocateUserPublicId } from '../../src/server/utils/userPublicId'
import { setLogLevel } from '../../src/server/utils/logger'

beforeEach(() => {
  setLogLevel('error')
})

const verboseIntegrationLogging = process.env.DEBUG_INTEGRATION === '1'
const PASSWORD_SALT_ROUNDS = getPasswordSaltRounds()
if (!verboseIntegrationLogging) {
  const originalConsoleLog = console.log.bind(console)
  const originalConsoleWarn = console.warn.bind(console)
  const originalConsoleError = console.error.bind(console)
  const noisyPrefixes = [
    '[Integration Test]',
    '[Variant]',
    '[GalleryImageSync]',
    '[DiskMonitor]',
    '[CloudSync]',
    '[API]',
    '[SensitiveWord]',
    '[Admin]',
    '[Admin/RuntimeConfig]',
    '  - ',
  ]

  const shouldSuppress = (args: unknown[]) => {
    const [firstArg] = args
    return (
      typeof firstArg === 'string' && noisyPrefixes.some((prefix) => firstArg.startsWith(prefix))
    )
  }

  console.log = (...args: Parameters<typeof console.log>) => {
    if (shouldSuppress(args)) return
    originalConsoleLog(...args)
  }

  console.warn = (...args: Parameters<typeof console.warn>) => {
    if (shouldSuppress(args)) return
    originalConsoleWarn(...args)
  }

  console.error = (...args: Parameters<typeof console.error>) => {
    if (shouldSuppress(args)) return
    originalConsoleError(...args)
  }
}

// 创建 Prisma 客户端实例（用于测试数据库操作）
export const prisma = createPrismaClient()

let testNumericSlugCounter = Date.now() * 1000

export function nextTestNumericSlug() {
  return String((testNumericSlugCounter += 1))
}

/**
 * 全局设置：在所有测试前执行
 */
beforeAll(async () => {
  console.log('[Integration Test] Starting test suite...')

  try {
    // 测试数据库连接
    await prisma.$connect()
    console.log('[Integration Test] Database connected successfully')

    // Qdrant 配置从管理后台 runtime_config 读取（第二轮 env 迁移后无环境变量）。
    // 覆写为测试专属集合名，避免触碰生产集合；URL 固定本机，与旧 .env.test 一致。
    const { runtimeConfigService } = await import('../../src/server/services/runtimeConfig.service')
    await runtimeConfigService.updateConfig({
      qdrantUrl: 'http://127.0.0.1:6333',
      qdrantCollection: 'hsf_image_embeddings_test',
      qdrantTextCollection: 'hsf_text_embeddings_test',
    })

    // 可选：清理测试数据库（根据需要启用）
    // await cleanupDatabase();
  } catch (error) {
    console.error('[Integration Test] Failed to connect to database:', error)
    throw error
  }
})

/**
 * 全局清理：在所有测试后执行
 */
afterAll(async () => {
  console.log('[Integration Test] Cleaning up test suite...')

  try {
    // 断开数据库连接
    await prisma.$disconnect()
    console.log('[Integration Test] Database disconnected')
  } catch (error) {
    console.error('[Integration Test] Error during cleanup:', error)
  }
})

/**
 * 清理测试数据库中的所有数据
 * 注意：按依赖顺序删除，避免外键约束错误
 */
export async function cleanupDatabase() {
  console.log('[Integration Test] Cleaning database...')

  // 按照外键依赖顺序删除数据
  const deleteOrder = [
    'postCommentLike',
    'postLike',
    'postDislike',
    'postComment',
    'browsingHistory',
    'favorite',
    'wikiLike',
    'wikiDislike',
    'wikiRevision',
    'wikiPullRequestComment',
    'wikiPullRequest',
    'wikiBranch',
    'moderationLog',
    'userBanLog',
    'notification',
    'EmailVerificationToken',
    'Post',
    'WikiPage',
    'WikiCategory',
    'User',
  ]

  for (const model of deleteOrder) {
    try {
      // 使用原始 SQL 或 Prisma 删除
      await prisma.$executeRawUnsafe(`DELETE FROM "${model}"`)
      console.log(`[Integration Test] Cleaned table: ${model}`)
    } catch (error) {
      console.warn(`[Integration Test] Failed to clean table ${model}:`, error)
    }
  }

  console.log('[Integration Test] Database cleanup completed')
}

export interface TestUserCreated {
  user: User
  plainPassword: string
}

/**
 * 创建测试用户辅助函数
 */
export async function createTestUser(overrides?: {
  email?: string
  password?: string
  displayName?: string
  role?: 'user' | 'admin' | 'super_admin'
}) {
  const bcrypt = (await import('bcryptjs')).default

  const email = overrides?.email || `test_${Date.now()}@example.com`
  const password = overrides?.password || 'TestPassword123!'
  const displayName = overrides?.displayName || `TestUser_${Date.now()}`
  const role = overrides?.role || 'user'

  const passwordHash = await bcrypt.hash(password, PASSWORD_SALT_ROUNDS)

  const user = await prisma.$transaction(async (tx) => {
    const publicId = await allocateUserPublicId(tx)
    return tx.user.create({
      data: {
        publicId,
        email: email.toLowerCase().trim(),
        passwordHash,
        displayName,
        role,
        signature: '',
        bio: '',
        status: 'active',
      },
    })
  })

  return {
    user,
    plainPassword: password,
  }
}

/**
 * 创建认证 token 辅助函数
 */
export async function createTestToken(
  userUid: string,
  role: 'user' | 'admin' | 'super_admin' = 'user',
  expiresIn: SignOptions['expiresIn'] = '90d'
): Promise<string> {
  const jwt = (await import('jsonwebtoken')).default
  const JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_replace_with_random_string'
  const { createSessionVersion } = await import('../../src/server/utils/auth-session')
  const user = await prisma.user.findUnique({
    where: { uid: userUid },
    select: { passwordHash: true },
  })

  if (!user) {
    throw new Error(`Test user not found: ${userUid}`)
  }

  const token = jwt.sign(
    {
      uid: userUid,
      role,
      sessionVersion: createSessionVersion(user.passwordHash),
    },
    JWT_SECRET,
    { expiresIn }
  )

  return token
}

/**
 * 创建测试 Wiki 页面辅助函数
 */
export interface CreateTestWikiPageInput {
  slug?: string
  title?: string
  category?: string
  content?: string
  status?: 'draft' | 'pending' | 'published' | 'rejected'
  authorUid: string
}

export async function ensureTestWikiCategory(id: string, name?: string) {
  return prisma.wikiCategory.upsert({
    where: { id },
    update: {
      ...(name === undefined ? {} : { name }),
      deletedAt: null,
      deletedBy: null,
    },
    create: {
      id,
      name: name ?? id,
      description: '',
      order: 1000,
      requiresAdminEdit: false,
    },
  })
}

export async function createTestWikiPage(input: CreateTestWikiPageInput) {
  const slug = input.slug || `test-wiki-${Date.now()}`
  const title = input.title || `Test Wiki Page ${Date.now()}`
  const category = input.category || 'general'

  await ensureTestWikiCategory(category)

  const page = await prisma.wikiPage.create({
    data: {
      slug,
      title,
      titleKey: title.toLowerCase(),
      category,
      content: input.content || '# Test Content\n\nThis is a test wiki page.',
      tags: ['test'],
      status: input.status || 'published',
      lastEditorUid: input.authorUid,
    },
  })

  return page
}

/**
 * 创建测试帖子辅助函数
 */
export interface CreateTestPostInput {
  title?: string
  section?: string
  content?: string
  status?: 'draft' | 'pending' | 'published' | 'rejected'
  authorUid: string
}

export async function createTestPost(input: CreateTestPostInput) {
  const title = input.title || `Test Post ${Date.now()}`
  const section = input.section || 'general'

  await prisma.section.upsert({
    where: { id: section },
    update: {
      name: section,
    },
    create: {
      id: section,
      name: section,
      description: '',
    },
  })

  const post = await prisma.post.create({
    data: {
      slug: nextTestNumericSlug(),
      title,
      section,
      content: input.content || 'This is a test post content.',
      tags: ['test'],
      status: input.status || 'published',
      authorUid: input.authorUid,
    },
  })

  return post
}

export interface CreateTestGalleryInput {
  title?: string
  description?: string
  authorUid: string
  authorName?: string
  status?: 'draft' | 'pending' | 'published' | 'rejected'
  published?: boolean
}

export async function createTestGallery(input: CreateTestGalleryInput) {
  const title = input.title || `Test Gallery ${Date.now()}`
  const description = input.description || 'Test gallery'
  const authorName = input.authorName || 'Test Gallery Author'
  const status = input.status || (input.published === false ? 'draft' : 'published')
  const published = status === 'published'

  return prisma.gallery.create({
    data: {
      slug: nextTestNumericSlug(),
      title,
      description,
      authorUid: input.authorUid,
      authorName,
      status,
      published,
      publishedAt: published ? new Date() : null,
    },
  })
}

export interface CleanupTestMediaAssetsInput {
  ids?: string[]
  sessionIds?: string[]
  storageKeyPrefix?: string
  imageMapIds?: string[]
  imageMapIdPrefix?: string
  localUrlPrefix?: string
}

/** 统一按外键顺序清理测试创建的 MediaAsset 与关联 ImageMap。 */
export async function cleanupTestMediaAssets(input: CleanupTestMediaAssetsInput) {
  const assetFilters: Array<Record<string, unknown>> = []
  const ids = [...new Set(input.ids || [])]
  const sessionIds = [...new Set(input.sessionIds || [])]
  if (ids.length) assetFilters.push({ id: { in: ids } })
  if (sessionIds.length) assetFilters.push({ sessionId: { in: sessionIds } })
  if (input.storageKeyPrefix) {
    assetFilters.push({ storageKey: { startsWith: input.storageKeyPrefix } })
  }
  if (input.imageMapIdPrefix) {
    assetFilters.push({ imageMapId: { startsWith: input.imageMapIdPrefix } })
  }

  const matchedAssets = assetFilters.length
    ? await prisma.mediaAsset.findMany({
        where: { OR: assetFilters },
        select: { id: true, imageMapId: true },
      })
    : []

  const allAssetIds = [...new Set([...ids, ...matchedAssets.map((asset) => asset.id)])]
  const allMapIds = [
    ...new Set([
      ...(input.imageMapIds || []),
      ...matchedAssets.map((asset) => asset.imageMapId).filter((id): id is string => Boolean(id)),
    ]),
  ]

  if (allAssetIds.length) {
    await prisma.mediaAsset.deleteMany({ where: { id: { in: allAssetIds } } })
  }

  const mapFilters: Array<Record<string, unknown>> = []
  if (allMapIds.length) mapFilters.push({ id: { in: allMapIds } })
  if (input.imageMapIdPrefix) mapFilters.push({ id: { startsWith: input.imageMapIdPrefix } })
  if (input.localUrlPrefix) mapFilters.push({ localUrl: { startsWith: input.localUrlPrefix } })

  if (mapFilters.length) {
    await prisma.imageMap.deleteMany({ where: { OR: mapFilters } })
  }
}
