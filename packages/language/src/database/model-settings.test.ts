import { describe, expect, test } from 'bun:test'

import { parse } from '../parser'
import { serialize } from '../serializer'
import { validate } from '../validator'

/** A database block for Marlow Kitchens; `settings` goes after the schema. */
function crm(settings: string): string {
  return `
database crm {
  schema: @prisma {
    model Client {
      id         String    @id @default(uuid(7))
      name       String
      email      String?
      designerId String?
      jobs       Job[]
    }
    model Job {
      id         String    @id @default(uuid(7))
      /// Job
      title      String
      ref        String
      status     JobStatus @default(active)
      designerId String?
      client     Client    @relation(fields: [clientId], references: [id])
      clientId   String
      valueCents Int       @default(0)
      urgent     Boolean   @default(false)
      notes      String?
      data       Json?
      updatedAt  DateTime  @updatedAt
    }
    model Link {
      a String
      b String
      @@id([a, b])
    }
    enum JobStatus { active stalled lost closed }
  }
${settings}
}
`
}

function messages(source: string, severity: 'error' | 'warning' = 'error'): string[] {
  const { ast, errors } = parse(source)
  expect(errors).toEqual([])
  return validate(ast)
    .filter((d) => d.severity === severity)
    .map((d) => d.message)
}

const FULL = crm(`
  /* How jobs behave */
  model Job {
    title: title
    search: [title, ref, notes]
    timeline: true
    unique one_job_per_ref {
      fields: [ref]
      where: { status: { not_in: [lost] } }
      message: "A job already has this reference."
    }
    immutable: [ref, clientId]
    readonly: [valueCents]
    lock {
      when: { status: closed }
      except: [notes]
    }
  }

  model Client {
    title: name
    append_only: true
  }
`)

describe('model settings: parsing', () => {
  test('parses every setting', () => {
    const { ast, errors } = parse(FULL)
    expect(errors).toEqual([])

    const job = ast.databases[0]?.models?.[0]
    expect(job?.model).toBe('Job')
    expect(job?.docComment).toBe('How jobs behave')
    expect(job?.title).toBe('title')
    expect(job?.search?.names).toEqual(['title', 'ref', 'notes'])
    expect(job?.timeline).toBe(true)
    expect(job?.unique[0]?.name).toBe('one_job_per_ref')
    expect(job?.unique[0]?.fields?.names).toEqual(['ref'])
    expect(job?.unique[0]?.message).toBe('A job already has this reference.')

    expect(job?.unique[0]?.where?.fields[0]).toMatchObject({
      field: 'status',
      test: { op: 'notIn', values: [{ value: 'lost', bare: true }] },
    })

    expect(job?.immutable?.names).toEqual(['ref', 'clientId'])
    expect(job?.readonly?.names).toEqual(['valueCents'])
    expect(job?.lock?.when?.fields[0]).toMatchObject({ field: 'status', test: { op: 'eq' } })
    expect(job?.lock?.except?.names).toEqual(['notes'])
    expect(ast.databases[0]?.models?.[1]?.appendOnly).toBe(true)
  })

  test('keeps the schema text verbatim', () => {
    const { ast } = parse(FULL)
    expect(ast.databases[0]?.schemaSource).toContain('/// Job')
    expect(ast.databases[0]?.schemaSource).not.toContain('one_job_per_ref')
  })

  test('accepts lock: { … } as well as lock { … }', () => {
    const { ast, errors } = parse(crm(`model Job { lock: { when: { status: closed } } }`))
    expect(errors).toEqual([])
    expect(ast.databases[0]?.models?.[0]?.lock?.when).toBeDefined()
  })

  test('reports an unknown model setting and keeps going', () => {
    const { ast, errors } = parse(crm(`model Job { colour: red  title: title }`))

    expect(errors.map((e) => e.message)).toEqual([
      expect.stringContaining('Unknown model setting "colour"'),
    ])

    expect(ast.databases[0]?.models?.[0]?.title).toBe('title')
  })

  test('round-trips through the serializer', () => {
    const first = parse(FULL)
    const text = serialize(first.ast)
    const second = parse(text)
    expect(second.errors).toEqual([])
    expect(serialize(second.ast)).toBe(text)

    const strip = (value: unknown) =>
      JSON.parse(JSON.stringify(value, (key, v) => (/[rR]ange(s)?$/.test(key) ? undefined : v)))

    expect(strip(second.ast.databases[0]?.models)).toEqual(strip(first.ast.databases[0]?.models))
  })
})

describe('model settings: validation', () => {
  test('a valid block has no errors or warnings', () => {
    expect(messages(FULL)).toEqual([])
    expect(messages(FULL, 'warning')).toEqual([])
  })

  test('the model must be in the schema', () => {
    expect(messages(crm(`model Invoice { timeline: true }`))).toEqual([
      'Database "crm" schema has no model "Invoice" (models: Client, Job, Link)',
    ])
  })

  test('a model has one settings block', () => {
    expect(messages(crm(`model Job { timeline: true }\nmodel Job { title: title }`))).toEqual([
      'Database "crm" has more than one model Job { } block',
    ])
  })

  test('every field named must exist and fit the setting', () => {
    expect(
      messages(
        crm(`
  model Job {
    title: client
    search: [title, nope]
    immutable: [updatedAt]
    readonly: [title, title]
    lock { when: { status: closed } except: [missing] }
  }`),
      ),
    ).toEqual([
      'Model Job title: "client" is a relation; name its key field (clientId) instead',
      'Model Job search: no field "nope" in model Job',
      'Model Job immutable: "updatedAt" is @updatedAt and changes on every write',
      'Model Job readonly lists "title" twice',
      'Model Job lock except: no field "missing" in model Job',
    ])
  })

  test('search over a non-text field warns', () => {
    expect(messages(crm(`model Job { search: [valueCents] }`), 'warning')).toEqual([
      'Model Job search: "valueCents" is Int; title search matches text fields',
    ])
  })

  test('unique rules need fields and unique names per database', () => {
    expect(
      messages(
        crm(`
  model Job {
    unique by_ref { where: { status: closed } }
  }
  model Client {
    unique by_ref { fields: [email] }
  }`),
      ),
    ).toEqual([
      'Unique rule "by_ref" requires fields: [ … ]',
      'Unique rule "by_ref" is already declared on Job in database "crm"',
    ])
  })

  test('lock needs when', () => {
    expect(messages(crm(`model Job { lock { except: [notes] } }`))).toEqual([
      'Model Job lock requires when: { … }',
    ])
  })

  test('append_only makes lock and immutable moot', () => {
    expect(
      messages(
        crm(`model Job { append_only: true  immutable: [ref] lock { when: { status: closed } } }`),
        'warning',
      ),
    ).toEqual(['Model Job is append_only, so rows never change; lock and immutable has no effect'])
  })

  test('a model without a single String or Int id is list-only', () => {
    expect(messages(crm(`model Link { timeline: true }`), 'warning')).toEqual([
      'Model Link has no single String or Int @id, so apps can list its rows but not address one',
    ])
  })

  test('_swirls_ model names are kept for the platform', () => {
    const source = `
database crm {
  schema: @prisma {
    model _swirls_activity {
      id String @id
    }
  }
}
`

    const { ast } = parse(source)
    const diag = validate(ast).find((d) => d.message.includes('kept for the platform'))

    expect(diag?.message).toBe(
      'Database "crm" model _swirls_activity: names starting with "_swirls_" are kept for the platform',
    )

    // The range points at the model inside the @prisma island.
    expect(diag?.range.start.line).toBe(4)
    expect(diag?.range.start.column).toBe(5)
  })
})

describe('conditions', () => {
  test('field tests are checked against the model', () => {
    expect(
      messages(
        crm(`
  model Job {
    lock {
      when: {
        status: archived
        urgent: "yes"
        valueCents: high
        title: 12
        client: x
        data: { empty: true }
        nope: 1
      }
    }
  }`),
      ),
    ).toEqual([
      'Model Job lock when: a condition ANDs at most 5 field tests (found 7)',
      'Model Job lock when: "archived" is not a value of JobStatus (active, stalled, lost, closed)',
      'Model Job lock when: "urgent" is a Boolean; test it with true or false',
      'Model Job lock when: "valueCents" is a number (Int)',
      'Model Job lock when: "title" is a String; write the value as text',
      'Model Job lock when: "client" is a relation; test its key field instead (clientId)',
      'Model Job lock when: "data" (Json) cannot be tested',
      'Model Job lock when: model Job has no field "nope"',
    ])
  })

  test('anyOf is one level deep and @me belongs to grants', () => {
    expect(
      messages(
        crm(`
  model Job {
    lock {
      when: {
        any_of: [
          { status: closed },
          { any_of: [{ status: lost }] },
          { designerId: @me }
        ]
      }
    }
  }`),
      ),
    ).toEqual([
      'Model Job lock when: any_of is one level deep; its members cannot hold any_of',
      "Model Job lock when: @me is the person asking, which only a database grant's where has",
    ])
  })

  test('null needs an optional field, and operators are closed', () => {
    expect(
      messages(
        crm(`model Job { lock { when: { ref: null, notes: null, status: { between: [a, b] } } } }`),
      ),
    ).toEqual([
      'Model Job lock when: "ref" is required and is never null; test it with { empty: true } or another value',
      'Model Job lock when: unknown operator "between"; a field test is a value, { in: [...] }, { not_in: [...] } or { empty: true|false }',
    ])
  })

  test('a list value must be written with in', () => {
    const { errors } = parse(crm(`model Job { lock { when: { status: [closed, lost] } } }`))
    expect(errors.map((e) => e.message)).toEqual(['Write a list as { in: [ … ] } for "status"'])
  })
})
