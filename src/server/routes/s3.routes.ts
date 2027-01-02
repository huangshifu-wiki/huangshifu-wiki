import type { Router } from 'express'
import { requireAuth, requireAdmin } from '../middleware/auth'
import { getPublicConfig } from '../s3/s3Service'
import { createRouter } from '../utils/typed-router'

const router = createRouter()

router.get('/config', requireAuth, requireAdmin, async (_req, res) => {
  try {
    res.set('Cache-Control', 'no-store').json(getPublicConfig())
  } catch (error) {
    console.error('[S3] 获取配置失败:', error)
    res.status(500).json({ error: '获取 S3 配置失败' })
  }
})

export function registerS3Routes(app: Router) {
  app.use('/api/s3', router)
}
