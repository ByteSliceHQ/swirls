import { z } from 'zod'

import { jsonSchemaSchema, resourceNameSchema } from './schemas'

const uuidLike = z.uuid()

export const goalOnViolationSchema = z.enum(['block', 'review'])
export type GoalOnViolation = z.infer<typeof goalOnViolationSchema>

export const goalExecutorKindSchema = z.enum(['workflow', 'agent'])
export type GoalExecutorKind = z.infer<typeof goalExecutorKindSchema>

export const goalBuiltInOptimizeMetricSchema = z.enum([
  'cost',
  'duration',
  'interventions',
  'tokens',
])
export type GoalBuiltInOptimizeMetric = z.infer<typeof goalBuiltInOptimizeMetricSchema>

export const goalOptimizeDirectionSchema = z.enum(['minimize', 'maximize'])
export type GoalOptimizeDirection = z.infer<typeof goalOptimizeDirectionSchema>

/** One named completion check inside `goal.ensure`. */
export const goalCheckSchema = z.object({
  name: resourceNameSchema,
  /** Optional `query` block name whose rows are injected as `context.rows`. */
  query: z.string().min(1).optional(),
  /** `@ts` predicate body returning `boolean | { pass, reason?, evidence? }`. */
  checkCode: z.string().min(1),
})
export type GoalCheck = z.infer<typeof goalCheckSchema>

/** One named hard guardrail inside `goal.invariant`. */
export const goalInvariantSchema = z.object({
  name: resourceNameSchema,
  /** Actions or tools guarded synchronously before committing side effects. */
  before: z.array(z.string().min(1)).min(1).optional(),
  /** Optional `query` block name whose rows are injected as `context.rows`. */
  query: z.string().min(1).optional(),
  /** How a synchronous violation is handled at runtime (default: `block`). */
  onViolation: goalOnViolationSchema.optional(),
  /** `@ts` predicate body returning `boolean | { pass, reason?, evidence? }`. */
  checkCode: z.string().min(1),
})
export type GoalInvariant = z.infer<typeof goalInvariantSchema>

/** One continuous optimization axis inside `goal.optimize`. */
export const goalOptimizeObjectiveSchema = z.union([
  z.object({
    direction: goalOptimizeDirectionSchema,
    metric: goalBuiltInOptimizeMetricSchema,
    name: z.never().optional(),
    scoreCode: z.never().optional(),
  }),
  z.object({
    direction: goalOptimizeDirectionSchema,
    name: resourceNameSchema,
    scoreCode: z.string().min(1),
    metric: z.never().optional(),
  }),
])
export type GoalOptimizeObjective = z.infer<typeof goalOptimizeObjectiveSchema>

/** Execution budget envelope for a goal run. */
export const goalBudgetSchema = z.object({
  /** Maximum execution cost in USD. */
  cost: z.number().positive().optional(),
  /** Maximum total tokens across attempts. */
  tokens: z.number().int().positive().optional(),
  /** Maximum wall-clock duration in whole seconds. */
  durationSeconds: z.number().int().positive().optional(),
  /** Maximum executor attempts when `ensure` fails. */
  attempts: z.number().int().positive().optional(),
})
export type GoalBudget = z.infer<typeof goalBudgetSchema>

/**
 * A deployed operational goal contract (`goal <name> { … }`).
 *
 * `contractHash` is the SHA-256 hex digest of the canonical contract surface
 * (input/output schemas, invariants, ensure checks, and budget), allowing
 * runtimes and `deploy_protect` to detect any relaxation or alteration of
 * success criteria across deployments.
 */
export const deploymentDefinitionGoalSchema = z
  .object({
    id: uuidLike,
    name: resourceNameSchema,
    label: z.string(),
    description: z.string().optional(),
    objective: z.string().optional(),
    inputSchema: jsonSchemaSchema.optional(),
    outputSchema: jsonSchemaSchema.optional(),
    executorKind: goalExecutorKindSchema,
    executorName: z.string().min(1),
    executorId: uuidLike,
    invariants: z.array(goalInvariantSchema).optional(),
    ensure: z.array(goalCheckSchema).min(1),
    optimize: z.array(goalOptimizeObjectiveSchema).optional(),
    budget: goalBudgetSchema.optional(),
    contractHash: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .superRefine((goal, ctx) => {
    const invariantNames = new Set<string>()

    for (const [index, inv] of (goal.invariants ?? []).entries()) {
      if (invariantNames.has(inv.name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['invariants', index, 'name'],
          message: `Duplicate invariant name "${inv.name}"`,
        })
      }

      invariantNames.add(inv.name)
    }

    const ensureNames = new Set<string>()

    for (const [index, check] of goal.ensure.entries()) {
      if (ensureNames.has(check.name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['ensure', index, 'name'],
          message: `Duplicate ensure check name "${check.name}"`,
        })
      }

      ensureNames.add(check.name)
    }
  })

export type DeploymentDefinitionGoal = z.infer<typeof deploymentDefinitionGoalSchema>
