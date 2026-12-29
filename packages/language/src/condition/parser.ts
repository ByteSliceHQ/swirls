/**
 * Parsing for data conditions (`where`, `when`). The shape is checked here;
 * field names, limits and values are checked by the validator against the
 * model they apply to.
 */

import type { SourceRange } from '../ast'
import { AT_ME, claimNameOf, type Token } from '../lexer'
import type { ResourceParserDelegate } from '../parser-delegate'
import type {
  ConditionDecl,
  ConditionFieldDecl,
  ConditionScalarDecl,
  ConditionTestDecl,
} from './ast'

function rangeFromTokens(start: Token, end: Token): SourceRange {
  return {
    start: { ...start.range.start },
    end: { ...end.range.end },
  }
}

function isNameToken(t: Token | null): t is Token {
  return t !== null && (t.kind === 'identifier' || t.kind === 'keyword' || t.kind === 'string')
}

function skipCommas(d: ResourceParserDelegate): void {
  while (d.peek()?.kind === 'comma' || d.peek()?.kind === 'block_comment') {
    d.advance()
  }
}

/** A literal: string, number, boolean, bare word, `null`, `@me` or `@claim.<name>`. */
function parseScalar(d: ResourceParserDelegate): ConditionScalarDecl | null {
  const t = d.peek()

  if (!t) {
    d.error('Expected a value', t)
    return null
  }

  if (t.kind === 'string' || t.kind === 'number' || t.kind === 'boolean') {
    d.advance()
    return { value: t.value, bare: false, range: { ...t.range } }
  }

  if (t.kind === 'identifier' || t.kind === 'keyword') {
    d.advance()

    if (t.value === 'null') {
      return { value: null, bare: false, range: { ...t.range } }
    }

    const reference = t.value === AT_ME || claimNameOf(t.value) !== undefined
    return { value: String(t.value), bare: !reference, range: { ...t.range } }
  }

  d.error('Expected a value: a word, string, number, true, false, null, @me or @claim.<name>', t)
  return null
}

/** Skip one value of any shape, keeping braces and brackets balanced. */
function skipValue(d: ResourceParserDelegate): void {
  const first = d.peek()

  if (!first) {
    return
  }

  if (first.kind !== 'lbrace' && first.kind !== 'lbracket') {
    d.advance()
    return
  }

  let depth = 0

  while (!d.eof()) {
    const t = d.advance()

    if (!t) {
      return
    }

    if (t.kind === 'lbrace' || t.kind === 'lbracket') {
      depth++
    } else if (t.kind === 'rbrace' || t.kind === 'rbracket') {
      depth--

      if (depth === 0) {
        return
      }
    }
  }
}

function parseScalarList(d: ResourceParserDelegate): ConditionScalarDecl[] | null {
  if (d.peek()?.kind !== 'lbracket') {
    d.error('Expected a list [ … ]', d.peek())
    skipValue(d)
    return null
  }

  d.advance()
  const values: ConditionScalarDecl[] = []

  while (!d.eof()) {
    skipCommas(d)
    const t = d.peek()

    if (!t || t.kind === 'rbracket') {
      break
    }

    const value = parseScalar(d)

    if (!value) {
      // parseScalar reported it; drop the token so the list can finish.
      if (d.peek() && d.peek()?.kind !== 'rbracket') {
        skipValue(d)
      }

      continue
    }

    values.push(value)
  }

  if (!d.expect('rbracket')) {
    d.error('Expected ]', d.peek())
  }

  return values
}

/** `{ in: [...] }`, `{ notIn: [...] }` or `{ empty: true }`. */
function parseOperatorTest(d: ResourceParserDelegate): ConditionTestDecl | null {
  const open = d.advance()

  if (!open) {
    return null
  }

  let test: ConditionTestDecl | null = null

  while (!d.eof()) {
    skipCommas(d)
    const keyTok = d.peek()

    if (!keyTok || keyTok.kind === 'rbrace') {
      break
    }

    if (!isNameToken(keyTok)) {
      d.error('Expected in, not_in or empty', keyTok)
      skipValue(d)
      continue
    }

    d.advance()

    if (!d.expect('colon')) {
      d.error('Expected :', d.peek())
      continue
    }

    if (test) {
      d.error('A field test takes one operator', keyTok)
      skipValue(d)
      continue
    }

    const operator = String(keyTok.value)

    if (operator === 'in' || operator === 'notIn') {
      const values = parseScalarList(d)
      test = values ? { op: operator, values } : null
      continue
    }

    if (operator === 'empty') {
      const vt = d.peek()

      if (vt?.kind === 'boolean') {
        d.advance()
        test = { op: 'empty', empty: Boolean(vt.value), emptyRange: { ...vt.range } }
      } else {
        d.error('empty must be true or false', vt)
        skipValue(d)
      }

      continue
    }

    test = { op: 'unknown', operator, operatorRange: { ...keyTok.range } }
    skipValue(d)
  }

  if (!d.expect('rbrace')) {
    d.error('Expected }', d.peek())
  }

  if (!test) {
    d.error('Expected one of in, not_in or empty', open)
  }

  return test
}

function parseAnyOf(d: ResourceParserDelegate): ConditionDecl[] | null {
  if (d.peek()?.kind !== 'lbracket') {
    d.error('any_of takes a list of conditions: any_of: [{ … }, { … }]', d.peek())
    skipValue(d)
    return null
  }

  d.advance()
  const members: ConditionDecl[] = []

  while (!d.eof()) {
    skipCommas(d)
    const t = d.peek()

    if (!t || t.kind === 'rbracket') {
      break
    }

    if (t.kind !== 'lbrace') {
      d.error('Expected a condition { … }', t)
      skipValue(d)
      continue
    }

    const member = parseCondition(d)

    if (member) {
      members.push(member)
    }
  }

  if (!d.expect('rbracket')) {
    d.error('Expected ]', d.peek())
  }

  return members
}

/**
 * Parse a condition object literal at the current `{`. Returns null (after
 * reporting) when the current token is not `{`.
 */
export function parseCondition(d: ResourceParserDelegate): ConditionDecl | null {
  const open = d.peek()

  if (!open || open.kind !== 'lbrace') {
    d.error('Expected a condition { field: value }', open)

    if (open && open.kind !== 'rbrace') {
      skipValue(d)
    }

    return null
  }

  d.advance()
  const fields: ConditionFieldDecl[] = []
  let anyOf: ConditionDecl[] | undefined
  let anyOfRange: SourceRange | undefined

  while (!d.eof()) {
    skipCommas(d)
    const keyTok = d.peek()

    if (!keyTok || keyTok.kind === 'rbrace') {
      break
    }

    if (!isNameToken(keyTok)) {
      d.error('Expected a field name', keyTok)
      skipValue(d)
      continue
    }

    d.advance()

    if (!d.expect('colon')) {
      d.error(`Expected : after ${String(keyTok.value)}`, d.peek())
      continue
    }

    const key = String(keyTok.value)

    if (key === 'anyOf') {
      if (anyOf) {
        d.error('A condition takes one any_of', keyTok)
        skipValue(d)
        continue
      }

      const members = parseAnyOf(d)

      if (members) {
        anyOf = members
        anyOfRange = { ...keyTok.range }
      }

      continue
    }

    const valueTok = d.peek()

    if (valueTok?.kind === 'lbrace') {
      const test = parseOperatorTest(d)

      if (test) {
        fields.push({
          field: key,
          fieldRange: { ...keyTok.range },
          test,
          range: rangeFromTokens(keyTok, valueTok),
        })
      }

      continue
    }

    if (valueTok?.kind === 'lbracket') {
      d.error(`Write a list as { in: [ … ] } for "${key}"`, valueTok)
      skipValue(d)
      continue
    }

    const value = parseScalar(d)

    if (value) {
      fields.push({
        field: key,
        fieldRange: { ...keyTok.range },
        test: { op: 'eq', value },
        range: { start: { ...keyTok.range.start }, end: { ...value.range.end } },
      })
    }
  }

  const close = d.expect('rbrace')

  if (!close) {
    d.error('Expected }', d.peek())
  }

  return {
    fields,
    ...(anyOf ? { anyOf, anyOfRange } : {}),
    range: rangeFromTokens(open, close ?? open),
  }
}
