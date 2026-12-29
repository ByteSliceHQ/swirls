/**
 * Validation for the grants an app's backend adds to `policy`: database
 * grants (`-> database <name> { read, write, where <Model>: { … }, models }`),
 * action grants (`-> action <name>`), query grants (`-> query <name>`) and
 * stream grants (`-> stream <name>`).
 */

import type { Diagnostic, SourceRange, SwirlsFile } from '../ast'
import { validateCondition } from '../condition/validator'
import type { DatabaseDecl } from '../database/ast'
import { type PrismaSchemaInfo, readPrismaSchema } from '../database/prisma-schema'
import { declaredClaims } from '../identity/validator'
import type { WorkspaceResourceIndex } from '../workspace/workspace-resources'
import { nameLookup } from '../workspace/workspace-resources'
import type { DatabaseGrantModelsDecl, PolicyGrant } from './ast'

function diag(
  message: string,
  range: SourceRange,
  severity: 'error' | 'warning' = 'error',
): Diagnostic {
  return { message, range, severity }
}

/** The database block a name refers to, in this file or elsewhere in the workspace. */
export function findDatabaseDecl(
  ast: SwirlsFile,
  name: string,
  workspace?: WorkspaceResourceIndex,
): DatabaseDecl | undefined {
  return (ast.databases ?? []).find((db) => db.name === name) ?? workspace?.databaseBlocks.get(name)
}

function checkModelNames(
  names: string[],
  ranges: SourceRange[] | undefined,
  fallback: SourceRange,
  database: string,
  schema: PrismaSchemaInfo,
  out: Diagnostic[],
): void {
  for (const [i, name] of names.entries()) {
    if (!schema.modelByName.has(name)) {
      out.push(
        diag(`Database "${database}" schema has no model "${name}"`, ranges?.[i] ?? fallback),
      )
    }
  }
}

function checkGrantModels(
  models: DatabaseGrantModelsDecl | undefined,
  database: string,
  schema: PrismaSchemaInfo,
  out: Diagnostic[],
): void {
  if (!models || models.all) {
    return
  }

  if (models.names.length === 0) {
    out.push(diag('A model list here must name at least one model, or be *', models.range))
  }

  checkModelNames(models.names, models.ranges, models.range, database, schema, out)
}

function reaches(models: DatabaseGrantModelsDecl | undefined, model: string): boolean {
  return models !== undefined && (models.all || models.names.includes(model))
}

function validateDatabaseGrant(
  grant: PolicyGrant & { database: string },
  ast: SwirlsFile,
  workspace: WorkspaceResourceIndex | undefined,
): Diagnostic[] {
  const out: Diagnostic[] = []
  const db = findDatabaseDecl(ast, grant.database, workspace)
  const subject = `${grant.effect} ${grant.role} -> database ${grant.database}`

  if (grant.effect === 'allow' && grant.models !== undefined) {
    out.push(
      diag(
        `${subject}: models: [...] is the deny form; an allow grant names read and write`,
        grant.modelsRanges?.[0] ?? grant.range,
      ),
    )
  }

  if (grant.effect === 'deny' && grant.where !== undefined && grant.where.length > 0) {
    out.push(
      diag(
        `${subject}: where narrows what a role reaches and belongs on an allow grant`,
        grant.where[0]!.range,
      ),
    )
  }

  if (grant.read === undefined && grant.write === undefined && grant.models === undefined) {
    out.push(
      diag(
        grant.effect === 'allow'
          ? `${subject} grants nothing; write read: * or read: [Model, …] (and write)`
          : `${subject} denies nothing; write models: [Model, …], read or write`,
        grant.range,
      ),
    )
  }

  if (!db) {
    out.push(diag(`Policy references unknown database "${grant.database}"`, grant.agentRange))
    return out
  }

  const schema = readPrismaSchema(db.schemaSource)
  checkGrantModels(grant.read, grant.database, schema, out)
  checkGrantModels(grant.write, grant.database, schema, out)

  if (grant.models) {
    checkModelNames(grant.models, grant.modelsRanges, grant.range, grant.database, schema, out)
  }

  const whereModels = new Set<string>()

  for (const where of grant.where ?? []) {
    if (whereModels.has(where.model)) {
      out.push(diag(`${subject}: where ${where.model} is written twice`, where.modelRange))
    }

    whereModels.add(where.model)
    const model = schema.modelByName.get(where.model)

    if (!model) {
      out.push(
        diag(`Database "${grant.database}" schema has no model "${where.model}"`, where.modelRange),
      )

      continue
    }

    if (
      grant.effect === 'allow' &&
      !reaches(grant.read, where.model) &&
      !reaches(grant.write, where.model)
    ) {
      out.push(
        diag(
          `${subject}: where ${where.model} narrows a model this grant does not read or write`,
          where.modelRange,
        ),
      )
    }

    out.push(
      ...validateCondition(where.condition, {
        model,
        schema,
        label: `Grant where ${where.model}`,
        allowMe: true,
        claims: declaredClaims(ast, workspace),
      }),
    )
  }

  return out
}

/**
 * Validate `-> database`, `-> action`, `-> query` and `-> stream` grants: the
 * database, its models and the `where` conditions, the action, query or
 * stream, and the role each grant names.
 */
export function validateBackendGrants(
  ast: SwirlsFile,
  options?: { workspace?: WorkspaceResourceIndex },
): Diagnostic[] {
  const out: Diagnostic[] = []
  const workspace = options?.workspace
  const roleNames = nameLookup(new Set(ast.roles.map((r) => r.name)), workspace?.roles)

  const actionNames = nameLookup(
    new Set((ast.actions ?? []).map((a) => a.name)),
    workspace?.actions,
  )

  const queryNames = nameLookup(new Set((ast.queries ?? []).map((q) => q.name)), workspace?.queries)

  const streamNames = nameLookup(
    new Set((ast.streams ?? []).map((s) => s.name)),
    workspace?.streams,
  )

  for (const policy of ast.policies) {
    for (const grant of policy.grants) {
      if (
        grant.database === undefined &&
        grant.action === undefined &&
        grant.query === undefined &&
        grant.stream === undefined
      ) {
        continue
      }

      if (!roleNames.has(grant.role)) {
        out.push(diag(`Policy references unknown role "${grant.role}"`, grant.roleRange))
      }

      if (grant.database !== undefined) {
        out.push(...validateDatabaseGrant({ ...grant, database: grant.database }, ast, workspace))
      } else if (grant.action !== undefined && !actionNames.has(grant.action)) {
        out.push(diag(`Policy references unknown action "${grant.action}"`, grant.agentRange))
      } else if (grant.query !== undefined && !queryNames.has(grant.query)) {
        out.push(diag(`Policy references unknown query "${grant.query}"`, grant.agentRange))
      } else if (grant.stream !== undefined && !streamNames.has(grant.stream)) {
        out.push(diag(`Policy references unknown stream "${grant.stream}"`, grant.agentRange))
      }
    }
  }

  return out
}
