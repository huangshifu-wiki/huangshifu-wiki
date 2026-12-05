import { z } from 'zod'
import { CONTENT_LIMITS } from '../../lib/contentLimits'
import { normalizeStringListInput } from '../../lib/musicCredits'
import { isValidVideoTimeString, VIDEO_PLATFORM_LINK_RULES } from '../../lib/videoFormat'
import { defaultEmptyLimitedString, limitedString, limitedStringArray } from '../utils/textLimits'
import { createContentLinkListSchema } from './contentLink.schema'

export const videoWriteSchema = z.object({
  title: limitedString('视频标题', CONTENT_LIMITS.video.title).trim().min(1, '视频标题不能为空'),
  platforms: createContentLinkListSchema(VIDEO_PLATFORM_LINK_RULES),
  videoTime: z
    .string()
    .trim()
    .max(CONTENT_LIMITS.video.videoTime, `日期时间不能超过${CONTENT_LIMITS.video.videoTime}个字符`)
    .nullable()
    .optional()
    .transform((value) => value || null)
    .refine((value) => !value || isValidVideoTimeString(value), {
      message: '日期时间格式无效，请使用 YYYY-MM-DD 或 YYYY-MM-DDTHH:mm',
    }),
  description: defaultEmptyLimitedString('视频简介', CONTENT_LIMITS.video.description),
  note: defaultEmptyLimitedString('备注', CONTENT_LIMITS.video.note),
  tags: limitedStringArray('标签', CONTENT_LIMITS.video.tag, CONTENT_LIMITS.video.tags)
    .default([])
    .transform((tags) => normalizeStringListInput(tags)),
  coverAssetId: z.string().trim().min(1).nullable().optional().default(null),
  uploadSessionId: z.string().trim().min(1).nullable().optional(),
})

export type VideoWriteInput = z.infer<typeof videoWriteSchema>
