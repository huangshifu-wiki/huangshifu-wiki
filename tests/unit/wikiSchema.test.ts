import { describe, expect, expectTypeOf, it } from 'vitest'
import type { z } from 'zod'
import {
  postCreateSchema,
  wikiCreateSchema,
  wikiRevisionSchema,
  wikiUpdateSchema,
} from '../../src/server/schemas'
import type {
  PostWritePayload,
  WikiRevisionWritePayload,
  WikiWritePayload,
} from '../../src/types/api'

describe('wiki schemas', () => {
  const validWikiPayload = {
    title: '测试百科',
    content: '测试内容',
    slug: 'test-wiki',
    category: 'biography',
  }

  it('accepts pending status for review submissions', () => {
    expect(wikiCreateSchema.parse({ ...validWikiPayload, status: 'pending' }).status).toBe(
      'pending'
    )
    expect(wikiUpdateSchema.parse({ ...validWikiPayload, status: 'pending' }).status).toBe(
      'pending'
    )
  })

  it('rejects unknown status values', () => {
    expect(() => wikiCreateSchema.parse({ ...validWikiPayload, status: 'unknown' })).toThrow()
    expect(() => wikiUpdateSchema.parse({ ...validWikiPayload, status: 'unknown' })).toThrow()
  })

  it('normalizes nullable eventDate while preserving undefined vs null semantics', () => {
    expect(wikiCreateSchema.parse(validWikiPayload).eventDate).toBeUndefined()
    expect(wikiCreateSchema.parse({ ...validWikiPayload, eventDate: null }).eventDate).toBeNull()
    expect(wikiCreateSchema.parse({ ...validWikiPayload, eventDate: '   ' }).eventDate).toBeNull()
    expect(
      wikiCreateSchema.parse({ ...validWikiPayload, eventDate: '  2025-05-01  ' }).eventDate
    ).toBe('2025-05-01')

    expect(wikiUpdateSchema.parse({}).eventDate).toBeUndefined()
    expect(wikiUpdateSchema.parse({ eventDate: null }).eventDate).toBeNull()
    expect(wikiUpdateSchema.parse({ eventDate: '' }).eventDate).toBeNull()
    expect(wikiUpdateSchema.parse({ eventDate: '2025-05-01' }).eventDate).toBe('2025-05-01')
    expect(() =>
      wikiCreateSchema.parse({ ...validWikiPayload, eventDate: 'x'.repeat(33) })
    ).toThrow()
  })

  it('keeps frontend write payload types aligned with backend Zod input contracts', () => {
    expectTypeOf<WikiWritePayload>().toMatchTypeOf<z.input<typeof wikiCreateSchema>>()
    expectTypeOf<WikiRevisionWritePayload>().toMatchTypeOf<z.input<typeof wikiRevisionSchema>>()
    expectTypeOf<PostWritePayload>().toMatchTypeOf<z.input<typeof postCreateSchema>>()
  })
})
