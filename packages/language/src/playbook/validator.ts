/**
 * Validation for `playbook` blocks.
 */

import type { Diagnostic, SwirlsFile } from '../ast'
import { DURATION_SYNTAX_HINT } from '../duration'
import type { WorkspaceResourceIndex } from '../workspace/workspace-resources'
import { nameLookup } from '../workspace/workspace-resources'
import type { ExpectDecl, PlaybookCaseDecl } from './ast'

function parseJsonCode(
  code: string,
  range: ExpectDecl['range'],
  diagnostics: Diagnostic[],
  label: string,
): unknown {
  try {
    return JSON.parse(code)
  } catch (err) {
    diagnostics.push({
      message: `Invalid JSON in ${label}: ${err instanceof Error ? err.message : String(err)}`,
      range,
      severity: 'error',
    })

    return null
  }
}

function validateExpect(
  expect: ExpectDecl | undefined,
  diagnostics: Diagnostic[],
  label: string,
  entryRange: ExpectDecl['range'],
  requireAssertions: boolean,
): void {
  if (!expect) {
    if (requireAssertions) {
      diagnostics.push({
        message: `${label} requires an expect { … } block with at least one assertion`,
        range: entryRange,
        severity: 'error',
      })
    }

    return
  }

  if (expect.assertions.length === 0 && requireAssertions) {
    diagnostics.push({
      message: `${label} expect { } must declare at least one assertion`,
      range: expect.range,
      severity: 'error',
    })
  }

  for (const assertion of expect.assertions) {
    if (assertion.kind === 'output' && assertion.value) {
      parseJsonCode(assertion.value.code, assertion.range, diagnostics, 'output')
    }

    if (assertion.kind === 'nodeOutput' && assertion.value) {
      parseJsonCode(
        assertion.value.code,
        assertion.range,
        diagnostics,
        `node ${assertion.node}.output`,
      )
    }

    if (assertion.kind === 'equals' && assertion.value) {
      parseJsonCode(assertion.value.code, assertion.range, diagnostics, 'equals')
    }

    if (
      assertion.kind === 'budget' &&
      assertion.duration !== undefined &&
      assertion.durationSeconds == null
    ) {
      diagnostics.push({
        message: `Invalid budget duration — expected ${DURATION_SYNTAX_HINT}`,
        range: assertion.range,
        severity: 'error',
      })
    }
  }
}

function validateCase(
  entry: PlaybookCaseDecl,
  playbookName: string,
  diagnostics: Diagnostic[],
  lookups: {
    workflows: Set<string>
    goals: Set<string>
    agents: Set<string>
  },
): void {
  const label = `playbook "${playbookName}" case "${entry.name}"`

  if (entry.workflow && entry.goal) {
    diagnostics.push({
      message: `${label} cannot set both workflow: and goal:`,
      range: entry.goalRange ?? entry.range,
      severity: 'error',
    })
  } else if (!entry.workflow && !entry.goal) {
    diagnostics.push({
      message: `${label} requires workflow: <name> or goal: <name>`,
      range: entry.range,
      severity: 'error',
    })
  } else if (entry.workflow && !lookups.workflows.has(entry.workflow)) {
    diagnostics.push({
      message: `${label} references unknown workflow "${entry.workflow}"`,
      range: entry.workflowRange ?? entry.range,
      severity: 'error',
    })
  } else if (entry.goal && !lookups.goals.has(entry.goal)) {
    diagnostics.push({
      message: `${label} references unknown goal "${entry.goal}"`,
      range: entry.goalRange ?? entry.range,
      severity: 'error',
    })
  }

  if (entry.by) {
    if (!entry.goal) {
      diagnostics.push({
        message: `${label} by: override is only valid when targeting a goal:`,
        range: entry.byRange ?? entry.range,
        severity: 'error',
      })
    } else if (!lookups.workflows.has(entry.by) && !lookups.agents.has(entry.by)) {
      diagnostics.push({
        message: `${label} by: references unknown workflow or agent "${entry.by}"`,
        range: entry.byRange ?? entry.range,
        severity: 'error',
      })
    }
  }

  if (entry.timeout && entry.timeoutSeconds == null) {
    diagnostics.push({
      message: `${label} timeout must be ${DURATION_SYNTAX_HINT}`,
      range: entry.range,
      severity: 'error',
    })
  }

  if (entry.input) {
    parseJsonCode(entry.input.code, entry.range, diagnostics, `${label} input`)
  }

  if (entry.dataset) {
    const parsed = parseJsonCode(entry.dataset.code, entry.range, diagnostics, `${label} dataset`)

    if (parsed != null && !Array.isArray(parsed)) {
      diagnostics.push({
        message: `${label} dataset must be a JSON array`,
        range: entry.range,
        severity: 'error',
      })
    }
  }

  // Goal-targeted cases automatically inherit goal.ensure + goal.invariant + goal.budget,
  // so expect/judge are optional. Workflow-targeted cases need expect and/or judge.
  const requireExpect = !entry.goal && !entry.judge
  validateExpect(entry.expect, diagnostics, label, entry.range, requireExpect)
}

export function validatePlaybookBlocks(
  ast: SwirlsFile,
  idx?: WorkspaceResourceIndex,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  const seenPlaybooks = new Set<string>()

  const lookups = {
    workflows: nameLookup(new Set((ast.workflows ?? []).map((w) => w.name)), idx?.workflows),
    goals: nameLookup(new Set((ast.goals ?? []).map((g) => g.name)), idx?.goals),
    agents: nameLookup(new Set((ast.agent ?? []).map((a) => a.name)), idx?.agent),
  }

  for (const playbook of ast.playbooks ?? []) {
    if (seenPlaybooks.has(playbook.name)) {
      diagnostics.push({
        message: `Duplicate playbook "${playbook.name}"`,
        range: playbook.range,
        severity: 'error',
      })
    }

    seenPlaybooks.add(playbook.name)

    if (playbook.mocks) {
      const inFile = (ast.mocks ?? []).some((m) => m.name === playbook.mocks)
      const mockNames = nameLookup(new Set(), idx?.mocks)

      if (!inFile && !mockNames.has(playbook.mocks)) {
        diagnostics.push({
          message: `playbook "${playbook.name}" mocks: references unknown mock "${playbook.mocks}"`,
          range: playbook.mocksRange ?? playbook.range,
          severity: 'error',
        })
      }
    }

    if (playbook.cases.length === 0) {
      diagnostics.push({
        message: `playbook "${playbook.name}" must declare at least one case`,
        range: playbook.range,
        severity: 'error',
      })
    }

    const entryNames = new Set<string>()

    for (const c of playbook.cases) {
      if (entryNames.has(c.name)) {
        diagnostics.push({
          message: `Duplicate case name "${c.name}" in playbook "${playbook.name}"`,
          range: c.range,
          severity: 'error',
        })
      }

      entryNames.add(c.name)
      validateCase(c, playbook.name, diagnostics, lookups)
    }
  }

  return diagnostics
}
