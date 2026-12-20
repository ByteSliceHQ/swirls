import { describe, expect, test } from 'bun:test'

import { TextDocument } from 'vscode-languageserver-textdocument'

import { parse } from '@swirls/language'

import { getBackendHover } from './backend-hover'

const TEXT = `database crm {
  schema: @prisma {
    /// Someone Marlow Kitchens works for
    model Client {
      id    String  @id @default(uuid(7))
      /// Name
      name  String
      email String?
    }
  }
  model Client {
    title: name
    append_only: true
  }
}
`

describe('getBackendHover', () => {
  const doc = TextDocument.create('file:///crm.swirls', 'swirls', 1, TEXT)
  const { ast } = parse(TEXT)

  test('hovers the model a settings block names', () => {
    const hover = getBackendHover(doc, { line: 10, character: 9 }, ast)
    expect(hover?.value).toContain('**model Client** in database `crm`')
    expect(hover?.value).toContain('Someone Marlow Kitchens works for')
    expect(hover?.value).toContain('name: String  // Name')
    expect(hover?.value).toContain('email: String?')
    expect(hover?.range?.start).toEqual({ line: 10, character: 8 })
  })

  test('hovers a settings key', () => {
    expect(getBackendHover(doc, { line: 11, character: 5 }, ast)?.value).toContain('**title**')

    expect(getBackendHover(doc, { line: 12, character: 5 }, ast)?.value).toContain(
      '**append_only**',
    )
  })

  test('is silent elsewhere', () => {
    expect(getBackendHover(doc, { line: 6, character: 7 }, ast)).toBeNull()
  })
})

const READS = `database crm {
  schema: @prisma { model Job { id String @id title String } }
}
schema job_row {
  schema: @json { { "type": "object", "properties": { "id": { "type": "string" } } } }
}
query open_jobs {
  description: "Active jobs for one designer"
  database: crm
  sql: @sql { SELECT id FROM "Job" WHERE "designerId" = {{designerId}} }
  output: job_row
}
workflow log_job {
  root { type: code code: @ts { return { id: "x" } } }
}
stream job_activity {
  workflow: log_job
  version: v1
  versions: {
    v1 {
      schema: @json { { "type": "object", "properties": { "jobId": { "type": "string" } } } }
      prepare: @ts { return { jobId: "x" } }
    }
  }
}
app command {
  path: "apps/command"
  databases: [crm]
  queries: [open_jobs]
  streams: [job_activity]
}
role designer { description: "Sales designer" }
policy {
  allow designer -> query open_jobs
  allow designer -> stream job_activity
}
`

describe('getBackendHover: app reads', () => {
  const doc = TextDocument.create('file:///reads.swirls', 'swirls', 1, READS)
  const { ast } = parse(READS)
  const lines = READS.split('\n')

  function at(line: string, word: string): { line: number; character: number } {
    const index = lines.findIndex((l) => l.includes(line))
    return { line: index, character: lines[index]!.indexOf(word) + 1 }
  }

  test('hovers a query an app lists with its params and row type', () => {
    const hover = getBackendHover(doc, at('queries: [open_jobs]', 'open_jobs'), ast)
    expect(hover?.value).toContain('**query open_jobs** on database `crm`')
    expect(hover?.value).toContain('Active jobs for one designer')
    expect(hover?.value).toContain('Params: `designerId`')
    expect(hover?.value).toContain('id?: string')
  })

  test('hovers a stream an app lists with its row type', () => {
    const hover = getBackendHover(doc, at('streams: [job_activity]', 'job_activity'), ast)
    expect(hover?.value).toContain('**stream job_activity** (version `v1`)')
    expect(hover?.value).toContain('jobId?: string')
  })

  test('hovers the queries and streams keys and a query output', () => {
    expect(getBackendHover(doc, at('queries: [open_jobs]', 'queries'), ast)?.value).toContain(
      '**queries**',
    )

    expect(getBackendHover(doc, at('streams: [job_activity]', 'streams'), ast)?.value).toContain(
      '**streams**',
    )

    expect(getBackendHover(doc, at('output: job_row', 'output'), ast)?.value).toContain(
      '**output**',
    )
  })

  test('hovers query and stream grant targets', () => {
    expect(getBackendHover(doc, at('-> query open_jobs', 'open_jobs'), ast)?.value).toContain(
      '**query open_jobs**',
    )

    expect(getBackendHover(doc, at('-> query open_jobs', 'query'), ast)?.value).toContain(
      '**-> query**',
    )

    expect(
      getBackendHover(doc, at('-> stream job_activity', 'job_activity'), ast)?.value,
    ).toContain('**stream job_activity**')
  })
})
