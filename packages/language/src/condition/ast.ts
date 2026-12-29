/**
 * AST for data conditions: the `where` and `when` object literals of model
 * settings, database grants and `data` triggers.
 *
 * ```swirls
 * { status: closed }
 * { status: { notIn: [lost] }, designerId: @me }
 * { anyOf: [{ status: active }, { status: stalled }] }
 * { companyId: @claim.org_id }
 * ```
 *
 * Bare identifiers are strings; `@me` is the person asking, and
 * `@claim.<name>` a claim their identity provider vouched for.
 */

import type { SourceRange } from '../ast'

/** A literal in a condition. `@me` and `@claim.<name>` are kept as those strings. */
export type ConditionScalar = string | number | boolean | null

export interface ConditionScalarDecl {
  value: ConditionScalar
  /** True for a bare word (`closed`), false for a quoted string or other literal. */
  bare: boolean
  range: SourceRange
}

/** One field test: a bare value, or `{ in | notIn | empty: … }`. */
export type ConditionTestDecl =
  | { op: 'eq'; value: ConditionScalarDecl }
  | { op: 'in'; values: ConditionScalarDecl[] }
  | { op: 'notIn'; values: ConditionScalarDecl[] }
  | { op: 'empty'; empty: boolean; emptyRange: SourceRange }
  /** An operator the language does not have, kept so the validator can name it. */
  | { op: 'unknown'; operator: string; operatorRange: SourceRange }

export interface ConditionFieldDecl {
  field: string
  fieldRange: SourceRange
  test: ConditionTestDecl
  range: SourceRange
}

export interface ConditionDecl {
  /** Field tests, ANDed. */
  fields: ConditionFieldDecl[]
  /** `anyOf: [ … ]`: at least one member must hold. */
  anyOf?: ConditionDecl[]
  anyOfRange?: SourceRange
  range: SourceRange
}
