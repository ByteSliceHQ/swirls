/**
 * Validation for `database` and `migration` blocks.
 * Called from the main validator.
 *
 * Note: full Prisma-schema correctness is deliberately NOT checked here. Swirls
 * does not reinterpret the `@prisma` island; the deploy path hands it to
 * Prisma's own validator/migration engine. This layer only checks the Swirls
 * envelope around the schema (names, uniqueness, presence, ordering).
 */

import { databaseOperationSchema, resourceNameSchema } from '@swirls/definition/schemas'

import type { ConfigValue, Diagnostic, NodeDecl, SourceRange, SwirlsFile } from '../ast'
import { validateCondition } from '../condition/validator'
import type { WorkspaceResourceIndex } from '../workspace/workspace-resources'
import { nameLookup } from '../workspace/workspace-resources'
import type {
  DatabaseConnectionDecl,
  DatabaseDecl,
  DatabaseModelSettingsDecl,
  FieldListDecl,
  MigrationDecl,
} from './ast'
import {
  type PrismaSchemaInfo,
  type PrismaSchemaModel,
  type PrismaSchemaPosition,
  readPrismaSchema,
} from './prisma-schema'

/** Table and model names the platform keeps for itself in every managed database. */
export const RESERVED_DATABASE_MODEL_PREFIX = '_swirls_'

const RESERVED_DATABASE_CONNECTION_NAMES = new Set(['owner'])

function isReservedDatabaseConnectionName(name: string): boolean {
  if (RESERVED_DATABASE_CONNECTION_NAMES.has(name)) {
    return true
  }

  return name.startsWith('pg_')
}

function validateDatabaseConnection(
  connection: DatabaseConnectionDecl,
  connectionNames: Set<string>,
): Diagnostic[] {
  const out: Diagnostic[] = []
  out.push(...validateResourceName(connection.name, connection.range, 'Database connection'))

  if (isReservedDatabaseConnectionName(connection.name)) {
    out.push(
      diag(
        `Database connection name "${connection.name}" is reserved (cannot use "owner" or names starting with "pg_")`,
        connection.range,
      ),
    )
  }

  if (connectionNames.has(connection.name)) {
    out.push(diag(`Duplicate database connection name "${connection.name}"`, connection.range))
  }

  connectionNames.add(connection.name)

  return out
}

/** Human-readable operation list for diagnostics. */
const DATABASE_OPERATIONS = databaseOperationSchema.options.join(', ')

function diag(
  message: string,
  range: SourceRange,
  severity: 'error' | 'warning' = 'error',
): Diagnostic {
  return { message, range, severity }
}

function validateResourceName(name: string, range: SourceRange, kind: string): Diagnostic[] {
  const result = resourceNameSchema.safeParse(name)

  if (result.success) {
    return []
  }

  const msg = result.error.issues[0]?.message ?? 'Invalid name'
  return [diag(`${kind} name: ${msg}`, range)]
}

function tsBlockHasBody(cv: ConfigValue | undefined): boolean {
  if (!cv) {
    return false
  }

  if (cv.kind === 'ts_block') {
    return Boolean(cv.code?.trim())
  }

  if (cv.kind === 'ts_file_ref') {
    return Boolean(cv.path?.trim())
  }

  return false
}

/**
 * The range in the `.swirls` file of a declaration inside a database block's
 * `@prisma` island, or the block's range when the island's position is unknown.
 */
export function schemaDeclRange(
  db: DatabaseDecl,
  position: PrismaSchemaPosition,
  length: number,
): SourceRange {
  const content = db.schemaBlock?.contentRange

  if (!content) {
    return db.range
  }

  const lineStart = db.schemaSource.lastIndexOf('\n', position.offset - 1) + 1

  const column =
    position.line === 0 ? content.start.column + position.offset : position.offset - lineStart + 1

  const start = {
    line: content.start.line + position.line,
    column,
    offset: content.start.offset + position.offset,
  }

  return {
    start,
    end: { line: start.line, column: start.column + length, offset: start.offset + length },
  }
}

type FieldUse = 'title' | 'search' | 'unique' | 'immutable' | 'readonly' | 'lock except'

/** Check each field a setting names exists and can hold that setting. */
function checkFields(
  list: FieldListDecl | undefined,
  use: FieldUse,
  settings: DatabaseModelSettingsDecl,
  model: PrismaSchemaModel,
  out: Diagnostic[],
): void {
  if (!list) {
    return
  }

  if (list.names.length === 0) {
    out.push(diag(`Model ${settings.model} ${use} lists no fields`, list.range))
    return
  }

  const seen = new Set<string>()

  for (const [i, name] of list.names.entries()) {
    const range = list.ranges[i] ?? list.range

    if (seen.has(name)) {
      out.push(diag(`Model ${settings.model} ${use} lists "${name}" twice`, range))
    }

    seen.add(name)
    checkField(name, range, use, settings, model, out)
  }
}

function checkField(
  name: string,
  range: SourceRange,
  use: FieldUse,
  settings: DatabaseModelSettingsDecl,
  model: PrismaSchemaModel,
  out: Diagnostic[],
): void {
  const field = model.fieldByName.get(name)

  if (!field) {
    out.push(
      diag(`Model ${settings.model} ${use}: no field "${name}" in model ${model.name}`, range),
    )

    return
  }

  if (field.kind === 'object') {
    const keys = field.relationFields?.join(', ')

    out.push(
      diag(
        `Model ${settings.model} ${use}: "${name}" is a relation; name its key field${keys ? ` (${keys})` : ''} instead`,
        range,
      ),
    )

    return
  }

  if ((use === 'title' || use === 'search' || use === 'unique') && field.isList) {
    out.push(diag(`Model ${settings.model} ${use}: "${name}" is a list`, range))
    return
  }

  if (use === 'search' && field.type !== 'String') {
    out.push(
      diag(
        `Model ${settings.model} search: "${name}" is ${field.type}; title search matches text fields`,
        range,
        'warning',
      ),
    )
  }

  if ((use === 'immutable' || use === 'readonly') && field.isUpdatedAt) {
    out.push(
      diag(
        `Model ${settings.model} ${use}: "${name}" is @updatedAt and changes on every write`,
        range,
      ),
    )
  }
}

function validateModelSettings(
  db: DatabaseDecl,
  settings: DatabaseModelSettingsDecl,
  schema: PrismaSchemaInfo,
  uniqueNames: Map<string, string>,
): Diagnostic[] {
  const out: Diagnostic[] = []
  const model = schema.modelByName.get(settings.model)

  if (!model) {
    const known = schema.models.map((m) => m.name)

    out.push(
      diag(
        `Database "${db.name}" schema has no model "${settings.model}"${known.length > 0 ? ` (models: ${known.join(', ')})` : ''}`,
        settings.modelRange,
      ),
    )

    return out
  }

  if (settings.title !== undefined) {
    checkField(settings.title, settings.titleRange ?? settings.range, 'title', settings, model, out)
  }

  checkFields(settings.search, 'search', settings, model, out)
  checkFields(settings.immutable, 'immutable', settings, model, out)
  checkFields(settings.readonly, 'readonly', settings, model, out)

  for (const rule of settings.unique) {
    out.push(...validateResourceName(rule.name, rule.nameRange, 'Unique rule'))
    const other = uniqueNames.get(rule.name)

    if (other !== undefined) {
      out.push(
        diag(
          `Unique rule "${rule.name}" is already declared on ${other} in database "${db.name}"`,
          rule.nameRange,
        ),
      )
    } else {
      uniqueNames.set(rule.name, settings.model)
    }

    if (!rule.fields) {
      out.push(diag(`Unique rule "${rule.name}" requires fields: [ … ]`, rule.range))
    } else {
      checkFields(rule.fields, 'unique', settings, model, out)
    }

    if (rule.where) {
      out.push(
        ...validateCondition(rule.where, {
          model,
          schema,
          label: `Unique rule "${rule.name}" where`,
          allowMe: false,
          claims: new Set(),
        }),
      )
    }

    if (rule.message !== undefined && rule.message.trim() === '') {
      out.push(
        diag(
          `Unique rule "${rule.name}" message must not be empty`,
          rule.messageRange ?? rule.range,
        ),
      )
    }
  }

  if (settings.lock) {
    if (!settings.lock.when) {
      out.push(diag(`Model ${settings.model} lock requires when: { … }`, settings.lock.range))
    } else {
      out.push(
        ...validateCondition(settings.lock.when, {
          model,
          schema,
          label: `Model ${settings.model} lock when`,
          allowMe: false,
          claims: new Set(),
        }),
      )
    }

    checkFields(settings.lock.except, 'lock except', settings, model, out)
  }

  if (settings.appendOnly === true) {
    const moot = [
      settings.lock ? 'lock' : undefined,
      settings.immutable ? 'immutable' : undefined,
    ].filter((x): x is string => x !== undefined)

    if (moot.length > 0) {
      out.push(
        diag(
          `Model ${settings.model} is append_only, so rows never change; ${moot.join(' and ')} has no effect`,
          settings.appendOnlyRange ?? settings.range,
          'warning',
        ),
      )
    }
  }

  const id = model.idFields.length === 1 ? model.fieldByName.get(model.idFields[0]!) : undefined

  if (!id || (id.type !== 'String' && id.type !== 'Int')) {
    out.push(
      diag(
        `Model ${settings.model} has no single String or Int @id, so apps can list its rows but not address one`,
        settings.modelRange,
        'warning',
      ),
    )
  }

  return out
}

/** Model settings, and the `_swirls_` names the platform keeps for itself. */
function validateDatabaseModels(db: DatabaseDecl): Diagnostic[] {
  const out: Diagnostic[] = []
  const schema = readPrismaSchema(db.schemaSource)

  for (const model of schema.models) {
    const reserved = [model.name, model.dbName].find((name) =>
      name?.toLowerCase().startsWith(RESERVED_DATABASE_MODEL_PREFIX),
    )

    if (reserved !== undefined) {
      out.push(
        diag(
          `Database "${db.name}" model ${model.name}: names starting with "${RESERVED_DATABASE_MODEL_PREFIX}" are kept for the platform`,
          schemaDeclRange(db, model.position, `model ${model.name}`.length),
        ),
      )
    }
  }

  const seenModels = new Set<string>()
  const uniqueNames = new Map<string, string>()

  for (const settings of db.models ?? []) {
    if (seenModels.has(settings.model)) {
      out.push(
        diag(
          `Database "${db.name}" has more than one model ${settings.model} { } block`,
          settings.modelRange,
        ),
      )
    }

    seenModels.add(settings.model)
    out.push(...validateModelSettings(db, settings, schema, uniqueNames))
  }

  return out
}

/**
 * A database with `connection:` belongs to the customer, so nothing that needs a
 * table or an index of ours in it is allowed.
 */
function validateConnectedDatabase(db: DatabaseDecl, connectionNames: Set<string>): Diagnostic[] {
  const out: Diagnostic[] = []

  if (db.connectionRef === undefined) {
    return out
  }

  if (!connectionNames.has(db.connectionRef)) {
    out.push(
      diag(
        `Database "${db.name}" references undefined connection "${db.connectionRef}"`,
        db.connectionRefRange ?? db.range,
      ),
    )
  }

  for (const connection of db.connections ?? []) {
    out.push(
      diag(
        `Database "${db.name}" is reached through connection "${db.connectionRef}", so it cannot declare connection "${connection.name}" { } of its own`,
        connection.range,
      ),
    )
  }

  for (const settings of db.models ?? []) {
    for (const rule of settings.unique) {
      out.push(
        diag(
          `Unique rule "${rule.name}" needs an index, and Swirls does not change a connected database; add the index there and remove this rule`,
          rule.nameRange,
        ),
      )
    }

    if (settings.timeline === true) {
      out.push(
        diag(
          `Model ${settings.model} timeline needs a table of the platform's, and Swirls does not change a connected database`,
          settings.timelineRange ?? settings.range,
        ),
      )
    }
  }

  return out
}

export function validateDatabaseBlocks(
  ast: SwirlsFile,
  options?: { workspace?: WorkspaceResourceIndex },
): Diagnostic[] {
  const out: Diagnostic[] = []

  const accounts = nameLookup(
    new Set((ast.connections ?? []).map((c) => c.name)),
    options?.workspace?.connections,
  )

  const blocks = ast.databases ?? []
  const names = new Set<string>()

  for (const r of blocks) {
    out.push(...validateResourceName(r.name, r.range, 'Database block'))

    if (names.has(r.name)) {
      out.push(diag(`Duplicate database block name "${r.name}"`, r.range))
    }

    names.add(r.name)

    // Presence only. Prisma owns model/enum/relation correctness at deploy time.
    if (r.schemaSource.trim().length === 0) {
      out.push(diag('Database block requires a non-empty schema: @prisma { } block', r.range))
    }

    const connectionNames = new Set<string>()

    for (const connection of r.connections ?? []) {
      out.push(...validateDatabaseConnection(connection, connectionNames))
    }

    out.push(...validateConnectedDatabase(r, accounts))
    out.push(...validateDatabaseModels(r))
  }

  return out
}

function validateMigrationBlock(
  m: MigrationDecl,
  databaseNames: Set<string>,
  connectedNames: ReadonlySet<string>,
  orderByDatabase: Map<string, Map<number, MigrationDecl>>,
): Diagnostic[] {
  const out: Diagnostic[] = []

  if (m.database === '') {
    out.push(diag(`Migration "${m.name}" requires "database" (a database block name)`, m.range))
  } else if (!databaseNames.has(m.database)) {
    out.push(
      diag(
        `Migration "${m.name}" references database "${m.database}" which is not defined`,
        m.databaseRange,
      ),
    )
  } else if (connectedNames.has(m.database)) {
    out.push(
      diag(
        `Migration "${m.name}" targets database "${m.database}", which is reached through a connection; migrate it where the customer manages it`,
        m.databaseRange,
      ),
    )
  }

  if (!Number.isInteger(m.order) || m.order < 0) {
    out.push(diag(`Migration "${m.name}" requires "order" as a non-negative integer`, m.range))
  } else if (m.database !== '') {
    const byOrder = orderByDatabase.get(m.database) ?? new Map()
    const existing = byOrder.get(m.order)

    if (existing) {
      out.push(
        diag(
          `Migration "${m.name}" reuses order ${m.order} for database "${m.database}" (already used by "${existing.name}")`,
          m.range,
        ),
      )
    } else {
      byOrder.set(m.order, m)
    }

    orderByDatabase.set(m.database, byOrder)
  }

  if (!tsBlockHasBody(m.operation)) {
    out.push(
      diag(
        `Migration "${m.name}" requires "operation" (a non-empty @ts block)`,
        m.operation?.range ?? m.range,
      ),
    )
  }

  return out
}

export function validateMigrationBlocks(
  ast: SwirlsFile,
  options?: { workspace?: WorkspaceResourceIndex },
): Diagnostic[] {
  const out: Diagnostic[] = []
  const migrations = ast.migrations ?? []

  const databaseNames = nameLookup(
    new Set((ast.databases ?? []).map((d) => d.name)),
    options?.workspace?.databases,
  )

  const connectedNames = new Set(
    [...(ast.databases ?? []), ...(options?.workspace?.databaseBlocks.values() ?? [])]
      .filter((d) => d.connectionRef !== undefined)
      .map((d) => d.name),
  )

  const names = new Set<string>()
  const orderByDatabase = new Map<string, Map<number, MigrationDecl>>()

  for (const m of migrations) {
    out.push(...validateResourceName(m.name, m.range, 'Migration'))

    if (names.has(m.name)) {
      out.push(diag(`Duplicate migration block name "${m.name}"`, m.range))
    }

    names.add(m.name)

    out.push(...validateMigrationBlock(m, databaseNames, connectedNames, orderByDatabase))
  }

  return out
}

/** The keys of a node written with `run`, which one that runs a `query` block does not take. */
const RUN_KEYS = ['database', 'operation', 'run', 'condition'] as const

/** A `database` node that runs a `query` block: `query: <name>` with optional `params`. */
function validateQueryNode(node: NodeDecl, queryNames: Set<string>): Diagnostic[] {
  const out: Diagnostic[] = []
  const { query, params } = node.configFields

  if (query?.kind !== 'string') {
    out.push(diag('Database node "query" must be a query block name', query?.range ?? node.range))
  } else if (!queryNames.has(query.value)) {
    out.push(
      diag(`Database node references query "${query.value}" which is not defined`, query.range),
    )
  }

  for (const key of RUN_KEYS) {
    const extra = node.configFields[key]

    if (extra) {
      out.push(
        diag(
          `Database node with "query" does not take "${key}"; the query block says what it reads`,
          extra.range,
        ),
      )
    }
  }

  if (params && params.kind !== 'ts_block' && params.kind !== 'ts_file_ref') {
    out.push(diag('Database node "params" must be a @ts block', params.range))
  }

  return out
}

/**
 * `type: database` node governs a mutation over a managed `database` block. Its
 * `database:` ref must resolve to a declared block (local file or workspace),
 * `operation:` must be one of the known operations, `run:` is a required @ts
 * body, and `condition:` (optional) must be a @ts block. Prisma-body
 * correctness stays with the deploy path, like `migration` bodies.
 */
function validateDatabaseNode(
  node: NodeDecl,
  databaseNames: Set<string>,
  privateDbAppNames: Set<string>,
  queryNames: Set<string>,
): Diagnostic[] {
  const out: Diagnostic[] = []
  const cf = node.configFields

  if (cf.query) {
    return validateQueryNode(node, queryNames)
  }

  if (cf.params) {
    out.push(diag('Database node "params" goes with "query"', cf.params.range))
  }

  const databaseCv = cf.database

  if (!databaseCv || databaseCv.kind !== 'string') {
    out.push(diag('Database node requires a "database" field', node.range))
  } else if (!databaseNames.has(databaseCv.value)) {
    if (privateDbAppNames.has(databaseCv.value)) {
      out.push(
        diag(
          `Database node cannot access app "${databaseCv.value}"'s private_database directly — app-private databases are isolated from workflow database nodes; call the app's API instead (e.g. via apps.${databaseCv.value}.url)`,
          databaseCv.range,
        ),
      )
    } else {
      out.push(
        diag(
          `Database node references database "${databaseCv.value}" which is not defined`,
          databaseCv.range,
        ),
      )
    }
  }

  const operationCv = cf.operation

  if (!operationCv || operationCv.kind !== 'string') {
    out.push(diag('Database node requires an "operation" field', node.range))
  } else if (!databaseOperationSchema.safeParse(operationCv.value).success) {
    out.push(
      diag(
        `Database node "operation" must be one of: ${DATABASE_OPERATIONS}, got "${operationCv.value}"`,
        operationCv.range,
      ),
    )
  }

  const runCv = cf.run

  if (!runCv) {
    out.push(diag('Database node requires a "run" (@ts block)', node.range))
  } else if (runCv.kind !== 'ts_block' && runCv.kind !== 'ts_file_ref') {
    out.push(diag('Database node "run" must be a @ts block', runCv.range))
  } else if (runCv.kind === 'ts_block' && !runCv.code.trim()) {
    out.push(diag('Database node "run" must be a non-empty @ts block', runCv.range))
  }

  const conditionCv = cf.condition

  if (conditionCv && conditionCv.kind !== 'ts_block') {
    out.push(diag('Database node "condition" must be a @ts block', conditionCv.range))
  }

  return out
}

export function validateDatabaseNodes(
  ast: SwirlsFile,
  options?: { workspace?: WorkspaceResourceIndex },
): Diagnostic[] {
  const out: Diagnostic[] = []

  const databaseNames = nameLookup(
    new Set((ast.databases ?? []).map((d) => d.name)),
    options?.workspace?.databases,
  )

  const queryNames = nameLookup(
    new Set((ast.queries ?? []).map((q) => q.name)),
    options?.workspace?.queries,
  )

  const privateDbAppNames = new Set<string>()

  for (const app of ast.apps ?? []) {
    if (app.privateDatabase) {
      privateDbAppNames.add(app.name)
    }
  }

  for (const [name, app] of options?.workspace?.appBlocks ?? []) {
    if (app.privateDatabase) {
      privateDbAppNames.add(name)
    }
  }

  const visitNodes = (nodes: NodeDecl[]) => {
    for (const node of nodes) {
      if (node.type === 'database') {
        out.push(...validateDatabaseNode(node, databaseNames, privateDbAppNames, queryNames))
      }

      if (node.subgraph?.nodes?.length) {
        visitNodes(node.subgraph.nodes)
      }
    }
  }

  for (const graph of ast.workflows) {
    visitNodes(graph.nodes)
  }

  return out
}
