import type {
  DeploymentDefinitionGoal,
  GoalBudget,
  GoalCheck,
  GoalInvariant,
  GoalOptimizeObjective,
} from '@swirls/definition/goal'
import type { ConfigValue, GoalDecl } from '@swirls/language'

import { canonicalizeForStableJson } from './canonical-json'
import { sha256Hex } from './sha256'

function requireTsCode(cv: ConfigValue | undefined, context: string): string {
  if (cv?.kind === 'ts_block') {
    const code = cv.code.trim()

    if (code) {
      return code
    }

    throw new Error(`${context} has an empty @ts { … } block`)
  }

  if (cv?.kind === 'ts_file_ref') {
    throw new Error(
      `${context} references an un-inlined @ts file "${cv.path}"; inline ts file refs before bundling`,
    )
  }

  throw new Error(`${context} must define a @ts { … } block`)
}

/**
 * Deterministic SHA-256 hex digest of a goal's verification contract surface
 * (`inputSchema`, `outputSchema`, `invariants`, `ensure`, `budget`).
 *
 * Intentionally excludes executor binding (`by:`) and prose (`label`, `objective`)
 * so swapping implementations (e.g. agent -> workflow) keeps the same contract hash,
 * while any edit to invariants, ensure checks, schemas, or budgets changes it.
 */
export function computeGoalContractHash(contract: {
  inputSchema?: DeploymentDefinitionGoal['inputSchema']
  outputSchema?: DeploymentDefinitionGoal['outputSchema']
  invariants?: GoalInvariant[]
  ensure: GoalCheck[]
  budget?: GoalBudget
}): string {
  const canonical = canonicalizeForStableJson({
    inputSchema: contract.inputSchema ?? null,
    outputSchema: contract.outputSchema ?? null,
    invariants: [...(contract.invariants ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    ensure: [...contract.ensure].sort((a, b) => a.name.localeCompare(b.name)),
    budget: contract.budget ?? null,
  })

  return sha256Hex(JSON.stringify(canonical))
}

export function compileGoalBlock(
  goal: GoalDecl,
  deps: {
    id: string
    workflowByName: Map<string, string>
    agentByName: Map<string, string>
  },
): DeploymentDefinitionGoal {
  const workflowId = deps.workflowByName.get(goal.by)
  const agentId = deps.agentByName.get(goal.by)

  if (workflowId && agentId) {
    throw new Error(
      `Goal "${goal.name}": executor "${goal.by}" matches both a workflow and an agent`,
    )
  }

  const executorKind = workflowId ? 'workflow' : agentId ? 'agent' : undefined
  const executorId = workflowId ?? agentId

  if (!executorKind || !executorId) {
    throw new Error(`Goal "${goal.name}": references unknown workflow or agent "${goal.by}"`)
  }

  const invariants: GoalInvariant[] = goal.invariants.map((inv) => ({
    name: inv.name,
    ...(inv.before?.length ? { before: inv.before } : {}),
    ...(inv.query ? { query: inv.query } : {}),
    ...(inv.onViolation ? { onViolation: inv.onViolation } : {}),
    checkCode: requireTsCode(inv.check, `Goal "${goal.name}" invariant "${inv.name}"`),
  }))

  const ensure: GoalCheck[] = goal.ensure.map((check) => ({
    name: check.name,
    ...(check.query ? { query: check.query } : {}),
    checkCode: requireTsCode(check.check, `Goal "${goal.name}" ensure "${check.name}"`),
  }))

  const optimize: GoalOptimizeObjective[] = goal.optimize.map((opt) =>
    opt.kind === 'builtin'
      ? { direction: opt.direction, metric: opt.metric }
      : {
          direction: opt.direction,
          name: opt.name,
          scoreCode: requireTsCode(opt.score, `Goal "${goal.name}" optimize "${opt.name}"`),
        },
  )

  const budget: GoalBudget | undefined = goal.budget
    ? {
        ...(goal.budget.cost !== undefined ? { cost: goal.budget.cost } : {}),
        ...(goal.budget.tokens !== undefined ? { tokens: goal.budget.tokens } : {}),
        ...(goal.budget.durationSeconds !== undefined
          ? { durationSeconds: goal.budget.durationSeconds }
          : {}),
        ...(goal.budget.attempts !== undefined ? { attempts: goal.budget.attempts } : {}),
      }
    : undefined

  const normalizedBudget = budget && Object.keys(budget).length > 0 ? budget : undefined

  const contractHash = computeGoalContractHash({
    inputSchema: goal.inputSchema,
    outputSchema: goal.outputSchema,
    invariants: invariants.length > 0 ? invariants : undefined,
    ensure,
    budget: normalizedBudget,
  })

  return {
    id: deps.id,
    name: goal.name,
    label: goal.label,
    ...(goal.description !== undefined ? { description: goal.description } : {}),
    ...(goal.objective !== undefined ? { objective: goal.objective } : {}),
    ...(goal.inputSchema !== undefined ? { inputSchema: goal.inputSchema } : {}),
    ...(goal.outputSchema !== undefined ? { outputSchema: goal.outputSchema } : {}),
    executorKind,
    executorName: goal.by,
    executorId,
    ...(invariants.length > 0 ? { invariants } : {}),
    ensure,
    ...(optimize.length > 0 ? { optimize } : {}),
    ...(normalizedBudget ? { budget: normalizedBudget } : {}),
    contractHash,
  }
}
