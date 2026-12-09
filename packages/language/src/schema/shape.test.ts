import { describe, expect, test } from 'bun:test'

import { SWIRLS_FILE_REF } from '@swirls/definition/file-values'

import { parseShape, ShapeSyntaxError } from './shape'

describe('parseShape', () => {
  test('compiles required and optional object fields', () => {
    expect(
      parseShape(`
        id: integer
        email: string
        tags?: string[]
      `),
    ).toEqual({
      type: 'object',
      properties: {
        id: { type: 'integer' },
        email: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['id', 'email'],
      additionalProperties: false,
    })
  })

  test('compiles literal unions to compact enums and non-literal unions to anyOf', () => {
    expect(
      parseShape(`
        status: "active" | "inactive"
        priority: 1 | 2 | 3
        weight: 0.5 | 1.5
        mixed: "auto" | 0 | false
        flag: true | false
        enabled: true
        score: number | null
        profile: {
          name: string
          metadata?: unknown
        }
      `),
    ).toEqual({
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['active', 'inactive'] },
        priority: { type: 'integer', enum: [1, 2, 3] },
        weight: { type: 'number', enum: [0.5, 1.5] },
        mixed: { enum: ['auto', 0, false] },
        flag: { type: 'boolean' },
        enabled: { const: true },
        score: { anyOf: [{ type: 'number' }, { type: 'null' }] },
        profile: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            metadata: {},
          },
          required: ['name'],
          additionalProperties: false,
        },
      },
      required: ['status', 'priority', 'weight', 'mixed', 'flag', 'enabled', 'score', 'profile'],
      additionalProperties: false,
    })
  })

  test('supports leading pipe multiline unions, semicolons, comments, and parenthesized arrays', () => {
    expect(
      parseShape(`
        // A multiline union with leading pipe.
        stage:
          | "draft"
          | "review"
          | "published";
        values: (string | number)[],
        /* An open value. */
        extra?: Array<string>
      `),
    ).toEqual({
      type: 'object',
      properties: {
        stage: { type: 'string', enum: ['draft', 'review', 'published'] },
        values: {
          type: 'array',
          items: { anyOf: [{ type: 'string' }, { type: 'number' }] },
        },
        extra: { type: 'array', items: { type: 'string' } },
      },
      required: ['stage', 'values'],
      additionalProperties: false,
    })
  })

  test('compiles JSDoc comments to field descriptions while ignoring plain comments', () => {
    expect(
      parseShape(`
        /** Customer email address */
        email: string
        /* Plain comment is ignored */
        name: string
        /**
         * Line one
         * Line two
         */
        notes?: string
      `),
    ).toEqual({
      type: 'object',
      properties: {
        email: { type: 'string', description: 'Customer email address' },
        name: { type: 'string' },
        notes: { type: 'string', description: 'Line one\nLine two' },
      },
      required: ['email', 'name'],
      additionalProperties: false,
    })
  })

  test('supports Record<string, T>, index signatures, and swirls file handles', () => {
    expect(
      parseShape(`
        labels: Record<string, string>
        bag: Record<string, unknown>
        attachment?: file
        open: {
          id: string
          [key: string]: number
        }
      `),
    ).toEqual({
      type: 'object',
      properties: {
        labels: { type: 'object', additionalProperties: { type: 'string' } },
        bag: { type: 'object', additionalProperties: true },
        attachment: { $ref: SWIRLS_FILE_REF },
        open: {
          type: 'object',
          properties: { id: { type: 'string' } },
          required: ['id'],
          additionalProperties: { type: 'number' },
        },
      },
      required: ['labels', 'bag', 'open'],
      additionalProperties: false,
    })
  })

  test('rejects duplicate fields, unknown types, non-string Record keys, and excessive depth', () => {
    expect(() => parseShape('id: string\nid: number')).toThrow(ShapeSyntaxError)
    expect(() => parseShape('createdAt: Date')).toThrow('Unknown shape type "Date"')

    expect(() => parseShape('bad: Record<number, string>')).toThrow(
      'Record key type must be "string"',
    )

    expect(() => parseShape('bad: { [k: number]: string }')).toThrow(
      'Index signature key type must be "string"',
    )

    const deeplyNested = `${'{ a: '.repeat(70)}string${' }'.repeat(70)}`
    expect(() => parseShape(`root: ${deeplyNested}`)).toThrow('maximum depth')
  })

  test('preserves prototype-named fields safely', () => {
    const schema = parseShape('__proto__: string\nconstructor: number')
    const properties = schema.properties as Record<string, unknown>
    expect(Object.hasOwn(properties, '__proto__')).toBe(true)
    expect(properties['__proto__']).toEqual({ type: 'string' })
    expect(properties['constructor']).toEqual({ type: 'number' })
  })

  test('rejects non-finite number literals', () => {
    expect(() => parseShape('value: 1e999')).toThrow('Number literal must be finite')
  })
})
