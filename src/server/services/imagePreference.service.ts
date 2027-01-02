import { prisma } from '../prisma'
import {
  imageStorageStrategySchema,
  type ImagePreferencePatch,
} from '../schemas/image-preference.schema'
import { isS3Configured } from '../s3/s3Service'
import {
  CACHE_KEYS,
  CACHE_TTL_SEC,
  enhancedCache,
  invalidateMediaDeliveryCaches,
} from '../utils/cache'

const CONFIG_KEY = 'image_preference'
const CACHE_KEY = `${CACHE_KEYS.SITE_CONFIG}:${CONFIG_KEY}`

export type ImagePreference = Readonly<{
  strategy: NonNullable<ImagePreferencePatch['strategy']>
  fallback: boolean
}>

// 串行处理未命中的读取和写入，避免慢查询覆盖新缓存、并发 PATCH 丢失字段。
let pendingOperation: Promise<unknown> = Promise.resolve()
function runInOrder<T>(operation: () => Promise<T>): Promise<T> {
  const result = pendingOperation.then(operation, operation)
  pendingOperation = result
  return result
}

async function readImagePreference(): Promise<ImagePreference> {
  const row = await prisma.siteConfig.findUnique({
    where: { key: CONFIG_KEY },
    select: { value: true },
  })
  const value = row?.value
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return {
      strategy: imageStorageStrategySchema.safeParse(value.strategy).data ?? 'local',
      fallback: typeof value.fallback === 'boolean' ? value.fallback : true,
    }
  }
  return { strategy: 'local', fallback: true }
}

export async function getImagePreferenceCached(): Promise<ImagePreference> {
  return (
    enhancedCache.get<ImagePreference>(CACHE_KEY) ??
    runInOrder(async () => {
      const cached = enhancedCache.get<ImagePreference>(CACHE_KEY)
      if (cached) return cached

      const preference = await readImagePreference()
      enhancedCache.set(CACHE_KEY, preference, CACHE_TTL_SEC.SITE_CONFIG)
      return preference
    })
  )
}

export function updateImagePreference(patch: ImagePreferencePatch) {
  return runInOrder(async () => {
    const current = await readImagePreference()
    const preference: ImagePreference = {
      strategy: patch.strategy ?? current.strategy,
      fallback: patch.fallback ?? current.fallback,
    }
    const strategyChanged = preference.strategy !== current.strategy
    if (strategyChanged && preference.strategy === 's3' && !isS3Configured()) return null

    await prisma.siteConfig.upsert({
      where: { key: CONFIG_KEY },
      update: { value: preference },
      create: { key: CONFIG_KEY, value: preference },
    })
    enhancedCache.set(CACHE_KEY, preference, CACHE_TTL_SEC.SITE_CONFIG)
    if (strategyChanged || preference.fallback !== current.fallback) {
      invalidateMediaDeliveryCaches()
    }
    return { preference, strategyChanged }
  })
}
