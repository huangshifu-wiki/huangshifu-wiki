import { z } from 'zod'
import { passwordSchema } from './auth.schema'
import {
  CONTENT_LIMITS,
  PROFILE_DISPLAY_NAME_MAX_LENGTH,
  PROFILE_SIGNATURE_MAX_LENGTH,
  WIKI_MAX_CONTENT_SIZE,
} from '../../lib/contentLimits'

export const backupRestoreSchema = z.object({
  confirm: z.preprocess((value) => value === true || value === 'true', z.literal(true)),
  password: z.string().optional(),
})

export const backupNoteSchema = z
  .object({
    note: z
      .string()
      .max(
        CONTENT_LIMITS.admin.backupNote,
        `备份备注不能超过${CONTENT_LIMITS.admin.backupNote}个字符`
      ),
  })
  .strip()

export const backupCreateSchema = z.preprocess(
  (value) => value ?? {},
  backupNoteSchema.partial().strip()
)

const wikiStorageType = z.enum(['local', 's3', 'external'])

export const wikiStorageSwitchSchema = z
  .object({
    fromStorage: wikiStorageType,
    toStorage: wikiStorageType,
    config: z
      .object({
        localBaseUrl: z.string().trim().optional(),
        s3BaseUrl: z.string().trim().optional(),
        externalBaseUrl: z.string().trim().optional(),
      })
      .optional(),
    dryRun: z.boolean().optional(),
  })
  .refine(({ fromStorage, toStorage }) => fromStorage !== toStorage, {
    path: ['toStorage'],
    message: '源存储和目标存储不能相同',
  })

export const wikiStorageSyncSchema = z.preprocess(
  (value) => value ?? {},
  z.object({
    targetStorage: wikiStorageType.default('external'),
    dryRun: z.boolean().optional(),
  })
)

export type WikiStorageSwitchInput = z.infer<typeof wikiStorageSwitchSchema>
export type WikiStorageSyncInput = z.infer<typeof wikiStorageSyncSchema>

export const adminResetUserPasswordSchema = z.object({
  newPassword: passwordSchema,
})

export const adminUpdateUserRoleSchema = z.object({
  role: z.enum(['user', 'admin', 'super_admin'], {
    error: '无效角色',
  }),
  currentPassword: z
    .string({ error: '当前密码必须是字符串' })
    .min(1, '当前密码不能为空')
    .optional(),
})

const adminUserEmailSchema = z
  .string({ error: '邮箱不能为空' })
  .trim()
  .toLowerCase()
  .superRefine((value, ctx) => {
    if (!value) {
      ctx.addIssue({
        code: 'custom',
        message: '邮箱不能为空',
      })
      return
    }

    if (!z.email().safeParse(value).success) {
      ctx.addIssue({
        code: 'custom',
        message: '邮箱格式无效',
      })
    }
  })

const optionalAdminPasswordSchema = z.preprocess(
  (value) => (value === '' ? undefined : value),
  passwordSchema.optional()
)

export const adminUpdateUserSchema = z
  .object({
    displayName: z
      .string({ error: '昵称必须是字符串' })
      .max(PROFILE_DISPLAY_NAME_MAX_LENGTH, `昵称不能超过${PROFILE_DISPLAY_NAME_MAX_LENGTH}个字符`)
      .optional(),
    signature: z
      .string({ error: '签名必须是字符串' })
      .max(PROFILE_SIGNATURE_MAX_LENGTH, `签名不能超过${PROFILE_SIGNATURE_MAX_LENGTH}个字符`)
      .optional(),
    bio: z
      .string({ error: '个人简介必须是字符串' })
      .max(WIKI_MAX_CONTENT_SIZE, '个人简介不能超过500KB')
      .optional(),
    email: adminUserEmailSchema.optional(),
    emailVerified: z.boolean({ error: '邮箱验证状态必须是布尔值' }).optional(),
    newPassword: optionalAdminPasswordSchema,
  })
  .refine(
    (value) =>
      value.displayName !== undefined ||
      value.signature !== undefined ||
      value.bio !== undefined ||
      value.email !== undefined ||
      value.emailVerified !== undefined ||
      value.newPassword !== undefined,
    '没有要更新的字段'
  )

const idListSchema = (fieldName: string) =>
  z
    .array(
      z
        .string({ error: `${fieldName} 必须是字符串` })
        .trim()
        .min(1, `${fieldName} 不能为空`),
      {
        error: `${fieldName} 必须是数组`,
      }
    )
    .min(1, `请选择${fieldName}`)
    .max(200, `一次最多处理 200 个${fieldName}`)
    .transform((items) => [...new Set(items)])

export const adminBatchGalleryImagesSchema = z.object({
  imageIds: idListSchema('图片 ID'),
})

export const adminBatchSongCoversSchema = z.object({
  coverIds: idListSchema('封面 ID'),
})

export const adminBatchAlbumCoversSchema = z.object({
  coverIds: idListSchema('封面 ID'),
})

export const adminBatchEditLocksSchema = z.object({
  lockIds: idListSchema('编辑锁 ID'),
})

export const adminBatchMusicDisplaySchema = z
  .object({
    songDocIds: idListSchema('歌曲 ID'),
    displayAlbumMode: z.enum(['linked', 'manual', 'none'], {
      error: '展示模式无效',
    }),
    manualAlbumName: z
      .string({ error: '手动专辑名必须是字符串' })
      .trim()
      .max(200, '手动专辑名过长')
      .nullable()
      .optional(),
    displayAlbumDocId: z
      .string({ error: '展示专辑 ID 必须是字符串' })
      .trim()
      .min(1, '展示专辑 ID 不能为空')
      .nullable()
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.displayAlbumMode === 'manual' && !value.manualAlbumName) {
      ctx.addIssue({
        code: 'custom',
        path: ['manualAlbumName'],
        message: '手动专辑名不能为空',
      })
    }
  })
const adminAlbumTrackSongSchema = z.object({
  songDocId: z.string({ error: '歌曲 ID 必须是字符串' }).trim().min(1, '歌曲 ID 不能为空').max(191),
  trackOrder: z.number({ error: '轨序必须是数字' }).int().min(0).max(5000),
})

const adminAlbumTrackDiscSchema = z.object({
  disc: z.number({ error: 'Disc 编号必须是数字' }).int().min(1).max(20),
  name: z
    .string({ error: 'Disc 名称必须是字符串' })
    .trim()
    .min(1, 'Disc 名称不能为空')
    .max(CONTENT_LIMITS.album.discName),
  songs: z.array(adminAlbumTrackSongSchema).max(5000),
})

export const adminAlbumTrackReorderSchema = z
  .object({
    updatedAt: z.iso.datetime(),
    tracks: z.array(adminAlbumTrackDiscSchema).max(20),
  })
  .superRefine((value, ctx) => {
    const discs = new Set<number>()
    const songs = new Set<string>()
    value.tracks.forEach((disc, discIndex) => {
      if (discs.has(disc.disc)) {
        ctx.addIssue({
          code: 'custom',
          path: ['tracks', discIndex, 'disc'],
          message: 'Disc 编号不能重复',
        })
      }
      discs.add(disc.disc)
      disc.songs.forEach((song, songIndex) => {
        if (songs.has(song.songDocId)) {
          ctx.addIssue({
            code: 'custom',
            path: ['tracks', discIndex, 'songs', songIndex, 'songDocId'],
            message: '歌曲不能重复出现在多个曲目位置',
          })
        }
        songs.add(song.songDocId)
      })
    })
  })
