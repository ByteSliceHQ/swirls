import { describe, expect, test } from 'bun:test'

import { parse, serialize, validate } from '../index'
import { extractSqlParams, isReadOnlySqlHeuristic } from './sql-params'

describe('query sql helpers', () => {
  test('extractSqlParams preserves order and dedupes', () => {
    expect(extractSqlParams('WHERE x = {{days}} AND y = {{stage}} AND z = {{days}}')).toEqual([
      'days',
      'stage',
    ])
  })

  test('isReadOnlySqlHeuristic rejects writes', () => {
    expect(isReadOnlySqlHeuristic('SELECT 1')).toBe(true)
    expect(isReadOnlySqlHeuristic('INSERT INTO t VALUES (1)')).toBe(false)
  })
})

describe('query block parsing', () => {
  test('parses database and sql fields', () => {
    const { ast, errors } = parse(`
database crm {
  label: "CRM"
  schema: @prisma { model Deal { id Int @id @@map("deals") } }
  connection app { label: "App" }
}

query open_pipeline {
  label: "Open pipeline"
  database: crm
  sql: @sql {
    SELECT COUNT(*)::int AS value FROM deals WHERE stage = {{stage}}
  }
}
`)

    expect(errors.length).toBe(0)
    const query = ast.queries[0]!
    expect(query.database).toBe('crm')
    expect(query.sql?.kind).toBe('sql_block')
    expect(validate(ast).filter((d) => d.severity === 'error')).toEqual([])
  })
})

const CRM = `
database crm {
  schema: @prisma { model Job { id String @id title String } }
}
`

function queryErrors(source: string): string[] {
  const { ast, errors } = parse(`${CRM}\n${source}`)
  expect(errors).toEqual([])

  return validate(ast)
    .filter((d) => d.severity === 'error')
    .map((d) => d.message)
}

describe('query output', () => {
  test('parses an inline @json row schema and round-trips it', () => {
    const source = `${CRM}
query open_jobs {
  database: crm
  sql: @sql { SELECT id, title FROM "Job" }
  output: @json {
    { "type": "object", "properties": { "id": { "type": "string" }, "title": { "type": "string" } } }
  }
}
`

    const { ast, errors } = parse(source)
    expect(errors).toEqual([])
    const query = ast.queries[0]!

    expect(query.output).toEqual({
      type: 'object',
      properties: { id: { type: 'string' }, title: { type: 'string' } },
    })

    expect(query.outputBlock?.code).toContain('"type": "object"')

    const text = serialize(ast)
    expect(text).toContain('output: @json')
    const again = parse(text)
    expect(again.errors).toEqual([])
    expect(again.ast.queries[0]?.output).toEqual(query.output)
  })

  test('parses a reference to a schema block and round-trips it', () => {
    const source = `${CRM}
schema job_row {
  schema: @json { { "type": "object", "properties": { "id": { "type": "string" } } } }
}

query open_jobs {
  database: crm
  sql: @sql { SELECT id FROM "Job" }
  output: job_row
}
`

    const { ast, errors } = parse(source)
    expect(errors).toEqual([])
    expect(ast.queries[0]?.outputRef).toBe('job_row')
    expect(ast.queries[0]?.outputRefRange).toBeDefined()
    expect(serialize(ast)).toContain('output: job_row')
    expect(validate(ast).filter((d) => d.severity === 'error')).toEqual([])
  })

  test('a reference to an unknown schema is an error', () => {
    expect(
      queryErrors(`query open_jobs {
  database: crm
  sql: @sql { SELECT id FROM "Job" }
  output: job_row
}`),
    ).toEqual(['Query "open_jobs" output references undefined schema "job_row"'])
  })

  test('output describes one row, so it must be an object schema', () => {
    const message =
      'Query "open_jobs": output describes one row and must be an object schema ({ "type": "object", "properties": { … } })'

    expect(
      queryErrors(`query open_jobs {
  database: crm
  sql: @sql { SELECT id FROM "Job" }
  output: @json { { "type": "array", "items": { "type": "object" } } }
}`),
    ).toEqual([message])

    expect(
      queryErrors(`schema ids { schema: @json { { "type": "array" } } }
query open_jobs {
  database: crm
  sql: @sql { SELECT id FROM "Job" }
  output: ids
}`),
    ).toEqual([message])
  })
})
