import { describe, expect, test } from 'bun:test'

import { TextDocument } from 'vscode-languageserver-textdocument'

import { parse } from '@swirls/language'

import { getCompletions } from './completions'
import { getDefinition } from './definition'
import { getDeclarationAtPosition } from './hover'
import { getReferences } from './references'

const URI = 'file:///project/app.swirls'

const SOURCE = `secret llm {
  label: "LLM"
  vars: [OPENROUTER_API_KEY]
}

schema quote_req {
  label: "Req"
  schema: @json { { "type": "object" } }
}

webhook quote_in {
  label: "In"
  schema: quote_req
}

agent quoting_agent {
  model: "anthropic/claude-sonnet-4.6"
  secrets: llm
  achieves: generate_quote
}

workflow fast_quote {
  label: "Fast"
  achieves: generate_quote
  root { type: code code: @ts { return {} } }
}

goal generate_quote {
  label: "Generate quote"
  description: "Produces a verified customer quote."
  input: quote_req
  by: quoting_agent
  ensure {
    ok { check: @ts { return true } }
  }
}

trigger on_quote {
  webhook: quote_in -> goal generate_quote
}

role sales {
  match { dept: "sales" }
}

policy {
  allow sales -> goal generate_quote
}

playbook bench {
  case compare {
    goal: generate_quote
    by: fast_quote
  }
}
`

function posOf(needle: string, occurrence = 1) {
  let idx = -1

  for (let i = 0; i < occurrence; i++) {
    idx = SOURCE.indexOf(needle, idx + 1)
  }

  const before = SOURCE.slice(0, idx)
  const lines = before.split('\n')
  return { line: lines.length - 1, character: lines[lines.length - 1]!.length + 1 }
}

describe('LSP goal support', () => {
  const doc = TextDocument.create(URI, 'swirls', 1, SOURCE)
  const parsed = parse(SOURCE)

  test('resolves go-to-definition from goal, trigger, policy, achieves, and playbook', () => {
    const byLoc = getDefinition(doc, posOf('quoting_agent', 2), URI)
    expect(byLoc && !Array.isArray(byLoc) ? byLoc.range.start.line : -1).toBe(15)

    const schemaLoc = getDefinition(doc, posOf('quote_req', 3), URI)
    expect(schemaLoc && !Array.isArray(schemaLoc) ? schemaLoc.range.start.line : -1).toBe(5)

    const triggerGoalLoc = getDefinition(doc, posOf('generate_quote', 4), URI)

    expect(
      triggerGoalLoc && !Array.isArray(triggerGoalLoc) ? triggerGoalLoc.range.start.line : -1,
    ).toBe(27)

    const policyGoalLoc = getDefinition(doc, posOf('generate_quote', 5), URI)

    expect(
      policyGoalLoc && !Array.isArray(policyGoalLoc) ? policyGoalLoc.range.start.line : -1,
    ).toBe(27)

    const playbookGoalLoc = getDefinition(doc, posOf('generate_quote', 6), URI)

    expect(
      playbookGoalLoc && !Array.isArray(playbookGoalLoc) ? playbookGoalLoc.range.start.line : -1,
    ).toBe(27)

    const playbookByLoc = getDefinition(doc, posOf('fast_quote', 2), URI)

    expect(
      playbookByLoc && !Array.isArray(playbookByLoc) ? playbookByLoc.range.start.line : -1,
    ).toBe(21)
  })

  test('resolves hover declaration and references for a goal', () => {
    const decl = getDeclarationAtPosition(doc, posOf('generate_quote', 3), parsed.ast)
    expect(decl?.type).toBe('goal')

    const refs = getReferences(doc, posOf('generate_quote', 3), URI, true)
    // Declaration + agent.achieves + workflow.achieves + trigger + policy + playbook.case.goal
    expect(refs.length).toBe(6)
  })

  test('suggests goal as a top-level keyword completion', () => {
    const docPrefix = TextDocument.create(URI, 'swirls', 1, 'go')
    const items = getCompletions(docPrefix, { line: 0, character: 2 })
    expect(items.some((item) => item.label === 'goal')).toBe(true)
  })
})
