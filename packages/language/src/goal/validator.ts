/**
 * Validation for top-level `goal` blocks and `achieves:` conformance declarations.
 */

import type { Diagnostic, SourceRange, SwirlsFile } from '../ast'
import { DURATION_SYNTAX_HINT } from '../duration'
import type { WorkspaceResourceIndex } from '../workspace/workspace-resources'
import { nameLookup } from '../workspace/workspace-resources'
import { GOAL_BUILTIN_OPTIMIZE_METRICS, type GoalCheckDecl, type GoalInvariantDecl } from './ast'

const RESOURCE_NAME_RE = /^[a-zA-Z0-9_]+$/

function diag(
  message: string,
  range: SourceRange,
  severity: Diagnostic['severity'] = 'error',
): Diagnostic {
  return { message, range, severity }
}

function validateCheckCode(
  entry: GoalCheckDecl | GoalInvariantDecl,
  label: string,
  diagnostics: Diagnostic[],
  queryNames: Set<string>,
): void {
  if (!RESOURCE_NAME_RE.test(entry.name)) {
    diagnostics.push(
      diag(
        `${label} name "${entry.name}" must contain only letters, numbers, and underscores`,
        entry.nameRange,
      ),
    )
  }

  if (entry.query && !queryNames.has(entry.query)) {
    diagnostics.push(
      diag(`${label} references unknown query "${entry.query}"`, entry.queryRange ?? entry.range),
    )
  }

  if (!entry.check) {
    diagnostics.push(diag(`${label} requires check: @ts { … }`, entry.range))
  } else if (entry.check.kind === 'ts_block' && entry.check.code.trim() === '') {
    diagnostics.push(diag(`${label} check: @ts block cannot be empty`, entry.check.range))
  }
}

export function validateGoalBlocks(
  ast: SwirlsFile,
  options?: { workspace?: WorkspaceResourceIndex },
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  const workspace = options?.workspace

  const workflowNames = nameLookup(
    new Set((ast.workflows ?? []).map((w) => w.name)),
    workspace?.workflows,
  )

  const agentNames = nameLookup(new Set((ast.agent ?? []).map((a) => a.name)), workspace?.agent)

  const queryNames = nameLookup(new Set((ast.queries ?? []).map((q) => q.name)), workspace?.queries)

  const goalNames = nameLookup(new Set((ast.goals ?? []).map((g) => g.name)), workspace?.goals)

  const seenGoals = new Set<string>()

  for (const goal of ast.goals ?? []) {
    if (!RESOURCE_NAME_RE.test(goal.name)) {
      diagnostics.push(
        diag(
          `Goal name "${goal.name}" must contain only letters, numbers, and underscores`,
          goal.range,
        ),
      )
    }

    if (seenGoals.has(goal.name)) {
      diagnostics.push(diag(`Duplicate goal "${goal.name}"`, goal.range))
    }

    seenGoals.add(goal.name)

    if (!goal.by) {
      diagnostics.push(
        diag(`Goal "${goal.name}" requires by: <workflow_or_agent>`, goal.byRange ?? goal.range),
      )
    } else {
      const isWorkflow = workflowNames.has(goal.by)
      const isAgent = agentNames.has(goal.by)

      if (!isWorkflow && !isAgent) {
        diagnostics.push(
          diag(
            `Goal "${goal.name}" by: references unknown workflow or agent "${goal.by}"`,
            goal.byRange ?? goal.range,
          ),
        )
      } else if (isWorkflow && isAgent) {
        diagnostics.push(
          diag(
            `Goal "${goal.name}" by: "${goal.by}" matches both a workflow and an agent; use a distinct name`,
            goal.byRange ?? goal.range,
          ),
        )
      }
    }

    if (goal.ensure.length === 0) {
      diagnostics.push(
        diag(
          `Goal "${goal.name}" requires an ensure { … } block with at least one check`,
          goal.range,
        ),
      )
    }

    const seenInvariants = new Set<string>()

    for (const inv of goal.invariants) {
      if (seenInvariants.has(inv.name)) {
        diagnostics.push(
          diag(`Duplicate invariant "${inv.name}" in goal "${goal.name}"`, inv.nameRange),
        )
      }

      seenInvariants.add(inv.name)

      if (inv.before && inv.before.length === 0) {
        diagnostics.push(
          diag(
            `Goal "${goal.name}" invariant "${inv.name}" before: list cannot be empty`,
            inv.range,
          ),
        )
      }

      validateCheckCode(inv, `Goal "${goal.name}" invariant "${inv.name}"`, diagnostics, queryNames)
    }

    const seenEnsure = new Set<string>()

    for (const check of goal.ensure) {
      if (seenEnsure.has(check.name)) {
        diagnostics.push(
          diag(`Duplicate ensure check "${check.name}" in goal "${goal.name}"`, check.nameRange),
        )
      }

      seenEnsure.add(check.name)

      validateCheckCode(
        check,
        `Goal "${goal.name}" ensure "${check.name}"`,
        diagnostics,
        queryNames,
      )
    }

    const seenBuiltinOpt = new Set<string>()
    const seenCustomOpt = new Set<string>()

    for (const opt of goal.optimize) {
      if (opt.kind === 'builtin') {
        if (seenBuiltinOpt.has(opt.metric)) {
          diagnostics.push(
            diag(
              `Duplicate optimize metric "${opt.metric}" in goal "${goal.name}"`,
              opt.metricRange,
            ),
          )
        }

        seenBuiltinOpt.add(opt.metric)
      } else {
        if (!RESOURCE_NAME_RE.test(opt.name)) {
          diagnostics.push(
            diag(
              `Goal "${goal.name}" optimize scorer "${opt.name}" must contain only letters, numbers, and underscores`,
              opt.nameRange,
            ),
          )
        }

        if (seenCustomOpt.has(opt.name)) {
          diagnostics.push(
            diag(`Duplicate optimize scorer "${opt.name}" in goal "${goal.name}"`, opt.nameRange),
          )
        }

        seenCustomOpt.add(opt.name)

        if (!opt.score) {
          diagnostics.push(
            diag(
              `Goal "${goal.name}" optimize "${opt.name}" must be a built-in metric (${GOAL_BUILTIN_OPTIMIZE_METRICS.join(', ')}) or provide a @ts { … } scorer`,
              opt.nameRange,
            ),
          )
        } else if (opt.score.kind === 'ts_block' && opt.score.code.trim() === '') {
          diagnostics.push(
            diag(
              `Goal "${goal.name}" optimize "${opt.name}" @ts scorer cannot be empty`,
              opt.score.range,
            ),
          )
        }
      }
    }

    if (goal.budget) {
      const b = goal.budget

      if (b.cost !== undefined && b.cost <= 0) {
        diagnostics.push(
          diag(`Goal "${goal.name}" budget.cost must be positive`, b.costRange ?? b.range),
        )
      }

      if (b.tokens !== undefined && (!Number.isInteger(b.tokens) || b.tokens <= 0)) {
        diagnostics.push(
          diag(
            `Goal "${goal.name}" budget.tokens must be a positive integer`,
            b.tokensRange ?? b.range,
          ),
        )
      }

      if (b.attempts !== undefined && (!Number.isInteger(b.attempts) || b.attempts <= 0)) {
        diagnostics.push(
          diag(
            `Goal "${goal.name}" budget.attempts must be a positive integer`,
            b.attemptsRange ?? b.range,
          ),
        )
      }

      if (b.duration !== undefined && b.durationSeconds == null) {
        diagnostics.push(
          diag(
            `Goal "${goal.name}" budget.duration is invalid — expected ${DURATION_SYNTAX_HINT}`,
            b.durationRange ?? b.range,
          ),
        )
      }
    }
  }

  for (const workflow of ast.workflows ?? []) {
    if (workflow.achieves && !goalNames.has(workflow.achieves)) {
      diagnostics.push(
        diag(
          `Workflow "${workflow.name}" achieves: references unknown goal "${workflow.achieves}"`,
          workflow.achievesRange ?? workflow.range,
        ),
      )
    }
  }

  for (const agent of ast.agent ?? []) {
    if (agent.achieves && !goalNames.has(agent.achieves)) {
      diagnostics.push(
        diag(
          `Agent "${agent.name}" achieves: references unknown goal "${agent.achieves}"`,
          agent.achievesRange ?? agent.range,
        ),
      )
    }
  }

  return diagnostics
}
