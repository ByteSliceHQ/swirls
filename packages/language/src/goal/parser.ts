/**
 * Parsing for top-level `goal <name> { … }` blocks.
 */

import type { ConfigValue, JsonBlockInfo, JsonSchemaLiteral, SourceRange } from '../ast'
import { parseDurationSeconds } from '../duration'
import type { Token } from '../lexer'
import type { ResourceParserDelegate } from '../parser-delegate'
import {
  GOAL_BUILTIN_OPTIMIZE_METRICS,
  type GoalBudgetDecl,
  type GoalBuiltInOptimizeMetric,
  type GoalCheckDecl,
  type GoalDecl,
  type GoalInvariantDecl,
  type GoalOnViolation,
  type GoalOptimizeDecl,
  type GoalOptimizeDirection,
} from './ast'

const BUILTIN_METRIC_SET = new Set<string>(GOAL_BUILTIN_OPTIMIZE_METRICS)

function rangeFromTokens(start: Token, end: Token): SourceRange {
  return {
    start: { ...start.range.start },
    end: { ...end.range.end },
  }
}

function parseIdentOrString(
  d: ResourceParserDelegate,
): { value: string; range: SourceRange } | null {
  const peeked = d.peek()

  if (
    peeked &&
    (peeked.kind === 'identifier' || peeked.kind === 'keyword' || peeked.kind === 'string')
  ) {
    d.advance()
    return { value: String(peeked.value), range: { ...peeked.range } }
  }

  return null
}

function parseNameList(
  d: ResourceParserDelegate,
): { names: string[]; ranges: SourceRange[] } | null {
  if (!d.expect('lbracket')) {
    d.error('Expected [', d.peek())
    return null
  }

  const names: string[] = []
  const ranges: SourceRange[] = []

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbracket') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    if (t.kind === 'identifier' || t.kind === 'keyword' || t.kind === 'string') {
      d.advance()
      names.push(String(t.value))
      ranges.push({ ...t.range })
      continue
    }

    d.error('Expected action or tool name', t)
    d.parseValue()
  }

  d.expect('rbracket')
  return { names, ranges }
}

function parseSchemaField(d: ResourceParserDelegate): {
  schema?: JsonSchemaLiteral
  block?: JsonBlockInfo
  ref?: string
  refRange?: SourceRange
} {
  const peeked = d.peek()

  if (!peeked) {
    return {}
  }

  if (peeked.kind === 'fenced_block' && peeked.fencedLang === 'json') {
    const tok = d.advance()!
    const code = tok.fencedContent ?? ''

    const block: JsonBlockInfo = {
      code,
      innerRange: tok.fencedContentRange ?? tok.range,
    }

    try {
      const parsed = JSON.parse(code) as unknown

      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { schema: parsed as JsonSchemaLiteral, block }
      }

      d.error('Goal schema @json block must be a JSON object', block.innerRange ? tok : peeked)
      return { block }
    } catch (err) {
      d.error(`Invalid JSON in schema: ${err instanceof Error ? err.message : String(err)}`, tok)
      return { block }
    }
  }

  if (peeked.kind === 'identifier' || peeked.kind === 'keyword') {
    const tok = d.advance()!
    return { ref: String(tok.value), refRange: { ...tok.range } }
  }

  const val = d.parseValue()

  if (val && typeof val === 'object' && !Array.isArray(val)) {
    return { schema: val as JsonSchemaLiteral }
  }

  d.error('Expected a schema name or @json { … } object', peeked)
  return {}
}

function parseTsCheckValue(d: ResourceParserDelegate, fieldName: string): ConfigValue | undefined {
  const vt = d.peek()

  if (!vt) {
    d.error(`Expected @ts { … } or @ts "…" for ${fieldName}`, vt)
    return undefined
  }

  const cv = d.parseConfigValue(vt)

  if (cv && (cv.kind === 'ts_block' || cv.kind === 'ts_file_ref')) {
    return cv
  }

  d.error(`${fieldName} must be a @ts { … } block or @ts "path.ts.swirls" file reference`, vt)
  return undefined
}

function parseCheckEntry(
  d: ResourceParserDelegate,
  kind: 'ensure' | 'invariant',
): GoalCheckDecl | GoalInvariantDecl | null {
  const nameTok = d.advance()

  if (!nameTok || (nameTok.kind !== 'identifier' && nameTok.kind !== 'keyword')) {
    d.error(`Expected ${kind} check name`, nameTok)
    return null
  }

  if (!d.expect('lbrace')) {
    d.error(`Expected { after ${kind} check name`, d.peek())
    return null
  }

  let query: string | undefined
  let queryRange: SourceRange | undefined
  let before: string[] | undefined
  let beforeRanges: SourceRange[] | undefined
  let onViolation: GoalOnViolation | undefined
  let onViolationRange: SourceRange | undefined
  let check: ConfigValue | undefined

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    const keyTok = t
    const key = d.parsePropertyKey()

    if (!key) {
      break
    }

    if (!d.expect('colon')) {
      d.error(`Expected : after ${key}`, d.peek())
      break
    }

    if (key === 'query') {
      const ref = parseIdentOrString(d)

      if (ref) {
        query = ref.value
        queryRange = ref.range
      } else {
        d.error('Expected query block name', d.peek())
        d.parseValue()
      }

      continue
    }

    if (key === 'check') {
      check = parseTsCheckValue(d, `${kind}.${String(nameTok.value)}.check`)
      continue
    }

    if (kind === 'invariant' && key === 'before') {
      const list = parseNameList(d)

      if (list) {
        before = list.names
        beforeRanges = list.ranges
      }

      continue
    }

    if (kind === 'invariant' && key === 'onViolation') {
      const ref = parseIdentOrString(d)

      if (ref && (ref.value === 'block' || ref.value === 'review')) {
        onViolation = ref.value
        onViolationRange = ref.range
      } else {
        d.error('onViolation must be block or review', d.peek())

        if (!ref) {
          d.parseValue()
        }
      }

      continue
    }

    d.error(`Unknown ${kind} check property "${key}"`, keyTok)
    d.parseValue()
  }

  const end = d.expect('rbrace') ?? d.peek() ?? nameTok
  const range = rangeFromTokens(nameTok, end)

  if (kind === 'invariant') {
    return {
      name: String(nameTok.value),
      nameRange: { ...nameTok.range },
      before,
      beforeRanges,
      query,
      queryRange,
      onViolation,
      onViolationRange,
      check,
      range,
    } satisfies GoalInvariantDecl
  }

  return {
    name: String(nameTok.value),
    nameRange: { ...nameTok.range },
    query,
    queryRange,
    check,
    range,
  } satisfies GoalCheckDecl
}

function parseCheckGroup(
  d: ResourceParserDelegate,
  kind: 'ensure' | 'invariant',
): Array<GoalCheckDecl | GoalInvariantDecl> {
  if (!d.expect('lbrace')) {
    d.error(`Expected { after ${kind}`, d.peek())
    return []
  }

  const entries: Array<GoalCheckDecl | GoalInvariantDecl> = []

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    const entry = parseCheckEntry(d, kind)

    if (entry) {
      entries.push(entry)
    } else {
      d.advance()
    }
  }

  d.expect('rbrace')
  return entries
}

function parseOptimizeGroup(d: ResourceParserDelegate): GoalOptimizeDecl[] {
  if (!d.expect('lbrace')) {
    d.error('Expected { after optimize', d.peek())
    return []
  }

  const out: GoalOptimizeDecl[] = []

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    const dirTok = t
    const key = d.parsePropertyKey()

    if (!key) {
      break
    }

    if (key !== 'minimize' && key !== 'maximize') {
      d.error(`Expected minimize or maximize in optimize block, got "${key}"`, dirTok)

      if (d.expect('colon')) {
        d.parseValue()
      }

      continue
    }

    const direction: GoalOptimizeDirection = key

    if (!d.expect('colon')) {
      d.error(`Expected : after ${direction}`, d.peek())
      break
    }

    const nameTok = d.peek()

    if (!nameTok || (nameTok.kind !== 'identifier' && nameTok.kind !== 'keyword')) {
      d.error(`Expected metric name after ${direction}:`, nameTok)
      d.parseValue()
      continue
    }

    d.advance()
    const metricName = String(nameTok.value)
    const next = d.peek()

    if (
      next &&
      ((next.kind === 'fenced_block' && next.fencedLang === 'ts') || next.kind === 'ts_path_ref')
    ) {
      const score = parseTsCheckValue(d, `optimize.${metricName}`)
      const endRange = score?.range ?? nameTok.range

      out.push({
        kind: 'custom',
        direction,
        name: metricName,
        nameRange: { ...nameTok.range },
        score,
        range: { start: { ...dirTok.range.start }, end: { ...endRange.end } },
      })

      continue
    }

    if (BUILTIN_METRIC_SET.has(metricName)) {
      out.push({
        kind: 'builtin',
        direction,
        metric: metricName as GoalBuiltInOptimizeMetric,
        metricRange: { ...nameTok.range },
        range: rangeFromTokens(dirTok, nameTok),
      })

      continue
    }

    // Custom name without a scorer — record it so validator reports a clear diagnostic.
    out.push({
      kind: 'custom',
      direction,
      name: metricName,
      nameRange: { ...nameTok.range },
      range: rangeFromTokens(dirTok, nameTok),
    })
  }

  d.expect('rbrace')
  return out
}

function parseBudgetBlock(d: ResourceParserDelegate, startTok: Token): GoalBudgetDecl | null {
  if (!d.expect('lbrace')) {
    d.error('Expected { after budget', d.peek())
    return null
  }

  let cost: number | undefined
  let costRange: SourceRange | undefined
  let tokens: number | undefined
  let tokensRange: SourceRange | undefined
  let duration: string | undefined
  let durationSeconds: number | undefined
  let durationRange: SourceRange | undefined
  let attempts: number | undefined
  let attemptsRange: SourceRange | undefined

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    const keyTok = t
    const key = d.parsePropertyKey()

    if (!key) {
      break
    }

    if (!d.expect('colon')) {
      d.error(`Expected : after budget.${key}`, d.peek())
      break
    }

    if (key === 'cost') {
      const vt = d.peek()
      const v = d.parseValue()

      if (typeof v === 'number') {
        cost = v
        costRange = vt?.range
      } else {
        d.error('budget.cost must be a number', vt)
      }

      continue
    }

    if (key === 'tokens') {
      const vt = d.peek()
      const v = d.parseValue()

      if (typeof v === 'number') {
        tokens = v
        tokensRange = vt?.range
      } else {
        d.error('budget.tokens must be a number', vt)
      }

      continue
    }

    if (key === 'attempts') {
      const vt = d.peek()
      const v = d.parseValue()

      if (typeof v === 'number') {
        attempts = v
        attemptsRange = vt?.range
      } else {
        d.error('budget.attempts must be a number', vt)
      }

      continue
    }

    if (key === 'duration') {
      const vt = d.peek()

      if (vt?.kind === 'string') {
        d.advance()
        duration = vt.value as string
        durationSeconds = parseDurationSeconds(duration) ?? undefined
        durationRange = { ...vt.range }
      } else {
        d.error(
          'budget.duration must be a quoted literal like "10m" (whole number followed by s, m, h, or d)',
          vt,
        )

        d.parseValue()
      }

      continue
    }

    d.error(`Unknown budget property "${key}"`, keyTok)
    d.parseValue()
  }

  const end = d.expect('rbrace') ?? d.peek() ?? startTok
  return {
    cost,
    costRange,
    tokens,
    tokensRange,
    duration,
    durationSeconds,
    durationRange,
    attempts,
    attemptsRange,
    range: rangeFromTokens(startTok, end),
  }
}

export function parseGoalBlock(d: ResourceParserDelegate, docComment?: string): GoalDecl | null {
  const start = d.expect('keyword')

  if (!start || (start.value as string) !== 'goal') {
    return null
  }

  const nameTok = d.advance()

  if (!nameTok || (nameTok.kind !== 'identifier' && nameTok.kind !== 'keyword')) {
    d.error('Expected goal name', nameTok)
    d.skipToNextBlock()
    return null
  }

  if (!d.expect('lbrace')) {
    d.error('Expected {', d.peek())
    d.skipToNextBlock()
    return null
  }

  let label: string | undefined
  let description: string | undefined
  let objective: string | undefined
  let inputSchema: JsonSchemaLiteral | undefined
  let inputSchemaBlock: JsonBlockInfo | undefined
  let inputSchemaRef: string | undefined
  let inputSchemaRefRange: SourceRange | undefined
  let outputSchema: JsonSchemaLiteral | undefined
  let outputSchemaBlock: JsonBlockInfo | undefined
  let outputSchemaRef: string | undefined
  let outputSchemaRefRange: SourceRange | undefined
  let by = ''
  let byRange: SourceRange | undefined
  const invariants: GoalInvariantDecl[] = []
  const ensure: GoalCheckDecl[] = []
  const optimize: GoalOptimizeDecl[] = []
  let budget: GoalBudgetDecl | undefined

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    if (
      (t.kind === 'identifier' || t.kind === 'keyword') &&
      (t.value === 'invariant' ||
        t.value === 'ensure' ||
        t.value === 'optimize' ||
        t.value === 'budget')
    ) {
      const section = String(t.value)
      d.advance()

      if (d.peek()?.kind === 'colon') {
        d.advance()
      }

      if (section === 'invariant') {
        invariants.push(...(parseCheckGroup(d, 'invariant') as GoalInvariantDecl[]))
      } else if (section === 'ensure') {
        ensure.push(...(parseCheckGroup(d, 'ensure') as GoalCheckDecl[]))
      } else if (section === 'optimize') {
        optimize.push(...parseOptimizeGroup(d))
      } else {
        budget = parseBudgetBlock(d, t) ?? undefined
      }

      continue
    }

    const keyTok = t
    const key = d.parsePropertyKey()

    if (!key) {
      break
    }

    if (!d.expect('colon')) {
      d.error(`Expected : after ${key}`, d.peek())
      break
    }

    if (key === 'label') {
      const v = d.parseValue()

      if (typeof v === 'string') {
        label = v
      } else {
        d.error('goal label must be a string', keyTok)
      }

      continue
    }

    if (key === 'description') {
      const v = d.parseValue()

      if (typeof v === 'string') {
        description = v
      } else {
        d.error('goal description must be a string', keyTok)
      }

      continue
    }

    if (key === 'objective') {
      const v = d.parseValue()

      if (typeof v === 'string') {
        objective = v
      } else {
        d.error('goal objective must be a string', keyTok)
      }

      continue
    }

    if (key === 'input') {
      const parsed = parseSchemaField(d)
      inputSchema = parsed.schema
      inputSchemaBlock = parsed.block
      inputSchemaRef = parsed.ref
      inputSchemaRefRange = parsed.refRange
      continue
    }

    if (key === 'output') {
      const parsed = parseSchemaField(d)
      outputSchema = parsed.schema
      outputSchemaBlock = parsed.block
      outputSchemaRef = parsed.ref
      outputSchemaRefRange = parsed.refRange
      continue
    }

    if (key === 'by') {
      const ref = parseIdentOrString(d)

      if (ref) {
        by = ref.value
        byRange = ref.range
      } else {
        d.error('Expected workflow or agent name after by:', d.peek())
        d.parseValue()
      }

      continue
    }

    d.error(`Unknown goal property "${key}"`, keyTok)
    d.parseValue()
  }

  const end = d.expect('rbrace') ?? d.peek() ?? nameTok
  const name = String(nameTok.value)

  return {
    name,
    label: label ?? name,
    description,
    objective,
    inputSchema,
    inputSchemaBlock,
    inputSchemaRef,
    inputSchemaRefRange,
    outputSchema,
    outputSchemaBlock,
    outputSchemaRef,
    outputSchemaRefRange,
    by,
    byRange,
    invariants,
    ensure,
    optimize,
    budget,
    docComment,
    range: rangeFromTokens(start, end),
  }
}
