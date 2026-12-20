import { describe, expect, test } from 'bun:test'

import { parse } from '../parser'
import { serialize } from '../serializer'
import { validate } from '../validator'

const ACTIONS = `
action slack_post_message {
  provider: slack
  method: POST
  path: "/chat.postMessage"
}

action create_invoice {
  provider: ledgerline
  method: POST
  path: "/customers/:customerId/invoices"
}
`

function check(rest: string, severity: 'error' | 'warning') {
  const { ast, errors } = parse(`${ACTIONS}\n${rest}`)
  expect(errors).toEqual([])
  return validate(ast)
    .filter((d) => d.severity === severity)
    .map((d) => d.message)
}

const APP = `
app command {
  label: "Marlow Command"
  path: "apps/command"
  framework: tanstack_start
  access: staff
  actions: [slack_post_message, create_invoice]
}
`

describe('app actions', () => {
  test('parses and round-trips actions: [...]', () => {
    const { ast, errors } = parse(APP)
    expect(errors).toEqual([])
    expect(ast.apps?.[0]?.actions).toEqual(['slack_post_message', 'create_invoice'])
    expect(ast.apps?.[0]?.actionsRanges).toHaveLength(2)
    expect(serialize(ast)).toContain('actions: [slack_post_message, create_invoice]')
  })

  test('each action needs a connection with its provider', () => {
    expect(check(`${APP}\nconnection marlow_slack { provider: slack }`, 'error')).toEqual([
      'App "command" lists action "create_invoice", but no connection block has its provider "ledgerline"',
    ])
  })

  test('several connections for one provider warn', () => {
    const rest = `${APP}
connection marlow_slack { provider: slack }
connection showroom_slack { provider: slack }
connection ledgerline { provider: ledgerline }`

    expect(check(rest, 'error')).toEqual([])

    expect(check(rest, 'warning').filter((m) => m.includes('lists action'))).toEqual([
      'App "command" lists action "slack_post_message", and 2 connections have its provider "slack" (marlow_slack, showroom_slack); every call must name one',
    ])
  })

  test('an unknown action is an error', () => {
    const messages = check(
      `app command { path: "apps/command" framework: tanstack_start actions: [send_fax] }`,
      'error',
    )

    expect(messages.some((m) => m.includes('send_fax'))).toBe(true)
  })
})
