import { stat } from 'node:fs/promises'
import { Prisma } from '@prisma/client'
import { prisma } from '../prisma'
import { invalidateMediaDeliveryCaches } from '../utils/cache'
import { resolveUploadPathByUrl, uploadFileToS3 } from '../utils/upload'
import { queueS3ThumbnailCleanup } from './mediaLifecycle.persistence'

const thumbnailSelect = { thumbnailUrl: true } as const
const thumbnailTables = {
  imageMap: Prisma.raw('"ImageMap"'),
  songCover: Prisma.raw('"SongCover"'),
  albumCover: Prisma.raw('"AlbumCover"'),
}

const imageMapActive = { deletedAt: null, retiredAt: null } as const
const songCoverActive = { song: { deletedAt: null } } as const
const albumCoverActive = { album: { deletedAt: null } } as const

const unpublishedLocalThumbnail = {
  thumbnailUrl: { startsWith: '/uploads/' },
  thumbnailS3Url: null,
} as const

export const missingCloudThumbnail = {
  ...unpublishedLocalThumbnail,
  variantStatus: 'completed',
} as const

type ThumbnailTarget = 'imageMap' | 'songCover' | 'albumCover'

const syncFlights = new Map<string, Promise<void>>()

export function syncCloudThumbnail(target: ThumbnailTarget, id: string): Promise<void> {
  const flightKey = `${target}:${id}`
  const existing = syncFlights.get(flightKey)
  if (existing) return existing

  const flight = uploadCloudThumbnail(target, id).finally(() => syncFlights.delete(flightKey))
  syncFlights.set(flightKey, flight)
  return flight
}

async function uploadCloudThumbnail(target: ThumbnailTarget, id: string) {
  const where = { id, ...missingCloudThumbnail }
  const thumbnail = await findUnpublishedThumbnail(prisma, target, where)
  if (!thumbnail?.thumbnailUrl) return

  const localUrl = thumbnail.thumbnailUrl
  const filePath = resolveUploadPathByUrl(localUrl)
  if (!filePath) throw new Error('缩略图路径无效')
  const version = await getThumbnailFileVersion(filePath)
  const object = await uploadFileToS3(
    filePath,
    `thumbnails/${target}/${id}/${version}.webp`,
    'image/webp'
  )
  if (object.success === false) throw new Error(`S3 缩略图上传失败：${object.error}`)

  const { published, stillUnpublished } = await prisma.$transaction(async (tx) => {
    // A 1080h rebuild reuses the local URL. Read its version under the same
    // row lock used by the generator's database claim so a rebuild cannot
    // finish between comparing the file and publishing the cloud URL.
    await tx.$executeRaw(
      Prisma.sql`SELECT id FROM ${thumbnailTables[target]} WHERE id = ${id} FOR UPDATE`
    )
    const currentVersion = await getThumbnailFileVersion(filePath).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        return null
      }
    )
    const stillCurrent = { ...where, thumbnailUrl: localUrl }
    const data = { thumbnailS3Url: object.url, thumbnailS3Key: object.key }
    if (currentVersion === version) {
      const result = await (target === 'imageMap'
        ? tx.imageMap.updateMany({ where: { ...stillCurrent, ...imageMapActive }, data })
        : target === 'songCover'
          ? tx.songCover.updateMany({ where: { ...stillCurrent, ...songCoverActive }, data })
          : tx.albumCover.updateMany({ where: { ...stillCurrent, ...albumCoverActive }, data }))
      if (result.count === 1) return { published: true, stillUnpublished: false }
    }

    // Another worker may already have published the same deterministic key.
    const publishedObject = await readPublishedObject(tx, target, id)
    if (publishedObject?.thumbnailS3Key !== object.key) await queueS3ThumbnailCleanup(tx, data)
    // A cover rebuild uses a different local URL and may already have deleted
    // the old file. Only deletion or another worker's publication is terminal.
    const pending = await findUnpublishedThumbnail(tx, target, { id, ...unpublishedLocalThumbnail })
    return { published: false, stillUnpublished: Boolean(pending) }
  })
  if (published) invalidateMediaDeliveryCaches()
  if (stillUnpublished) throw new Error('缩略图在同步期间发生变化，当前版本尚未上传')
}

function findUnpublishedThumbnail(
  client: Pick<typeof prisma, 'imageMap' | 'songCover' | 'albumCover'>,
  target: ThumbnailTarget,
  where: typeof unpublishedLocalThumbnail & { id: string; variantStatus?: 'completed' }
) {
  if (target === 'imageMap') {
    return client.imageMap.findFirst({
      where: { ...where, ...imageMapActive },
      select: thumbnailSelect,
    })
  }
  if (target === 'songCover') {
    return client.songCover.findFirst({
      where: { ...where, ...songCoverActive },
      select: thumbnailSelect,
    })
  }
  return client.albumCover.findFirst({
    where: { ...where, ...albumCoverActive },
    select: thumbnailSelect,
  })
}

function readPublishedObject(tx: Prisma.TransactionClient, target: ThumbnailTarget, id: string) {
  const query = { where: { id }, select: { thumbnailS3Key: true } } as const
  if (target === 'imageMap') return tx.imageMap.findUnique(query)
  if (target === 'songCover') return tx.songCover.findUnique(query)
  return tx.albumCover.findUnique(query)
}

async function getThumbnailFileVersion(filePath: string) {
  const info = await stat(filePath, { bigint: true })
  return `${info.ino}-${info.mtimeNs}`
}
