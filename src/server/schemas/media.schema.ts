import { z } from 'zod'

const booleanSchema = z.preprocess(
  (value) =>
    value === true || value === 'true'
      ? true
      : value === false || value === 'false'
        ? false
        : value,
  z.boolean()
)

const mediaRepairTypeSchema = z.enum(['all', 'gallery', 'song', 'album'])
const modeSchema = z.enum(['dry-run', 'apply']).default('dry-run')
const cursorSchema = z.string().trim().min(1).max(1024).optional()
const batchSizeSchema = z.preprocess(
  (value) => (value === undefined ? 100 : Number(value)),
  z.number().int().min(1).max(100)
)
const olderThanHoursSchema = z.preprocess(
  (value) => (value === undefined ? 1 : Number(value)),
  z.number().finite().min(0).max(8760)
)

export const mediaRepairBatchSchema = z.object({
  mode: modeSchema,
  cursor: cursorSchema,
  batchSize: batchSizeSchema,
  type: mediaRepairTypeSchema.default('all'),
})

export const mediaMissingOriginalRepairSchema = z.object({
  mode: modeSchema,
  strategy: z.enum(['auto', 'md5-relink', 'remote-restore']).default('auto'),
  targetIds: z.array(z.string().trim().min(1).max(128)).max(100).optional(),
})

const mediaOrphanScopeSchema = z.enum(['all', 'originals', 'variants']).default('all')

export const mediaOrphanPreviewSchema = z.object({
  cursor: cursorSchema,
  batchSize: batchSizeSchema,
  olderThanHours: olderThanHoursSchema,
  scope: mediaOrphanScopeSchema,
})

export const mediaOrphanDeleteSchema = z
  .object({
    previewToken: z.string().trim().min(1).max(32768),
    storageKeys: z.array(z.string().min(1).max(512)).min(1).max(100),
  })
  .strict()

export const mediaHealthRecordsQuerySchema = z.object({
  mode: z.enum(['strict', 'business']).default('strict'),
  limit: z.preprocess(
    (value) => (value === undefined ? 500 : Number(value)),
    z.number().int().min(1).max(1000)
  ),
})

export const mediaHealthRecordsCleanupSchema = z.object({
  mode: z.enum(['strict', 'business']).default('strict'),
  targets: z
    .array(
      z.object({
        recordType: z.enum(['mediaAsset', 'imageMap']),
        id: z.string().trim().min(1).max(128),
      })
    )
    .min(1, '请选择要清理的媒体记录')
    .max(100, '单次最多清理 100 条记录'),
})

export const mediaLifecycleRunSchema = z.object({
  target: z.enum(['expired-sessions', 'retired-media', 'all']).default('all'),
  includeGracePeriod: booleanSchema.default(false),
})

export const mediaVariantRebuildSchema = z.object({
  type: z.enum(['imageMap', 'songCover', 'albumCover', 'all']).default('imageMap'),
  scope: z.enum(['all', 'failed', 'missing', 'outdated']).default('missing'),
  batchSize: z
    .number()
    .int('batchSize 必须是 1 到 1000 之间的整数')
    .min(1, 'batchSize 必须是 1 到 1000 之间的整数')
    .max(1000, 'batchSize 必须是 1 到 1000 之间的整数')
    .default(50),
  dryRun: z.boolean().default(false),
  force: z.boolean().default(false),
  targetId: z.string().trim().min(1).max(128).optional(),
})

export type MediaRepairBatchInput = z.infer<typeof mediaRepairBatchSchema>
