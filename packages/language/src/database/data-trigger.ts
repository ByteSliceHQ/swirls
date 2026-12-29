/**
 * Validation for `data` triggers: `data: crm.Job.updated` with an optional
 * `when: { … }`, which start work when a managed database's rows change.
 */

import type {
  DataTriggerOp,
  Diagnostic,
  NodeDecl,
  SourceRange,
  SwirlsFile,
  TriggerDecl,
} from '../ast'
import { validateCondition } from '../condition/validator'
import { findDatabaseDecl } from '../rbac/validator'
import type { WorkspaceResourceIndex } from '../workspace/workspace-resources'
import { readPrismaSchema } from './prisma-schema'

function diag(
  message: string,
  range: SourceRange,
  severity: 'error' | 'warning' = 'error',
): Diagnostic {
  return { message, range, severity }
}

/** Prisma client calls that make each kind of change. */
const WRITES_BY_OP: Record<DataTriggerOp, readonly string[]> = {
  created: ['create', 'createMany', 'createManyAndReturn', 'upsert'],
  updated: ['update', 'updateMany', 'updateManyAndReturn', 'upsert'],
  deleted: ['delete', 'deleteMany'],
}

function uncapitalize(name: string): string {
  return name.charAt(0).toLowerCase() + name.slice(1)
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * True when one of the workflow's `database` nodes on `database` makes the
 * change `op` to `model`, judged from the node's `run` code
 * (`context.db.crm.job.update(…)`, `tx.job.update(…)`). Code in a separate
 * file is not read.
 */
function workflowMakesChange(
  nodes: NodeDecl[],
  database: string,
  model: string,
  op: DataTriggerOp,
): boolean {
  const calls = WRITES_BY_OP[op].join('|')

  const pattern = new RegExp(
    `\\.\\s*${escapeRegExp(uncapitalize(model))}\\s*\\.\\s*(?:${calls})\\s*\\(`,
  )

  return nodes.some((node) => {
    if (node.subgraph?.nodes && workflowMakesChange(node.subgraph.nodes, database, model, op)) {
      return true
    }

    if (node.type !== 'database') {
      return false
    }

    const db = node.configFields.database
    const operation = node.configFields.operation
    const run = node.configFields.run

    if (db?.kind !== 'string' || db.value !== database) {
      return false
    }

    if (operation?.kind === 'string' && operation.value === 'query') {
      return false
    }

    return run?.kind === 'ts_block' && pattern.test(run.code)
  })
}

/** Validate one `data` trigger's source, `when`, and its chance of triggering itself. */
export function validateDataTrigger(
  t: TriggerDecl,
  ast: SwirlsFile,
  workspace?: WorkspaceResourceIndex,
): Diagnostic[] {
  const out: Diagnostic[] = []
  const sourceRange = t.resourceNameRange ?? t.range
  const db = findDatabaseDecl(ast, t.resourceName, workspace)

  if (t.dataModel === undefined || t.dataOp === undefined) {
    // The parser reported the malformed source.
    return out
  }

  if (t.when && t.dataOp === 'deleted') {
    out.push(
      diag(
        `Trigger "${t.name}": a deleted row has no state to match, so data: …deleted takes no when`,
        t.when.range,
      ),
    )
  }

  if (!t.targetKind && !t.workflowName) {
    out.push(
      diag(
        `Trigger "${t.name}" needs a target: target: workflow <name> (or -> workflow <name>)`,
        t.range,
      ),
    )
  }

  if (!db) {
    out.push(
      diag(`Trigger references database "${t.resourceName}" which is not defined`, sourceRange),
    )

    return out
  }

  if (db.connectionRef !== undefined) {
    out.push(
      diag(
        `Trigger "${t.name}": database "${db.name}" is reached through a connection, and changes made outside Swirls would never start it`,
        sourceRange,
      ),
    )
  }

  const schema = readPrismaSchema(db.schemaSource)
  const model = schema.modelByName.get(t.dataModel)

  if (!model) {
    out.push(
      diag(
        `Database "${db.name}" schema has no model "${t.dataModel}"`,
        t.dataModelRange ?? sourceRange,
      ),
    )

    return out
  }

  if (t.when && t.dataOp !== 'deleted') {
    out.push(
      ...validateCondition(t.when, {
        model,
        schema,
        label: `Trigger "${t.name}" when`,
        allowMe: false,
        claims: new Set(),
      }),
    )
  }

  const targetsWorkflow = t.targetKind === 'workflow' || t.targetKind === undefined

  if (!t.when && targetsWorkflow && t.workflowName) {
    const workflow =
      ast.workflows.find((w) => w.name === t.workflowName) ??
      workspace?.workflowBlocks.get(t.workflowName)

    if (workflow && workflowMakesChange(workflow.nodes, db.name, model.name, t.dataOp)) {
      out.push(
        diag(
          `Trigger "${t.name}" runs workflow "${t.workflowName}" when a ${model.name} is ${t.dataOp}, and that workflow makes the same change; each run would trigger the next until the chain stops at its depth limit. Add when: { … } or write another model`,
          t.workflowNameRange ?? t.range,
          'warning',
        ),
      )
    }
  }

  return out
}
