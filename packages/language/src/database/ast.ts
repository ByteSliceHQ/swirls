/**
 * AST types for `database` and `migration` blocks and the `@prisma` island.
 * Re-exported from the main ast.ts module.
 */

import type { ConfigValue, SourceRange } from '../ast'
import type { ConditionDecl } from '../condition/ast'

/**
 * Info for the `@prisma { ... }` island (for LSP forwarding into the Prisma
 * schema language). Mirrors {@link import('../ast').JsonBlockInfo} but keeps the
 * Prisma content and its inner range so tooling can hand the exact text to
 * Prisma's own toolchain without re-lexing.
 */
export interface PrismaBlockInfo {
  content: string
  contentRange: SourceRange
}

/**
 * Nested `connection <name> { … }` inside a `database` block. Declares a named
 * connection string Swirls provisions for direct application access.
 */
export interface DatabaseConnectionDecl {
  name: string
  /** Optional human-readable label. */
  label?: string
  /** Optional description. */
  description?: string
  docComment?: string
  range: SourceRange
}

/** A list of field names with the range of each (`search: [title, ref]`). */
export interface FieldListDecl {
  names: string[]
  ranges: SourceRange[]
  range: SourceRange
}

/** `unique <name> { fields, where?, message? }`: a partial unique index plus a 409 naming it. */
export interface DatabaseUniqueRuleDecl {
  name: string
  nameRange: SourceRange
  fields?: FieldListDecl
  where?: ConditionDecl
  message?: string
  messageRange?: SourceRange
  range: SourceRange
}

/** `lock { when, except? }`: once the stored row meets `when`, only `except` fields change. */
export interface DatabaseLockDecl {
  when?: ConditionDecl
  except?: FieldListDecl
  range: SourceRange
}

/**
 * `model <Name> { … }` inside a `database` block: how the platform treats the
 * rows of one model of the block's `@prisma` schema.
 */
export interface DatabaseModelSettingsDecl {
  model: string
  modelRange: SourceRange
  /** Field shown as the row's name in titles, pickers and timeline lines. */
  title?: string
  titleRange?: SourceRange
  /** Fields matched by title search. */
  search?: FieldListDecl
  /** Write a timeline line for every create, change and delete. */
  timeline?: boolean
  timelineRange?: SourceRange
  unique: DatabaseUniqueRuleDecl[]
  /** Fixed at create, for every writer. */
  immutable?: FieldListDecl
  /** Refused from people; workflows may write them. */
  readonly?: FieldListDecl
  lock?: DatabaseLockDecl
  /** `append_only: true`: create and delete, never update. */
  appendOnly?: boolean
  appendOnlyRange?: SourceRange
  docComment?: string
  range: SourceRange
}

/**
 * Top-level `database` block: a Postgres whose schema is declared in the Prisma
 * schema language inside an `@prisma` island. Swirls provisions and migrates it,
 * unless `connection:` names an account: then the customer owns the database, the
 * schema describes what is already there, and Swirls never changes its structure.
 */
export interface DatabaseDecl {
  /** Set by deploy bundle / tooling; not produced by the parser. */
  id?: string
  name: string
  /** Optional human-readable label. */
  label?: string
  description?: string
  /** Doc comment (block-comment style) immediately above this declaration; shown on hover. */
  docComment?: string
  /** Raw Prisma schema text from the `schema: @prisma { ... }` island. */
  schemaSource: string
  /** Set when the schema was defined via an `@prisma { }` block (for LSP). */
  schemaBlock?: PrismaBlockInfo
  /** `connection: <name>`: the `connection` block of the customer's own database. */
  connectionRef?: string
  connectionRefRange?: SourceRange
  /** Nested named connections declared inside this database block. */
  connections: DatabaseConnectionDecl[]
  /** `model <Name> { … }` settings for models of the schema. */
  models?: DatabaseModelSettingsDecl[]
  range: SourceRange
}

/**
 * Top-level `migration` block: a data transform a schema diff cannot express,
 * run in `order` against a declared `database` via typed Prisma query-builder
 * code in the `operation` @ts island.
 */
export interface MigrationDecl {
  /** Set by deploy bundle / tooling; not produced by the parser. */
  id?: string
  name: string
  /** Name of the `database` block this migration targets. */
  database: string
  /** Range of the database name after `database:` (for LSP navigation). */
  databaseRange: SourceRange
  /** Run order within the target database (non-negative integer, unique per database). */
  order: number
  /** @ts island holding the typed Prisma data-migration body (validated after parse). */
  operation?: ConfigValue
  /** Doc comment (block-comment style) immediately above this declaration; shown on hover. */
  docComment?: string
  range: SourceRange
}
