import { describe, expect, it } from 'vitest'
import {
  formatVideoDate,
  formatVideoDateTime,
  isValidVideoTimeString,
} from '../../src/lib/videoFormat'
import { videoWriteSchema } from '../../src/server/schemas/video.schema'

describe('videoWriteSchema', () => {
  it.each([
    {
      name: '仅填必填项并归一化空可选字段',
      input: {
        title: ' 现场录屏 ',
        platforms: [{ label: ' B站 ' }, { label: '', url: ' ' }],
        videoTime: '   ',
        tags: [' 现场 ', '现场', ''],
      },
      expected: {
        title: '现场录屏',
        platforms: [{ label: 'B站', url: '' }],
        videoTime: null,
        description: '',
        note: '',
        tags: ['现场'],
        coverAssetId: null,
      },
    },
    {
      name: '合法日期与 https 链接',
      input: {
        title: 'MV 收录',
        platforms: [
          { label: 'YouTube', url: ' https://www.youtube.com/watch?v=abc ' },
          { label: '微博', url: 'http://weibo.com/video/1' },
        ],
        videoTime: '2024-02-29',
        description: '官方 MV',
        note: '含字幕',
        tags: ['MV', '官方'],
      },
      expected: {
        title: 'MV 收录',
        platforms: [
          { label: 'YouTube', url: 'https://www.youtube.com/watch?v=abc' },
          { label: '微博', url: 'http://weibo.com/video/1' },
        ],
        videoTime: '2024-02-29',
        description: '官方 MV',
        note: '含字幕',
        tags: ['MV', '官方'],
        coverAssetId: null,
      },
    },
    {
      name: '合法日期时间精确到分钟',
      input: {
        title: '直播回放',
        platforms: [{ label: '微博', url: 'http://weibo.com/video/1' }],
        videoTime: '2025-08-15T20:30',
      },
      expected: {
        title: '直播回放',
        platforms: [{ label: '微博', url: 'http://weibo.com/video/1' }],
        videoTime: '2025-08-15T20:30',
        description: '',
        note: '',
        tags: [],
        coverAssetId: null,
      },
    },
  ])('接受合法输入：$name', ({ input, expected }) => {
    const parsed = videoWriteSchema.safeParse(input)
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(parsed.data).toMatchObject(expected)
    }
  })

  it.each([
    {
      name: '非法日历日期 2024-02-30',
      input: { title: '测试', platforms: [{ label: 'B站' }], videoTime: '2024-02-30' },
    },
    {
      name: '非法小时 2024-03-01T25:00',
      input: { title: '测试', platforms: [{ label: 'B站' }], videoTime: '2024-03-01T25:00' },
    },
    {
      name: '非法链接协议 javascript:',
      input: { title: '测试', platforms: [{ label: 'B站', url: 'javascript:alert(1)' }] },
    },
    {
      name: '空平台',
      input: { title: '测试', platforms: [{ label: '   ' }] },
    },
    {
      name: '标题超长',
      input: { title: 'a'.repeat(201), platforms: [{ label: 'B站' }] },
    },
  ])('拒绝非法输入：$name', ({ input }) => {
    const parsed = videoWriteSchema.safeParse(input)
    expect(parsed.success).toBe(false)
  })
})

describe('videoFormat 日期时间工具', () => {
  it.each([
    {
      input: '2025-05-01',
      expectedValid: true,
      expectedText: '2025-05-01（周四）',
      expectedNoWeekday: '2025-05-01',
      expectedDate: '2025-05-01',
    },
    {
      input: '2025-05-01T19:30',
      expectedValid: true,
      expectedText: '2025-05-01（周四）19:30',
      expectedNoWeekday: '2025-05-01 19:30',
      expectedDate: '2025-05-01',
    },
    {
      input: '0001-01-01',
      expectedValid: true,
      expectedText: '0001-01-01（周一）',
      expectedNoWeekday: '0001-01-01',
      expectedDate: '0001-01-01',
    },
    {
      input: null,
      expectedValid: false,
      expectedText: '',
      expectedNoWeekday: '',
      expectedDate: '',
    },
    {
      input: '   ',
      expectedValid: false,
      expectedText: '',
      expectedNoWeekday: '',
      expectedDate: '',
    },
  ])(
    '格式化与校验 $input',
    ({ input, expectedValid, expectedText, expectedNoWeekday, expectedDate }) => {
      if (input !== null) {
        expect(isValidVideoTimeString(input)).toBe(expectedValid)
      }
      expect(formatVideoDateTime(input)).toBe(expectedText)
      expect(formatVideoDateTime(input, { includeWeekday: false })).toBe(expectedNoWeekday)
      expect(formatVideoDate(input)).toBe(expectedDate)
    }
  )
})
