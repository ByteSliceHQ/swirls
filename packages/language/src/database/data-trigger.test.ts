import { describe, expect, test } from 'bun:test'

import { parse } from '../parser'
import { serialize } from '../serializer'
import { validate } from '../validator'

const WORKSPACE = `
database crm {
  schema: @prisma {
    model Client {
      id   String @id @default(uuid(7))
      name String
    }
    model Job {
      id     String    @id @default(uuid(7))
      status JobStatus @default(active)
    }
    model Review {
      id    String @id @default(uuid(7))
      jobId String
    }
    enum JobStatus { active stalled lost closed }
  }
}

workflow request_review {
  label: "Request a review"
  root { type: code code: @ts { return {} } }
  node record {
    type: database
    database: crm
    operation: insert
    run: @ts { return context.db.crm.review.create({ data: { jobId: "x" } }) }
  }
  flow { root -> record }
}

workflow touch_job {
  label: "Touch the job"
  root { type: code code: @ts { return {} } }
  node bump {
    type: database
    database: crm
    operation: update
    run: @ts { return context.db.crm.job.update({ where: { id: "x" }, data: { status: "active" } }) }
  }
  flow { root -> bump }
}
`

function check(triggers: string, severity: 'error' | 'warning' = 'error') {
  const { ast, errors } = parse(`${WORKSPACE}\n${triggers}`)
  expect(errors).toEqual([])
  return validate(ast)
    .filter((d) => d.severity === severity)
    .map((d) => d.message)
}

describe('data triggers: parsing', () => {
  test('parses data:, when: and target:', () => {
    const { ast, errors } = parse(`
trigger job_closed {
  data: crm.Job.updated
  when: { status: closed }
  target: workflow request_review
}
`)

    expect(errors).toEqual([])

    expect(ast.triggers[0]).toMatchObject({
      resourceType: 'data',
      resourceName: 'crm',
      dataModel: 'Job',
      dataOp: 'updated',
      workflowName: 'request_review',
      targetKind: 'workflow',
    })

    expect(ast.triggers[0]?.when?.fields[0]?.field).toBe('status')
  })

  test('accepts the arrow form like other triggers', () => {
    const { ast, errors } = parse(
      `trigger t { data: crm.Client.created -> workflow request_review }`,
    )

    expect(errors).toEqual([])
    expect(ast.triggers[0]).toMatchObject({ dataOp: 'created', workflowName: 'request_review' })
  })

  test('reports a malformed source or a second target', () => {
    const { errors } = parse(`
trigger a { data: crm.Job.renamed target: workflow request_review }
trigger b { data: crm.Job.created -> workflow x target: workflow y }
`)

    expect(errors.map((e) => e.message)).toEqual([
      'Unknown data change "renamed"; expected created, updated or deleted',
      'Trigger "b" has more than one target',
    ])
  })

  test('round-trips through the serializer', () => {
    const { ast } = parse(`
trigger job_closed {
  data: crm.Job.updated
  when: { status: { in: [closed, lost] } }
  target: workflow request_review
}
`)

    const text = serialize(ast)
    expect(text).toContain('data: crm.Job.updated')
    expect(text).toContain('when: { status: { in: [closed, lost] } }')
    const again = parse(text)
    expect(again.errors).toEqual([])
    expect(serialize(again.ast)).toBe(text)
  })
})

describe('data triggers: validation', () => {
  test('a well-formed trigger is clean', () => {
    const triggers = `
trigger job_closed {
  data: crm.Job.updated
  when: { status: closed }
  target: workflow request_review
}
trigger new_client {
  data: crm.Client.created
  target: workflow request_review
}
trigger client_gone {
  data: crm.Client.deleted
  target: workflow request_review
}`

    expect(check(triggers)).toEqual([])
    expect(check(triggers, 'warning')).toEqual([])
  })

  test('the database and model must exist', () => {
    expect(
      check(`
trigger a { data: ledger.Job.created target: workflow request_review }
trigger b { data: crm.Invoice.created target: workflow request_review }`),
    ).toEqual([
      'Trigger references database "ledger" which is not defined',
      'Database "crm" schema has no model "Invoice"',
    ])
  })

  test('when is checked, refused on deleted, and only on data triggers', () => {
    expect(
      check(`
trigger a { data: crm.Job.updated when: { status: done } target: workflow request_review }
trigger b { data: crm.Job.deleted when: { status: closed } target: workflow request_review }
trigger c { data: crm.Job.created when: { designerId: @me } target: workflow request_review }
trigger d { schedule: nightly -> request_review when: { status: closed } }
schedule nightly { label: "Nightly" cron: "0 2 * * *" }`),
    ).toEqual([
      'Trigger "a" when: "done" is not a value of JobStatus (active, stalled, lost, closed)',
      'Trigger "b": a deleted row has no state to match, so data: …deleted takes no when',
      'Trigger "c" when: model Job has no field "designerId"',
      'Trigger "d" when applies only to a data trigger (data: <database>.<Model>.updated)',
    ])
  })

  test('a data trigger needs a target', () => {
    expect(check(`trigger a { data: crm.Job.created }`)).toEqual([
      'Trigger "a" needs a target: target: workflow <name> (or -> workflow <name>)',
    ])
  })

  test('warns when the target makes the change that triggers it', () => {
    expect(
      check(`trigger loop { data: crm.Job.updated target: workflow touch_job }`, 'warning'),
    ).toEqual([
      'Trigger "loop" runs workflow "touch_job" when a Job is updated, and that workflow makes the same change; each run would trigger the next until the chain stops at its depth limit. Add when: { … } or write another model',
    ])

    // A when, or a different change, is not a loop.
    expect(
      check(
        `trigger a { data: crm.Job.updated when: { status: closed } target: workflow touch_job }
trigger b { data: crm.Job.created target: workflow touch_job }`,
        'warning',
      ),
    ).toEqual([])
  })
})
