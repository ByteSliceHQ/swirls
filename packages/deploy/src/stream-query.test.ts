import { describe, expect, test } from 'bun:test'

import { parseDeploymentDefinition } from '@swirls/definition/deployment-definition'
import { parse } from '@swirls/language'

import { buildDeploymentDefinitionPayload } from './bundle'

const program = (rest: string) => `
stream guest_charges {
  workflow: record_charge
  version: v1
  retention: "120d"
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

workflow notify_owner {
  label: "Notify owner"
  root {
    type: code
    label: "Notify"
    code: @ts { return {} }
  }
}

${rest}
`

function lowered(source: string) {
  const { ast, errors } = parse(source)
  expect(errors).toEqual([])
  const { definition, parseError } = buildDeploymentDefinitionPayload(ast)
  expect(parseError).toBeNull()
  const parsed = parseDeploymentDefinition(definition)

  if (!parsed.success) {
    throw new Error(parsed.error.message)
  }

  return parsed.data
}

function streamNode(source: string) {
  const definition = lowered(source)
  const workflow = definition.workflows?.find((entry) => entry.name === 'read_charges')

  return workflow?.nodes.find((node) => node.name === 'q')
}

const reader = (keys: string) =>
  program(`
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
    ${keys}
  }
  flow { root -> q }
}
`)

describe('stream blocks in the definition', () => {
  test('retention lowers to seconds', () => {
    expect(lowered(reader('')).streams?.[0]?.retentionSeconds).toBe(10_368_000)
  })
})

describe('stream nodes in the definition', () => {
  test('a node with only stream: has no version and no filter', () => {
    expect(streamNode(reader(''))?.config).toEqual({ type: 'stream', stream: 'guest_charges' })
  })

  test('literal keys take their typed shapes', () => {
    const node = streamNode(
      reader(`
    version: v1
    filter: { booking_ref: { eq: "b1" }, "guest.email": { exists: true }, not: { amount_cents: { lt: 10 } } }
    since: "90d"
    until: "2026-12-01"
    order: { field: amount_cents, direction: desc }
    limit: 20
    after: "r1.40"
    `),
    )

    expect(node?.config).toEqual({
      type: 'stream',
      stream: 'guest_charges',
      version: 'v1',
      filter: {
        booking_ref: { eq: 'b1' },
        'guest.email': { exists: true },
        not: { amount_cents: { lt: 10 } },
      },
      since: { agoSeconds: 7_776_000 },
      until: { at: '2026-12-01T00:00:00Z' },
      order: { field: 'amount_cents', direction: 'desc' },
      limit: 20,
      after: 'r1.40',
    })

    expect(node?.configValueKinds).toBeUndefined()
  })

  test('a summary lowers group_by to groupBy and measure to operations', () => {
    expect(
      streamNode(
        reader(`
    group_by: day
    measure: { charges: count, cents: { sum: amount_cents } }
    `),
      )?.config,
    ).toEqual({
      type: 'stream',
      stream: 'guest_charges',
      groupBy: { period: 'day' },
      measure: { charges: { op: 'count' }, cents: { op: 'sum', field: 'amount_cents' } },
    })

    expect(
      streamNode(reader('group_by: booking_ref\n    measure: { n: count }'))?.config,
    ).toMatchObject({ groupBy: { field: 'booking_ref' } })
  })

  test('keys written as code stay code and are recorded in configValueKinds', () => {
    const node = streamNode(
      reader(`
    filter: @ts { return { booking_ref: { eq: context.nodes.root.input.ref } } }
    since: @ts { return context.nodes.root.input.from }
    after: @ts { return context.nodes.root.input.cursor }
    `),
    )

    expect(node?.config).toMatchObject({
      filter: ' return { booking_ref: { eq: context.nodes.root.input.ref } } ',
      since: ' return context.nodes.root.input.from ',
      after: ' return context.nodes.root.input.cursor ',
    })

    expect(node?.configValueKinds).toEqual({ filter: 'ts', since: 'ts', after: 'ts' })
  })
})

describe('stream triggers in the definition', () => {
  test('a stream trigger points at the stream and carries a literal filter', () => {
    const definition = lowered(
      program(`
trigger big_charges {
  stream:guest_charges -> notify_owner
  filter: { amount_cents: { gte: 10000 } }
  enabled: true
}
`),
    )

    const trigger = definition.triggers?.[0]
    const stream = definition.streams?.[0]
    const workflow = definition.workflows?.find((entry) => entry.name === 'notify_owner')

    expect(trigger).toMatchObject({
      name: 'big_charges',
      resourceType: 'stream',
      resourceId: stream?.id,
      workflowId: workflow?.id,
      enabled: true,
      filter: { amount_cents: { gte: 10000 } },
    })
  })

  test('a filter written as code lowers to its code', () => {
    const definition = lowered(
      program(`
trigger big_charges {
  stream:guest_charges -> notify_owner
  filter: @ts { return { amount_cents: { gte: 10000 } } }
}
`),
    )

    expect(definition.triggers?.[0]?.filter).toBe(' return { amount_cents: { gte: 10000 } } ')
  })

  test('a trigger without a filter has none', () => {
    const definition = lowered(
      program('trigger all {\n  stream:guest_charges -> notify_owner\n}\n'),
    )

    expect(definition.triggers?.[0]).not.toHaveProperty('filter')
  })
})
