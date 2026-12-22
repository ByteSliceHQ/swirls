import { describe, expect, test } from 'bun:test'

import { inlineTsFileRefs } from '../inline-ts-file-refs'
import { parse } from '../parser'
import { serialize } from '../serializer'
import { validateTsFileRefs } from '../validate-ts-file-refs'
import { validate } from '../validator'

const FULL_GOAL_SOURCE = `
schema quote_request {
  label: "Quote Request"
  schema: @json {
    { "type": "object", "properties": { "requestId": { "type": "string" } }, "required": ["requestId"] }
  }
}

schema quote_result {
  label: "Quote Result"
  schema: @json {
    { "type": "object", "properties": { "total": { "type": "number" }, "grossProfit": { "type": "number" } } }
  }
}

database quotes_db {
  schema: @prisma {
    model Quote {
      id String @id
      total Float
    }
  }
}

query quote_by_request_id {
  label: "Quote by request"
  database: quotes_db
  sql: @sql { SELECT id, total FROM Quote WHERE id = {{requestId}} }
}

webhook quote_in {
  label: "Quote webhook"
  schema: quote_request
}

secret llm_keys {
  label: "LLM Keys"
  vars: [OPENROUTER_API_KEY]
}

agent quoting_agent {
  model: "anthropic/claude-sonnet-4.6"
  secrets: llm_keys
  achieves: generate_quote
}

workflow fast_quote {
  label: "Fast Quote"
  achieves: generate_quote
  root {
    type: code
    code: @ts { return { total: 100, grossProfit: 25 } }
  }
}

goal generate_quote {
  label: "Generate customer quote"
  objective: "Produce a commercially viable quote."
  input: quote_request
  output: quote_result
  by: quoting_agent

  invariant {
    minimum_margin {
      before: [send_quote]
      on_violation: block
      check: @ts { return { pass: context.args.margin >= 0.15 } }
    }
    no_unapproved_discount {
      check: @ts { return true }
    }
  }

  ensure {
    quote_persisted {
      query: quote_by_request_id
      check: @ts { return context.rows.length === 1 }
    }
  }

  optimize {
    minimize: cost
    minimize: duration
    minimize: interventions
    maximize: gross_profit @ts { return context.output.grossProfit }
  }

  budget {
    cost: 0.5
    tokens: 50000
    duration: "10m"
    attempts: 3
  }
}

trigger on_quote {
  webhook: quote_in -> goal generate_quote
}

role sales {
  match {
    department: "sales"
  }
}

policy {
  allow sales -> goal generate_quote
}

mock quote_store {
  handler: @ts { return { saved: true } }
}

playbook quote_bench {
  mocks: quote_store

  case default_agent {
    goal: generate_quote
    input: @json { { "requestId": "req-1" } }
  }

  case workflow_compare {
    goal: generate_quote
    by: fast_quote
    input: @json { { "requestId": "req-1" } }
    retries: 2
    expect {
      budget: { duration: "30s", cost: 0.1 }
    }
  }
}
`

describe('goal DSL primitive and refactors', () => {
  test('parses, validates, and round-trips a complete goal system', () => {
    const { ast, errors } = parse(FULL_GOAL_SOURCE)
    expect(errors).toEqual([])
    expect(ast.goals).toHaveLength(1)

    const goal = ast.goals![0]!
    expect(goal.name).toBe('generate_quote')
    expect(goal.label).toBe('Generate customer quote')
    expect(goal.objective).toBe('Produce a commercially viable quote.')
    expect(goal.inputSchemaRef).toBe('quote_request')
    expect(goal.outputSchemaRef).toBe('quote_result')
    expect(goal.by).toBe('quoting_agent')
    expect(goal.invariants).toHaveLength(2)
    expect(goal.invariants[0]?.before).toEqual(['send_quote'])
    expect(goal.invariants[0]?.onViolation).toBe('block')
    expect(goal.ensure).toHaveLength(1)
    expect(goal.ensure[0]?.query).toBe('quote_by_request_id')
    expect(goal.optimize).toHaveLength(4)
    expect(goal.budget?.cost).toBe(0.5)
    expect(goal.budget?.tokens).toBe(50000)
    expect(goal.budget?.durationSeconds).toBe(600)
    expect(goal.budget?.attempts).toBe(3)

    expect(ast.workflows[0]?.achieves).toBe('generate_quote')
    expect(ast.agent[0]?.achieves).toBe('generate_quote')
    expect(ast.triggers[0]?.targetKind).toBe('goal')
    expect(ast.triggers[0]?.goalName).toBe('generate_quote')
    expect(ast.policies[0]?.grants[0]?.goal).toBe('generate_quote')
    expect(ast.mocks[0]?.handler?.kind).toBe('ts_block')
    expect(ast.playbooks[0]?.cases).toHaveLength(2)
    expect(ast.playbooks[0]?.cases[0]?.goal).toBe('generate_quote')
    expect(ast.playbooks[0]?.cases[1]?.by).toBe('fast_quote')

    const diags = validate(ast).filter((d) => d.severity !== 'warning')
    expect(diags).toEqual([])

    const serialized = serialize(ast)
    const reparsed = parse(serialized)
    expect(reparsed.errors).toEqual([])
    expect(validate(reparsed.ast).filter((d) => d.severity !== 'warning')).toEqual([])
    expect(reparsed.ast.goals?.[0]?.name).toBe('generate_quote')
    expect(reparsed.ast.goals?.[0]?.optimize).toHaveLength(4)
    expect(reparsed.ast.triggers[0]?.goalName).toBe('generate_quote')
    expect(reparsed.ast.policies[0]?.grants[0]?.goal).toBe('generate_quote')
    expect(reparsed.ast.playbooks[0]?.cases[1]?.by).toBe('fast_quote')
  })

  test('supports bare trigger target resolving to a goal and flags ambiguity', () => {
    const bareGoal = parse(`
webhook wh { label: "WH" }
secret llm_keys { label: "Keys" vars: [OPENROUTER_API_KEY] }
agent a { model: "anthropic/claude-sonnet-4.6" secrets: llm_keys }
goal g {
  by: a
  ensure { ok { check: @ts { return true } } }
}
trigger t {
  webhook: wh -> g
}
`)

    expect(bareGoal.errors).toEqual([])
    expect(validate(bareGoal.ast).filter((d) => d.severity !== 'warning')).toEqual([])

    const ambiguous = parse(`
webhook wh { label: "WH" }
workflow same {
  label: "Same"
  root { type: code code: @ts { return {} } }
}
goal same {
  by: same
  ensure { ok { check: @ts { return true } } }
}
trigger t {
  webhook: wh -> same
}
`)

    const diags = validate(ambiguous.ast)
    expect(diags.some((d) => d.message.includes('matches both a workflow and a goal'))).toBe(true)
  })

  test('rejects invalid goal references, empty ensure, bad policy wildcard, and invalid playbook by:', () => {
    const bad = parse(`
workflow wf {
  label: "WF"
  achieves: missing_goal
  root { type: code code: @ts { return {} } }
}
goal broken {
  by: unknown_exec
  input: missing_schema
  invariant {
    bad_inv {
      query: missing_query
      check: @ts {   }
    }
  }
  optimize {
    maximize: custom_no_code
  }
  budget {
    cost: -1
    duration: "bad"
  }
}
role r { match { dept: "ops" } }
policy {
  allow r -> goal *
  allow r -> goal nope
}
playbook p {
  case c1 {
    workflow: wf
    by: wf
    expect { status: completed }
  }
}
`)

    expect(bad.errors.some((e) => e.message.includes('wildcard grants are not supported'))).toBe(
      true,
    )

    const msgs = validate(bad.ast).map((d) => d.message)
    expect(msgs.some((m) => m.includes('unknown workflow or agent "unknown_exec"'))).toBe(true)
    expect(msgs.some((m) => m.includes('requires an ensure'))).toBe(true)
    expect(msgs.some((m) => m.includes('unknown query "missing_query"'))).toBe(true)
    expect(msgs.some((m) => m.includes('cannot be empty'))).toBe(true)
    expect(msgs.some((m) => m.includes('custom_no_code'))).toBe(true)
    expect(msgs.some((m) => m.includes('budget.cost must be positive'))).toBe(true)
    expect(msgs.some((m) => m.includes('budget.duration is invalid'))).toBe(true)
    expect(msgs.some((m) => m.includes('unknown goal "missing_goal"'))).toBe(true)
    expect(msgs.some((m) => m.includes('unknown goal "nope"'))).toBe(true)

    expect(msgs.some((m) => m.includes('by: override is only valid when targeting a goal:'))).toBe(
      true,
    )

    expect(msgs.some((m) => m.includes('undefined schema "missing_schema"'))).toBe(true)
  })

  test('validates and inlines @ts file references on goal checks and mock handlers', () => {
    const parsed = parse(`
agent a { provider: anthropic model: "claude-sonnet-4-6" }
goal g {
  by: a
  ensure {
    persisted { check: @ts "./checks/persisted.ts.swirls" }
  }
  optimize {
    maximize: margin @ts "./checks/margin.ts.swirls"
  }
}
mock m {
  handler: @ts "./mocks/store.ts.swirls"
}
`)

    expect(parsed.errors).toEqual([])

    const files = new Map<string, string>([
      ['/project/checks/persisted.ts.swirls', 'return true'],
      ['/project/checks/margin.ts.swirls', 'return 42'],
      ['/project/mocks/store.ts.swirls', 'return { ok: true }'],
    ])

    const refDiags = validateTsFileRefs(parsed.ast, {
      swirlsFilePath: '/project/app.swirls',
      existsSync: (p) => files.has(p),
    })

    expect(refDiags).toEqual([])

    inlineTsFileRefs(parsed.ast, {
      swirlsFilePath: '/project/app.swirls',
      readFileSync: (p) => files.get(p) ?? '',
    })

    expect(parsed.ast.goals?.[0]?.ensure[0]?.check).toMatchObject({
      kind: 'ts_block',
      code: 'return true',
    })

    expect(parsed.ast.goals?.[0]?.optimize[0]).toMatchObject({
      kind: 'custom',
      score: { kind: 'ts_block', code: 'return 42' },
    })

    expect(parsed.ast.mocks[0]?.handler).toMatchObject({
      kind: 'ts_block',
      code: 'return { ok: true }',
    })
  })
})
