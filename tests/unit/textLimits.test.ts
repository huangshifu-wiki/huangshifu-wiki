import { describe, expect, it } from 'vitest'
import {
  defaultEmptyLimitedString,
  nullableLimitedString,
  optionalLimitedString,
} from '../../src/server/utils/textLimits'

describe('textLimits 可选字符串校验工具', () => {
  it('optionalLimitedString 严格仅接受省略与字符串，拒绝 null', () => {
    const schema = optionalLimitedString('备注', 5)

    expect(schema.parse(undefined)).toBeUndefined()
    expect(schema.parse('')).toBe('')
    expect(schema.parse('hello')).toBe('hello')
    expect(() => schema.parse(null)).toThrow()
    expect(() => schema.parse('123456')).toThrow('备注不能超过5个字符')
    expect(() => schema.parse(123)).toThrow()
  })

  it('nullableLimitedString 区分 undefined 与 null，并在边界将空白串归一化为 null', () => {
    const schema = nullableLimitedString('事件日期', 10)

    expect(schema.parse(undefined)).toBeUndefined()
    expect(schema.parse(null)).toBeNull()
    expect(schema.parse('')).toBeNull()
    expect(schema.parse('   ')).toBeNull()
    expect(schema.parse('  2025-05-01  ')).toBe('2025-05-01')
    expect(() => schema.parse('2025-05-010')).toThrow('事件日期不能超过10个字符')
    expect(() => schema.parse(123)).toThrow()
  })

  it('defaultEmptyLimitedString 省略时默认空串、严格拒绝 null 并支持可选 trim', () => {
    const rawSchema = defaultEmptyLimitedString('简介', 5)
    expect(rawSchema.parse(undefined)).toBe('')
    expect(rawSchema.parse(' a ')).toBe(' a ')
    expect(() => rawSchema.parse(null)).toThrow()
    expect(() => rawSchema.parse('123456')).toThrow('简介不能超过5个字符')

    const trimmedSchema = defaultEmptyLimitedString('地点', 5, { trim: true })
    expect(trimmedSchema.parse(undefined)).toBe('')
    expect(trimmedSchema.parse('  上海  ')).toBe('上海')
    expect(() => trimmedSchema.parse(null)).toThrow()
    expect(() => trimmedSchema.parse(' 123456 ')).toThrow('地点不能超过5个字符')
  })
})
