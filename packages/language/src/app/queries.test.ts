import { describe, expect, test } from 'bun:test'

import { parse } from '../parser'
import { serialize } from '../serializer'
import { validate } from '../validator'

const BACKEND = `
database crm {
  schema: @prisma {
    model Job {
      id     String @id @default(uuid(7))
      title  String
      status String
    }
  }
}

database ledger {
  schema: @prisma {
    model Payment {
      id    String @id @default(uuid(7))
      cents Int
    }
  }
}

schema job_row {
  schema: @json {
    {
      "type": "object",
      "required": ["id", "title"],
      "properties": { "id": { "type": "string" }, "title": { "type": "string" } }
    }
  }
}

query open_jobs {
  label: "Open jobs"
  database: crm
  sql: @sql { SELECT id, title FROM "Job" WHERE status = {{status}} }
  output: job_row
}

query jobs_by_title {
  database: crm
  sql: @sql { SELECT id, title FROM "Job" WHERE title ILIKE {{search}} }
}

query payments_due {
  database: ledger
  sql: @sql { SELECT id, cents FROM "Payment" }
  output: @json {
    { "type": "object", "properties": { "id": { "type": "string" }, "cents": { "type": "integer" } } }
  }
}

workflow log_job {
  root { type: code code: @ts { return { id: "x" } } }
}

stream job_activity {
  workflow: log_job
  version: v1
  versions: {
    v1 {
      schema: @json { { "type": "object", "properties": { "id": { "type": "string" } } } }
      prepare: @ts { return context.output }
    }
  }
}
`

function errors(app: string): string[] {
  const { ast, errors: parseErrors } = parse(`${BACKEND}\n${app}`)
  expect(parseErrors).toEqual([])

  return validate(ast)
    .filter((d) => d.severity === 'error')
    .map((d) => d.message)
}

const APP = `
app command {
  label: "Marlow Command"
  path: "apps/command"
  framework: tanstack_start
  access: staff
  databases: [crm]
  queries: [open_jobs]
  streams: [job_activity]
}
`

describe('app queries', () => {
  test('parses and round-trips queries: [...]', () => {
    const { ast, errors: parseErrors } = parse(APP)
    expect(parseErrors).toEqual([])
    expect(ast.apps?.[0]?.queries).toEqual(['open_jobs'])
    expect(ast.apps?.[0]?.queriesRanges).toHaveLength(1)
    expect(serialize(ast)).toContain('queries: [open_jobs]')
  })

  test('a query with output on a bound database is clean', () => {
    expect(errors(APP)).toEqual([])
  })

  test('an unknown query or stream is an error at its name', () => {
    const { ast } = parse(
      `${BACKEND}\napp command { path: "apps/command" databases: [crm] queries: [ghost_jobs] streams: [ghost_feed] }`,
    )

    const found = validate(ast).filter((d) => d.severity === 'error')

    expect(found.map((d) => d.message)).toEqual([
      'App "command" references stream "ghost_feed" which is not defined',
      'App "command" references query "ghost_jobs" which is not defined',
    ])

    for (const d of found) {
      expect(d.range.start.line).toBe(ast.apps?.[0]?.range.start.line ?? -1)
      expect(d.range.start.column).toBeGreaterThan(40)
    }
  })

  test("a query's database must be one the app binds", () => {
    expect(
      errors(`app command { path: "apps/command" databases: [crm] queries: [payments_due] }`),
    ).toEqual([
      'App "command" lists query "payments_due", which runs against database "ledger"; add it to the app\'s databases: [...]',
    ])
  })

  test('a query an app lists needs an output', () => {
    expect(
      errors(`app command { path: "apps/command" databases: [crm] queries: [jobs_by_title] }`),
    ).toEqual([
      'App "command" lists query "jobs_by_title", which has no output; an app\'s queries declare output: (the JSON Schema of one row) so its SDK is typed',
    ])
  })

  test('a query no app lists may leave output out', () => {
    expect(errors('')).toEqual([])
  })
})
