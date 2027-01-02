import type { Router } from 'express'
import { createRouter } from '../utils/typed-router'
import { requireAuth, requireAdmin, requireSuperAdmin } from '../middleware/auth'
import {
  imagePreferencePatchSchema,
  type ImagePreferencePatch,
} from '../schemas/image-preference.schema'
import { validateBody } from '../schemas'
import {
  getEmailVerificationConfig,
  setEmailVerificationConfig,
  toEmailVerificationPublicConfig,
  toEmailVerificationAdminConfig,
  isSemanticSearchEnabled,
  getRegistrationConfig,
  setRegistrationConfig,
  isRegistrationOpen,
  getSearchHotKeywordsConfig,
  setSearchHotKeywordsConfig,
  isSearchHotKeywordsEnabled,
  getTurnstilePublicConfig,
} from '../utils'
import { runtimeConfigService } from '../services/runtimeConfig.service'
import {
  getImagePreferenceCached,
  updateImagePreference,
} from '../services/imagePreference.service'
import {
  startSyncTask,
  getLatestSyncTask,
  getSyncTask,
  cancelSyncTask,
} from '../services/imageSyncService'

const router = createRouter()

// GET /api/config/gallery-access - Get gallery write access mode
router.get('/gallery-access', async (_req, res) => {
  try {
    res.json({ adminOnly: runtimeConfigService.getConfig().galleryAdminOnly })
  } catch (error) {
    console.error('Get gallery access mode error:', error)
    res.status(500).json({ error: '获取图集权限配置失败' })
  }
})

// GET /api/config/features - Get public runtime feature flags
router.get('/features', async (_req, res) => {
  try {
    res.json({
      semanticSearch: isSemanticSearchEnabled(),
      registrationEnabled: await isRegistrationOpen(),
      searchHotKeywordsEnabled: await isSearchHotKeywordsEnabled(),
    })
  } catch (error) {
    console.error('Get public features error:', error)
    res.status(500).json({ error: '获取站点功能配置失败' })
  }
})

// GET /api/config/turnstile - Get public Turnstile config
router.get('/turnstile', async (_req, res) => {
  try {
    res.json(getTurnstilePublicConfig())
  } catch (error) {
    console.error('Get turnstile config error:', error)
    res.status(500).json({ error: '获取人机验证配置失败' })
  }
})

// GET /api/config/admin-permissions - Get admin UI permission flags
router.get('/admin-permissions', requireAuth, requireSuperAdmin, async (_req, res) => {
  try {
    res.json({
      allowSuperAdminRoleChanges: runtimeConfigService.getConfig().allowSuperAdminManageSuperAdmins,
    })
  } catch (error) {
    console.error('Get admin permissions error:', error)
    res.status(500).json({ error: '获取后台权限配置失败' })
  }
})

// GET /api/config/registration/admin - Get account registration config
router.get('/registration/admin', requireAuth, requireSuperAdmin, async (_req, res) => {
  try {
    const config = await getRegistrationConfig()
    res.json(config)
  } catch (error) {
    console.error('Get registration config error:', error)
    res.status(500).json({ error: '获取注册配置失败' })
  }
})

// PATCH /api/config/registration - Update account registration config
router.patch('/registration', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const { enabled } = req.body as { enabled?: unknown }
    if (typeof enabled !== 'boolean') {
      res.status(400).json({ error: 'enabled 必须是布尔值' })
      return
    }

    const config = await setRegistrationConfig({ enabled })
    res.json({ success: true, config })
  } catch (error) {
    console.error('Update registration config error:', error)
    res.status(500).json({ error: '更新注册配置失败' })
  }
})

// GET /api/config/search-hot-keywords/admin - Get search hot keywords config
router.get('/search-hot-keywords/admin', requireAuth, requireSuperAdmin, async (_req, res) => {
  try {
    const config = await getSearchHotKeywordsConfig()
    res.json(config)
  } catch (error) {
    console.error('Get search hot keywords config error:', error)
    res.status(500).json({ error: '获取搜索热词配置失败' })
  }
})

// PATCH /api/config/search-hot-keywords - Update search hot keywords config
router.patch('/search-hot-keywords', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const { enabled } = req.body as { enabled?: unknown }
    if (typeof enabled !== 'boolean') {
      res.status(400).json({ error: 'enabled 必须是布尔值' })
      return
    }

    const config = await setSearchHotKeywordsConfig({ enabled })
    res.json({ success: true, config })
  } catch (error) {
    console.error('Update search hot keywords config error:', error)
    res.status(500).json({ error: '更新搜索热词配置失败' })
  }
})

// GET /api/config/email-verification - Get email verification feature config
router.get('/email-verification', async (_req, res) => {
  try {
    const config = await getEmailVerificationConfig()
    res.json(toEmailVerificationPublicConfig(config))
  } catch (error) {
    console.error('Get email verification config error:', error)
    res.status(500).json({ error: '获取邮箱验证配置失败' })
  }
})

// GET /api/config/email-verification/admin - Get full email verification config
router.get('/email-verification/admin', requireAuth, requireSuperAdmin, async (_req, res) => {
  try {
    const config = await getEmailVerificationConfig()
    res.json(toEmailVerificationAdminConfig(config))
  } catch (error) {
    console.error('Get email verification admin config error:', error)
    res.status(500).json({ error: '获取邮箱验证配置失败' })
  }
})

// PATCH /api/config/email-verification - Update email verification feature config
router.patch('/email-verification', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const body = req.body as Record<string, unknown>
    const {
      enabled,
      publicBaseUrl,
      tokenTtlMinutes,
      smtpHost,
      smtpPort,
      smtpSecure,
      smtpUser,
      smtpFrom,
      smtpPass,
      clearSmtpPass,
      verificationSubject,
      verificationTextBody,
      verificationHtmlBody,
      resetSubject,
      resetTextBody,
      resetHtmlBody,
    } = body

    if (typeof enabled !== 'boolean') {
      res.status(400).json({ error: 'enabled 必须是布尔值' })
      return
    }

    if (typeof smtpSecure !== 'boolean') {
      res.status(400).json({ error: 'smtpSecure 必须是布尔值' })
      return
    }

    const normalizedPublicBaseUrl = typeof publicBaseUrl === 'string' ? publicBaseUrl.trim() : ''
    const normalizedSmtpHost = typeof smtpHost === 'string' ? smtpHost.trim() : ''
    const normalizedSmtpFrom = typeof smtpFrom === 'string' ? smtpFrom.trim() : ''
    const normalizedSmtpUser = typeof smtpUser === 'string' ? smtpUser.trim() : ''
    const normalizedTokenTtlMinutes = Number(tokenTtlMinutes)
    const normalizedSmtpPort = Number(smtpPort)

    if (
      !Number.isInteger(normalizedTokenTtlMinutes) ||
      normalizedTokenTtlMinutes < 5 ||
      normalizedTokenTtlMinutes > 10080
    ) {
      res.status(400).json({ error: '验证链接有效期必须是 5 到 10080 分钟之间的整数' })
      return
    }

    if (
      !Number.isInteger(normalizedSmtpPort) ||
      normalizedSmtpPort < 1 ||
      normalizedSmtpPort > 65535
    ) {
      res.status(400).json({ error: 'SMTP 端口必须是 1 到 65535 之间的整数' })
      return
    }

    if (normalizedPublicBaseUrl) {
      try {
        const parsedBaseUrl = new URL(normalizedPublicBaseUrl)
        if (parsedBaseUrl.protocol !== 'http:' && parsedBaseUrl.protocol !== 'https:') {
          res.status(400).json({ error: '站点公网地址必须使用 http 或 https' })
          return
        }
      } catch {
        res.status(400).json({ error: '站点公网地址格式无效' })
        return
      }
    }

    if (enabled && (!normalizedPublicBaseUrl || !normalizedSmtpHost || !normalizedSmtpFrom)) {
      res.status(400).json({ error: '启用邮箱验证前请配置站点公网地址、SMTP Host 和发件人' })
      return
    }

    const config = await setEmailVerificationConfig({
      enabled,
      publicBaseUrl: normalizedPublicBaseUrl,
      tokenTtlMinutes: normalizedTokenTtlMinutes,
      smtpHost: normalizedSmtpHost,
      smtpPort: normalizedSmtpPort,
      smtpSecure,
      smtpUser: normalizedSmtpUser,
      smtpFrom: normalizedSmtpFrom,
      ...(typeof smtpPass === 'string' && smtpPass ? { smtpPass } : {}),
      ...(clearSmtpPass === true ? { smtpPass: '' } : {}),
      ...(typeof verificationSubject === 'string' ? { verificationSubject } : {}),
      ...(typeof verificationTextBody === 'string' ? { verificationTextBody } : {}),
      ...(typeof verificationHtmlBody === 'string' ? { verificationHtmlBody } : {}),
      ...(typeof resetSubject === 'string' ? { resetSubject } : {}),
      ...(typeof resetTextBody === 'string' ? { resetTextBody } : {}),
      ...(typeof resetHtmlBody === 'string' ? { resetHtmlBody } : {}),
    })
    res.json({ success: true, config: toEmailVerificationAdminConfig(config) })
  } catch (error) {
    console.error('Update email verification config error:', error)
    res.status(500).json({ error: '更新邮箱验证配置失败' })
  }
})

// GET /api/config/image-preference - Get image preference
router.get('/image-preference', async (_req, res) => {
  try {
    const preference = await getImagePreferenceCached()
    res.set('Cache-Control', 'no-store').json(preference)
  } catch (error) {
    console.error('Get image preference error:', error)
    res.status(500).json({ error: '获取图片偏好设置失败' })
  }
})

// PATCH /api/config/image-preference - Update image preference
router.patch(
  '/image-preference',
  requireAuth,
  requireAdmin,
  validateBody(imagePreferencePatchSchema),
  async (req, res) => {
    try {
      const patch = req.body as ImagePreferencePatch
      const result = await updateImagePreference(patch)
      if (!result) {
        res.status(400).json({ error: '请先配置并启用 S3 对象存储' })
        return
      }

      const { preference, strategyChanged } = result
      let syncTask = null
      if (patch.autoSync && strategyChanged && preference.strategy !== 'local') {
        try {
          syncTask = startSyncTask(preference.strategy)
        } catch (error) {
          console.error('[Config] 自动启动同步任务失败:', error)
        }
      }

      res.json({
        success: true,
        preference,
        syncTask: syncTask
          ? {
              id: syncTask.id,
              status: syncTask.status,
              strategy: syncTask.strategy,
              total: syncTask.total,
            }
          : null,
      })
    } catch (error) {
      console.error('Update image preference error:', error)
      res.status(500).json({ error: '更新图片偏好设置失败' })
    }
  }
)

// GET /api/config/image-sync - Get image sync task status
router.get('/image-sync', requireAuth, requireAdmin, async (req, res) => {
  res.set('Cache-Control', 'no-store')
  try {
    const { taskId, strategy } = req.query
    if (taskId !== undefined && typeof taskId !== 'string') {
      res.status(400).json({ error: '同步任务 ID 不正确' })
      return
    }
    if (!taskId && strategy !== undefined && strategy !== 's3' && strategy !== 'external') {
      res.status(400).json({ error: '请指定有效的同步策略: s3 或 external' })
      return
    }

    const task = taskId
      ? getSyncTask(taskId)
      : getLatestSyncTask(strategy === 's3' || strategy === 'external' ? strategy : undefined)

    if (!task) {
      res.json({ task: null })
      return
    }

    res.json({
      task: {
        id: task.id,
        status: task.status,
        strategy: task.strategy,
        total: task.total,
        processed: task.processed,
        succeeded: task.succeeded,
        failed: task.failed,
        errors: task.errors.slice(0, 20), // 只返回前20个错误
        startedAt: task.startedAt.toISOString(),
        completedAt: task.completedAt?.toISOString(),
        progress:
          task.status === 'completed'
            ? 100
            : task.total > 0
              ? Math.round((task.processed / task.total) * 100)
              : 0,
      },
    })
  } catch (error) {
    console.error('Get image sync status error:', error)
    res.status(500).json({ error: '获取同步状态失败' })
  }
})

// POST /api/config/image-sync - Start image sync task manually
router.post('/image-sync', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { strategy } = req.body as { strategy?: 's3' | 'external' }

    if (!strategy || (strategy !== 's3' && strategy !== 'external')) {
      res.status(400).json({ error: '请指定有效的同步策略: s3 或 external' })
      return
    }

    const task = startSyncTask(strategy)

    res.json({
      success: true,
      task: {
        id: task.id,
        status: task.status,
        strategy: task.strategy,
        total: task.total,
      },
    })
  } catch (error) {
    console.error('Start image sync error:', error)
    const message = error instanceof Error ? error.message : '启动同步任务失败'
    res.status(500).json({ error: message })
  }
})

// DELETE /api/config/image-sync/:taskId - Cancel image sync task
router.delete('/image-sync/:taskId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { taskId } = req.params

    const success = cancelSyncTask(taskId)

    if (!success) {
      res.status(400).json({ error: '任务不存在或已完成/失败' })
      return
    }

    res.json({ success: true })
  } catch (error) {
    console.error('Cancel image sync error:', error)
    res.status(500).json({ error: '取消同步任务失败' })
  }
})

export function registerConfigRoutes(app: Router) {
  app.use('/api/config', router)
}
