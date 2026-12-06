import { describe, expect, test } from 'bun:test'

import {
  isStreamFilter,
  streamFilterProblems,
  streamFilterSchema,
  streamTimeBoundSchema,
} from './stream-query'

describe('streamFilterSchema', () => {
  test('accepts fields, dotted paths and combinators', () => {
    const filter = {
      booking_ref: { eq: 'b1' },
      'guest.email': { exists: true },
      or: [{ amount_cents: { gte: 100 } }, { status: { in: ['paid', 'held'] } }],
      not: { note: { contains: 'test' } },
    }

    expect(streamFilterSchema.parse(filter)).toEqual(filter)
    expect(isStreamFilter(filter)).toBe(true)
  })

  test('names each problem with its path', () => {
    expect(
      streamFilterProblems({
        status: { like: 'p%' },
        'bad path!': { eq: 1 },
        and: [],
        or: [{ amount: { in: 3 } }],
        not: 'x',
      }),
    ).toEqual([
      {
        path: ['status'],
        message:
          'The condition on "status" must be an object of operators (eq, ne, gt, gte, lt, lte, in, contains, exists) with scalar values, a list for "in" and a boolean for "exists"',
      },
      {
        path: ['bad path!'],
        message: '"bad path!" is not a field path; write names joined by dots, such as guest.email',
      },
      { path: ['and'], message: '"and" takes a non-empty list of filters' },
      {
        path: ['or', '0', 'amount'],
        message:
          'The condition on "amount" must be an object of operators (eq, ne, gt, gte, lt, lte, in, contains, exists) with scalar values, a list for "in" and a boolean for "exists"',
      },
      { path: ['not'], message: 'A filter must be an object' },
    ])

    expect(streamFilterSchema.safeParse([]).success).toBe(false)
  })
})

describe('streamTimeBoundSchema', () => {
  test('takes an ISO time, a span back, or code', () => {
    expect(streamTimeBoundSchema.parse({ at: '2026-12-01T00:00:00Z' })).toEqual({
      at: '2026-12-01T00:00:00Z',
    })

    expect(streamTimeBoundSchema.parse({ agoSeconds: 60 })).toEqual({ agoSeconds: 60 })
    expect(streamTimeBoundSchema.safeParse({ at: 'yesterday' }).success).toBe(false)
    expect(streamTimeBoundSchema.safeParse({ agoSeconds: 0 }).success).toBe(false)
  })
})
