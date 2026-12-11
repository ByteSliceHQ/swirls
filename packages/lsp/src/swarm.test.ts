import { describe, expect, test } from 'bun:test'

import { TextDocument } from 'vscode-languageserver-textdocument'

import { parse } from '@swirls/language'

import { getCompletions } from './completions'
import { getDefinition } from './definition'
import { getDeclarationAtPosition } from './hover'
import { getReferences } from './references'

const URI = 'file:///workspace/swarm.swirls'

const SOURCE = `secret llm_keys {
  vars: [OPENROUTER_API_KEY]
}

workflow run_check {
  label: "Run check"
  root { type: code code: @ts { return { ok: true } } }
}

goal recover_invoice {
  description: "Recover overdue invoices"
  by: run_check
  ensure { ok { check: @ts { return true } } }
}

agent ar_specialist {
  secrets: llm_keys
  model: "anthropic/claude-sonnet-4.6"
  tools: [recover_invoice]
  profile outreach {
    description: "Outreach"
  }
}

webhook stripe_hook {
  label: "Stripe"
}

role finance {
  match { department: "finance" }
}

swarm collections_team {
  description: "Collections team"
  goals: [recover_invoice]
  channels: [overdue]
  member collector {
    agent: ar_specialist
    profile: outreach
    description: "Follows up"
    channels: [overdue]
  }
}

trigger on_overdue {
  webhook: stripe_hook -> swarm collections_team.overdue
}

channel ar_slack {
  label: "AR Slack"
  platform: slack
  swarm: collections_team
  channel: overdue
}

workflow notify {
  label: "Notify"
  root {
    type: swarm
    swarm: collections_team
    channel: overdue
    action: create_task
    for: collector
    text: "Ping"
  }
}

policy {
  allow finance -> swarm collections_team { access: read }
}
`

function posOf(text: string, needle: string, occurrence = 0): { line: number; character: number } {
  let idx = -1
  let from = 0

  for (let i = 0; i <= occurrence; i++) {
    idx = text.indexOf(needle, from)
    from = idx + 1
  }

  const before = text.slice(0, idx)
  const lines = before.split('\n')
  return { line: lines.length - 1, character: lines.at(-1)!.length }
}

describe('LSP swarm support', () => {
  test('offers top-level, swarm body, member body, and swarm node completions', () => {
    const topDoc = TextDocument.create(URI, 'swirls', 1, 'sw')
    const topItems = getCompletions(topDoc, { line: 0, character: 2 })
    expect(topItems.some((i) => i.label === 'swarm')).toBe(true)

    const swarmBody = 'swarm ops {\n  \n}'

    const swarmItems = getCompletions(TextDocument.create(URI, 'swirls', 1, swarmBody), {
      line: 1,
      character: 2,
    })

    expect(swarmItems.map((i) => i.label)).toEqual(
      expect.arrayContaining([
        'goals',
        'instructions',
        'channels',
        'poll',
        'enabled',
        'budget',
        'member',
      ]),
    )

    const memberBody = 'swarm ops {\n  member scout {\n    \n  }\n}'

    const memberItems = getCompletions(TextDocument.create(URI, 'swirls', 1, memberBody), {
      line: 2,
      character: 4,
    })

    expect(memberItems.map((i) => i.label)).toEqual(
      expect.arrayContaining(['agent', 'profile', 'description', 'channels', 'rest', 'retries']),
    )
  })

  test('resolves go-to-definition for swarm refs and goal in agent.tools', () => {
    const doc = TextDocument.create(URI, 'swirls', 1, SOURCE)
    const goalLine = posOf(SOURCE, 'goal recover_invoice').line
    const agentLine = posOf(SOURCE, 'agent ar_specialist').line
    const swarmLine = posOf(SOURCE, 'swarm collections_team').line
    const memberLine = posOf(SOURCE, 'member collector').line

    // agent.tools -> goal
    const toolDef = getDefinition(doc, posOf(SOURCE, 'recover_invoice', 1), URI)

    expect(Array.isArray(toolDef) ? toolDef[0]?.range.start.line : toolDef?.range.start.line).toBe(
      goalLine,
    )

    // swarm.members[].agent -> agent
    const memAgentDef = getDefinition(doc, posOf(SOURCE, 'ar_specialist', 1), URI)

    expect(
      Array.isArray(memAgentDef) ? memAgentDef[0]?.range.start.line : memAgentDef?.range.start.line,
    ).toBe(agentLine)

    // trigger -> swarm
    const trigDef = getDefinition(doc, posOf(SOURCE, 'collections_team', 1), URI)

    expect(Array.isArray(trigDef) ? trigDef[0]?.range.start.line : trigDef?.range.start.line).toBe(
      swarmLine,
    )

    // channel -> swarm
    const chanDef = getDefinition(doc, posOf(SOURCE, 'collections_team', 2), URI)

    expect(Array.isArray(chanDef) ? chanDef[0]?.range.start.line : chanDef?.range.start.line).toBe(
      swarmLine,
    )

    // workflow swarm node -> swarm & member
    const nodeSwarmDef = getDefinition(doc, posOf(SOURCE, 'collections_team', 3), URI)

    expect(
      Array.isArray(nodeSwarmDef)
        ? nodeSwarmDef[0]?.range.start.line
        : nodeSwarmDef?.range.start.line,
    ).toBe(swarmLine)

    const nodeForDef = getDefinition(doc, posOf(SOURCE, 'collector', 1), URI)

    expect(
      Array.isArray(nodeForDef) ? nodeForDef[0]?.range.start.line : nodeForDef?.range.start.line,
    ).toBe(memberLine)

    // policy -> swarm
    const policyDef = getDefinition(doc, posOf(SOURCE, 'collections_team', 4), URI)

    expect(
      Array.isArray(policyDef) ? policyDef[0]?.range.start.line : policyDef?.range.start.line,
    ).toBe(swarmLine)
  })

  test('resolves hover and references for swarm declarations', () => {
    const doc = TextDocument.create(URI, 'swirls', 1, SOURCE)
    const { ast } = parse(SOURCE)
    const swarmPos = posOf(SOURCE, 'collections_team', 0)

    const decl = getDeclarationAtPosition(doc, swarmPos, ast)
    expect(decl?.type).toBe('swarm')

    const refs = getReferences(doc, swarmPos, URI, true)
    // decl + trigger + channel + workflow swarm node + policy = 5
    expect(refs).toHaveLength(5)
  })
})
