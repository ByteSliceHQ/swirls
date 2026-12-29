import { describe, expect, test } from 'bun:test'

import { parse } from '../parser'
import { serialize } from '../serializer'
import { validate } from '../validator'
import { emptyWorkspaceResourceIndex } from '../workspace/workspace-resources'

const messagesOf = (source: string, severity: 'error' | 'warning' = 'error') => {
  const { ast, errors } = parse(source)

  return [
    ...(severity === 'error' ? errors : []),
    ...validate(ast).filter((d) => d.severity === severity),
  ].map((d) => d.message)
}

describe('identity', () => {
  test('names who signs in, and what is said of them; round-trips', () => {
    const { ast, errors } = parse(`
/** Clients of the business. */
identity clients {
  label: "Client sign-in"
  description: "Clients, in their own company"
  claims: [org_id, org_role, "app:crew-id"]
}
`)

    expect(errors).toEqual([])
    expect(validate(ast)).toEqual([])
    const [identity] = ast.identities ?? []
    expect(identity?.label).toBe('Client sign-in')

    expect(identity?.claims.map((claim) => claim.name)).toEqual([
      'org_id',
      'org_role',
      'app:crew-id',
    ])

    const once = serialize(ast)
    const again = parse(once)
    expect(again.errors).toEqual([])
    expect(serialize(again.ast)).toBe(once)
  })

  test('says what is wrong with its claims', () => {
    expect(messagesOf('identity clients { }')).toEqual([
      'Identity "clients" lists no claims, so no role could tell its people apart; add claims: [org_id], or what your provider says of a person',
    ])

    expect(messagesOf('identity clients { claims: [org_id, org_id, "a b"] }')).toEqual([
      'Identity "clients" lists claim "org_id" more than once',
      'Identity "clients": "a b" cannot name a claim',
    ])

    expect(messagesOf('identity clients { claims: org_id }')[0]).toStartWith(
      'Identity "clients" claims must be a list',
    )
  })

  test('is declared once', () => {
    expect(
      messagesOf('identity clients { claims: [a] }\nidentity clients { claims: [a] }'),
    ).toEqual(['Duplicate identity name "clients"'])
  })

  test('holds no address: which provider answers to it is not for a file to say', () => {
    expect(
      messagesOf('identity clients { issuer: "https://login.example.com" claims: [org_id] }'),
    ).toEqual([
      'An identity does not hold "issuer": which provider answers to "clients" is set where the files are deployed, per environment',
    ])
  })

  test('a role that matches a claim no identity lists is a warning, where there are identities', () => {
    const role = 'role client { match { org_rol: "org:member" } }'

    expect(messagesOf(role, 'warning').filter((m) => m.includes('identity'))).toEqual([])

    expect(messagesOf(`identity clients { claims: [org_role] }\n${role}`, 'warning')).toContain(
      'Role "client" matches claim "org_rol", which no identity lists, so no customer of an app ever holds it',
    )
  })

  test('an app finds an identity another file declares', () => {
    const identities = parse('identity clients { claims: [org_id] }').ast.identities ?? []
    const workspace = emptyWorkspaceResourceIndex()

    for (const identity of identities) {
      workspace.identities?.set(identity.name, [])
      workspace.identityBlocks?.set(identity.name, identity)
    }

    const app = parse('app portal { path: "apps/portal" access: custom identity: clients }').ast

    expect(validate(app, { workspace }).filter((d) => d.severity === 'error')).toEqual([])
    expect(validate(app).filter((d) => d.severity === 'error')).toHaveLength(1)
  })
})
