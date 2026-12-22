import { describe, expect, test } from 'bun:test'

import { parseDeploymentDefinition } from '@swirls/definition/deployment-definition'

import { computeDeploymentDefinitionFingerprint } from './deployment-fingerprint'
import { lowerSwirlsSources } from './lower'

function quoteProject(opts: { by: string; marginExpr?: string; objective?: string }) {
  const marginExpr = opts.marginExpr ?? 'context.args.margin >= 0.15'
  const objective = opts.objective ?? 'Produce a commercially viable quote.'

  return {
    'app.swirls': `
schema quote_req {
  label: "Quote Req"
  schema: @json { { "type": "object", "properties": { "id": { "type": "string" } } } }
}

schema quote_res {
  label: "Quote Res"
  schema: @json { { "type": "object", "properties": { "total": { "type": "number" } } } }
}

secret llm {
  label: "LLM"
  vars: [OPENROUTER_API_KEY]
}

webhook quote_in {
  label: "Quote In"
  schema: quote_req
}

agent quoting_agent {
  model: "anthropic/claude-sonnet-4.6"
  secrets: llm
  achieves: generate_quote
}

workflow fast_quote {
  label: "Fast Quote"
  achieves: generate_quote
  root {
    type: code
    code: @ts { return { total: 100 } }
  }
}

goal generate_quote {
  label: "Generate quote"
  objective: "${objective}"
  input: quote_req
  output: quote_res
  by: ${opts.by}

  invariant {
    minimum_margin {
      before: [send_quote]
      on_violation: block
      check: @ts { return ${marginExpr} }
    }
  }

  ensure {
    total_positive {
      check: @ts "./checks/positive.ts.swirls"
    }
  }

  optimize {
    minimize: cost
    maximize: gross_profit @ts { return context.output.total * 0.2 }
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
  match { department: "sales" }
}

policy {
  allow sales -> goal generate_quote
}
`,
    'checks/positive.ts.swirls': 'return context.output.total > 0',
  }
}

describe('goal lowering and contractHash', () => {
  test('lowers a goal, resolves schemas and @ts file refs, and wires triggers and policies', () => {
    const result = lowerSwirlsSources(quoteProject({ by: 'quoting_agent' }))
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(result.ok).toBe(true)

    const parsed = parseDeploymentDefinition(result.definition)
    expect(parsed.success).toBe(true)

    if (!parsed.success) {
      return
    }

    const goal = parsed.data.goals?.[0]
    expect(goal?.name).toBe('generate_quote')
    expect(goal?.executorKind).toBe('agent')
    expect(goal?.executorName).toBe('quoting_agent')
    expect(goal?.executorId).toBe(parsed.data.agentBlocks?.[0]?.id)
    expect(goal?.inputSchema).toMatchObject({ type: 'object' })
    expect(goal?.outputSchema).toMatchObject({ type: 'object' })
    expect(goal?.ensure[0]?.checkCode).toBe('return context.output.total > 0')
    expect(goal?.invariants?.[0]?.before).toEqual(['send_quote'])
    expect(goal?.budget).toEqual({ cost: 0.5, tokens: 50_000, durationSeconds: 600, attempts: 3 })
    expect(goal?.contractHash).toMatch(/^[0-9a-f]{64}$/)

    expect(parsed.data.triggers?.[0]?.goalId).toBe(goal?.id)
    expect(parsed.data.triggers?.[0]?.workflowId).toBeUndefined()

    expect(parsed.data.policies?.[0]?.grants[0]).toEqual({
      effect: 'allow',
      role: 'sales',
      goal: 'generate_quote',
    })
  })

  test('contractHash is stable across executor swaps and prose edits, but changes when contract changes', () => {
    const agentRun = lowerSwirlsSources(quoteProject({ by: 'quoting_agent' }))

    const workflowRun = lowerSwirlsSources(
      quoteProject({ by: 'fast_quote', objective: 'Updated prompt wording only.' }),
    )

    const relaxedRun = lowerSwirlsSources(
      quoteProject({ by: 'quoting_agent', marginExpr: 'context.args.margin >= 0.05' }),
    )

    const agentDef = parseDeploymentDefinition(agentRun.definition)
    const workflowDef = parseDeploymentDefinition(workflowRun.definition)
    const relaxedDef = parseDeploymentDefinition(relaxedRun.definition)

    expect(agentDef.success && workflowDef.success && relaxedDef.success).toBe(true)

    if (!agentDef.success || !workflowDef.success || !relaxedDef.success) {
      return
    }

    const agentHash = agentDef.data.goals?.[0]?.contractHash
    const workflowHash = workflowDef.data.goals?.[0]?.contractHash
    const relaxedHash = relaxedDef.data.goals?.[0]?.contractHash

    // Swapping agent -> workflow or tweaking prose keeps the verification contract identical:
    expect(workflowHash).toBe(agentHash)
    // Relaxing an invariant changes the contractHash (for deploy_protect):
    expect(relaxedHash).not.toBe(agentHash)

    // Meanwhile the deployment fingerprint DOES change when executor changes, and stays stable across UUIDs:
    const agentRun2 = lowerSwirlsSources(quoteProject({ by: 'quoting_agent' }))
    const agentDef2 = parseDeploymentDefinition(agentRun2.definition)
    expect(agentDef2.success).toBe(true)

    if (agentDef2.success) {
      expect(computeDeploymentDefinitionFingerprint(agentDef.data)).toBe(
        computeDeploymentDefinitionFingerprint(agentDef2.data),
      )

      expect(computeDeploymentDefinitionFingerprint(agentDef.data)).not.toBe(
        computeDeploymentDefinitionFingerprint(workflowDef.data),
      )
    }
  })
})
