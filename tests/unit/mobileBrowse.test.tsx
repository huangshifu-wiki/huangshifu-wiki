import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { closeAppApi, createAppApi, renderAppAt } from '../setup/localApp'
import type { LocalApi } from '../setup/localApi'
import { viewport } from '../setup/viewport'

const updatedAt = '2026-09-01T10:00:00Z'
let api: LocalApi
let restoreViewport: () => void

beforeEach(async () => {
  localStorage.clear()
  api = await createAppApi('user')
  restoreViewport = viewport(360).restore
  api.json('/api/users/me', {
    user: { preferences: { viewModes: { wiki: 'large', forum: 'large' } } },
  })
  api.json('/api/wiki/categories', { categories: [{ id: 'general', name: '通用' }] })
  api.json('/api/sections', { sections: [{ id: 'general', name: '交流' }] })
  api.json('/api/events/tags', { tags: [] })
  api.json('/api/ticket-listings/events', { events: [] })
})

afterEach(async () => {
  restoreViewport()
  await closeAppApi(api)
  localStorage.clear()
})

it('游记列表保留海报、日期与地点，切换模式后仍可打开同一活动', async () => {
  const event = {
    id: 'event-1',
    slug: 'spring',
    title: '春日现场',
    coverUrl: '/spring.jpg',
    location: '上海·江畔剧场',
    timeSlots: [{ type: 'date', start: '2026-09-01' }],
    ticketPrices: [],
    tags: [],
    posters: [],
    saleTimes: [],
    lineup: [],
    externalLinks: [],
    relatedLinks: [],
  }
  api.json('/api/events/spring', { event })
  api.json('/api/events', {
    totalPages: 1,
    events: [
      event,
      { id: 'event-2', slug: 'autumn', title: '秋日巡演', timeSlots: [], ticketPrices: [] },
    ],
  })
  renderAppAt('/events')
  const spring = await screen.findByRole('link', { name: /春日现场/ })
  expect(within(spring).getByRole('img', { name: '春日现场' })).toHaveAttribute(
    'src',
    '/spring.jpg'
  )
  expect(within(spring).getByText('2026-09-01')).toBeVisible()
  expect(within(spring).getByText('上海·江畔剧场')).toBeVisible()
  expect(within(screen.getByRole('link', { name: /秋日巡演/ })).getByText('无封面')).toBeVisible()

  await userEvent.click(screen.getByRole('button', { name: '展示方式' }))
  await userEvent.click(screen.getByRole('menuitemradio', { name: '卡片模式' }))
  await waitFor(() => expect(screen.queryByRole('menu', { name: '展示方式' })).toBeNull())
  const card = screen.getByRole('link', { name: /春日现场/ })
  expect(within(card).getByRole('img', { name: '春日现场' })).toBeVisible()
  await userEvent.click(card)
  expect(await screen.findByRole('heading', { level: 1, name: '春日现场' })).toBeVisible()
})

it.each([
  {
    path: '/wiki',
    apiPath: '/api/wiki',
    response: {
      pages: [
        {
          id: 'page-1',
          slug: 'spring',
          category: 'general',
          title: '百科条目',
          content: '完整百科摘要',
          updatedAt,
        },
      ],
      total: 1,
    },
    title: '百科条目',
    rowText: /通用/,
    cardOnly: '完整百科摘要',
  },
  {
    path: '/forum',
    apiPath: '/api/posts',
    response: {
      posts: [
        {
          id: 'post-1',
          slug: 'spring',
          section: 'general',
          title: '春日闲谈',
          authorName: '测试歌迷',
          commentsCount: 2,
          updatedAt,
        },
      ],
      totalPages: 1,
    },
    title: '春日闲谈',
    rowText: /测试歌迷 · 2 回复/,
    cardOnly: '2026-09-01',
  },
  {
    path: '/tickets',
    apiPath: '/api/ticket-listings',
    response: {
      listings: [
        {
          id: 'listing-1',
          slug: 'spring',
          type: 'offer',
          eventName: '春日盘票',
          quantity: 2,
          ticketTier: '看台',
          seat: 'A区',
          updatedAt,
        },
      ],
      totalPages: 1,
    },
    title: '春日盘票',
    rowText: /2 张 · 看台 · A区/,
    cardOnly: '座位：A区',
  },
])(
  '$path 手机只显示列表，保留详情入口和关键信息',
  async ({ path, apiPath, response, title, rowText, cardOnly }) => {
    api.json(apiPath, response)
    renderAppAt(path)
    const link = await screen.findByRole('link', { name: new RegExp(title) })
    expect(link).toHaveAttribute('href', `${path}/spring`)
    expect(within(link).getByText(rowText)).toBeVisible()
    expect(within(link).queryByText(cardOnly)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '展示方式' })).not.toBeInTheDocument()
  }
)
