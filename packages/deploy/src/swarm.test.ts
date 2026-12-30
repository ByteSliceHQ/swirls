import { describe, expect, test } from 'bun:test'

import { parseDeploymentDefinition } from '@swirls/definition/deployment-definition'

import { computeDeploymentDefinitionFingerprint } from './deployment-fingerprint'
import { lowerSwirlsSources } from './lower'
import { lowerSwirlsMounts } from './mounts'

const FULL_SWARM_SOURCE = `
secret llm_keys {
  vars: [OPENROUTER_API_KEY, STRIPE_WEBHOOK_SECRET]
}

workflow send_reminder {
  label: "Send reminder"
  description: "Sends an invoice reminder"
  root {
    type: code
    input_schema: @json { { "type": "object", "properties": { "invoiceId": { "type": "string" } } } }
    output_schema: @json { { "type": "object", "properties": { "ok": { "type": "boolean" } } } }
    code: @ts { return { ok: true } }
  }
}

goal recover_invoice {
  label: "Recover invoice"
  objective: "Collect payment on overdue invoices."
  input: @json { { "type": "object", "properties": { "invoiceId": { "type": "string" } } } }
  by: send_reminder
  ensure {
    sent { check: @ts { return context.output.ok === true } }
  }
}

agent ar_specialist {
  secrets: llm_keys
  model: "anthropic/claude-sonnet-4.6"
  tools: [send_reminder, recover_invoice]
  profile outreach {
    description: "Outreach"
    tools: [recover_invoice]
  }
}

webhook stripe_overdue {
  label: "Stripe overdue"
  secret: llm_keys.STRIPE_WEBHOOK_SECRET
  header: "X-Stripe-Token"
}

role finance {
  match { department: "finance" }
}

swarm collections_team {
  label: "Collections"
  description: "Handles overdue invoices"
  objective: "Keep overdue AR below 2%"
  goals: [recover_invoice]
  instructions: @ts "./instructions.ts.swirls"
  channels: [overdue, escalations]
  poll: "5m"
  budget {
    activations: 150
  }

  member collector {
    agent: ar_specialist
    profile: outreach
    description: "Follows up on overdue invoices"
    channels: [overdue]
    rest: "20s"
    retries: 3
  }

  member "escalation-lead" {
    agent: ar_specialist
    description: "Handles escalations"
    channels: [escalations]
  }
}

swarm paused_team {
  enabled: false
  member watcher {
    agent: ar_specialist
    description: "Paused member"
  }
}

trigger on_overdue {
  webhook: stripe_overdue -> swarm collections_team.overdue
  as: task
}

channel ar_slack {
  label: "AR Slack"
  platform: slack
  swarm: collections_team
  channel: escalations
}

workflow notify_collections {
  label: "Notify collections"
  root {
    type: swarm
    swarm: collections_team
    channel: escalations
    action: create_task
    for: "escalation-lead"
    text: @ts "./notify.ts.swirls"
  }
}

policy {
  allow finance -> swarm collections_team { access: manage }
}
`

describe('swarm deploy lowering', () => {
  test('lowers swarms, cross-block integrations, defaults, and inlined @ts file refs', () => {
    const result = lowerSwirlsSources({
      'main.swirls': FULL_SWARM_SOURCE,
      'instructions.ts.swirls': 'return "Coordinate in #overdue."',
      'notify.ts.swirls': 'return "Escalate invoice now."',
    })

    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(result.ok).toBe(true)

    const parsed = parseDeploymentDefinition(result.definition)
    expect(parsed.success).toBe(true)

    if (!parsed.success) {
      return
    }

    const def = parsed.data
    expect(def.swarms).toHaveLength(2)

    const collections = def.swarms.find((s) => s.name === 'collections_team')!
    expect(collections.enabled).toBe(true)
    expect(collections.tasks).toBe(true)
    expect(collections.pollIntervalMs).toBe(300_000)
    expect(collections.instructionsKind).toBe('ts')
    expect(collections.instructionsCode).toBe('return "Coordinate in #overdue."')
    expect(collections.goalNames).toEqual(['recover_invoice'])
    expect(collections.budget).toEqual({ activations: 150, cadence: 'daily' })
    expect(collections.members).toHaveLength(2)

    expect(collections.members[0]).toMatchObject({
      name: 'collector',
      agentName: 'ar_specialist',
      profileName: 'outreach',
      channels: ['overdue'],
      restMs: 20_000,
      retries: 3,
    })

    expect(collections.members[1]).toMatchObject({
      name: 'escalation-lead',
      restMs: 30_000,
      retries: 2,
    })

    const paused = def.swarms.find((s) => s.name === 'paused_team')!
    expect(paused.enabled).toBe(false)
    expect(paused.pollIntervalMs).toBeNull()

    expect(def.triggers?.[0]).toMatchObject({
      name: 'on_overdue',
      swarmId: collections.id,
      swarmName: 'collections_team',
      swarmChannel: 'overdue',
      swarmAction: 'task',
    })

    expect(def.channelBlocks?.[0]).toMatchObject({
      name: 'ar_slack',
      swarm: 'collections_team',
      swarmChannel: 'escalations',
    })

    const notifyNode = def.workflows?.find((w) => w.name === 'notify_collections')?.nodes[0]

    expect(notifyNode?.config).toEqual({
      type: 'swarm',
      swarm: 'collections_team',
      channel: 'escalations',
      action: 'create_task',
      for: 'escalation-lead',
      text: 'return "Escalate invoice now."',
    })

    expect(notifyNode?.configValueKinds).toEqual({ text: 'ts' })

    expect(def.policies?.[0]?.grants[0]).toEqual({
      effect: 'allow',
      role: 'finance',
      swarm: 'collections_team',
      access: 'manage',
    })

    // Agent tools preserve goal references
    expect(def.agentBlocks?.[0]?.tools).toEqual(['send_reminder', 'recover_invoice'])

    // Fingerprint ignores UUIDs and changes when swarm semantics change
    const result2 = lowerSwirlsSources({
      'main.swirls': FULL_SWARM_SOURCE,
      'instructions.ts.swirls': 'return "Coordinate in #overdue."',
      'notify.ts.swirls': 'return "Escalate invoice now."',
    })

    const parsed2 = parseDeploymentDefinition(result2.definition)
    expect(parsed2.success).toBe(true)

    if (parsed2.success) {
      expect(computeDeploymentDefinitionFingerprint(def)).toBe(
        computeDeploymentDefinitionFingerprint(parsed2.data),
      )
    }
  })

  test('supports multi-mount lowering, stable site IDs, manifest v2, and cross-mount duplicate checks', () => {
    const sites: Array<{ site: string; mount: string }> = []
    let counter = 1

    const newId = (site: string, mount: string) => {
      sites.push({ site, mount })
      return `00000000-0000-4000-8000-${String(counter++).padStart(12, '0')}`
    }

    const res = lowerSwirlsMounts(
      [
        {
          id: 'core',
          files: {
            'agents.swirls': `
secret llm_keys { vars: [OPENROUTER_API_KEY] }
agent helper {
  secrets: llm_keys
  model: "anthropic/claude-sonnet-4.6"
}
`,
          },
        },
        {
          id: 'ops',
          files: {
            'swarm.swirls': `
swarm ops_team {
  instructions: "Be helpful."
  member lead {
    agent: helper
    description: "Leads ops"
  }
}
`,
          },
        },
      ],
      { newId },
    )

    expect(res.ok).toBe(true)
    expect(sites).toContainEqual({ site: 'swarm:ops_team', mount: 'ops' })
    expect(sites).toContainEqual({ site: 'swarm:ops_team/member:lead', mount: 'ops' })

    expect(res.manifest?.resources.some((r) => r.kind === 'swarm' && r.name === 'ops_team')).toBe(
      true,
    )

    // Duplicate swarm across mounts is reported as a merge error
    const dup = lowerSwirlsMounts([
      {
        id: 'a',
        files: {
          'a.swirls': `
secret llm_keys { vars: [OPENROUTER_API_KEY] }
agent helper { secrets: llm_keys model: "anthropic/claude-sonnet-4.6" }
swarm shared { member m1 { agent: helper description: "A" } }
`,
        },
      },
      {
        id: 'b',
        files: {
          'b.swirls': `
swarm shared { member m2 { agent: helper description: "B" } }
`,
        },
      },
    ])

    expect(dup.ok).toBe(false)

    expect(
      dup.diagnostics.some((d) => d.stage === 'merge' && d.message.includes('Duplicate swarm')),
    ).toBe(true)
  })

  test('lowers typed channel blocks and shorthand channels into channelConfigs', () => {
    const res = lowerSwirlsSources({
      'main.swirls': `
secret llm_keys { vars: [OPENROUTER_API_KEY] }
agent helper { secrets: llm_keys model: "anthropic/claude-sonnet-4.6" }

swarm guest_ops {
  label: "Guest Ops"
  channels: [general]

  channel facts {
    mode: knowledge
    description: "Canonical property facts"
    writers: human
  }

  channel "needs-owner" {
    mode: human_only
    max_peer_hops: 1
  }

  channel activity {
    mode: log
  }

  channel legacy {
    mode: threads
    archived: true
  }

  member concierge {
    agent: helper
    description: "Greets guests"
    channels: [general, facts]
    can_wake: []
  }
}
`,
    })

    expect(res.ok).toBe(true)
    const parsed = parseDeploymentDefinition(res.definition)
    expect(parsed.success).toBe(true)

    if (!parsed.success) {
      return
    }

    const swarm = parsed.data.swarms[0]

    expect(swarm?.channels).toEqual(['general', 'facts', 'needs-owner', 'activity', 'legacy'])

    expect(swarm?.channelConfigs).toEqual([
      { name: 'general', mode: 'threads' },
      {
        name: 'facts',
        mode: 'knowledge',
        description: 'Canonical property facts',
        writers: 'human',
      },
      { name: 'needs-owner', mode: 'human_only', maxPeerHops: 1 },
      { name: 'activity', mode: 'log' },
      { name: 'legacy', mode: 'threads', archived: true },
    ])

    expect(swarm?.members[0]?.canWake).toEqual([])
  })
})
