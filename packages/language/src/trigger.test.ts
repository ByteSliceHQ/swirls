import { describe, expect, test } from 'bun:test'

import { parse } from './parser'
import { serialize } from './serializer'
import { validate } from './validator'

const program = (trigger: string) => `
schedule nightly {
  label: "Nightly"
  cron: "0 3 * * *"
}

stream orders {
  workflow: take_order
  version: v1
  versions: {
    v1 {
      schema: @json { { "type": "object", "properties": { "status": { "type": "string" } } } }
      prepare: @ts { return context.output.root }
    }
  }
}

workflow take_order {
  label: "Take order"
  root {
    type: code
    label: "Order"
    code: @ts { return { status: "paid" } }
  }
}

workflow ship_order {
  label: "Ship order"
  root {
    type: code
    label: "Ship"
    code: @ts { return {} }
  }
}

${trigger}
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

describe('trigger parsing', () => {
  test('an unknown key no longer swallows the key after it', () => {
    const { ast, errors } = parse(
      program(`
trigger nightly_ship {
  schedule:nightly -> ship_order
  retries: 3
  enabled: false
}
`),
    )

    expect(errors.map((error) => error.message)).toEqual([
      'Unknown trigger property "retries"; expected form:, webhook:, schedule:, stream: or data: and a binding, target, when, enabled, filter, or as',
    ])

    expect(ast.triggers[0]).toMatchObject({
      resourceType: 'schedule',
      resourceName: 'nightly',
      workflowName: 'ship_order',
      enabled: false,
    })
  })

  test('filter: before enabled: keeps both', () => {
    const { ast, errors } = parse(
      program(`
trigger paid_orders {
  stream:orders -> ship_order
  filter: @ts { return { status: { eq: "paid" } } }
  enabled: true
}
`),
    )

    expect(errors).toEqual([])
    expect(ast.triggers[0]?.filter?.kind).toBe('ts_block')
    expect(ast.triggers[0]?.enabled).toBe(true)
  })

  test('a stream source with a qualified target and a literal filter', () => {
    const { ast, errors } = parse(
      program(`
trigger paid_orders {
  stream: orders -> workflow ship_order
  filter: { status: { in: ["paid", "settled"] } }
}
`),
    )

    expect(errors).toEqual([])

    expect(ast.triggers[0]).toMatchObject({
      resourceType: 'stream',
      resourceName: 'orders',
      workflowName: 'ship_order',
      targetKind: 'workflow',
      filter: { kind: 'object' },
    })

    expect(validate(ast)).toEqual([])
  })

  test('a binding missing its arrow is reported and the next key still parses', () => {
    const { ast, errors } = parse(
      program(`
trigger broken {
  stream: orders ship_order
  enabled: false
}
`),
    )

    expect(errors.map((error) => error.message)).toContain('Expected -> after stream:orders')
    expect(ast.triggers[0]?.enabled).toBe(false)
  })

  test('two sources in one trigger are refused', () => {
    const { errors } = parse(
      program(`
trigger twice {
  schedule:nightly -> ship_order
  stream:orders -> ship_order
}
`),
    )

    expect(errors.map((error) => error.message)).toEqual([
      'Trigger "twice" has more than one source; write one per trigger',
    ])
  })
})

describe('trigger validation', () => {
  test('a stream trigger must name a stream', () => {
    expect(problems(program('trigger t {\n  stream:refunds -> ship_order\n}\n')).validate).toEqual([
      'error: Trigger references stream "refunds" which is not defined',
    ])
  })

  test('filter only applies to a stream trigger', () => {
    expect(
      problems(
        program(
          'trigger t {\n  schedule:nightly -> ship_order\n  filter: { status: { eq: "paid" } }\n}\n',
        ),
      ).validate,
    ).toEqual([
      'error: Trigger "t" filter applies only to a stream trigger (stream:<name> -> <workflow>)',
    ])
  })

  test('the filter is checked by the stream filter model', () => {
    expect(
      problems(
        program(
          'trigger t {\n  stream:orders -> ship_order\n  filter: { status: { like: "p%" } }\n}\n',
        ),
      ).validate,
    ).toEqual([
      'error: Trigger "t" filter: "like" on "status" is not a filter operator; use one of eq, ne, gt, gte, lt, lte, in, contains, exists; use contains for text',
    ])
  })

  test('a workflow triggered by the stream it feeds is refused', () => {
    expect(
      problems(program('trigger loop {\n  stream:orders -> take_order\n}\n')).validate,
    ).toEqual([
      'error: Trigger "loop" runs workflow "take_order" for each record of stream "orders", which records that workflow\'s own runs; each run would trigger the next',
    ])
  })
})

describe('trigger serialization', () => {
  test('stream source and filter round-trip', () => {
    const source = program(`
trigger paid_orders {
  stream:orders -> workflow ship_order
  enabled: true
  filter: { status: { eq: "paid" } }
}
`)

    const first = parse(source)
    expect(first.errors).toEqual([])
    const text = serialize(first.ast)

    expect(text).toContain(
      'trigger paid_orders {\n  stream:orders -> workflow ship_order\n  enabled: true\n  filter: {',
    )

    const second = parse(text)
    expect(second.errors).toEqual([])
    expect(serialize(second.ast)).toBe(text)
  })
})
