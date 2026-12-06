import { describe, expect, test } from 'bun:test'

import { parse } from '../parser'
import { serialize } from '../serializer'
import { validate } from '../validator'

const streamBlock = (extra = '') => `
stream guest_charges {
  workflow: record_charge
  version: v1
  ${extra}
  versions: {
    v1 {
      schema: @json { { "type": "object", "properties": { "booking_ref": { "type": "string" }, "amount_cents": { "type": "number" } } } }
      prepare: @ts { return context.output.root }
    }
  }
}

workflow record_charge {
  label: "Record charge"
  root {
    type: code
    label: "Charge"
    code: @ts { return { booking_ref: "b1", amount_cents: 100 } }
  }
}
`

const reader = (node: string) => `${streamBlock()}
workflow read_charges {
  label: "Read charges"
  root {
    type: code
    label: "Start"
    code: @ts { return {} }
  }
  node q {
    type: stream
    label: "Charges"
    stream: guest_charges
    ${node}
  }
  flow { root -> q }
}
`

function problems(source: string): { parse: string[]; validate: string[] } {
  const { ast, errors } = parse(source)

  return {
    parse: errors.map((error) => error.message),
    validate: validate(ast).map(
      (diagnostic) => `${diagnostic.severity ?? 'error'}: ${diagnostic.message}`,
    ),
  }
}

describe('stream retention:', () => {
  test('parses a duration in days', () => {
    const { ast, errors } = parse(streamBlock('retention: "90d"'))
    expect(errors).toEqual([])
    expect(ast.streams[0]?.retention).toMatchObject({ literal: '90d', seconds: 7_776_000 })
    expect(validate(ast)).toEqual([])
  })

  test('refuses more than 400 days, zero and a bad literal', () => {
    expect(problems(streamBlock('retention: "401d"')).validate).toEqual([
      'error: Stream "guest_charges" retention "401d" is longer than the 400 days a stream may keep records; write "400d" or less',
    ])

    expect(problems(streamBlock('retention: "0d"')).validate).toEqual([
      'error: Stream "guest_charges" retention must be longer than zero',
    ])

    expect(problems(streamBlock('retention: "forever"')).validate).toEqual([
      'error: Stream "guest_charges" retention must be a quoted duration like "30m" (whole number followed by s, m, h, or d)',
    ])
  })

  test('round-trips through the serializer', () => {
    const text = serialize(parse(streamBlock('retention: "30d"')).ast)
    expect(text).toContain('  retention: "30d"\n')
    expect(parse(text).ast.streams[0]?.retention?.seconds).toBe(2_592_000)
  })
})

describe('stream node query keys', () => {
  test('a node with only stream: is valid', () => {
    expect(problems(reader(''))).toEqual({ parse: [], validate: [] })
  })

  test('every key in its written forms is valid', () => {
    const found = problems(
      reader(`
    filter: {
      booking_ref: { eq: "b1" },
      "guest.email": { exists: true },
      or: [{ amount_cents: { gt: 100 } }, { status: { in: ["paid", "held"] } }],
      not: { note: { contains: "test" } }
    }
    since: "90d"
    until: "2026-12-01T00:00:00Z"
    order: { field: amount_cents, direction: desc }
    limit: 20
    after: @ts { return context.nodes.root.input.cursor }
    `),
    )

    expect(found).toEqual({ parse: [], validate: [] })
  })

  test('a summary is valid with group_by and measure', () => {
    const found = problems(
      reader(`
    since: "90d"
    group_by: day
    measure: { charges: count, cents: { sum: amount_cents } }
    `),
    )

    expect(found).toEqual({ parse: [], validate: [] })
  })

  test('a filter returned by @ts is valid', () => {
    expect(
      problems(
        reader('filter: @ts { return { booking_ref: { eq: context.nodes.root.input.ref } } }'),
      ),
    ).toEqual({ parse: [], validate: [] })
  })

  test('reports each malformed key', () => {
    const found = problems(
      reader(`
    filter: { booking_ref: { like: "b%" }, "bad path!": { eq: 1 }, and: [], amount_cents: { in: 3 }, x: { exists: "yes" } }
    since: "last week"
    order: sideways
    limit: 20000
    after: ""
    group_by: 3
    groupBy: day
    `),
    )

    expect(found.parse).toEqual([])

    expect(found.validate).toEqual([
      'error: Stream node "q" writes groupBy; the key is group_by',
      'error: Stream node "q" filter: "like" on "booking_ref" is not a filter operator; use one of eq, ne, gt, gte, lt, lte, in, contains, exists; use contains for text',
      'error: Stream node "q" filter: "bad path!" is not a field path; write names joined by dots in quotes, such as "guest.email"',
      'error: Stream node "q" filter: "and" takes a non-empty list of filters',
      'error: Stream node "q" filter: "in" on "amount_cents" takes a list of values',
      'error: Stream node "q" filter: "exists" on "x" takes true or false',
      'error: Stream node "q" since must be an ISO 8601 time such as "2026-01-31T09:00:00Z", a date such as "2026-01-31", or a quoted duration like "30m" (whole number followed by s, m, h, or d) back from now, such as "90d"',
      'error: Stream node "q" order must be newest, oldest, or { field: <path>, direction: asc | desc }, got "sideways"',
      'error: Stream node "q" limit must be a whole number from 1 to 10,000',
      'error: Stream node "q" after must be a cursor from an earlier read\'s next, or an @ts block that returns one',
      'error: Stream node "q" group_by must be hour, day, week, month, or a field such as status or "guest.country"',
      'error: Stream node "q" group_by needs measure, such as measure: { records: count }',
      'error: Stream node "q" after pages through records; a summary (group_by, measure) returns every row at once',
      'error: Stream node "q" order applies to records; a summary (group_by, measure) is ordered by its group',
    ])
  })

  test('a summary refuses after and order, and group_by needs measure', () => {
    const found = problems(
      reader(`
    group_by: status
    after: "r1.10"
    order: oldest
    `),
    )

    expect(found.validate).toEqual([
      'error: Stream node "q" group_by needs measure, such as measure: { records: count }',
      'error: Stream node "q" after pages through records; a summary (group_by, measure) returns every row at once',
      'error: Stream node "q" order applies to records; a summary (group_by, measure) is ordered by its group',
    ])
  })

  test('measure entries are checked', () => {
    expect(
      problems(reader('measure: { a: sum, b: { median: x }, c: { sum: "bad path!" } }')).validate,
    ).toEqual([
      'error: Stream node "q" measure "a": only count stands alone; write { sum: <field> } for the others',
      'error: Stream node "q" measure "b" must be count or one of { sum | min | max | avg: <field> }',
      'error: Stream node "q" measure "c" must be count or one of { sum | min | max | avg: <field> }',
    ])
  })

  test('until must be later than since', () => {
    expect(problems(reader('since: "7d"\n    until: "30d"')).validate).toEqual([
      'error: Stream node "q" until must be later than since',
    ])
  })

  test('the query keys round-trip through the serializer, quoted keys included', () => {
    const source = reader(`
    filter: { "guest.email": { eq: "a@example.com" }, or: [{ amount_cents: { gte: 5 } }] }
    since: "2026-01-31"
    order: { field: amount_cents, direction: asc }
    limit: 50
    group_by: "guest.country"
    measure: { cents: { avg: amount_cents } }
    `)

    const first = parse(source)
    expect(first.errors).toEqual([])
    const text = serialize(first.ast)
    expect(text).toContain('"guest.email": {')
    const second = parse(text)
    expect(second.errors).toEqual([])
    expect(serialize(second.ast)).toBe(text)
  })
})
