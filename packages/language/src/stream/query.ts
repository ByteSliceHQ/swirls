/**
 * The query keys of a `type: stream` node and the filter of a stream trigger:
 * static checks on the source, and the conversion of each key to the shape
 * the deployment definition gives it.
 */

import {
  isStreamFieldPath,
  STREAM_FILTER_OPERATORS,
  STREAM_GROUP_PERIODS,
  STREAM_MEASURE_OPS,
  STREAM_READ_MAX_LIMIT,
  type StreamGroupBy,
  type StreamMeasure,
  type StreamOrder,
  type StreamTimeBound,
} from '@swirls/definition/stream-query'

import type { ConfigValue, Diagnostic, SourceRange } from '../ast'
import { DURATION_SYNTAX_HINT, parseDurationSeconds } from '../duration'
import { expandTsCaptures } from '../ts-captures'

/** Keys a `type: stream` node reads. `group_by` is `groupBy` in the definition. */
export const STREAM_NODE_KEYS = [
  'stream',
  'version',
  'filter',
  'since',
  'until',
  'order',
  'limit',
  'after',
  'group_by',
  'measure',
] as const

export type StreamNodeKey = (typeof STREAM_NODE_KEYS)[number]

function diag(
  message: string,
  range: SourceRange,
  severity: 'error' | 'warning' = 'error',
): Diagnostic {
  return { message, range, severity }
}

function isOneOf<T extends string>(value: string, allowed: readonly T[]): value is T {
  return allowed.some((entry) => entry === value)
}

function codeHasBody(cv: ConfigValue): boolean {
  if (cv.kind === 'ts_block') {
    return cv.code.trim() !== ''
  }

  return cv.kind === 'ts_file_ref' && cv.path.trim() !== ''
}

function isCode(cv: ConfigValue): boolean {
  return cv.kind === 'ts_block' || cv.kind === 'ts_file_ref'
}

function isScalar(cv: ConfigValue): boolean {
  return cv.kind === 'string' || cv.kind === 'number' || cv.kind === 'boolean' || cv.kind === 'null'
}

function checkFieldCondition(cv: ConfigValue, path: string, label: string): Diagnostic[] {
  if (cv.kind !== 'object') {
    return [
      diag(
        `${label}: the condition on "${path}" must be an object of operators, such as { eq: "paid" }`,
        cv.range,
      ),
    ]
  }

  const entries = Object.entries(cv.value)

  if (entries.length === 0) {
    return [
      diag(
        `${label}: the condition on "${path}" needs an operator (${STREAM_FILTER_OPERATORS.join(', ')})`,
        cv.range,
      ),
    ]
  }

  const out: Diagnostic[] = []

  for (const [op, value] of entries) {
    if (!isOneOf(op, STREAM_FILTER_OPERATORS)) {
      const hint = op === 'like' ? '; use contains for text' : ''

      out.push(
        diag(
          `${label}: "${op}" on "${path}" is not a filter operator; use one of ${STREAM_FILTER_OPERATORS.join(', ')}${hint}`,
          value.range,
        ),
      )

      continue
    }

    if (op === 'in') {
      if (value.kind !== 'array' || !value.value.every(isScalar)) {
        out.push(diag(`${label}: "in" on "${path}" takes a list of values`, value.range))
      }

      continue
    }

    if (op === 'exists') {
      if (value.kind !== 'boolean') {
        out.push(diag(`${label}: "exists" on "${path}" takes true or false`, value.range))
      }

      continue
    }

    if (!isScalar(value)) {
      out.push(
        diag(
          `${label}: "${op}" on "${path}" takes a string, number, boolean or null; compute other values in an @ts filter`,
          value.range,
        ),
      )
    }
  }

  return out
}

function checkFilterObject(cv: ConfigValue, label: string): Diagnostic[] {
  if (cv.kind !== 'object') {
    return [diag(`${label}: expected a filter object`, cv.range)]
  }

  const out: Diagnostic[] = []

  for (const [key, value] of Object.entries(cv.value)) {
    if (key === 'and' || key === 'or') {
      if (value.kind !== 'array' || value.value.length === 0) {
        out.push(diag(`${label}: "${key}" takes a non-empty list of filters`, value.range))
        continue
      }

      for (const item of value.value) {
        out.push(...checkFilterObject(item, label))
      }

      continue
    }

    if (key === 'not') {
      out.push(...checkFilterObject(value, label))
      continue
    }

    if (!isStreamFieldPath(key)) {
      out.push(
        diag(
          `${label}: "${key}" is not a field path; write names joined by dots in quotes, such as "guest.email"`,
          value.range,
        ),
      )

      continue
    }

    out.push(...checkFieldCondition(value, key, label))
  }

  return out
}

/**
 * Check a `filter:` value: a literal filter object, or an `@ts` block or file
 * that returns one at run time.
 */
export function validateStreamFilterValue(cv: ConfigValue, label: string): Diagnostic[] {
  if (isCode(cv)) {
    return codeHasBody(cv) ? [] : [diag(`${label} filter must be a non-empty @ts block`, cv.range)]
  }

  if (cv.kind !== 'object') {
    return [
      diag(
        `${label} "filter" must be a filter object, such as { status: { eq: "paid" } }, or an @ts block that returns one`,
        cv.range,
      ),
    ]
  }

  return checkFilterObject(cv, `${label} filter`)
}

/** `2026-01-31`, or an ISO 8601 time with seconds optional and a zone (`Z` or an offset). */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/

/** The time bound a literal `since:` or `until:` means, or null when it is neither form. */
export function streamTimeBoundFromLiteral(
  literal: string,
): { at: string } | { agoSeconds: number } | null {
  const text = literal.trim()

  if (ISO_DATE.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`))) {
    return { at: `${text}T00:00:00Z` }
  }

  if (ISO_TIME.test(text) && !Number.isNaN(Date.parse(text))) {
    return { at: text }
  }

  const seconds = parseDurationSeconds(text)

  return seconds !== null && seconds > 0 ? { agoSeconds: seconds } : null
}

/** Milliseconds before `now` a literal bound points at, for comparing two bounds. */
function boundOffsetMs(bound: { at: string } | { agoSeconds: number }, now: number): number {
  return 'at' in bound ? now - Date.parse(bound.at) : bound.agoSeconds * 1000
}

function validateTimeBound(key: 'since' | 'until', cv: ConfigValue, label: string): Diagnostic[] {
  if (isCode(cv)) {
    return codeHasBody(cv) ? [] : [diag(`${label} ${key} must be a non-empty @ts block`, cv.range)]
  }

  if (cv.kind !== 'string' || streamTimeBoundFromLiteral(cv.value) === null) {
    return [
      diag(
        `${label} ${key} must be an ISO 8601 time such as "2026-01-31T09:00:00Z", a date such as "2026-01-31", or ${DURATION_SYNTAX_HINT} back from now, such as "90d"`,
        cv.range,
      ),
    ]
  }

  return []
}

function validateOrder(cv: ConfigValue, label: string): Diagnostic[] {
  if (cv.kind === 'string') {
    return cv.value === 'newest' || cv.value === 'oldest'
      ? []
      : [
          diag(
            `${label} order must be newest, oldest, or { field: <path>, direction: asc | desc }, got "${cv.value}"`,
            cv.range,
          ),
        ]
  }

  if (cv.kind !== 'object') {
    return [
      diag(
        `${label} order must be newest, oldest, or { field: <path>, direction: asc | desc }`,
        cv.range,
      ),
    ]
  }

  const out: Diagnostic[] = []
  const field = cv.value.field
  const direction = cv.value.direction

  for (const key of Object.keys(cv.value)) {
    if (key !== 'field' && key !== 'direction') {
      out.push(
        diag(
          `${label} order takes field and direction, not "${key}"`,
          cv.value[key]?.range ?? cv.range,
        ),
      )
    }
  }

  if (field?.kind !== 'string' || !isStreamFieldPath(field.value)) {
    out.push(
      diag(
        `${label} order.field must name a field, such as amount_cents or "guest.name"`,
        field?.range ?? cv.range,
      ),
    )
  }

  if (direction?.kind !== 'string' || (direction.value !== 'asc' && direction.value !== 'desc')) {
    out.push(diag(`${label} order.direction must be asc or desc`, direction?.range ?? cv.range))
  }

  return out
}

function validateGroupBy(cv: ConfigValue, label: string): Diagnostic[] {
  if (cv.kind !== 'string' || !isStreamFieldPath(cv.value)) {
    return [
      diag(
        `${label} group_by must be ${STREAM_GROUP_PERIODS.join(', ')}, or a field such as status or "guest.country"`,
        cv.range,
      ),
    ]
  }

  return []
}

function validateMeasure(cv: ConfigValue, label: string): Diagnostic[] {
  if (cv.kind !== 'object' || Object.keys(cv.value).length === 0) {
    return [
      diag(
        `${label} measure must name each summary column, such as { charges: count, cents: { sum: amount_cents } }`,
        cv.range,
      ),
    ]
  }

  const out: Diagnostic[] = []

  for (const [name, value] of Object.entries(cv.value)) {
    if (value.kind === 'string') {
      if (value.value !== 'count') {
        out.push(
          diag(
            `${label} measure "${name}": only count stands alone; write { ${value.value}: <field> } for the others`,
            value.range,
          ),
        )
      }

      continue
    }

    const entries = value.kind === 'object' ? Object.entries(value.value) : []
    const [op, field] = entries[0] ?? []

    if (
      entries.length !== 1 ||
      op === undefined ||
      !isOneOf(op, STREAM_MEASURE_OPS) ||
      op === 'count' ||
      field?.kind !== 'string' ||
      !isStreamFieldPath(field.value)
    ) {
      out.push(
        diag(
          `${label} measure "${name}" must be count or one of { sum | min | max | avg: <field> }`,
          value.range,
        ),
      )
    }
  }

  return out
}

/**
 * Check the query keys of one `type: stream` node. `stream` and `version`
 * resolution is the main validator's job, since it needs the workspace.
 */
export function validateStreamNodeQuery(
  configFields: Record<string, ConfigValue>,
  label: string,
): Diagnostic[] {
  const out: Diagnostic[] = []

  for (const [key, cv] of Object.entries(configFields)) {
    if (
      isOneOf(key, STREAM_NODE_KEYS) ||
      key === 'failurePolicy' ||
      key === 'streamId' ||
      key === 'querySql' ||
      key === 'query'
    ) {
      continue
    }

    out.push(
      diag(
        key === 'groupBy'
          ? `${label} writes groupBy; the key is group_by`
          : `Unknown stream node key "${key}"; expected one of ${STREAM_NODE_KEYS.join(', ')}`,
        cv.range,
      ),
    )
  }

  const { filter, since, until, order, limit, after, group_by: groupBy, measure } = configFields

  if (filter) {
    out.push(...validateStreamFilterValue(filter, label))
  }

  if (since) {
    out.push(...validateTimeBound('since', since, label))
  }

  if (until) {
    out.push(...validateTimeBound('until', until, label))
  }

  if (since?.kind === 'string' && until?.kind === 'string') {
    const from = streamTimeBoundFromLiteral(since.value)
    const to = streamTimeBoundFromLiteral(until.value)
    const now = Date.now()

    if (from && to && boundOffsetMs(from, now) <= boundOffsetMs(to, now)) {
      out.push(diag(`${label} until must be later than since`, until.range))
    }
  }

  if (order) {
    out.push(...validateOrder(order, label))
  }

  if (limit) {
    if (
      limit.kind !== 'number' ||
      !Number.isInteger(limit.value) ||
      limit.value < 1 ||
      limit.value > STREAM_READ_MAX_LIMIT
    ) {
      out.push(
        diag(
          `${label} limit must be a whole number from 1 to ${STREAM_READ_MAX_LIMIT.toLocaleString('en-US')}`,
          limit.range,
        ),
      )
    }
  }

  if (after) {
    if (isCode(after)) {
      if (!codeHasBody(after)) {
        out.push(diag(`${label} after must be a non-empty @ts block`, after.range))
      }
    } else if (after.kind !== 'string' || after.value.trim() === '') {
      out.push(
        diag(
          `${label} after must be a cursor from an earlier read's next, or an @ts block that returns one`,
          after.range,
        ),
      )
    }
  }

  if (groupBy) {
    out.push(...validateGroupBy(groupBy, label))
  }

  if (measure) {
    out.push(...validateMeasure(measure, label))
  }

  const summary = groupBy ?? measure

  if (summary) {
    if (groupBy && !measure) {
      out.push(
        diag(`${label} group_by needs measure, such as measure: { records: count }`, groupBy.range),
      )
    }

    if (after) {
      out.push(
        diag(
          `${label} after pages through records; a summary (group_by, measure) returns every row at once`,
          after.range,
        ),
      )
    }

    if (order) {
      out.push(
        diag(
          `${label} order applies to records; a summary (group_by, measure) is ordered by its group`,
          order.range,
        ),
      )
    }
  }

  return out
}

/** The definition's form of a literal `since:` or `until:`; code stays code. */
export function lowerStreamTimeBound(cv: ConfigValue): StreamTimeBound | undefined {
  if (cv.kind === 'ts_block') {
    return expandTsCaptures(cv.code, cv.captures)
  }

  return cv.kind === 'string' ? (streamTimeBoundFromLiteral(cv.value) ?? undefined) : undefined
}

/** The definition's form of `order:`. */
export function lowerStreamOrder(cv: ConfigValue): StreamOrder | undefined {
  if (cv.kind === 'string') {
    return cv.value === 'newest' || cv.value === 'oldest' ? cv.value : undefined
  }

  if (cv.kind !== 'object') {
    return undefined
  }

  const field = cv.value.field
  const direction = cv.value.direction

  if (
    field?.kind === 'string' &&
    direction?.kind === 'string' &&
    (direction.value === 'asc' || direction.value === 'desc')
  ) {
    return { field: field.value, direction: direction.value }
  }

  return undefined
}

/** The definition's form of `group_by:`: a period by its word, any other name a field. */
export function lowerStreamGroupBy(cv: ConfigValue): StreamGroupBy | undefined {
  if (cv.kind !== 'string') {
    return undefined
  }

  return isOneOf(cv.value, STREAM_GROUP_PERIODS) ? { period: cv.value } : { field: cv.value }
}

/** The definition's form of `measure:`. */
export function lowerStreamMeasure(cv: ConfigValue): Record<string, StreamMeasure> | undefined {
  if (cv.kind !== 'object') {
    return undefined
  }

  const out: Record<string, StreamMeasure> = {}

  for (const [name, value] of Object.entries(cv.value)) {
    if (value.kind === 'string' && value.value === 'count') {
      out[name] = { op: 'count' }
      continue
    }

    const [op, field] = value.kind === 'object' ? (Object.entries(value.value)[0] ?? []) : []

    if (
      field?.kind === 'string' &&
      (op === 'sum' || op === 'min' || op === 'max' || op === 'avg')
    ) {
      out[name] = { op, field: field.value }
    }
  }

  return out
}
