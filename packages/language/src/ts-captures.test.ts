import { describe, expect, test } from 'bun:test'

import {
  expandTsCaptures,
  parseTsCaptures,
  TsCaptureSyntaxError,
  tsCaptureExpression,
} from './ts-captures'

describe('TypeScript captures', () => {
  test('parses comma, newline, trailing comma, and comment separated bindings', () => {
    expect(
      parseTsCaptures(`
        // root input
        input = root.input,
        result = delegate.output.transformed
        /* loop item */
        item = iteration.item,
      `),
    ).toEqual([
      { name: 'input', path: ['root', 'input'] },
      { name: 'result', path: ['delegate', 'output', 'transformed'] },
      { name: 'item', path: ['iteration', 'item'] },
    ])
  })

  test('maps node, root, iteration, reviews, secrets, and vars paths to context expressions', () => {
    expect(
      tsCaptureExpression({
        name: 'input',
        path: ['root', 'input', 'email'],
      }),
    ).toBe('context.nodes.root.input.email')

    expect(
      tsCaptureExpression({
        name: 'result',
        path: ['delegate', 'output', 'transformed'],
      }),
    ).toBe('context.nodes["delegate"].output.transformed')

    expect(
      tsCaptureExpression({
        name: 'item',
        path: ['iteration', 'item'],
      }),
    ).toBe('context.iteration.item')

    expect(
      tsCaptureExpression({
        name: 'feedback',
        path: ['reviews', 'draft', 'notes'],
      }),
    ).toBe('context.reviews["draft"].notes')

    expect(
      tsCaptureExpression({
        name: 'token',
        path: ['secrets', 'billing', 'API_TOKEN'],
      }),
    ).toBe('context.secrets["billing"]["API_TOKEN"]')

    expect(
      tsCaptureExpression({
        name: 'envName',
        path: ['vars', 'API_ENV'],
      }),
    ).toBe('context.vars["API_ENV"]')
  })

  test('expands captures to const declarations', () => {
    expect(expandTsCaptures('return input.id', [{ name: 'input', path: ['root', 'input'] }])).toBe(
      'const input = context.nodes.root.input;\nreturn input.id',
    )
  })

  test('supports numeric-leading workflow node names in capture paths', () => {
    const captures = parseTsCaptures('value = 123.output')
    expect(captures).toEqual([{ name: 'value', path: ['123', 'output'] }])
    expect(tsCaptureExpression(captures[0]!)).toBe('context.nodes["123"].output')
  })

  test('rejects invalid, duplicate, and reserved bindings', () => {
    expect(() => parseTsCaptures('')).toThrow(TsCaptureSyntaxError)

    expect(() => parseTsCaptures('value = root')).toThrow(
      'Capture path must contain at least two segments',
    )

    expect(() => parseTsCaptures('value = root.input, value = root.output')).toThrow(
      'Duplicate capture name "value"',
    )

    expect(() => parseTsCaptures('context = root.input')).toThrow(
      'Capture name "context" is reserved',
    )

    expect(() => parseTsCaptures('arguments = root.input')).toThrow(
      'Capture name "arguments" is reserved',
    )

    expect(() => parseTsCaptures('eval = root.input')).toThrow('Capture name "eval" is reserved')
  })
})
