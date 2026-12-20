/**
 * Lowering for an app's backend: `model` settings inside a `database`,
 * database, action, query and stream grants in `policy`, and the source of a
 * `data` trigger.
 */

import type {
  DatabaseGrantModels,
  DatabaseModelSettings,
  DataCondition,
  DataConditionMember,
  DataScalar,
  DataTriggerSource,
  DataValueTest,
} from '@swirls/definition/business-data'
import type {
  ConditionDecl,
  DatabaseDecl,
  DatabaseGrantModelsDecl,
  PolicyGrant,
  TriggerDecl,
} from '@swirls/language'

function scalar(value: { value: DataScalar }): DataScalar {
  return value.value
}

function lowerTests(condition: ConditionDecl, owner: string): Record<string, DataValueTest> {
  const out: Record<string, DataValueTest> = {}

  for (const field of condition.fields) {
    const test = field.test

    switch (test.op) {
      case 'eq':
        out[field.field] = test.value.value
        break
      case 'in':
        out[field.field] = { in: test.values.map(scalar) }
        break
      case 'notIn':
        out[field.field] = { notIn: test.values.map(scalar) }
        break
      case 'empty':
        out[field.field] = { empty: test.empty }
        break
      default:
        throw new Error(`${owner}: unknown condition operator "${test.operator}"`)
    }
  }

  return out
}

/**
 * A condition as the definition holds it: `{ status: 'closed' }`,
 * `{ status: { notIn: ['lost'] } }`, `{ designerId: '@me' }`.
 */
export function lowerCondition(condition: ConditionDecl, owner: string): DataCondition {
  const tests = lowerTests(condition, owner)

  if (condition.anyOf === undefined) {
    return tests
  }

  const anyOf: DataConditionMember[] = condition.anyOf.map((member) => lowerTests(member, owner))
  return { ...tests, anyOf }
}

/** `databaseBlocks[].models`, or undefined when the block has no `model` settings. */
export function lowerDatabaseModels(db: DatabaseDecl): DatabaseModelSettings[] | undefined {
  if (!db.models || db.models.length === 0) {
    return undefined
  }

  return db.models.map((m) => {
    const owner = `Database "${db.name}" model ${m.model}`

    return {
      model: m.model,
      ...(m.title !== undefined ? { title: m.title } : {}),
      ...(m.search !== undefined ? { search: [...m.search.names] } : {}),
      ...(m.timeline !== undefined ? { timeline: m.timeline } : {}),
      ...(m.unique.length > 0
        ? {
            unique: m.unique.map((rule) => ({
              name: rule.name,
              fields: [...(rule.fields?.names ?? [])],
              ...(rule.where !== undefined
                ? { where: lowerCondition(rule.where, `${owner} unique ${rule.name}`) }
                : {}),
              ...(rule.message !== undefined ? { message: rule.message } : {}),
            })),
          }
        : {}),
      ...(m.immutable !== undefined ? { immutable: [...m.immutable.names] } : {}),
      ...(m.readonly !== undefined ? { readonly: [...m.readonly.names] } : {}),
      ...(m.lock !== undefined
        ? {
            lock: {
              when: m.lock.when ? lowerCondition(m.lock.when, `${owner} lock`) : {},
              ...(m.lock.except !== undefined ? { except: [...m.lock.except.names] } : {}),
            },
          }
        : {}),
      ...(m.appendOnly !== undefined ? { appendOnly: m.appendOnly } : {}),
    }
  })
}

function lowerGrantModels(models: DatabaseGrantModelsDecl): DatabaseGrantModels {
  return models.all ? '*' : [...models.names]
}

/**
 * The target fields of a `-> database`, `-> action`, `-> query` or `-> stream`
 * grant, or undefined for other targets.
 */
export function lowerBackendGrantTarget(grant: PolicyGrant): Record<string, unknown> | undefined {
  if (grant.action !== undefined) {
    return { action: grant.action }
  }

  if (grant.query !== undefined) {
    return { query: grant.query }
  }

  if (grant.stream !== undefined) {
    return { stream: grant.stream }
  }

  if (grant.database === undefined) {
    return undefined
  }

  const where =
    grant.where !== undefined && grant.where.length > 0
      ? Object.fromEntries(
          grant.where.map((w) => [
            w.model,
            lowerCondition(w.condition, `Grant ${grant.role} -> database ${grant.database}`),
          ]),
        )
      : undefined

  return {
    database: grant.database,
    ...(grant.read !== undefined ? { read: lowerGrantModels(grant.read) } : {}),
    ...(grant.write !== undefined ? { write: lowerGrantModels(grant.write) } : {}),
    ...(where !== undefined ? { where } : {}),
    ...(grant.models !== undefined ? { models: [...grant.models] } : {}),
  }
}

/** A `data` trigger's source: `{ database, model, op, when? }`. */
export function lowerDataTriggerSource(t: TriggerDecl): DataTriggerSource {
  if (t.dataModel === undefined || t.dataOp === undefined) {
    throw new Error(`Trigger "${t.name}": data source must be <database>.<Model>.<change>`)
  }

  return {
    database: t.resourceName,
    model: t.dataModel,
    op: t.dataOp,
    ...(t.when !== undefined ? { when: lowerCondition(t.when, `Trigger "${t.name}"`) } : {}),
  }
}
