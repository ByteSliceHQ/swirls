import { describe, expect, test } from 'bun:test'

import { parseDeploymentDefinition } from './deployment-definition'

const ID_AGENT = '01955e6a-0000-7000-8000-000000000001'
const ID_GOAL = '01955e6a-0000-7000-8000-000000000002'
const ID_WEBHOOK = '01955e6a-0000-7000-8000-000000000003'
const ID_TRIGGER = '01955e6a-0000-7000-8000-000000000004'
const ID_QUERY = '01955e6a-0000-7000-8000-000000000005'
const CONTRACT_HASH = 'a'.repeat(64)

describe('deployment definition goal schema', () => {
  test('accepts a valid goal backed by an agent, trigger, and policy grant', () => {
    const result = parseDeploymentDefinition({
      webhooks: [{ id: ID_WEBHOOK, name: 'quote_in', label: 'Quote In' }],
      agentBlocks: [
        {
          id: ID_AGENT,
          name: 'quoting_agent',
          provider: 'anthropic',
          model: 'claude-sonnet-4-6',
          achieves: 'generate_quote',
        },
      ],
      queryBlocks: [
        {
          id: ID_QUERY,
          name: 'quote_by_request',
          label: 'Quote by request',
          database: 'app_db',
          sql: 'select * from quotes',
          params: [],
        },
      ],
      goals: [
        {
          id: ID_GOAL,
          name: 'generate_quote',
          label: 'Generate quote',
          objective: 'Produce a commercially viable quote.',
          inputSchema: { type: 'object', properties: { requestId: { type: 'string' } } },
          outputSchema: { type: 'object', properties: { total: { type: 'number' } } },
          executorKind: 'agent',
          executorName: 'quoting_agent',
          executorId: ID_AGENT,
          invariants: [
            {
              name: 'minimum_margin',
              before: ['send_quote'],
              onViolation: 'block',
              checkCode: 'return context.args.margin >= 0.15',
            },
          ],
          ensure: [
            {
              name: 'quote_persisted',
              query: 'quote_by_request',
              checkCode: 'return context.rows.length === 1',
            },
          ],
          optimize: [
            { direction: 'minimize', metric: 'cost' },
            {
              direction: 'maximize',
              name: 'gross_profit',
              scoreCode: 'return context.output.grossProfit',
            },
          ],
          budget: { cost: 0.5, tokens: 50_000, durationSeconds: 600, attempts: 3 },
          contractHash: CONTRACT_HASH,
        },
      ],
      triggers: [
        {
          id: ID_TRIGGER,
          name: 'on_quote_request',
          resourceType: 'webhook',
          resourceId: ID_WEBHOOK,
          goalId: ID_GOAL,
        },
      ],
      roles: [{ name: 'sales', match: [{ claim: 'department', op: 'eq', values: ['sales'] }] }],
      policies: [{ grants: [{ effect: 'allow', role: 'sales', goal: 'generate_quote' }] }],
    })

    expect(result.success).toBe(true)
  })

  test('rejects a trigger setting both workflowId and goalId or neither', () => {
    const both = parseDeploymentDefinition({
      webhooks: [{ id: ID_WEBHOOK, name: 'quote_in', label: 'Quote In' }],
      triggers: [
        {
          id: ID_TRIGGER,
          name: 'bad',
          resourceType: 'webhook',
          resourceId: ID_WEBHOOK,
          workflowId: ID_AGENT,
          goalId: ID_GOAL,
        },
      ],
    })

    expect(both.success).toBe(false)

    const neither = parseDeploymentDefinition({
      webhooks: [{ id: ID_WEBHOOK, name: 'quote_in', label: 'Quote In' }],
      triggers: [
        {
          id: ID_TRIGGER,
          name: 'bad',
          resourceType: 'webhook',
          resourceId: ID_WEBHOOK,
        },
      ],
    })

    expect(neither.success).toBe(false)
  })

  test('rejects a goal referencing an unknown executor or unknown query', () => {
    const unknownExec = parseDeploymentDefinition({
      goals: [
        {
          id: ID_GOAL,
          name: 'generate_quote',
          label: 'Generate quote',
          executorKind: 'agent',
          executorName: 'missing_agent',
          executorId: ID_AGENT,
          ensure: [{ name: 'ok', checkCode: 'return true' }],
          contractHash: CONTRACT_HASH,
        },
      ],
    })

    expect(unknownExec.success).toBe(false)

    const unknownQuery = parseDeploymentDefinition({
      agentBlocks: [
        {
          id: ID_AGENT,
          name: 'quoting_agent',
          provider: 'anthropic',
          model: 'claude-sonnet-4-6',
        },
      ],
      goals: [
        {
          id: ID_GOAL,
          name: 'generate_quote',
          label: 'Generate quote',
          executorKind: 'agent',
          executorName: 'quoting_agent',
          executorId: ID_AGENT,
          ensure: [{ name: 'ok', query: 'no_such_query', checkCode: 'return true' }],
          contractHash: CONTRACT_HASH,
        },
      ],
    })

    expect(unknownQuery.success).toBe(false)
  })
})
