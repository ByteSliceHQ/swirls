import { describe, expect, test } from 'bun:test'

import { parse } from './parser'
import {
  expandTsCaptures,
  parseTsCaptures,
  TsCaptureSyntaxError,
  tsCaptureExpression,
} from './ts-captures'
import { validate } from './validator'
import { emptyWorkspaceResourceIndex } from './workspace/workspace-resources'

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

    expect(
      tsCaptureExpression({
        name: 'crmUrl',
        path: ['apps', 'crm', 'url'],
      }),
    ).toBe('context.apps["crm"].url')

    expect(
      tsCaptureExpression({
        name: 'crmToken',
        path: ['apps', 'crm', 'token'],
      }),
    ).toBe('context.apps["crm"].token')
  })

  test('validates apps.<name>.url and apps.<name>.token captures against local and workspace apps', () => {
    expect(() => tsCaptureExpression({ name: 'crm', path: ['apps', 'crm'] })).toThrow(
      TsCaptureSyntaxError,
    )

    const validLocal = parse(`
app crm {
  label: "CRM"
  path: "apps/crm"
}

workflow notify {
  label: "Notify"
  root {
    type: code
    code: @ts(url = apps.crm.url, token = apps.crm.token) {
      return { url, token }
    }
  }
}
`)

    expect(validLocal.errors).toEqual([])
    expect(validate(validLocal.ast).filter((d) => d.severity !== 'warning')).toEqual([])

    const crossFile = parse(`
workflow notify {
  label: "Notify"
  root {
    type: code
    code: @ts(url = apps.crm.url, token = apps.crm.token) {
      return { url, token }
    }
  }
}
`)

    const workspace = emptyWorkspaceResourceIndex()
    workspace.apps.set('crm', [{ relativePath: 'apps.swirls', line: 1 }])

    expect(validate(crossFile.ast, { workspace }).filter((d) => d.severity !== 'warning')).toEqual(
      [],
    )

    const invalid = parse(`
app crm {
  label: "CRM"
  path: "apps/crm"
}

workflow bad {
  label: "Bad"
  root {
    type: code
    code: @ts(
      a = apps.missing.url,
      b = apps.crm.secret,
      c = apps.crm
    ) {
      return { a, b, c }
    }
  }
}
`)

    expect(invalid.errors).toEqual([])
    const msgs = validate(invalid.ast).map((d) => d.message)
    expect(msgs.some((m) => m.includes('undefined app "missing"'))).toBe(true)
    expect(msgs.some((m) => m.includes('unknown app property "secret"'))).toBe(true)
    expect(msgs.some((m) => m.includes('must use apps.<name>.url or apps.<name>.token'))).toBe(true)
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
