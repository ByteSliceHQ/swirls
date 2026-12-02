/**
 * AST types for top-level `goal <name> { … }` blocks.
 */

import type {
  GoalBuiltInOptimizeMetric,
  GoalOnViolation,
  GoalOptimizeDirection,
} from '@swirls/definition/goal'

import type { ConfigValue, JsonBlockInfo, JsonSchemaLiteral, SourceRange } from '../ast'

export type { GoalBuiltInOptimizeMetric, GoalOnViolation, GoalOptimizeDirection }

export const GOAL_BUILTIN_OPTIMIZE_METRICS = [
  'cost',
  'duration',
  'interventions',
  'tokens',
] as const satisfies readonly GoalBuiltInOptimizeMetric[]

/** One named completion check inside `goal.ensure { … }`. */
export interface GoalCheckDecl {
  name: string
  nameRange: SourceRange
  /** Optional `query` block reference whose rows are bound to `context.rows`. */
  query?: string
  queryRange?: SourceRange
  /** `@ts { … }` or `@ts "…"` predicate returning `boolean | { pass, reason?, evidence? }`. */
  check?: ConfigValue
  range: SourceRange
}

/** One named hard guardrail inside `goal.invariant { … }`. */
export interface GoalInvariantDecl {
  name: string
  nameRange: SourceRange
  /** Actions or tools guarded synchronously before side effects commit. */
  before?: string[]
  beforeRanges?: SourceRange[]
  /** Optional `query` block reference whose rows are bound to `context.rows`. */
  query?: string
  queryRange?: SourceRange
  /** Handling when violated synchronously (`block` | `review`). */
  onViolation?: GoalOnViolation
  onViolationRange?: SourceRange
  /** `@ts { … }` or `@ts "…"` predicate returning `boolean | { pass, reason?, evidence? }`. */
  check?: ConfigValue
  range: SourceRange
}

/** One optimization objective inside `goal.optimize { … }`. */
export type GoalOptimizeDecl =
  | {
      kind: 'builtin'
      direction: GoalOptimizeDirection
      metric: GoalBuiltInOptimizeMetric
      metricRange: SourceRange
      range: SourceRange
    }
  | {
      kind: 'custom'
      direction: GoalOptimizeDirection
      name: string
      nameRange: SourceRange
      score?: ConfigValue
      range: SourceRange
    }

/** Execution budget envelope inside `goal.budget { … }`. */
export interface GoalBudgetDecl {
  cost?: number
  costRange?: SourceRange
  tokens?: number
  tokensRange?: SourceRange
  duration?: string
  durationSeconds?: number
  durationRange?: SourceRange
  attempts?: number
  attemptsRange?: SourceRange
  range: SourceRange
}

/** Top-level `goal <name> { … }` operational contract declaration. */
export interface GoalDecl {
  /** Set by deploy bundle / tooling; not produced by the parser. */
  id?: string
  name: string
  label: string
  description?: string
  objective?: string
  inputSchema?: JsonSchemaLiteral
  inputSchemaBlock?: JsonBlockInfo
  inputSchemaRef?: string
  inputSchemaRefRange?: SourceRange
  outputSchema?: JsonSchemaLiteral
  outputSchemaBlock?: JsonBlockInfo
  outputSchemaRef?: string
  outputSchemaRefRange?: SourceRange
  /** Active executor: name of a top-level `workflow` or `agent` block. */
  by: string
  byRange?: SourceRange
  invariants: GoalInvariantDecl[]
  ensure: GoalCheckDecl[]
  optimize: GoalOptimizeDecl[]
  budget?: GoalBudgetDecl
  docComment?: string
  range: SourceRange
}
