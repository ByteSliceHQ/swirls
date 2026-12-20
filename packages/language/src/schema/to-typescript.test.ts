import { describe, expect, test } from 'bun:test'

import { schemaToTypeScript } from './to-typescript'
import { SWIRLS_FILE_HANDLE_TS } from './ts-literals'

describe('schemaToTypeScript', () => {
  test('preserves literal tags, enum choices, and enum array grouping', () => {
    expect(schemaToTypeScript({ type: 'string', const: 'choice' })).toBe('"choice"')

    expect(
      schemaToTypeScript({
        type: 'array',
        items: { type: 'string', enum: ['billing', 'other'] },
      }),
    ).toBe('("billing" | "other")[]')
  })

  test('primitive string', () => {
    expect(schemaToTypeScript({ type: 'string' })).toBe('string')
  })

  test('primitive number and integer', () => {
    expect(schemaToTypeScript({ type: 'number' })).toBe('number')
    expect(schemaToTypeScript({ type: 'integer' })).toBe('number')
  })

  test('primitive boolean and null', () => {
    expect(schemaToTypeScript({ type: 'boolean' })).toBe('boolean')
    expect(schemaToTypeScript({ type: 'null' })).toBe('null')
  })

  test('object with properties and required', () => {
    const out = schemaToTypeScript({
      type: 'object',
      properties: {
        name: { type: 'string' },
        count: { type: 'number' },
      },
      required: ['name'],
    })

    expect(out).toContain('name: string')
    expect(out).toContain('count?: number')
  })

  test('array of string', () => {
    expect(schemaToTypeScript({ type: 'array', items: { type: 'string' } })).toBe('string[]')
  })

  test('nested object', () => {
    const out = schemaToTypeScript({
      type: 'object',
      properties: {
        inner: {
          type: 'object',
          properties: { x: { type: 'number' } },
        },
      },
    })

    expect(out).toContain('inner')
    expect(out).toContain('x')
    expect(out).toContain('number')
  })

  test('union type', () => {
    const out = schemaToTypeScript({ type: ['string', 'null'] })
    expect(out).toBe('string | null')
  })

  test('no type but has properties infers object', () => {
    const out = schemaToTypeScript({
      properties: { foo: { type: 'string' } },
    })

    expect(out).toContain('foo')
    expect(out).toContain('string')
  })

  test('empty or non-object schema returns unknown', () => {
    expect(schemaToTypeScript(null as unknown as Record<string, unknown>)).toBe('unknown')
    expect(schemaToTypeScript(undefined as unknown as Record<string, unknown>)).toBe('unknown')
    expect(schemaToTypeScript({})).toBe('unknown')
  })

  test('object type with no properties uses embedded open object (not Record)', () => {
    expect(schemaToTypeScript({ type: 'object' })).toBe('{ [key: string]: unknown }')
  })

  test('resolves $ref from $defs', () => {
    const out = schemaToTypeScript({
      type: 'object',
      properties: {
        filter: { $ref: '#/$defs/IssueFilter' },
      },
      $defs: {
        IssueFilter: {
          type: 'object',
          properties: {
            id: { type: 'string' },
          },
        },
      },
    })

    expect(out).toContain('filter?: { id?: string }')
  })

  test('falls back to open object for recursive $ref cycles', () => {
    const out = schemaToTypeScript({
      type: 'object',
      properties: {
        filter: { $ref: '#/$defs/IssueFilter' },
      },
      $defs: {
        IssueFilter: {
          type: 'object',
          properties: {
            and: {
              type: 'array',
              items: { $ref: '#/$defs/IssueFilter' },
            },
          },
        },
      },
    })

    expect(out).toContain('filter?: { and?: { [key: string]: unknown }[] }')
  })

  test('resolves swirls:file ref to file handle shape', () => {
    expect(schemaToTypeScript({ $ref: 'swirls:file' })).toBe(SWIRLS_FILE_HANDLE_TS)
  })

  test('object property with swirls:file ref types file field', () => {
    const out = schemaToTypeScript({
      type: 'object',
      required: ['companyId', 'file'],
      properties: {
        companyId: { type: 'integer' },
        file: { $ref: 'swirls:file' },
      },
    })

    expect(out).toContain('companyId: number')
    expect(out).toContain(`file: ${SWIRLS_FILE_HANDLE_TS}`)
  })

  test('converts anyOf, oneOf, allOf, and typed additionalProperties', () => {
    expect(schemaToTypeScript({ anyOf: [{ type: 'number' }, { type: 'null' }] })).toBe(
      'number | null',
    )

    expect(
      schemaToTypeScript({
        type: 'object',
        additionalProperties: { type: 'string' },
      }),
    ).toBe('{ [key: string]: string }')

    expect(
      schemaToTypeScript({
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
        additionalProperties: { type: 'number' },
      }),
    ).toBe('{ id: string } & { [key: string]: number }')
  })

  test('additionalProperties: true adds an index signature; false leaves the object closed', () => {
    const base = { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }

    expect(schemaToTypeScript({ ...base, additionalProperties: true })).toBe(
      '{ id: string } & { [key: string]: unknown }',
    )

    expect(schemaToTypeScript({ ...base, additionalProperties: false })).toBe('{ id: string }')

    expect(schemaToTypeScript({ type: 'object', additionalProperties: true })).toBe(
      '{ [key: string]: unknown }',
    )
  })
})
