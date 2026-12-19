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
