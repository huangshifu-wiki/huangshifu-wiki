import './src/server/env'
import { isTestRuntime } from './src/server/utils/runtimeEnv'

const isTestEnv = isTestRuntime()

import express, { Request, Response, NextFunction } from 'express'
import compression from 'compression'
import cookieParser from 'cookie-parser'
import helmet from 'helmet'
import cors from 'cors'
import fs from 'fs'
import net from 'net'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'
import multer from 'multer'
import { initSensitiveWords } from './src/lib/sensitiveWordFilter'
import { prisma } from './src/server/prisma'
import { logger } from './src/server/utils/logger'
import { authMiddleware } from './src/server/middleware/auth'
import { csrfMiddleware } from './src/server/middleware/csrf'
import { requestLoggerMiddleware } from './src/server/middleware/requestLogger'
import {
  applyRateLimitConfig,
  globalLimiter,
  isRateLimitDisabledInDevelopment,
} from './src/server/middleware/rateLimiter'
import { registerRegionRoutes } from './src/server/location/routes'
import { registerExifRoutes } from './src/server/location/exifRoutes'
import { registerAuthRoutes } from './src/server/routes/auth.routes'
import { registerUsersRoutes } from './src/server/routes/users.routes'
import { registerApiKeysRoutes } from './src/server/routes/api-keys.routes'
import { registerWikiRoutes } from './src/server/routes/wiki.routes'
import { registerPostsRoutes } from './src/server/routes/posts.routes'
import { registerGalleriesRoutes } from './src/server/routes/galleries.routes'
import { registerEventsRoutes } from './src/server/routes/events.routes'
import { registerVideosRoutes } from './src/server/routes/videos.routes'
import { registerTicketListingsRoutes } from './src/server/routes/ticket-listings.routes'
import { registerMusicRoutes } from './src/server/routes/music.routes'
import { registerAlbumsRoutes } from './src/server/routes/albums.routes'
import { registerSearchRoutes } from './src/server/routes/search.routes'
import { registerAdminRoutes } from './src/server/routes/admin.routes'
import { registerNotificationsRoutes } from './src/server/routes/notifications.routes'
import { registerFavoritesRoutes } from './src/server/routes/favorites.routes'
import { registerSectionsRoutes } from './src/server/routes/sections.routes'
import { registerAnnouncementsRoutes } from './src/server/routes/announcements.routes'
import { registerImageMapsRoutes } from './src/server/routes/image-maps.routes'
import { registerConfigRoutes } from './src/server/routes/config.routes'
import { registerS3Routes } from './src/server/routes/s3.routes'
import { getS3BaseUrl } from './src/server/s3/s3Service'
import { registerMusicSongRoutes } from './src/server/routes/music-song.routes'
import { registerUploadRoutes } from './src/server/routes/uploads.routes'
import { registerSetupRoutes } from './src/server/routes/setup.routes'
import { registerSeoRoutes } from './src/server/routes/seo.routes'
import { SEARCH_IMAGE_MAX_FILE_SIZE_MB, UPLOAD_MAX_FILE_SIZE_MB } from './src/lib/uploadLimits'
import { registerAdminSystemRoutes } from './src/server/routes/admin.system.routes'
import { registerAdminMediaRoutes } from './src/server/routes/admin.media.routes'
import { cloudSyncService } from './src/server/services/cloudSyncService'
import { variantGenerator } from './src/server/services/variantGenerator'
import {
  cleanupExpiredUploadSessions,
  garbageCollectRetiredMedia,
} from './src/server/services/mediaLifecycle.service'
import { rateLimitConfigService } from './src/server/services/rateLimitConfig.service'
import { runtimeConfigService } from './src/server/services/runtimeConfig.service'
import { secretsConfigService } from './src/server/services/secretsConfig.service'
import { isSemanticSearchEnabled } from './src/server/utils'
import {
  injectHtmlBootstrapState,
  shouldBypassProductionStaticHtml,
  SPA_FALLBACK_PATH,
} from './src/server/utils/htmlShell'
import { getRobotsDirective, isDocumentPath } from './src/server/utils'
import type { AuthenticatedRequest } from './src/server/types'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const app = express()
app.set('trust proxy', 1)

app.get('/healthz', async (_req, res) => {
  let dbStatus = 'ok'
  try {
    await prisma.$queryRaw`SELECT 1`
  } catch {
    dbStatus = 'error'
  }
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    version: process.env.npm_package_version || 'unknown',
    db: dbStatus,
  })
})

const uploadsDir = process.env.UPLOADS_PATH || path.join(__dirname, 'uploads')
fs.mkdirSync(uploadsDir, { recursive: true, mode: 0o755 })
const backupsDir = path.join(__dirname, 'backups')
fs.mkdirSync(backupsDir, { recursive: true })

const DEFAULT_PORT = Number(process.env.PORT) || 3003
const DEFAULT_HMR_PORT = Number(process.env.VITE_HMR_PORT) || 24678
const CORS_ORIGIN = process.env.CORS_ORIGIN || ''

// 静态缓存策略：哈希产物内容不变可长期缓存；HTML、上传文件及 public 无哈希文件必须重新验证
const CACHE_CONTROL_IMMUTABLE = 'public, max-age=31536000, immutable'
const CACHE_CONTROL_REVALIDATE = 'no-cache'

function parseCorsOrigins(envValue: string): string[] {
  return envValue
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function isDevLocalOrPrivateOrigin(origin: string): boolean {
  try {
    const { protocol, hostname } = new URL(origin)
    if (protocol !== 'http:' && protocol !== 'https:') {
      return false
    }

    const normalizedHostname = hostname.replace(/^\[|\]$/g, '').toLowerCase()
    if (normalizedHostname === 'localhost' || normalizedHostname === '::1') {
      return true
    }

    if (net.isIP(normalizedHostname) === 4) {
      if (
        normalizedHostname.startsWith('127.') ||
        normalizedHostname.startsWith('10.') ||
        normalizedHostname.startsWith('192.168.')
      ) {
        return true
      }

      const ipv4_172_match = normalizedHostname.match(/^172\.(\d{1,3})\./)
      if (ipv4_172_match) {
        const secondOctet = Number(ipv4_172_match[1])
        if (secondOctet >= 16 && secondOctet <= 31) {
          return true
        }
      }
    }

    if (
      net.isIP(normalizedHostname) === 6 &&
      (normalizedHostname.startsWith('fc') || normalizedHostname.startsWith('fd'))
    ) {
      return true
    }

    return false
  } catch {
    return false
  }
}

const CORS_MAX_AGE = 86400

async function findAvailablePort(preferredPort: number, host = '0.0.0.0'): Promise<number> {
  const maxAttempts = 20

  for (let offset = 0; offset < maxAttempts; offset++) {
    const port = preferredPort + offset
    const isAvailable = await new Promise<boolean>((resolve, reject) => {
      const tester = net.createServer()

      tester.once('error', (error: NodeJS.ErrnoException) => {
        if (error.code === 'EADDRINUSE') {
          resolve(false)
          return
        }

        reject(error)
      })

      tester.once('listening', () => {
        tester.close((closeError) => {
          if (closeError) {
            reject(closeError)
            return
          }
          resolve(true)
        })
      })

      tester.listen(port, host)
    })

    if (isAvailable) {
      return port
    }
  }

  throw new Error(`No available port found starting from ${preferredPort}`)
}

app.use('/api/users/me/api-keys', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  next()
})

if (CORS_ORIGIN) {
  const origins = parseCorsOrigins(CORS_ORIGIN)
  if (origins.length === 1 && origins[0] === '*') {
    throw new Error('CORS_ORIGIN=* is not allowed in production. Use specific origins.')
  }
  app.use(
    cors({
      origin: origins.length === 1 ? origins[0] : origins,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-XSRF-TOKEN'],
      maxAge: CORS_MAX_AGE,
      preflightContinue: false,
      optionsSuccessStatus: 204,
    })
  )
} else {
  const devOriginsEnv = process.env.DEV_CORS_ORIGINS
  const allowedOrigins = devOriginsEnv ? parseCorsOrigins(devOriginsEnv) : []
  app.use(
    cors({
      origin: (origin, callback) => {
        if (
          !origin ||
          allowedOrigins.includes(origin) ||
          (!devOriginsEnv && isDevLocalOrPrivateOrigin(origin))
        ) {
          callback(null, true)
        } else {
          callback(null, false)
        }
      },
      credentials: true,
      maxAge: CORS_MAX_AGE,
    })
  )
}

applyRateLimitConfig(await rateLimitConfigService.loadConfigFromDB())

app.use(globalLimiter)

if (!isTestEnv && isRateLimitDisabledInDevelopment()) {
  logger.warn('DEV_DISABLE_RATE_LIMIT=true, request rate limiting is disabled in development')
}

app.use(
  helmet({
    contentSecurityPolicy: false,
    // 为了支持音乐播放而关闭
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: true,
  })
)

// 启用 gzip 压缩 - 优化传输性能
app.use(
  compression({
    level: 6,
    filter: (req, res) => {
      if (req.headers['x-no-compression']) {
        return false
      }
      const contentType = (res.getHeader('Content-Type') as string | undefined) || ''
      if (/\bimage\/|\/pdf$|\.gz$|\.br$|\.zip$/i.test(contentType)) {
        return false
      }
      return compression.filter(req, res)
    },
    threshold: 1024,
  })
)

// SEO 路由（robots.txt / sitemap.xml）必须在静态资源与 SPA fallback 之前注册，
// 否则生产环境会被 dist/index.html 抢先响应这些路径
registerSeoRoutes(app)

// 文档响应附加 X-Robots-Tag，在首个 SPA 壳返回时保护私有页与筛选页；
// 详情资源是否存在仍由客户端详情 SEO 处理（本站不引入 SSR）
app.use((req, res, next) => {
  if (isDocumentPath(req.path)) {
    res.setHeader('X-Robots-Tag', getRobotsDirective(req.path, Object.keys(req.query).length > 0))
  }
  next()
})

// 生产环境静态资源服务 - 必须在 compression 之后
if (process.env.NODE_ENV === 'production') {
  const distPath = path.join(process.cwd(), 'dist')

  // dist/assets/ 下均为 Vite 哈希产物（见 vite.config.ts 输出配置）；public/ 原样拷贝在根目录，无 hash
  function isHashedBuildAsset(filePath: string): boolean {
    return filePath.includes(`${path.sep}assets${path.sep}`)
  }

  const staticMiddleware = express.static(distPath, {
    index: false,
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.js')) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8')
      } else if (filePath.endsWith('.css')) {
        res.setHeader('Content-Type', 'text/css; charset=utf-8')
      } else if (filePath.endsWith('.html')) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
      }
      if (filePath.match(/\.(woff2?|ttf|otf|eot|svg)$/)) {
        res.setHeader('Access-Control-Allow-Origin', '*')
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
      }
      // 哈希产物可长期缓存；无哈希文件必须重新验证，否则更新后客户端长期命中旧文件
      res.setHeader(
        'Cache-Control',
        isHashedBuildAsset(filePath) ? CACHE_CONTROL_IMMUTABLE : CACHE_CONTROL_REVALIDATE
      )
    },
  })

  app.use((req, res, next) => {
    if (shouldBypassProductionStaticHtml(req.path)) {
      next()
      return
    }
    staticMiddleware(req, res, next)
  })
}

app.use(express.json({ limit: '1mb' }))
app.use(express.urlencoded({ extended: true, limit: '1mb' }))
app.use(cookieParser())

// 请求超时中间件：常规接口 30 秒，需认证的大文件上传与恢复路由放宽至 5 分钟
function isLongUploadRoute(pathname: string): boolean {
  return (
    (pathname.startsWith('/api/uploads/sessions/') && pathname.endsWith('/files')) ||
    pathname.startsWith('/api/admin/backup/restore')
  )
}
app.use((req, res, next) => {
  const timeoutMs = isLongUploadRoute(req.path) ? 300_000 : 30_000
  res.setTimeout(timeoutMs, () => {
    if (!res.headersSent) {
      res.sendStatus(503)
    }
  })
  next()
})

app.use(authMiddleware)
app.use(csrfMiddleware)
app.use(requestLoggerMiddleware)

// 静态文件服务 - 必须在路由注册之前
app.use(
  '/uploads',
  express.static(uploadsDir, {
    // 上传文件可能被覆盖、删除或重建变体，必须重新验证而非长期缓存
    setHeaders: (res) => {
      res.setHeader('Cache-Control', CACHE_CONTROL_REVALIDATE)
    },
  })
)
app.use('/uploads', (_req, res) => {
  res.status(404).end()
})

registerRegionRoutes(app)
registerExifRoutes(app)
registerSetupRoutes(app)
registerAuthRoutes(app)
registerUsersRoutes(app)
registerApiKeysRoutes(app)
registerWikiRoutes(app)
registerPostsRoutes(app)
registerGalleriesRoutes(app)
registerTicketListingsRoutes(app)
registerEventsRoutes(app)
registerVideosRoutes(app)
registerMusicRoutes(app)
registerAlbumsRoutes(app)
registerSearchRoutes(app)
// 运行时配置需在 embeddings 路由注册决策（依赖语义搜索开关）前加载完成；
// 失败时回退默认值，不阻塞启动。search 路由在请求时惰性读取配置，不受此影响。
await runtimeConfigService.init()
await secretsConfigService.init()
cloudSyncService.start()
if (isSemanticSearchEnabled()) {
  const { registerEmbeddingsRoutes } = await import('./src/server/routes/embeddings.routes')
  registerEmbeddingsRoutes(app)
} else {
  logger.info('Semantic search is disabled; embeddings routes are not registered')
}
registerAdminSystemRoutes(app)
registerAdminMediaRoutes(app)
registerAdminRoutes(app)
registerNotificationsRoutes(app)
registerFavoritesRoutes(app)
registerSectionsRoutes(app)
registerAnnouncementsRoutes(app)
registerImageMapsRoutes(app)
registerConfigRoutes(app)
registerS3Routes(app)
registerMusicSongRoutes(app)
registerUploadRoutes(app)

app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      const limitMb = req.path.startsWith('/api/search/by-image')
        ? SEARCH_IMAGE_MAX_FILE_SIZE_MB
        : UPLOAD_MAX_FILE_SIZE_MB
      res.status(413).json({ error: `上传文件不能超过 ${limitMb}MB` })
      return
    }
    res.status(400).json({ error: err.message || '上传参数不合法' })
    return
  }

  if (err.message?.includes('仅支持')) {
    res.status(400).json({ error: err.message })
    return
  }
  const statusCode = (err as Error & { statusCode?: unknown }).statusCode
  if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
    res.status(statusCode).json({ error: err.message })
    return
  }

  logger.error({ err: err }, 'Unhandled server error')
  res.status(500).json({ error: '服务器内部错误' })
})

async function startServer() {
  const isProduction = process.env.NODE_ENV === 'production'
  const port = await findAvailablePort(DEFAULT_PORT)
  const hmrPort = isProduction ? null : await findAvailablePort(DEFAULT_HMR_PORT, '127.0.0.1')
  if (port !== DEFAULT_PORT) {
    logger.warn(
      {
        requestedPort: DEFAULT_PORT,
        actualPort: port,
      },
      'Preferred port is busy, falling back to next available port'
    )
  }
  if (hmrPort !== null && hmrPort !== DEFAULT_HMR_PORT) {
    logger.warn(
      {
        requestedPort: DEFAULT_HMR_PORT,
        actualPort: hmrPort,
      },
      'Preferred Vite HMR port is busy, falling back to next available port'
    )
  }

  app.use((_req, res, next) => {
    const nonce = crypto.randomBytes(16).toString('base64')
    res.locals.nonce = nonce

    const s3Base = getS3BaseUrl()
    const s3ImageSource = s3Base ? ` ${new URL(s3Base).origin}` : ''
    const directives: string[] = [
      "default-src 'self'",
      isProduction
        ? `script-src 'self' 'nonce-${nonce}' 'unsafe-eval' https://*.amap.com https://challenges.cloudflare.com`
        : `script-src 'self' 'unsafe-inline' 'unsafe-eval' https://*.amap.com https://challenges.cloudflare.com`,
      isProduction
        ? `style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.tailwindcss.com`
        : `style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.tailwindcss.com`,
      "font-src 'self' data:",
      `img-src 'self' data: blob: https://*.amap.com https://*.gaode.com http://*.music.126.net https://*.music.126.net http://music.163.com https://music.163.com http://*.music.163.com https://*.music.163.com https://picsum.photos https://*.picsum.photos https://fastly.picsum.photos https://*.googleusercontent.com${s3ImageSource}`,
      "connect-src 'self' https://*.amap.com http://music.163.com https://music.163.com http://*.music.163.com https://*.music.163.net http://*.music.126.net https://*.music.126.net https://analysis.chatglm.cn https://gator.volces.com https://picsum.photos https://*.picsum.photos https://fastly.picsum.photos https://*.googleusercontent.com https://challenges.cloudflare.com wss://localhost:* ws://localhost:*",
      "worker-src 'self' blob:",
      "media-src 'self' http://music.163.com https://music.163.com http://*.music.163.com https://*.music.163.com http://*.music.126.net https://*.music.126.net https://*.tc.qq.com https://*.stream.qqmusic.qq.com https://*.kugou.com https://*.kuwo.cn",
      'frame-src https://open.weixin.qq.com https://challenges.cloudflare.com',
    ]

    res.setHeader('Content-Security-Policy', directives.join('; '))
    next()
  })
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite')
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        strictPort: false,
        hmr: {
          host: '127.0.0.1',
          port: hmrPort!,
          clientPort: hmrPort!,
        },
      },
      appType: 'custom',
    })
    // public 中的 Markdown 显式声明 UTF-8，避免浏览器按本地默认编码显示中文。
    const markdownMiddleware = express.static(path.join(process.cwd(), 'public'), {
      index: false,
      redirect: false,
      setHeaders: (res) => {
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8')
        res.setHeader('Cache-Control', CACHE_CONTROL_REVALIDATE)
      },
    })
    app.use((req, res, next) => {
      if (req.path.toLowerCase().endsWith('.md')) {
        markdownMiddleware(req, res, next)
      } else {
        next()
      }
    })
    app.use(vite.middlewares)
    app.get(SPA_FALLBACK_PATH, async (req: AuthenticatedRequest, res, next) => {
      try {
        const htmlPath = path.join(process.cwd(), 'index.html')
        let html = await fs.promises.readFile(htmlPath, 'utf-8')
        html = injectHtmlBootstrapState(html, {
          authUid: req.authUser?.uid ?? null,
        })
        html = await vite.transformIndexHtml(req.originalUrl, html)
        res.setHeader('Cache-Control', CACHE_CONTROL_REVALIDATE)
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.status(200).send(html)
      } catch (error) {
        vite.ssrFixStacktrace(error as Error)
        next(error)
      }
    })
  } else {
    // SPA fallback - 所有未匹配的路由返回 index.html（注入 CSP nonce）
    app.get(SPA_FALLBACK_PATH, (req: AuthenticatedRequest, res) => {
      const distPath = path.join(process.cwd(), 'dist')
      const htmlPath = path.join(distPath, 'index.html')
      fs.readFile(htmlPath, 'utf-8', (err, html) => {
        if (err) {
          res.status(500).send('Internal Server Error')
          return
        }
        html = injectHtmlBootstrapState(html, {
          authUid: req.authUser?.uid ?? null,
          nonce: res.locals.nonce as string | undefined,
        })
        // HTML 必须重新验证，避免浏览器/CDN 缓存旧壳导致拿不到新资源引用
        res.setHeader('Cache-Control', CACHE_CONTROL_REVALIDATE)
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.send(html)
      })
    })
  }

  const server = app.listen(port, '0.0.0.0', () => {
    logger.info(`Server running on http://localhost:${port}`)

    // Avoid noisy startup failures in development when local model cache is incomplete.
    if (isProduction && isSemanticSearchEnabled()) {
      import('./src/server/vector/clipEmbedding').then(({ warmup }) => warmup()).catch(() => {})
    }

    // 媒体生命周期清理：递归 setTimeout，间隔随运行时配置即时生效
    let mediaLifecycleTimer: NodeJS.Timeout | null = null
    const scheduleMediaLifecycle = () => {
      mediaLifecycleTimer = setTimeout(async () => {
        try {
          await cleanupExpiredUploadSessions(100)
          await garbageCollectRetiredMedia(100)
        } catch (error) {
          logger.error({ err: error }, 'Media lifecycle cleanup failed')
        } finally {
          scheduleMediaLifecycle()
        }
      }, runtimeConfigService.getConfig().mediaCleanupIntervalMs)
    }
    scheduleMediaLifecycle()

    // 编辑锁清理：递归 setTimeout，间隔随运行时配置即时生效
    let editLockCleanupTimer: NodeJS.Timeout | null = null
    const scheduleEditLockCleanup = () => {
      editLockCleanupTimer = setTimeout(async () => {
        try {
          await prisma.editLock.deleteMany({
            where: { expiresAt: { lt: new Date() } },
          })
        } catch (error) {
          logger.error({ err: error }, 'Clean up expired edit locks failed')
        }
        scheduleEditLockCleanup()
      }, runtimeConfigService.getConfig().editLockCleanupIntervalMs)
    }
    scheduleEditLockCleanup()

    function shutdown(signal: string): void {
      logger.info({ signal }, 'Starting graceful shutdown')

      cloudSyncService.stop()
      variantGenerator.stop()

      server.close(() => {
        logger.info('HTTP server closed')

        Promise.allSettled([prisma.$disconnect()]).then(() => {
          if (editLockCleanupTimer) {
            clearTimeout(editLockCleanupTimer)
          }
          if (mediaLifecycleTimer) {
            clearTimeout(mediaLifecycleTimer)
          }
          logger.info('Graceful shutdown complete')
          process.exit(0)
        })
      })

      setTimeout(() => {
        logger.warn('Forced shutdown after timeout')
        process.exit(1)
      }, 10_000)
    }

    process.on('SIGTERM', () => shutdown('SIGTERM'))
    process.on('SIGINT', () => shutdown('SIGINT'))
  })
}

await initSensitiveWords()

if (!isTestEnv) {
  // 未捕获的 rejection 只记录不退出：单个瞬时 native 异步错误不应打挂全站
  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason }, 'Unhandled promise rejection')
  })
  // uncaughtException 后进程状态不可信，记录结构化日志后退出，交给容器重启兜底
  process.on('uncaughtException', (err) => {
    logger.error({ err }, 'Uncaught exception, exiting')
    process.exit(1)
  })

  startServer().catch((error) => {
    logger.error({ err: error }, 'Failed to start server')
    process.exit(1)
  })
}

export { app, prisma, uploadsDir, backupsDir }
