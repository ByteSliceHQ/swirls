import { describe, expect, test } from 'bun:test'

import { inlineTsFileRefs } from '../inline-ts-file-refs'
import { parse } from '../parser'
import { serialize } from '../serializer'
import { validateTsFileRefs } from '../validate-ts-file-refs'
import { validate } from '../validator'

const BASE_FIXTURE = `
secret llm_keys {
  vars: [OPENROUTER_API_KEY, STRIPE_WEBHOOK_SECRET]
}

schema invoice_input {
  label: "Invoice input"
  schema: @json {
    {
      "type": "object",
      "properties": {
        "invoiceId": { "type": "string" }
      },
      "required": ["invoiceId"]
    }
  }
}

workflow send_reminder {
  label: "Send reminder"
  description: "Sends a payment reminder email"
  root {
    type: code
    input_schema: invoice_input
    output_schema: @json { { "type": "object", "properties": { "sent": { "type": "boolean" } } } }
    code: @ts { return { sent: true } }
  }
}

goal recover_overdue_invoice {
  label: "Recover overdue invoice"
  objective: "Collect payment on an overdue invoice without breaching compliance."
  input: invoice_input
  by: send_reminder
  ensure {
    reminder_sent {
      check: @ts { return context.output.sent === true }
    }
  }
}

agent ar_specialist {
  secrets: llm_keys
  model: "anthropic/claude-sonnet-4.6"
  tools: [send_reminder, recover_overdue_invoice]
  profile outreach {
    description: "Outreach profile"
    tools: [recover_overdue_invoice]
  }
  profile escalations {
    description: "Escalations profile"
  }
}

webhook stripe_overdue {
  label: "Stripe overdue webhook"
  secret: llm_keys.STRIPE_WEBHOOK_SECRET
  header: "X-Stripe-Token"
}

schedule monday_morning {
  label: "Monday morning"
  cron: "0 9 * * 1"
}

role finance {
  match { department: "finance" }
}

role exec {
  match { org_role: "admin" }
}
`

describe('swarm DSL primitive and cross-block integrations', () => {
  test('parses, validates, and round-trips a complete swarm system with all cross-block integrations', () => {
    const source = `${BASE_FIXTURE}
swarm collections_team {
  label: "Accounts Receivable"
  description: "Coordinates overdue invoice follow-up."
  objective: "Keep 60+ day past-due invoices below 2%."
  goals: [recover_overdue_invoice]
  instructions: @ts { return "Always check invoice history before emailing." }
  channels: [overdue, disputes, escalations, metrics, "support/billing"]
  tasks: true
  poll: "5m"
  enabled: true
  budget {
    activations: 200
    cadence: daily
  }

  member collector {
    agent: ar_specialist
    profile: outreach
    description: "Follows up on overdue invoices."
    channels: [overdue]
    rest: "30s"
    retries: 2
  }

  member "escalation-lead" {
    agent: ar_specialist
    profile: escalations
    description: "Handles disputed invoices and escalations."
    channels: [disputes, escalations, "support/"]
    rest: "15s"
    retries: 3
    tasks: true
  }

  member reviewer {
    agent: ar_specialist
    description: "Mention-only compliance reviewer."
    tasks: false
  }
}

trigger on_overdue_webhook {
  webhook: stripe_overdue -> swarm collections_team.overdue
}

trigger weekly_ar_review {
  schedule: monday_morning -> swarm collections_team.metrics
  as: task
}

trigger billing_subchannel {
  webhook: stripe_overdue -> swarm collections_team."support/billing"
  as: message
}

channel ar_slack {
  label: "AR Slack"
  platform: slack
  swarm: collections_team
  channel: disputes
}

workflow escalate_invoice {
  label: "Escalate invoice"
  root {
    type: code
    code: @ts { return { invoiceId: "inv_123" } }
  }
  node notify_swarm {
    type: swarm
    swarm: collections_team
    channel: escalations
    action: create_task
    for: "escalation-lead"
    text: @ts { return \`Invoice \${context.root.output.invoiceId} failed retries.\` }
  }
  flow { root -> notify_swarm }
}

policy {
  allow finance -> swarm collections_team
  allow exec -> swarm collections_team { access: read }
}
`

    const parsed = parse(source)
    expect(parsed.errors).toEqual([])
    expect(parsed.ast.swarms).toHaveLength(1)

    const swarm = parsed.ast.swarms![0]!
    expect(swarm.name).toBe('collections_team')
    expect(swarm.label).toBe('Accounts Receivable')
    expect(swarm.goals).toEqual(['recover_overdue_invoice'])

    expect(swarm.channels).toEqual([
      'overdue',
      'disputes',
      'escalations',
      'metrics',
      'support/billing',
    ])

    expect(swarm.poll).toBe('5m')
    expect(swarm.pollSeconds).toBe(300)
    expect(swarm.enabled).toBe(true)
    expect(swarm.budget?.activations).toBe(200)
    expect(swarm.budget?.cadence).toBe('daily')
    expect(swarm.members.map((m) => m.name)).toEqual(['collector', 'escalation-lead', 'reviewer'])
    expect(swarm.members[1]?.channels).toEqual(['disputes', 'escalations', 'support/'])

    const diagnostics = validate(parsed.ast)
    expect(diagnostics.filter((d) => d.severity !== 'warning')).toEqual([])
    expect(diagnostics.filter((d) => d.severity === 'warning')).toEqual([])

    // Round-trip through serializer -> parser
    const roundTripped = parse(serialize(parsed.ast))
    expect(roundTripped.errors).toEqual([])
    expect(validate(roundTripped.ast).filter((d) => d.severity !== 'warning')).toEqual([])

    expect(roundTripped.ast.swarms?.[0]?.members.map((m) => m.name)).toEqual([
      'collector',
      'escalation-lead',
      'reviewer',
    ])

    expect(roundTripped.ast.triggers.find((t) => t.name === 'weekly_ar_review')?.swarmAction).toBe(
      'task',
    )

    expect(roundTripped.ast.channels[0]?.swarm).toBe('collections_team')
    expect(roundTripped.ast.channels[0]?.swarmChannel).toBe('disputes')
    expect(roundTripped.ast.policies[0]?.grants[1]?.swarm).toBe('collections_team')
    expect(roundTripped.ast.policies[0]?.grants[1]?.access).toBe('read')
  })

  test('supports dotted and slash subchannel paths on triggers and swarm nodes', () => {
    const source = `${BASE_FIXTURE}
swarm support_desk {
  channels: [support]
  member triage {
    agent: ar_specialist
    description: "Triages support tickets"
    channels: ["support/"]
  }
}

trigger t_dotted {
  webhook: stripe_overdue -> swarm support_desk.support.billing
}

trigger t_slash {
  webhook: stripe_overdue -> swarm support_desk.support/refunds
}

workflow post_support {
  label: "Post support"
  root {
    type: swarm
    swarm: support_desk
    channel: support/vip
    text: "VIP alert"
  }
}
`

    const parsed = parse(source)
    expect(parsed.errors).toEqual([])
    expect(parsed.ast.triggers[0]?.swarmChannel).toBe('support/billing')
    expect(parsed.ast.triggers[1]?.swarmChannel).toBe('support/refunds')

    expect(parsed.ast.workflows[1]?.nodes[0]?.configFields.channel).toMatchObject({
      kind: 'string',
      value: 'support/vip',
    })

    expect(validate(parsed.ast)).toEqual([])
  })

  test('emits non-fatal chatter-loop warning when 2+ members subscribe to exact same channel', () => {
    const source = `${BASE_FIXTURE}
swarm noisy_team {
  channels: [general]
  member alpha {
    agent: ar_specialist
    description: "Alpha"
    channels: [general]
  }
  member beta {
    agent: ar_specialist
    description: "Beta"
    channels: [general]
  }
}
`

    const parsed = parse(source)
    expect(parsed.errors).toEqual([])
    const diags = validate(parsed.ast)
    expect(diags.filter((d) => d.severity !== 'warning')).toEqual([])
    const warnings = diags.filter((d) => d.severity === 'warning')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.message).toContain('alpha, beta')
    expect(warnings[0]?.message).toContain('"general"')
  })

  test('validates swarm constraints: members, names, refs, durations, retries, budget, channels, captures', () => {
    const source = `${BASE_FIXTURE}
swarm empty_swarm {
  poll: "5s"
  goals: [missing_goal]
  instructions: @ts(x = root.output) { return "nope" }
  budget {
    activations: 20000
  }
}

swarm bad_members {
  channels: [overdue]
  member Bad_Name {
    agent: missing_agent
    description: ""
    channels: [unknown_ch]
    rest: "2s"
    retries: 11
  }
  member dup {
    agent: ar_specialist
    profile: missing_profile
    description: "First"
  }
  member dup {
    agent: ar_specialist
    description: "Second"
  }
}
`

    const parsed = parse(source)
    expect(parsed.errors.some((e) => e.message.includes('@ts capture lists'))).toBe(true)

    const errors = validate(parsed.ast).filter((d) => d.severity !== 'warning')
    const messages = errors.map((e) => e.message)

    expect(messages.some((m) => m.includes('at least 1 member'))).toBe(true)
    expect(messages.some((m) => m.includes('poll must be at least "10s"'))).toBe(true)
    expect(messages.some((m) => m.includes('unknown goal "missing_goal"'))).toBe(true)

    expect(
      messages.some((m) => m.includes('budget.activations must be an integer between 1 and 10000')),
    ).toBe(true)

    expect(messages.some((m) => m.includes('member name "Bad_Name" must match'))).toBe(true)
    expect(messages.some((m) => m.includes('unknown agent "missing_agent"'))).toBe(true)
    expect(messages.some((m) => m.includes('requires a non-empty description'))).toBe(true)
    expect(messages.some((m) => m.includes('undeclared channel "unknown_ch"'))).toBe(true)
    expect(messages.some((m) => m.includes('rest must be at least "5s"'))).toBe(true)

    expect(messages.some((m) => m.includes('retries must be an integer between 0 and 10'))).toBe(
      true,
    )

    expect(messages.some((m) => m.includes('unknown profile "missing_profile"'))).toBe(true)
    expect(messages.some((m) => m.includes('Duplicate member "dup"'))).toBe(true)
  })

  test('rejects more than 25 members on a swarm', () => {
    const members = Array.from(
      { length: 26 },
      (_, i) => `
  member m${i} {
    agent: ar_specialist
    description: "Member ${i}"
  }`,
    ).join('\n')

    const parsed = parse(`${BASE_FIXTURE}\nswarm big_swarm {\n${members}\n}`)
    expect(parsed.errors).toEqual([])
    const errors = validate(parsed.ast)
    expect(errors.some((e) => e.message.includes('at most 25 members'))).toBe(true)
  })

  test('validates cross-block errors for trigger, channel, workflow swarm node, and policy', () => {
    const source = `${BASE_FIXTURE}
swarm ops {
  channels: [alerts]
  member oncall {
    agent: ar_specialist
    description: "On-call responder"
    channels: [alerts]
  }
}

trigger bad_swarm_ref {
  webhook: stripe_overdue -> swarm nope.alerts
}

trigger bad_swarm_channel {
  webhook: stripe_overdue -> swarm ops.wrong
}

trigger bad_as_on_workflow {
  webhook: stripe_overdue -> send_reminder
  as: task
}

channel bad_both {
  label: "Both"
  platform: slack
  agent: ar_specialist
  swarm: ops
  channel: alerts
}

channel bad_missing_board_ch {
  label: "Missing ch"
  platform: slack
  swarm: ops
}

channel bad_undeclared_board_ch {
  label: "Bad ch"
  platform: discord
  swarm: ops
  channel: unknown_ch
}

workflow bad_swarm_node {
  label: "Bad swarm node"
  root {
    type: swarm
    swarm: ops
    channel: nope
    action: post
    for: ghost_member
    text: "hi"
  }
}

policy {
  allow finance -> swarm missing_swarm
  allow exec -> swarm *
}
`

    const parsed = parse(source)

    expect(parsed.errors.some((e) => e.message.includes('wildcard grants are not supported'))).toBe(
      true,
    )

    const messages = validate(parsed.ast).map((d) => d.message)
    expect(messages.some((m) => m.includes('Trigger references swarm "nope"'))).toBe(true)
    expect(messages.some((m) => m.includes('targets undeclared channel "wrong"'))).toBe(true)

    expect(messages.some((m) => m.includes('"as:" is only valid when targeting a swarm'))).toBe(
      true,
    )

    expect(messages.some((m) => m.includes('cannot declare both agent and swarm'))).toBe(true)
    expect(messages.some((m) => m.includes('must declare channel: <board_channel>'))).toBe(true)
    expect(messages.some((m) => m.includes('targets undeclared channel "unknown_ch"'))).toBe(true)
    expect(messages.some((m) => m.includes('targets undeclared channel "nope"'))).toBe(true)

    expect(
      messages.some((m) => m.includes('"for" is only valid when action is "create_task"')),
    ).toBe(true)

    expect(messages.some((m) => m.includes('unknown member "ghost_member"'))).toBe(true)

    expect(
      messages.some((m) => m.includes('Policy references unknown swarm "missing_swarm"')),
    ).toBe(true)
  })

  test('validates goal blocks used in agent.tools', () => {
    const validZeroArgGoal = `
secret llm_keys { vars: [OPENROUTER_API_KEY] }
workflow run_check {
  label: "Run check"
  root { type: code code: @ts { return { ok: true } } }
}
goal health_goal {
  description: "Verify system health"
  by: run_check
  ensure { ok { check: @ts { return true } } }
}
agent ops_agent {
  secrets: llm_keys
  model: "anthropic/claude-sonnet-4.6"
  tools: [health_goal]
}
`

    const parsedOk = parse(validZeroArgGoal)
    expect(parsedOk.errors).toEqual([])
    expect(validate(parsedOk.ast)).toEqual([])

    const invalidGoals = `
secret llm_keys { vars: [OPENROUTER_API_KEY] }
workflow run_check {
  label: "Run check"
  root { type: code code: @ts { return { ok: true } } }
}
goal no_desc_goal {
  by: run_check
  ensure { ok { check: @ts { return true } } }
}
goal empty_props_goal {
  objective: "Has empty input properties"
  input: @json { { "type": "object", "properties": {} } }
  by: run_check
  ensure { ok { check: @ts { return true } } }
}
agent ops_agent {
  secrets: llm_keys
  model: "anthropic/claude-sonnet-4.6"
  tools: [no_desc_goal, empty_props_goal, nonexistent_tool]
}
`

    const parsedBad = parse(invalidGoals)
    expect(parsedBad.errors).toEqual([])
    const messages = validate(parsedBad.ast).map((d) => d.message)
    expect(messages.some((m) => m.includes('neither description nor objective is set'))).toBe(true)

    expect(
      messages.some((m) => m.includes('input schema must declare a non-empty properties')),
    ).toBe(true)

    expect(
      messages.some((m) =>
        m.includes('tool "nonexistent_tool" is not defined as a workflow or goal'),
      ),
    ).toBe(true)
  })

  test('validates and inlines @ts file references on swarm.instructions and swarm node text', () => {
    const source = `${BASE_FIXTURE}
swarm ref_swarm {
  instructions: @ts "./instructions.ts.swirls"
  member scout {
    agent: ar_specialist
    description: "Scouts"
  }
}

workflow notify {
  label: "Notify"
  root {
    type: swarm
    swarm: ref_swarm
    channel: inbox
    text: @ts "./message.ts.swirls"
  }
}
`

    const parsed = parse(source)
    expect(parsed.errors).toEqual([])

    const missing = validateTsFileRefs(parsed.ast, {
      swirlsFilePath: '/proj/main.swirls',
      existsSync: () => false,
    })

    expect(missing).toHaveLength(2)

    const present = validateTsFileRefs(parsed.ast, {
      swirlsFilePath: '/proj/main.swirls',
      existsSync: (p) => p === '/proj/instructions.ts.swirls' || p === '/proj/message.ts.swirls',
    })

    expect(present).toEqual([])

    inlineTsFileRefs(parsed.ast, {
      swirlsFilePath: '/proj/main.swirls',
      readFileSync: (p) =>
        p.endsWith('instructions.ts.swirls') ? 'return "Be brief."' : 'return "Ping @scout"',
    })

    expect(parsed.ast.swarms?.[0]?.instructions).toMatchObject({
      kind: 'ts_block',
      code: 'return "Be brief."',
    })

    expect(parsed.ast.workflows[1]?.nodes[0]?.configFields.text).toMatchObject({
      kind: 'ts_block',
      code: 'return "Ping @scout"',
    })
  })

  test('parses, validates, and round-trips typed channel blocks with channel physics', () => {
    const source = `${BASE_FIXTURE}
swarm guest_ops {
  label: "Guest Ops"

  channel facts {
    mode: knowledge
    description: "Canonical rates and cabin policies."
    writers: [collector, "escalation-lead"]
    wake_on_human_write: true
  }

  channel "needs-owner" {
    mode: human_only
    description: "Escalations requiring the host."
    max_peer_hops: 1
  }

  channel inquiries {
    mode: threads
    description: "Incoming guest inquiries."
    max_peer_hops: 4
    max_wake: 2
  }

  channel activity {
    mode: log
    description: "Quiet operational ledger."
  }

  channel legacy {
    mode: threads
    description: "Frozen history."
    archived: true
  }

  member collector {
    agent: ar_specialist
    description: "Handles inquiries."
    channels: [inquiries, facts]
    can_wake: ["escalation-lead"]
  }

  member "escalation-lead" {
    agent: ar_specialist
    description: "Handles pricing."
    channels: [facts]
    can_wake: []
  }
}
`

    const parsed = parse(source)
    expect(parsed.errors).toEqual([])

    const diags = validate(parsed.ast)
    expect(diags).toEqual([])

    const swarm = parsed.ast.swarms?.[0]
    expect(swarm?.channelDecls).toHaveLength(5)

    expect(swarm?.channelDecls?.[0]).toMatchObject({
      name: 'facts',
      mode: 'knowledge',
      writers: ['collector', 'escalation-lead'],
      wakeOnHumanWrite: true,
    })

    expect(swarm?.channelDecls?.[1]).toMatchObject({
      name: 'needs-owner',
      mode: 'human_only',
      maxPeerHops: 1,
    })

    expect(swarm?.channelDecls?.[4]).toMatchObject({
      name: 'legacy',
      mode: 'threads',
      archived: true,
    })

    expect(swarm?.members[0]?.canWake).toEqual(['escalation-lead'])
    expect(swarm?.members[1]?.canWake).toEqual([])

    const serialized = serialize(parsed.ast)
    const reparsed = parse(serialized)
    expect(reparsed.errors).toEqual([])
    expect(validate(reparsed.ast)).toEqual([])

    expect(
      reparsed.ast.swarms?.[0]?.channelDecls?.map((c) => [c.name, c.mode, c.archived]),
    ).toEqual([
      ['facts', 'knowledge', undefined],
      ['needs-owner', 'human_only', undefined],
      ['inquiries', 'threads', undefined],
      ['activity', 'log', undefined],
      ['legacy', 'threads', true],
    ])

    expect(reparsed.ast.swarms?.[0]?.members.map((m) => [m.name, m.canWake])).toEqual([
      ['collector', ['escalation-lead']],
      ['escalation-lead', []],
    ])
  })

  test('rejects invalid channel physics declarations and log subscriptions', () => {
    const source = `${BASE_FIXTURE}
swarm bad_physics {
  channels: [facts]

  channel facts {
    mode: knowledge
    max_peer_hops: 3
    writers: [ghost]
  }

  channel activity {
    mode: log
    max_wake: 1
    wake_on_human_write: true
  }

  member collector {
    agent: ar_specialist
    description: "Bad subscriber."
    channels: [activity]
    can_wake: [collector, ghost]
  }
}

trigger bad_task {
  webhook: stripe_overdue -> swarm bad_physics.facts
  as: task
}
`

    const parsed = parse(source)
    expect(parsed.errors).toEqual([])

    const errors = validate(parsed.ast)
      .filter((d) => d.severity === 'error')
      .map((d) => d.message)

    expect(errors.some((m) => m.includes('declares duplicate channel "facts"'))).toBe(true)
    expect(errors.some((m) => m.includes('does not support max_peer_hops'))).toBe(true)
    expect(errors.some((m) => m.includes('unknown member "ghost"'))).toBe(true)
    expect(errors.some((m) => m.includes('does not support max_wake'))).toBe(true)
    expect(errors.some((m) => m.includes('does not support wake_on_human_write'))).toBe(true)
    expect(errors.some((m) => m.includes('cannot subscribe to log channel "activity"'))).toBe(true)
    expect(errors.some((m) => m.includes('cannot create tasks in "facts"'))).toBe(true)
    expect(errors.some((m) => m.includes('can_wake cannot reference itself'))).toBe(true)
    expect(errors.some((m) => m.includes('can_wake references unknown member "ghost"'))).toBe(true)
  })
})
