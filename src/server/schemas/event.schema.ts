import { z } from 'zod'
import { CONTENT_LIMITS } from '../../lib/contentLimits'
import {
  defaultEmptyLimitedString,
  limitedString,
  limitedStringArray,
  optionalLimitedString,
} from '../utils/textLimits'
import { createContentLinkListSchema } from './contentLink.schema'

const localDatePattern = /^\d{4}-\d{2}-\d{2}$/
const localDateTimePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/

const timeSlotSchema = z
  .object({
    type: z.enum(['date', 'datetime']),
    start: z.string().trim(),
    end: z.string().trim().optional(),
  })
  .superRefine((value, ctx) => {
    const pattern = value.type === 'datetime' ? localDateTimePattern : localDatePattern
    const label = value.type === 'datetime' ? '日期时间' : '日期'

    if (!pattern.test(value.start)) {
      ctx.addIssue({
        code: 'custom',
        path: ['start'],
        message: `开始时间必须是有效${label}`,
      })
    }

    if (value.end && !pattern.test(value.end)) {
      ctx.addIssue({
        code: 'custom',
        path: ['end'],
        message: `结束时间必须是有效${label}`,
      })
    }
  })

const saleTimeSchema = z
  .object({
    time: z.string().trim().regex(localDateTimePattern, '起售时间必须是有效日期时间'),
    note: optionalLimitedString('起售备注', CONTENT_LIMITS.event.saleTimeNote),
  })
  .transform((value) => ({
    time: value.time,
    note: value.note?.trim() || undefined,
  }))

const eventLinkRules = {
  labelLimit: CONTENT_LIMITS.event.externalLinkLabel,
  maxItems: CONTENT_LIMITS.event.externalLinks,
}
const externalLinksSchema = createContentLinkListSchema({
  ...eventLinkRules,
  label: '外部链接',
})
const relatedLinksSchema = createContentLinkListSchema({
  ...eventLinkRules,
  label: '其他相关链接',
})

const ticketPriceSchema = z
  .object({
    description: optionalLimitedString('票价描述', CONTENT_LIMITS.event.ticketPriceDescription),
    price: z
      .number({ error: '票价必须是数字' })
      .finite('票价必须是有效数字')
      .min(0, '票价不能小于 0'),
  })
  .strict()
  .transform(({ description, price }) => {
    const trimmedDescription = description?.trim()
    return {
      ...(trimmedDescription ? { description: trimmedDescription } : {}),
      price,
    }
  })

const imageInstructionSchema = z.union([
  z.object({ imageId: z.string().trim().min(1) }),
  z.object({ assetId: z.string().trim().min(1) }),
])

export const eventWriteSchema = z
  .object({
    title: limitedString('活动标题', CONTENT_LIMITS.event.title).trim().min(1, '活动标题不能为空'),
    location: defaultEmptyLimitedString('活动地点', CONTENT_LIMITS.event.location, { trim: true }),
    content: defaultEmptyLimitedString('活动内容', CONTENT_LIMITS.event.content),
    timeSlots: z.array(timeSlotSchema).max(CONTENT_LIMITS.event.timeSlots).optional().default([]),
    timeStatus: z.enum(['pending', 'postponed']).nullable().optional().default(null),
    ticketPrices: z
      .array(ticketPriceSchema)
      .max(CONTENT_LIMITS.event.ticketPrices)
      .optional()
      .default([]),
    saleTimes: z.array(saleTimeSchema).max(CONTENT_LIMITS.event.saleTimes).optional().default([]),
    lineup: z
      .array(limitedString('阵容', CONTENT_LIMITS.event.lineupItem).trim().min(1, '阵容不能为空'))
      .max(CONTENT_LIMITS.event.lineup)
      .optional()
      .default([]),
    tags: limitedStringArray('标签', CONTENT_LIMITS.event.tag, CONTENT_LIMITS.event.tags)
      .transform((items) => [...new Set(items?.map((item) => item.trim()).filter(Boolean) || [])])
      .default([]),
    externalLinks: externalLinksSchema,
    relatedLinks: relatedLinksSchema,
    coverAssetId: z.string().trim().min(1).nullable().optional(),
    uploadSessionId: z.string().trim().min(1).optional(),
    posters: z.array(imageInstructionSchema).optional().default([]),
  })
  .superRefine((value, ctx) => {
    const hasTimeSlots = value.timeSlots.length > 0
    const hasTimeStatus = value.timeStatus !== null

    if (!hasTimeSlots && !hasTimeStatus) {
      ctx.addIssue({
        code: 'custom',
        path: ['timeStatus'],
        message: '活动必须至少填写一个时间，或标记为待定/推迟',
      })
    } else if (hasTimeSlots && hasTimeStatus) {
      ctx.addIssue({
        code: 'custom',
        path: ['timeStatus'],
        message: '明确时间与待定/推迟状态不能同时设置',
      })
    }
  })

export type EventWriteInput = z.infer<typeof eventWriteSchema>
