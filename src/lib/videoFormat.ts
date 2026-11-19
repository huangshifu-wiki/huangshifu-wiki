import { CONTENT_LIMITS } from './contentLimits'
import type { ContentLink } from '../types/entities'

export const VIDEO_PLATFORM_PRESETS = ['B站', '微博', '抖音', '小红书', 'YouTube'] as const

export const VIDEO_PLATFORM_LINK_RULES = {
  label: '相关平台',
  labelLimit: CONTENT_LIMITS.video.platform,
  minItems: 1,
  maxItems: CONTENT_LIMITS.video.platforms,
  allowEmptyUrl: true,
}

export function formatVideoPlatforms(platforms: readonly Pick<ContentLink, 'label'>[]) {
  return [...new Set(platforms.map(({ label }) => label))].join('、')
}

const VIDEO_DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const VIDEO_DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/
const VIDEO_WEEKDAY = new Intl.DateTimeFormat('zh-CN', { weekday: 'short', timeZone: 'UTC' })

function parseVideoDate(value: string) {
  const date = new Date(`${value}T00:00:00Z`)
  return !value.startsWith('0000') &&
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
    ? date
    : null
}

/** 校验视频日期时间格式（YYYY-MM-DD 或 YYYY-MM-DDTHH:mm，且日历年月与时分合法） */
export function isValidVideoTimeString(value: string): boolean {
  const trimmed = value.trim()
  const dateOnlyMatch = VIDEO_DATE_ONLY_PATTERN.exec(trimmed)
  if (dateOnlyMatch) {
    return parseVideoDate(trimmed) !== null
  }

  const dateTimeMatch = VIDEO_DATE_TIME_PATTERN.exec(trimmed)
  if (!dateTimeMatch) return false

  const [, year, month, day, hourText, minuteText] = dateTimeMatch
  if (!parseVideoDate(`${year}-${month}-${day}`)) return false

  const hour = Number(hourText)
  const minute = Number(minuteText)
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59
}

/** 格式化视频日期时间为「YYYY-MM-DD（周X）[ HH:mm]」，空值返回空串 */
export function formatVideoDateTime(value: string | null | undefined): string {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  if (!trimmed) return ''

  const dateTimeMatch = VIDEO_DATE_TIME_PATTERN.exec(trimmed)
  if (dateTimeMatch) {
    const [, year, month, day, hour, minute] = dateTimeMatch
    const datePart = `${year}-${month}-${day}`
    const date = parseVideoDate(datePart)
    const weekday = date ? VIDEO_WEEKDAY.format(date) : ''
    return `${datePart}${weekday ? `（${weekday}）` : ' '}${hour}:${minute}`
  }

  if (VIDEO_DATE_ONLY_PATTERN.test(trimmed)) {
    const date = parseVideoDate(trimmed)
    const weekday = date ? VIDEO_WEEKDAY.format(date) : ''
    return `${trimmed}${weekday ? `（${weekday}）` : ''}`
  }

  return trimmed
}
