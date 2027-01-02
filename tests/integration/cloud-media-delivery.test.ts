import { randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import fs from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { cloudSyncService } from '../../src/server/services/cloudSyncService'
import {
  getImagePreferenceCached,
  updateImagePreference,
} from '../../src/server/services/imagePreference.service'
import {
  createOrReuseUploadedAsset,
  ensureMediaAssetForImageMap,
} from '../../src/server/services/mediaAssetService'
import { runtimeConfigService } from '../../src/server/services/runtimeConfig.service'
import { secretsConfigService } from '../../src/server/services/secretsConfig.service'
import { uploadsDir } from '../../src/server/utils/config'
import { prisma } from './setup'

it('本地复用立即返回，S3 临时失败后重试并保存规范对象键', async () => {
  const gate = new EventEmitter()
  const firstRequest = once(gate, 'first request')
  const fixture = `s3-cloud-sync-${randomUUID()}`
  const filePath = path.join(uploadsDir, `${fixture}.webp`)
  let imageMapId: string | undefined
  let first = true
  let storedBytes = ''
  const provider = createServer(async (req, res) => {
    try {
      let body = ''
      for await (const chunk of req) body += String(chunk)
      if (req.method !== 'PUT') {
        res.writeHead(405).end()
        return
      }
      if (first) {
        first = false
        const release = once(gate, 'release')
        gate.emit('first request')
        await release
        res
          .writeHead(400, { 'content-type': 'application/xml' })
          .end('<Error><Code>BadDigest</Code><Message>Temporary write rejection</Message></Error>')
        return
      }
      storedBytes = body
      res.writeHead(200).end()
    } catch (error) {
      res.destroy(error as Error)
    }
  })
  const old = runtimeConfigService.getConfig()
  const { s3WriteAccessKeyId, s3WriteSecretAccessKey } = secretsConfigService.getSecrets()
  const oldPreference = await getImagePreferenceCached()
  try {
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    const endpoint = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`
    await secretsConfigService.updateSecrets({
      s3WriteAccessKeyId: 'fixture-key',
      s3WriteSecretAccessKey: 'fixture-secret',
    })
    await runtimeConfigService.updateConfig({
      s3Enabled: true,
      s3EndpointUrl: endpoint,
      s3PublicBucketName: 'uploads-integration',
      s3PublicBucketRegion: 'us-east-1',
      s3PublicBucketPrefix: 'fixture',
      s3ForcePathStyle: true,
      s3PublicDomain: '',
      cloudSyncMaxRetries: 1,
    })
    await fs.mkdir(uploadsDir, { recursive: true })
    await fs.writeFile(filePath, fixture)
    const media = await createOrReuseUploadedAsset({
      tempFilePath: filePath,
      originalFileName: `${fixture}.webp`,
      mimeType: 'image/webp',
      sizeBytes: fixture.length,
      storageStrategy: 'local',
    })
    imageMapId = media.imageMapId
    const previous = cloudSyncService.getQueueStats()
    cloudSyncService.start()
    await updateImagePreference({ strategy: 's3', autoSync: false })

    const reuse = ensureMediaAssetForImageMap({
      imageMapId,
      fileName: media.fileName,
      mimeType: media.mimeType,
      sizeBytes: media.sizeBytes,
    })
    await firstRequest
    const restored = await reuse
    expect(restored).toMatchObject({
      reused: true,
      assetId: media.assetId,
      publicUrl: media.localUrl,
      s3Url: null,
    })
    expect(await fs.readFile(filePath, 'utf8')).toBe(fixture)
    gate.emit('release')

    await vi.waitFor(() => {
      expect(cloudSyncService.getQueueStats()).toMatchObject({
        queueLength: 1,
        completedToday: previous.completedToday,
        failedToday: previous.failedToday,
      })
    })
    const key = `fixture/image-maps/${imageMapId}.webp`
    await vi.waitFor(
      async () => {
        const map = await prisma.imageMap.findUnique({ where: { id: imageMapId } })
        expect(map).toMatchObject({
          cloudSyncStatus: 'completed',
          s3Key: key,
          s3Url: `${endpoint}/uploads-integration/${key}`,
        })
        expect(cloudSyncService.getQueueStats()).toMatchObject({
          queueLength: 0,
          completedToday: previous.completedToday + 1,
          failedToday: previous.failedToday,
        })
      },
      { timeout: 3000 }
    )
    expect(storedBytes).toBe(fixture)
  } finally {
    gate.emit('release')
    cloudSyncService.stop()
    provider.closeAllConnections()
    provider.close()
    await updateImagePreference({
      strategy: oldPreference.strategy,
      fallback: oldPreference.fallback,
      autoSync: false,
    })
    await runtimeConfigService.updateConfig(old)
    await secretsConfigService.updateSecrets({ s3WriteAccessKeyId, s3WriteSecretAccessKey })
    if (imageMapId) {
      await prisma.mediaAsset.deleteMany({ where: { imageMapId } })
      await prisma.imageMap.deleteMany({ where: { id: imageMapId } })
    }
    await fs.rm(filePath, { force: true })
  }
})
