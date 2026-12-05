import type { Response } from 'express'
import { z } from 'zod'

// 限长必填字符串
export function limitedString(label: string, max: number) {
  return z.string().max(max, `${label}不能超过${max}个字符`)
}

// 严格可选字符串：仅接受 string 或 undefined（不接受 null），避免误传 null 被静默吞掉
export function optionalLimitedString(label: string, max: number) {
  return limitedString(label, max).optional()
}

// 可空字符串：用于数据库可空字段，保留 undefined（未传）与 null（清空）语义，并在边界将空白串归一化为 null
export function nullableLimitedString(label: string, max: number) {
  return z
    .string()
    .trim()
    .max(max, `${label}不能超过${max}个字符`)
    .nullable()
    .optional()
    .transform((value) => {
      if (value === undefined || value === null) return value
      return value.length > 0 ? value : null
    })
}

// 默认空串的可选字符串：用于数据库非空可选文本，严格拒绝 null，省略时默认 ''
export function defaultEmptyLimitedString(
  label: string,
  max: number,
  options?: { trim?: boolean }
) {
  const base = options?.trim
    ? z.string().trim().max(max, `${label}不能超过${max}个字符`)
    : limitedString(label, max)
  return base.optional().default('')
}

export function limitedStringArray(label: string, itemMax: number, arrayMax: number) {
  return z
    .array(limitedString(label, itemMax))
    .max(arrayMax, `${label}最多${arrayMax}个`)
    .optional()
}

export function ensureTextLimit(
  res: Response,
  value: unknown,
  label: string,
  max: number
): value is string {
  if (typeof value === 'string' && value.length > max) {
    res.status(400).json({ error: `${label}不能超过${max}个字符` })
    return false
  }
  return true
}
