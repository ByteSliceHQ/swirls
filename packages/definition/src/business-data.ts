import { z } from 'zod'

/**
 * Shapes for an app's backend declared in `.swirls`: how the platform treats
 * the rows of a managed `database` (model settings), who may reach them
 * (database grants), which changes start work (`data` triggers), and which
 * provider actions an app may call (action grants and an app's `actions`).
 */

/** The value written as `@me` in a condition: the person asking. */
export const DATA_CONDITION_ME = '@me'

/**
 * What a value written as `@claim.<name>` in a grant's `where` starts with: that
 * claim of the customer asking, as their identity provider vouched for it.
 */
export const DATA_CONDITION_CLAIM = '@claim.'

/** Field tests one condition may AND together, at each level. */
export const DATA_CONDITION_MAX_TESTS = 5

/** Operators a field test may use besides a bare value. */
export const DATA_CONDITION_OPERATORS = ['in', 'notIn', 'empty'] as const

export type DataConditionOperator = (typeof DATA_CONDITION_OPERATORS)[number]

export const dataScalarSchema = z.union([z.string(), z.number(), z.boolean(), z.null()])

export type DataScalar = z.infer<typeof dataScalarSchema>

/** One field test: a bare value (equality), `in`, `notIn` or `empty`. */
export const dataValueTestSchema = z.union([
  dataScalarSchema,
  z.strictObject({ in: z.array(dataScalarSchema) }),
  z.strictObject({ notIn: z.array(dataScalarSchema) }),
  z.strictObject({ empty: z.boolean() }),
])

export type DataValueTest = z.infer<typeof dataValueTestSchema>

function checkTestCount(value: Record<string, unknown>, ctx: z.RefinementCtx): void {
  const tests = Object.keys(value).filter((key) => key !== 'anyOf').length

  if (tests > DATA_CONDITION_MAX_TESTS) {
    ctx.addIssue({
      code: 'custom',
      message: `A condition ANDs at most ${DATA_CONDITION_MAX_TESTS} field tests`,
    })
  }
}

/** A condition inside `anyOf`: field tests only, no further `anyOf`. */
export const dataConditionMemberSchema = z
  .record(z.string(), dataValueTestSchema)
  .superRefine((value, ctx) => {
    if ('anyOf' in value) {
      ctx.addIssue({ code: 'custom', message: '`anyOf` is one level deep' })
    }

    checkTestCount(value, ctx)
  })

export type DataConditionMember = z.infer<typeof dataConditionMemberSchema>

/**
 * `{ [field]: DataValueTest } & { anyOf?: DataConditionMember[] }`, written so
 * TypeScript accepts a value with `anyOf`: every key but `anyOf` holds a
 * `DataValueTest`.
 */
export type DataCondition = {
  anyOf?: DataConditionMember[]
  [field: string]: DataValueTest | DataConditionMember[] | undefined
}

/**
 * `where` / `when`: up to five field tests ANDed, plus one level of `anyOf`
 * whose members are field tests only.
 */
export const dataConditionSchema: z.ZodType<DataCondition> = z
  .object({ anyOf: z.array(dataConditionMemberSchema).min(1).optional() })
  .catchall(dataValueTestSchema)
  .superRefine((value, ctx) => checkTestCount(value, ctx))

/** `unique <name> { fields, where?, message? }`: a partial unique index. */
export const databaseModelUniqueRuleSchema = z.object({
  name: z.string().min(1),
  fields: z.array(z.string().min(1)).min(1),
  where: dataConditionSchema.optional(),
  message: z.string().optional(),
})

export type DatabaseModelUniqueRule = z.infer<typeof databaseModelUniqueRuleSchema>

/** `lock { when, except? }`: once the stored row meets `when`, only `except` changes. */
export const databaseModelLockSchema = z.object({
  when: dataConditionSchema,
  except: z.array(z.string().min(1)).optional(),
})

export type DatabaseModelLock = z.infer<typeof databaseModelLockSchema>

/** `model <Name> { … }` inside a `database` block: how the platform treats its rows. */
export const databaseModelSettingsSchema = z.object({
  /** A model of the block's `@prisma` schema. */
  model: z.string().min(1),
  /** Field shown as the row's name. */
  title: z.string().min(1).optional(),
  /** Fields matched by title search. */
  search: z.array(z.string().min(1)).optional(),
  /** Write a timeline line for every create, change and delete. */
  timeline: z.boolean().optional(),
  unique: z.array(databaseModelUniqueRuleSchema).optional(),
  /** Fixed at create, for every writer. */
  immutable: z.array(z.string().min(1)).optional(),
  /** Refused from people; workflows may write them. */
  readonly: z.array(z.string().min(1)).optional(),
  lock: databaseModelLockSchema.optional(),
  /** Create and delete, never update. */
  appendOnly: z.boolean().optional(),
})

export type DatabaseModelSettings = z.infer<typeof databaseModelSettingsSchema>

/** `read: *` or `read: [Models]`. */
export const databaseGrantModelsSchema = z.union([z.literal('*'), z.array(z.string().min(1))])

export type DatabaseGrantModels = z.infer<typeof databaseGrantModelsSchema>

/** Operations a `data` trigger fires on. */
export const DATA_TRIGGER_OPS = ['created', 'updated', 'deleted'] as const

export type DataTriggerOp = (typeof DATA_TRIGGER_OPS)[number]

export const dataTriggerOpSchema = z.enum(DATA_TRIGGER_OPS)

/** `data: crm.Job.updated` plus an optional `when: { … }`. */
export const dataTriggerSourceSchema = z
  .object({
    database: z.string().min(1),
    model: z.string().min(1),
    op: dataTriggerOpSchema,
    /** Fires on the transition into a match; created and updated only. */
    when: dataConditionSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.when !== undefined && value.op === 'deleted') {
      ctx.addIssue({
        code: 'custom',
        path: ['when'],
        message: 'A deleted data trigger takes no when',
      })
    }
  })

export type DataTriggerSource = z.infer<typeof dataTriggerSourceSchema>
