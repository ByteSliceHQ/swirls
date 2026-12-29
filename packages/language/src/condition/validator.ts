/**
 * Validation for data conditions against the model they test: the closed
 * language (at most five field tests ANDed, one level of `anyOf`, a bare
 * value, `in`, `notIn` or `empty`), field names, and value types.
 */

import type { Diagnostic, SourceRange } from '../ast'
import type { PrismaSchemaInfo, PrismaSchemaModel } from '../database/prisma-schema'
import { AT_ME, claimNameOf, isClaimName } from '../lexer'
import type { ConditionDecl, ConditionScalarDecl } from './ast'

/** Field tests one condition may AND together, at each level. */
export const CONDITION_MAX_TESTS = 5

export interface ConditionContext {
  /** The model whose fields the condition tests. */
  model: PrismaSchemaModel
  schema: PrismaSchemaInfo
  /** Where the condition is, for messages: `Grant where Job`, `lock when on Job`. */
  label: string
  /** True where the person asking has a meaning, as `@me` and `@claim.<name>`: grant `where`. */
  allowMe: boolean
  /** The claims some `identity` lists, which are the ones `@claim.<name>` may name. */
  claims: ReadonlySet<string>
}

function diag(message: string, range: SourceRange): Diagnostic {
  return { message, range, severity: 'error' }
}

const NUMBER_TYPES = new Set(['Int', 'Float', 'BigInt', 'Decimal'])

function checkValue(
  value: ConditionScalarDecl,
  field: string,
  ctx: ConditionContext,
  out: Diagnostic[],
): void {
  const f = ctx.model.fieldByName.get(field)

  if (!f) {
    return
  }

  if (value.value === AT_ME) {
    if (!ctx.allowMe) {
      out.push(
        diag(
          `${ctx.label}: @me is the person asking, which only a database grant's where has`,
          value.range,
        ),
      )
    }

    return
  }

  const claim = claimNameOf(value.value)

  if (claim !== undefined) {
    if (!isClaimName(claim)) {
      out.push(
        diag(
          `${ctx.label}: write a claim as @claim.<name>, for example @claim.org_id`,
          value.range,
        ),
      )
    } else if (!ctx.allowMe) {
      out.push(
        diag(
          `${ctx.label}: ${String(value.value)} is a claim of the customer asking, which only a database grant's where has`,
          value.range,
        ),
      )
    } else if (!ctx.claims.has(claim)) {
      out.push(
        diag(
          ctx.claims.size === 0
            ? `${ctx.label}: ${String(value.value)} needs an identity block that lists "${claim}" in its claims`
            : `${ctx.label}: no identity lists claim "${claim}" (they list ${[...ctx.claims].join(', ')})`,
          value.range,
        ),
      )
    } else if (f.type !== 'String') {
      out.push(
        diag(
          `${ctx.label}: a claim is text, and "${field}" is a ${f.type}; test a String field with ${String(value.value)}`,
          value.range,
        ),
      )
    }

    return
  }

  if (value.value === null) {
    if (!f.isOptional) {
      out.push(
        diag(
          `${ctx.label}: "${field}" is required and is never null; test it with { empty: true } or another value`,
          value.range,
        ),
      )
    }

    return
  }

  if (f.kind === 'enum') {
    const values = ctx.schema.enumByName.get(f.type)?.values.map((v) => v.name) ?? []

    if (typeof value.value !== 'string' || !values.includes(value.value)) {
      out.push(
        diag(
          `${ctx.label}: "${String(value.value)}" is not a value of ${f.type} (${values.join(', ')})`,
          value.range,
        ),
      )
    }

    return
  }

  if (f.type === 'Boolean' && typeof value.value !== 'boolean') {
    out.push(diag(`${ctx.label}: "${field}" is a Boolean; test it with true or false`, value.range))
    return
  }

  if (NUMBER_TYPES.has(f.type) && typeof value.value !== 'number') {
    out.push(diag(`${ctx.label}: "${field}" is a number (${f.type})`, value.range))
    return
  }

  if ((f.type === 'String' || f.type === 'DateTime') && typeof value.value !== 'string') {
    out.push(diag(`${ctx.label}: "${field}" is a ${f.type}; write the value as text`, value.range))
  }
}

function validateLevel(
  condition: ConditionDecl,
  ctx: ConditionContext,
  nested: boolean,
  out: Diagnostic[],
): void {
  if (condition.fields.length > CONDITION_MAX_TESTS) {
    out.push(
      diag(
        `${ctx.label}: a condition ANDs at most ${CONDITION_MAX_TESTS} field tests (found ${condition.fields.length})`,
        condition.range,
      ),
    )
  }

  if (condition.anyOf !== undefined) {
    const anyOfRange = condition.anyOfRange ?? condition.range

    if (nested) {
      out.push(
        diag(`${ctx.label}: any_of is one level deep; its members cannot hold any_of`, anyOfRange),
      )
    } else if (condition.anyOf.length === 0) {
      out.push(diag(`${ctx.label}: any_of needs at least one condition`, anyOfRange))
    }

    for (const member of condition.anyOf) {
      if (member.fields.length === 0 && member.anyOf === undefined) {
        out.push(diag(`${ctx.label}: an empty condition in any_of matches every row`, member.range))
      }

      validateLevel(member, ctx, true, out)
    }
  }

  const seen = new Set<string>()

  for (const test of condition.fields) {
    if (seen.has(test.field)) {
      out.push(diag(`${ctx.label}: "${test.field}" is tested twice`, test.fieldRange))
    }

    seen.add(test.field)
    const field = ctx.model.fieldByName.get(test.field)

    if (!field) {
      out.push(
        diag(`${ctx.label}: model ${ctx.model.name} has no field "${test.field}"`, test.fieldRange),
      )

      continue
    }

    if (field.kind === 'object') {
      out.push(
        diag(
          `${ctx.label}: "${test.field}" is a relation; test its key field instead (${field.relationFields?.join(', ') || 'the foreign key'})`,
          test.fieldRange,
        ),
      )

      continue
    }

    if (field.isList) {
      out.push(
        diag(`${ctx.label}: "${test.field}" is a list and cannot be tested`, test.fieldRange),
      )

      continue
    }

    if (field.type === 'Json' || field.type === 'Bytes' || field.kind === 'unsupported') {
      out.push(
        diag(`${ctx.label}: "${test.field}" (${field.type}) cannot be tested`, test.fieldRange),
      )

      continue
    }

    const t = test.test

    if (t.op === 'unknown') {
      out.push(
        diag(
          `${ctx.label}: unknown operator "${t.operator}"; a field test is a value, { in: [...] }, { not_in: [...] } or { empty: true|false }`,
          t.operatorRange,
        ),
      )
    } else if (t.op === 'eq') {
      checkValue(t.value, test.field, ctx, out)
    } else if (t.op === 'in' || t.op === 'notIn') {
      if (t.values.length === 0) {
        out.push(diag(`${ctx.label}: ${t.op} needs at least one value`, test.range))
      }

      for (const value of t.values) {
        checkValue(value, test.field, ctx, out)
      }
    }
  }
}

/** Validate one condition against its model. */
export function validateCondition(condition: ConditionDecl, ctx: ConditionContext): Diagnostic[] {
  const out: Diagnostic[] = []

  if (condition.fields.length === 0 && condition.anyOf === undefined) {
    out.push(diag(`${ctx.label}: an empty condition matches every row`, condition.range))
  }

  validateLevel(condition, ctx, false, out)
  return out
}
