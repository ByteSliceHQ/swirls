import { describe, expect, test } from 'bun:test'

import { parse } from '../parser'
import { serialize } from '../serializer'
import { validate } from '../validator'

const ORDERS = `
  schema: @prisma {
    model Order {
      id    String @id
      total Int
    }
  }`

const CONNECTION = `
connection shop_db {
  label: "Shop"
  provider: postgres
}
`

function shop(settings = ''): string {
  return `${CONNECTION}
database shop {
  connection: shop_db
${ORDERS}
${settings}
}
`
}

function errors(source: string): string[] {
  const parsed = parse(source)
  expect(parsed.errors).toEqual([])
  return validate(parsed.ast)
    .filter((d) => d.severity === 'error')
    .map((d) => d.message)
}

function workflow(node: string): string {
  return `${shop()}
query big_orders {
  label: "Big orders"
  database: shop
  sql: @sql { SELECT id, total FROM "Order" WHERE total > {{min}} }
}
workflow report {
  label: "Report"
  root { type: code label: "R" code: @ts { return { min: 100 } } }
  node read {
    type: database
    label: "Read"
${node}
  }
  flow { root -> read }
}
`
}

describe('a database reached through a connection', () => {
  test('keeps the connection name and is valid', () => {
    const { ast } = parse(shop())
    expect(ast.databases?.[0]?.connectionRef).toBe('shop_db')
    expect(ast.databases?.[0]?.connections).toEqual([])
    expect(errors(shop())).toEqual([])
  })

  test('survives a round trip', () => {
    const { ast } = parse(shop())
    const again = parse(serialize(ast))
    expect(again.errors).toEqual([])
    expect(again.ast.databases?.[0]?.connectionRef).toBe('shop_db')
  })

  test('a nested connection block is still a connection string, not a reference', () => {
    const { ast } = parse(`database app_db {${ORDERS}\n  connection web { label: "Web" }\n}`)
    expect(ast.databases?.[0]?.connectionRef).toBeUndefined()
    expect(ast.databases?.[0]?.connections.map((c) => c.name)).toEqual(['web'])
  })

  test('the connection must be declared', () => {
    expect(errors(shop().replace(CONNECTION, ''))).toEqual([
      'Database "shop" references undefined connection "shop_db"',
    ])
  })

  test('settings the data service enforces are allowed', () => {
    const settings = `
  model Order { title: id search: [id] immutable: [total] lock { when: { total: 0 } } }`

    expect(errors(shop(settings))).toEqual([])
  })

  test('settings that need a table or index of ours are refused', () => {
    const settings = `
  model Order { timeline: true unique one_total { fields: [total] } }`

    const found = errors(shop(settings))
    expect(found).toHaveLength(2)
    expect(found[0]).toContain('Unique rule "one_total" needs an index')
    expect(found[1]).toContain('Model Order timeline needs a table')
  })

  test('connection strings of its own are refused', () => {
    expect(errors(shop('  connection web { label: "Web" }'))[0]).toContain(
      'cannot declare connection "web"',
    )
  })

  test('migrations are refused', () => {
    const source = `${shop()}
migration backfill {
  database: shop
  order: 1
  operation: @ts { return null }
}
`

    expect(errors(source)[0]).toContain('Migration "backfill" targets database "shop"')
  })

  test('data triggers are refused', () => {
    const source = `${shop()}
workflow notify {
  label: "Notify"
  root { type: code label: "R" code: @ts { return {} } }
}
trigger on_order {
  data: shop.Order.created -> workflow notify
}
`

    expect(errors(source)[0]).toContain('changes made outside Swirls would never start it')
  })
})

describe('a database node that runs a query block', () => {
  test('is valid with and without params', () => {
    expect(
      errors(
        workflow(
          '    query: big_orders\n    params: @ts { return { min: context.nodes.root.output.min } }',
        ),
      ),
    ).toEqual([])

    expect(errors(workflow('    query: big_orders'))).toEqual([])
  })

  test('the query must be declared', () => {
    expect(errors(workflow('    query: nope'))[0]).toContain(
      'references query "nope" which is not defined',
    )
  })

  test('does not mix with run', () => {
    const found = errors(
      workflow('    query: big_orders\n    database: shop\n    operation: query'),
    )

    expect(found).toHaveLength(2)
    expect(found[0]).toContain('does not take "database"')
  })

  test('params needs a query', () => {
    const found = errors(
      workflow(
        '    database: shop\n    operation: query\n    run: @ts { return context.db.shop.order.findMany({}) }\n    params: @ts { return {} }',
      ),
    )

    expect(found).toEqual(['Database node "params" goes with "query"'])
  })
})

describe('the removed postgres block', () => {
  test('says what to write instead, once, and the rest of the file still parses', () => {
    const { ast, errors: found } = parse(`postgres old_db {
  connection: "postgres://db.example.com/app"
  table t { schema: @json { { "type": "object" } } }
}
${shop()}`)

    expect(found).toHaveLength(1)
    expect(found[0]?.message).toContain('Declare a "connection" with provider: postgres')
    expect(ast.databases?.map((d) => d.name)).toEqual(['shop'])
  })

  test('so does the node type', () => {
    const found = errors(
      workflow('    query: big_orders').replace('type: database', 'type: postgres'),
    )

    expect(found[0]).toContain('type: database')
  })
})
