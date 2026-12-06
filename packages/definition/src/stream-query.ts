/**
 * The query model of a stream read: the filter a `type: stream` node or a
 * stream trigger applies to records, and the shapes of the node's ordering,
 * time bounds and summaries as they appear in a deployment definition.
 *
 * A filter is the same object whether an author writes it as a literal or an
 * `@ts` block returns it at run time, so a runtime checks a returned filter
 * with `streamFilterSchema` before it reads anything.
 */

import { z } from 'zod'

/** A value a filter compares a field with. */
export type StreamFilterScalar = string | number | boolean | null

export const streamFilterScalarSchema: z.ZodType<StreamFilterScalar> = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
])

/** Operators on one field. Several on one field must all hold. */
export const STREAM_FILTER_OPERATORS = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'contains',
  'exists',
] as const

export type StreamFilterOperator = (typeof STREAM_FILTER_OPERATORS)[number]

/** Words that combine filters instead of naming a field. */
export const STREAM_FILTER_COMBINATORS = ['and', 'or', 'not'] as const

export type StreamFilterCombinator = (typeof STREAM_FILTER_COMBINATORS)[number]

/** The conditions on one field, by operator. */
export interface StreamFieldCondition {
  eq?: StreamFilterScalar
  ne?: StreamFilterScalar
  gt?: StreamFilterScalar
  gte?: StreamFilterScalar
  lt?: StreamFilterScalar
  lte?: StreamFilterScalar
  /** The field equals one of these. */
  in?: StreamFilterScalar[]
  /** A text field holds this text, or a list field holds this value. */
  contains?: StreamFilterScalar
  /** The field is present (`true`) or absent (`false`). */
  exists?: boolean
}

export const streamFieldConditionSchema: z.ZodType<StreamFieldCondition> = z
  .strictObject({
    eq: streamFilterScalarSchema.optional(),
    ne: streamFilterScalarSchema.optional(),
    gt: streamFilterScalarSchema.optional(),
    gte: streamFilterScalarSchema.optional(),
    lt: streamFilterScalarSchema.optional(),
    lte: streamFilterScalarSchema.optional(),
    in: z.array(streamFilterScalarSchema).optional(),
    contains: streamFilterScalarSchema.optional(),
    exists: z.boolean().optional(),
  })
  .refine((condition) => Object.keys(condition).length > 0, {
    message: 'A field condition needs at least one operator',
  })

/**
 * A filter on records. Each key other than `and`, `or` and `not` is a field,
 * by dotted path into the record (`guest.email`), with its conditions. Keys
 * at one level must all hold. `and` and `or` take a list of filters, and
 * `not` one filter.
 */
export interface StreamFilter {
  and?: StreamFilter[]
  or?: StreamFilter[]
  not?: StreamFilter
  [path: string]: StreamFieldCondition | StreamFilter | StreamFilter[] | undefined
}

/** A field path: names joined by dots, each a letter or underscore then letters, digits or underscores. */
export const STREAM_FIELD_PATH_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/

export function isStreamFieldPath(path: string): boolean {
  return STREAM_FIELD_PATH_PATTERN.test(path)
}

/** One thing wrong with a filter, at a path of keys into it. */
export interface StreamFilterProblem {
  path: string[]
  message: string
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Everything wrong with a value read as a filter, or an empty list when it is
 * one. The language checks a literal filter by the same rules, with source
 * positions; this is for a filter only known at run time.
 */
export function streamFilterProblems(value: unknown, path: string[] = []): StreamFilterProblem[] {
  if (!isPlainObject(value)) {
    return [{ path, message: 'A filter must be an object' }]
  }

  const problems: StreamFilterProblem[] = []

  for (const [key, entry] of Object.entries(value)) {
    const at = [...path, key]

    if (key === 'and' || key === 'or') {
      if (!Array.isArray(entry) || entry.length === 0) {
        problems.push({ path: at, message: `"${key}" takes a non-empty list of filters` })
        continue
      }

      for (const [index, item] of entry.entries()) {
        problems.push(...streamFilterProblems(item, [...at, String(index)]))
      }

      continue
    }

    if (key === 'not') {
      problems.push(...streamFilterProblems(entry, at))
      continue
    }

    if (!isStreamFieldPath(key)) {
      problems.push({
        path: at,
        message: `"${key}" is not a field path; write names joined by dots, such as guest.email`,
      })

      continue
    }

    if (!streamFieldConditionSchema.safeParse(entry).success) {
      problems.push({
        path: at,
        message: `The condition on "${key}" must be an object of operators (${STREAM_FILTER_OPERATORS.join(', ')}) with scalar values, a list for "in" and a boolean for "exists"`,
      })
    }
  }

  return problems
}

export function isStreamFilter(value: unknown): value is StreamFilter {
  return streamFilterProblems(value).length === 0
}

export const streamFilterSchema: z.ZodType<StreamFilter> = z
  .custom<StreamFilter>()
  .superRefine((value, ctx) => {
    for (const problem of streamFilterProblems(value)) {
      ctx.addIssue({ code: 'custom', path: problem.path, message: problem.message })
    }
  })

/** How records are ordered: newest first (the default), oldest first, or by a field. */
export type StreamOrder = 'newest' | 'oldest' | { field: string; direction: StreamOrderDirection }

export const streamOrderDirectionSchema = z.enum(['asc', 'desc'])

export type StreamOrderDirection = z.infer<typeof streamOrderDirectionSchema>

export const streamOrderSchema: z.ZodType<StreamOrder> = z.union([
  z.literal('newest'),
  z.literal('oldest'),
  z.object({
    field: z.string().regex(STREAM_FIELD_PATH_PATTERN),
    direction: streamOrderDirectionSchema,
  }),
])

/**
 * A time bound on a read. `at` is an ISO 8601 time; `agoSeconds` is a span
 * back from the moment the read runs. A bound written as `@ts` lowers to its
 * code as a string, recorded as `ts` in the node's `configValueKinds`, and
 * returns one of these two forms, or an ISO time string, at run time.
 */
export type StreamTimeBound = { at: string } | { agoSeconds: number } | string

export const streamTimeBoundSchema: z.ZodType<StreamTimeBound> = z.union([
  z.strictObject({ at: z.iso.datetime({ offset: true }) }),
  z.strictObject({ agoSeconds: z.number().int().positive() }),
  z.string(),
])

/** Calendar periods a summary can group by. */
export const STREAM_GROUP_PERIODS = ['hour', 'day', 'week', 'month'] as const

export type StreamGroupPeriod = (typeof STREAM_GROUP_PERIODS)[number]

/** What a summary groups by: a calendar period of the record's time, or a field. */
export type StreamGroupBy = { period: StreamGroupPeriod } | { field: string }

export const streamGroupBySchema: z.ZodType<StreamGroupBy> = z.union([
  z.strictObject({ period: z.enum(STREAM_GROUP_PERIODS) }),
  z.strictObject({ field: z.string().regex(STREAM_FIELD_PATH_PATTERN) }),
])

/** Measures a summary computes. `count` takes no field. */
export const STREAM_MEASURE_OPS = ['count', 'sum', 'min', 'max', 'avg'] as const

export type StreamMeasureOp = (typeof STREAM_MEASURE_OPS)[number]

export type StreamMeasure =
  | { op: 'count' }
  | { op: Exclude<StreamMeasureOp, 'count'>; field: string }

export const streamMeasureSchema: z.ZodType<StreamMeasure> = z.union([
  z.strictObject({ op: z.literal('count') }),
  z.strictObject({
    op: z.enum(['sum', 'min', 'max', 'avg']),
    field: z.string().regex(STREAM_FIELD_PATH_PATTERN),
  }),
])

/** Records a read returns when it gives no `limit`. */
export const STREAM_READ_DEFAULT_LIMIT = 1_000

/** The most records one read may return. */
export const STREAM_READ_MAX_LIMIT = 10_000

/** Retention of a stream's records when its block gives none: 90 days. */
export const STREAM_DEFAULT_RETENTION_SECONDS = 90 * 24 * 60 * 60

/** The longest retention a stream may declare: 400 days. */
export const STREAM_MAX_RETENTION_SECONDS = 400 * 24 * 60 * 60
