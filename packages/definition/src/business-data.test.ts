import { describe, expect, test } from 'bun:test'

import {
  dataConditionSchema,
  dataTriggerSourceSchema,
  databaseModelSettingsSchema,
} from './business-data'
import { parseDeploymentDefinition } from './deployment-definition'

const databaseId = '44444444-4444-4444-8444-444444444444'
const workflowId = '11111111-1111-4111-8111-111111111111'
const triggerId = '66666666-6666-4666-8666-666666666666'

const crm = {
  id: databaseId,
  name: 'crm',
  schema: 'model Job {\n  id String @id\n  status String\n}',
  schemaChecksum: 'a'.repeat(64),
}

describe('data conditions', () => {
  test('accepts values, in, notIn, empty and one level of anyOf', () => {
    const condition = {
      status: 'closed',
      designerId: '@me',
      region: { in: ['north', 'south'] },
      notes: { empty: false },
      anyOf: [{ urgent: true }, { valueCents: { notIn: [0] } }],
    }

    expect<unknown>(dataConditionSchema.parse(condition)).toEqual(condition)
  })

  test('refuses more than five field tests, nested anyOf and unknown operators', () => {
    expect(dataConditionSchema.safeParse({ a: 1, b: 1, c: 1, d: 1, e: 1, f: 1 }).success).toBe(
      false,
    )

    expect(dataConditionSchema.safeParse({ anyOf: [{ anyOf: [{ a: 1 }] }] }).success).toBe(false)
    expect(dataConditionSchema.safeParse({ a: { between: [1, 2] } }).success).toBe(false)
  })
})

describe('model settings', () => {
  test('parses every rule', () => {
    const settings = {
      model: 'Job',
      title: 'title',
      search: ['title', 'ref'],
      timeline: true,
      unique: [
        { name: 'one_job_per_ref', fields: ['ref'], where: { status: { notIn: ['lost'] } } },
      ],
      immutable: ['ref'],
      readonly: ['valueCents'],
      lock: { when: { status: 'closed' }, except: ['notes'] },
      appendOnly: false,
    }

    expect(databaseModelSettingsSchema.parse(settings)).toEqual(settings)
  })
})

describe('data trigger sources', () => {
  test('when is refused on deleted', () => {
    expect(
      dataTriggerSourceSchema.safeParse({
        database: 'crm',
        model: 'Job',
        op: 'deleted',
        when: { status: 'closed' },
      }).success,
    ).toBe(false)

    expect(
      dataTriggerSourceSchema.safeParse({ database: 'crm', model: 'Job', op: 'deleted' }).success,
    ).toBe(true)
  })
})

describe('parseDeploymentDefinition business data', () => {
  const workflow = {
    id: workflowId,
    name: 'request_review',
    label: 'Request a review',
    nodes: [],
    edges: [],
  }

  test('a data trigger must point at a database block with its name', () => {
    const trigger = {
      id: triggerId,
      name: 'job_closed',
      resourceType: 'data',
      resourceId: databaseId,
      workflowId,
      data: { database: 'crm', model: 'Job', op: 'updated', when: { status: 'closed' } },
    }

    const ok = parseDeploymentDefinition({
      databaseBlocks: [crm],
      workflows: [workflow],
      triggers: [trigger],
    })

    expect(ok.success).toBe(true)

    const wrongName = parseDeploymentDefinition({
      databaseBlocks: [crm],
      workflows: [workflow],
      triggers: [{ ...trigger, data: { ...trigger.data, database: 'ledger' } }],
    })

    expect(wrongName.success).toBe(false)

    const missingData = parseDeploymentDefinition({
      databaseBlocks: [crm],
      workflows: [workflow],
      triggers: [{ ...trigger, data: undefined }],
    })

    expect(missingData.success).toBe(false)
  })

  test('database and action grants name blocks that exist', () => {
    const base = {
      databaseBlocks: [crm],
      roles: [{ name: 'designer', match: [], assigned: true }],
    }

    const ok = parseDeploymentDefinition({
      ...base,
      policies: [
        {
          grants: [
            {
              effect: 'allow',
              role: 'designer',
              database: 'crm',
              read: '*',
              write: ['Job'],
              where: { Job: { designerId: '@me' } },
            },
            { effect: 'deny', role: 'designer', database: 'crm', models: ['Job'] },
          ],
        },
      ],
    })

    expect(ok.success).toBe(true)

    const unknown = parseDeploymentDefinition({
      ...base,
      policies: [{ grants: [{ effect: 'allow', role: 'designer', action: 'send_fax' }] }],
    })

    expect(unknown.success).toBe(false)
  })
})
