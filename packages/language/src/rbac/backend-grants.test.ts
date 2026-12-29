import { describe, expect, test } from 'bun:test'

import { parse } from '../parser'
import { serialize } from '../serializer'
import { validate } from '../validator'

const WORKSPACE = `
database crm {
  schema: @prisma {
    model Client {
      id         String  @id @default(uuid(7))
      name       String
      designerId String?
    }
    model Job {
      id         String  @id @default(uuid(7))
      designerId String?
    }
    model PropertyRecord {
      id     String @id @default(uuid(7))
      parcel String
    }
  }
}

connection marlow_slack { provider: slack }

action slack_post_message {
  provider: slack
  method: POST
  path: "/chat.postMessage"
}

role designer { description: "Sales designer" }
role viewer { description: "Look only" }
`

function check(policy: string, severity: 'error' | 'warning' = 'error') {
  const { ast, errors } = parse(`${WORKSPACE}\n${policy}`)
  expect(errors).toEqual([])
  return validate(ast)
    .filter((d) => d.severity === severity)
    .map((d) => d.message)
}

describe('database and action grants: parsing', () => {
  const source = `${WORKSPACE}
policy {
  allow designer -> database crm {
    read: *
    write: [Client, Job]
    where Job: { designerId: @me }
  }
  deny viewer -> database crm { models: [PropertyRecord] }
  allow designer -> action slack_post_message
}
`

  test('parses each grant', () => {
    const { ast, errors } = parse(source)
    expect(errors).toEqual([])
    const [allow, deny, action] = ast.policies[0]!.grants

    expect(allow).toMatchObject({
      effect: 'allow',
      role: 'designer',
      database: 'crm',
      read: { all: true },
      write: { all: false, names: ['Client', 'Job'] },
    })

    expect(allow?.where?.[0]?.model).toBe('Job')

    expect(allow?.where?.[0]?.condition.fields[0]).toMatchObject({
      field: 'designerId',
      test: { op: 'eq', value: { value: '@me', bare: false } },
    })

    expect(deny).toMatchObject({ effect: 'deny', database: 'crm', models: ['PropertyRecord'] })

    expect(action).toMatchObject({
      effect: 'allow',
      role: 'designer',
      action: 'slack_post_message',
    })
  })

  test('round-trips through the serializer', () => {
    const text = serialize(parse(source).ast)
    expect(text).toContain('where Job: { designerId: @me }')
    expect(text).toContain('allow designer -> action slack_post_message')
    const again = parse(text)
    expect(again.errors).toEqual([])
    expect(serialize(again.ast)).toBe(text)
  })

  test('an action grant takes no body and a database grant no wildcard', () => {
    const { errors } = parse(`
policy {
  allow designer -> action slack_post_message { tools: [x] }
  allow designer -> database * { read: * }
}
`)

    expect(errors.map((e) => e.message)).toEqual([
      'Action grants do not accept a body',
      'Database grants must name one database; wildcard grants are not supported',
    ])
  })
})

describe('database and action grants: validation', () => {
  test('a well-formed policy is clean', () => {
    expect(
      check(`
policy {
  allow designer -> database crm { read: * write: [Client] where Client: { designerId: @me } }
  deny viewer -> database crm { models: [PropertyRecord] }
  allow designer -> action slack_post_message
}`),
    ).toEqual([])
  })

  test('names must exist', () => {
    expect(
      check(`
policy {
  allow ghost -> database crm { read: [Invoice] }
  allow designer -> database ledger { read: * }
  allow designer -> action send_fax
}`),
    ).toEqual([
      'Policy references unknown role "ghost"',
      'Database "crm" schema has no model "Invoice"',
      'Policy references unknown database "ledger"',
      'Policy references unknown action "send_fax"',
    ])
  })

  test('where must narrow a model the grant reaches, with a valid condition', () => {
    expect(
      check(`
policy {
  allow designer -> database crm {
    read: [Client]
    where Job: { designerId: @me }
    where Client: { region: north }
  }
}`),
    ).toEqual([
      'allow designer -> database crm: where Job narrows a model this grant does not read or write',
      'Grant where Client: model Client has no field "region"',
    ])
  })

  test('allow and deny forms are kept apart', () => {
    expect(
      check(`
policy {
  allow designer -> database crm { models: [Client] }
  deny viewer -> database crm { read: * where Client: { name: x } }
  allow viewer -> database crm
}`),
    ).toEqual([
      'allow designer -> database crm: models: [...] is the deny form; an allow grant names read and write',
      'deny viewer -> database crm: where narrows what a role reaches and belongs on an allow grant',
      'allow viewer -> database crm grants nothing; write read: * or read: [Model, …] (and write)',
    ])
  })
})

describe('assigned roles', () => {
  test('a role with no match is valid and silent', () => {
    expect(check('', 'warning')).toEqual([])
  })

  test('an explicit empty match still warns', () => {
    const { ast } = parse(`role nobody { match { } }`)

    expect(validate(ast).map((d) => d.message)).toEqual([
      'Role "nobody" has an empty match { }; remove it to declare an assigned role',
    ])
  })
})

const READS = `
query open_jobs {
  database: crm
  sql: @sql { SELECT id FROM "Job" }
  output: @json { { "type": "object", "properties": { "id": { "type": "string" } } } }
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

describe('query and stream grants', () => {
  const source = `${WORKSPACE}${READS}
policy {
  allow designer -> query open_jobs
  deny viewer -> query open_jobs
  allow viewer -> stream job_activity
}
`

  test('parse each grant', () => {
    const { ast, errors } = parse(source)
    expect(errors).toEqual([])
    const [allowQuery, denyQuery, allowStream] = ast.policies[0]!.grants
    expect(allowQuery).toMatchObject({ effect: 'allow', role: 'designer', query: 'open_jobs' })
    expect(denyQuery).toMatchObject({ effect: 'deny', role: 'viewer', query: 'open_jobs' })
    expect(allowStream).toMatchObject({ effect: 'allow', role: 'viewer', stream: 'job_activity' })
    expect(allowQuery?.agent).toBeUndefined()
  })

  test('round-trip through the serializer', () => {
    const text = serialize(parse(source).ast)
    expect(text).toContain('allow designer -> query open_jobs')
    expect(text).toContain('allow viewer -> stream job_activity')
    const again = parse(text)
    expect(again.errors).toEqual([])
    expect(serialize(again.ast)).toBe(text)
  })

  test('a well-formed policy is clean', () => {
    expect(
      check(
        `${READS}\npolicy {\n  allow designer -> query open_jobs\n  allow viewer -> stream job_activity\n}`,
      ),
    ).toEqual([])
  })

  test('names must exist, reported at the target name', () => {
    const { ast } = parse(`${WORKSPACE}${READS}
policy {
  allow ghost -> query open_jobs
  allow designer -> query closed_jobs
  allow designer -> stream job_feed
}
`)

    const found = validate(ast).filter((d) => d.severity === 'error')

    expect(found.map((d) => d.message)).toEqual([
      'Policy references unknown role "ghost"',
      'Policy references unknown query "closed_jobs"',
      'Policy references unknown stream "job_feed"',
    ])

    const grants = ast.policies[0]!.grants
    expect(found[1]?.range).toEqual(grants[1]!.agentRange)
    expect(found[2]?.range).toEqual(grants[2]!.agentRange)
  })

  test('take no body and no wildcard', () => {
    const { errors } = parse(`
policy {
  allow designer -> query open_jobs { tools: [x] }
  allow designer -> stream * 
}
`)

    expect(errors.map((e) => e.message)).toEqual([
      'Query grants do not accept a body',
      'Stream grants must name one stream; wildcard grants are not supported',
    ])
  })
})

describe('claims of the customer asking', () => {
  const grant = (where: string) => `
identity crew { claims: [org_id, "app:crew-id"] }
policy {
  allow designer -> database crm {
    read: [Client, Job]
    where ${where}
  }
}`

  test('a grant narrows rows by a claim, and round-trips', () => {
    const source = `${WORKSPACE}${grant('Job: { any_of: [{ designerId: @claim.org_id }, { designerId: { in: [@me, @claim.app:crew-id] } }] }')}`
    const { ast, errors } = parse(source)
    expect(errors).toEqual([])
    expect(validate(ast).filter((d) => d.severity === 'error')).toEqual([])

    const once = serialize(ast)
    expect(once).toContain('designerId: @claim.org_id')
    expect(once).toContain('[@me, @claim.app:crew-id]')
    const again = parse(once)
    expect(again.errors).toEqual([])
    expect(serialize(again.ast)).toBe(once)
  })

  test('a claim needs a name', () => {
    expect(check(grant('Job: { designerId: @claim. }'))).toEqual([
      'Grant where Job: write a claim as @claim.<name>, for example @claim.org_id',
    ])
  })

  test('a claim is one some identity lists', () => {
    expect(check(grant('Job: { designerId: @claim.org_idd }'))).toEqual([
      'Grant where Job: no identity lists claim "org_idd" (they list org_id, app:crew-id)',
    ])
  })

  test('a claim is compared with text only', () => {
    const { ast } = parse(`
database ledger {
  schema: @prisma {
    model Entry {
      id    String @id @default(uuid(7))
      total Int
    }
  }
}
identity clients { claims: [org_role, limit] }
role client { match { org_role: "org:member" } }
policy { allow client -> database ledger { read: * where Entry: { total: @claim.limit } } }
`)

    expect(
      validate(ast)
        .filter((d) => d.severity === 'error')
        .map((d) => d.message),
    ).toEqual([
      'Grant where Entry: a claim is text, and "total" is a Int; test a String field with @claim.limit',
    ])
  })

  test('only a grant knows who is asking', () => {
    const { ast } = parse(`
database crm {
  schema: @prisma {
    model Job {
      id     String @id @default(uuid(7))
      status String
    }
  }
  model Job { lock { when: { status: @claim.org_id } } }
}
`)

    expect(
      validate(ast)
        .filter((d) => d.severity === 'error')
        .map((d) => d.message),
    ).toEqual([
      "Model Job lock when: @claim.org_id is a claim of the customer asking, which only a database grant's where has",
    ])
  })
})
