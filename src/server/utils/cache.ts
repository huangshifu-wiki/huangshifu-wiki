/**
 * 内存缓存工具 - 用于优化 API 响应时间
 * 支持 TTL、自动清理和统计信息
 */

import NodeCache from 'node-cache'
import { runtimeConfigService } from '../services/runtimeConfig.service'

interface CacheStats {
  hits: number
  misses: number
  size: number
  maxSize: number
  hitRate: number
}

const NAMESPACE_QUOTA_RATIO = 0.4

class EnhancedCache {
  private cache: NodeCache
  private hits = 0
  private misses = 0
  private readonly explicitMaxKeys?: number

  constructor(options?: { stdTTL?: number; maxKeys?: number; checkperiod?: number }) {
    const stdTTL = typeof options === 'object' ? (options.stdTTL ?? 300) : 300
    this.explicitMaxKeys = typeof options === 'object' ? options.maxKeys : undefined
    const checkperiod = typeof options === 'object' ? (options.checkperiod ?? 60) : 60

    // 上限不传给 NodeCache，由本类在 set 时按运行时配置动态控制（可即时生效）
    this.cache = new NodeCache({
      stdTTL,
      checkperiod,
      useClones: false,
    })
  }

  private get maxKeys(): number {
    return this.explicitMaxKeys ?? runtimeConfigService.getConfig().cacheMaxKeys
  }

  private evictToMaxKeys(): void {
    const maxKeys = this.maxKeys
    while (this.cache.getStats().keys >= maxKeys) {
      const oldest = this.cache.keys()[0]
      if (oldest === undefined) break
      this.cache.del(oldest)
    }
  }

  get<T>(key: string): T | undefined {
    const value = this.cache.get<T>(key)
    if (value === undefined) {
      this.misses++
      return undefined
    }
    this.hits++
    return value
  }

  set<T>(key: string, value: T, ttl?: number): boolean {
    this.evictToMaxKeys()
    if (this.isNamespaceOverQuota(key)) {
      this.evictOldestInNamespace(key)
    }
    return ttl !== undefined ? this.cache.set(key, value, ttl) : this.cache.set(key, value)
  }

  delete(key: string): number {
    return this.cache.del(key)
  }

  invalidateByPrefix(prefix: string): number {
    const keys = this.cache.keys().filter((k) => k.startsWith(prefix))
    if (keys.length === 0) return 0
    return this.cache.del(keys)
  }

  clear(): void {
    this.cache.flushAll()
    this.hits = 0
    this.misses = 0
  }

  has(key: string): boolean {
    return this.cache.has(key)
  }

  getStats(): CacheStats {
    const total = this.hits + this.misses
    return {
      hits: this.hits,
      misses: this.misses,
      size: this.cache.keys().length,
      maxSize: this.maxKeys,
      hitRate: total > 0 ? this.hits / total : 0,
    }
  }

  getNativeStats(): NodeCache.Stats {
    return this.cache.getStats()
  }

  static generateKey(prefix: string, ...parts: (string | number | boolean | undefined)[]): string {
    return `${prefix}:${parts.filter((p) => p !== undefined).join(':')}`
  }

  private getNamespacePrefix(key: string): string {
    const colonIndex = key.indexOf(':')
    return colonIndex > 0 ? key.slice(0, colonIndex) : ''
  }

  private isNamespaceOverQuota(key: string): boolean {
    const prefix = this.getNamespacePrefix(key)
    if (!prefix) return false
    const quota = Math.floor(this.maxKeys * NAMESPACE_QUOTA_RATIO)
    // 总键数低于配额时任何命名空间都不可能超配额；getStats() 为 O(1) 计数，避免每条 set 都做 O(n) 全量扫描
    if (this.cache.getStats().keys < quota) return false
    const keys = this.cache.keys().filter((k) => k.startsWith(prefix + ':'))
    return keys.length >= quota
  }

  private evictOldestInNamespace(key: string): void {
    const prefix = this.getNamespacePrefix(key)
    if (!prefix) return
    const nsKeys = this.cache
      .keys()
      .filter((k) => k.startsWith(prefix + ':'))
      .sort((a, b) => {
        const tA = this.cache.getTtl(a)
        const tB = this.cache.getTtl(b)
        return (tA ?? 0) - (tB ?? 0)
      })
    if (nsKeys.length > 0) {
      this.cache.del(nsKeys[0])
    }
  }
}

export const enhancedCache = new EnhancedCache({
  stdTTL: 300,
  checkperiod: 60,
})

export function invalidateMusicContentCaches() {
  enhancedCache.invalidateByPrefix('music_list:')
  enhancedCache.invalidateByPrefix('album_list:')
  enhancedCache.invalidateByPrefix('search:')
}
let mediaDeliveryCacheGeneration = 0

export function getMediaDeliveryCacheGeneration() {
  return mediaDeliveryCacheGeneration
}

export function invalidateMediaDeliveryCaches() {
  // Generation is part of public media cache keys, so an in-flight request
  // cannot repopulate the currently visible cache with an earlier URL.
  mediaDeliveryCacheGeneration++
}

export function invalidateTicketListingCaches() {
  enhancedCache.invalidateByPrefix('ticket_listing_list:')
}

export const CACHE_KEYS = {
  ANNOUNCEMENT_LATEST: 'announcement:latest',
  AUTH_USER: 'auth:user',
  WIKI_LIST: 'wiki:list',
  WIKI_PAGE: 'wiki:page',
  WIKI_RECOMMENDED: 'wiki:recommended',
  SITE_CONFIG: 'site:config',
  MUSIC_PLAY_URL: 'music:playUrl',
} as const

export { EnhancedCache }

export const CACHE_TTL_SEC = {
  ANNOUNCEMENT: 60,
  AUTH_USER: 300,
  WIKI_LIST: 120,
  WIKI_PAGE: 180,
  WIKI_RECOMMENDED: 60,
  SITE_CONFIG: 300,
  MUSIC_PLAY_URL: 600,
} as const
