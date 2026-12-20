import { describe, expect, test } from 'bun:test'

import { readPrismaSchema } from './prisma-schema'

const SCHEMA = `
/// A client of the business
/// (one per household)
model Client {
  id        String   @id @default(uuid(7))
  /// Name
  name      String
  // not documentation
  email     String?  @unique
  tags      String[]
  status    Status   @default(active)
  jobs      Job[]
  updatedAt DateTime @updatedAt
  @@map("clients")
}

model Job {
  id       String @id @default(uuid(7))
  client   Client @relation(fields: [clientId], references: [id])
  clientId String
}

model Membership {
  clientId String
  teamId   String
  @@id([clientId, teamId])
}

/// Where a client stands
enum Status {
  /// Still talking
  active
  closed
}

enum Size { small medium large }
`

describe('readPrismaSchema', () => {
  const schema = readPrismaSchema(SCHEMA)

  test('reads models, fields and enums', () => {
    expect(schema.models.map((m) => m.name)).toEqual(['Client', 'Job', 'Membership'])
    expect(schema.enums.map((e) => e.name)).toEqual(['Status', 'Size'])

    expect(schema.enumByName.get('Size')?.values.map((v) => v.name)).toEqual([
      'small',
      'medium',
      'large',
    ])
  })

  test('keeps /// documentation and drops // comments', () => {
    const client = schema.modelByName.get('Client')!
    expect(client.documentation).toBe('A client of the business\n(one per household)')
    expect(client.fieldByName.get('name')?.documentation).toBe('Name')
    expect(client.fieldByName.get('email')?.documentation).toBeUndefined()
    expect(schema.enumByName.get('Status')?.documentation).toBe('Where a client stands')
    expect(schema.enumByName.get('Status')?.values[0]?.documentation).toBe('Still talking')
  })

  test('classifies fields', () => {
    const client = schema.modelByName.get('Client')!
    expect(client.dbName).toBe('clients')
    expect(client.idFields).toEqual(['id'])

    expect(client.fieldByName.get('email')).toMatchObject({
      kind: 'scalar',
      isOptional: true,
      isUnique: true,
    })

    expect(client.fieldByName.get('tags')).toMatchObject({ kind: 'scalar', isList: true })
    expect(client.fieldByName.get('status')).toMatchObject({ kind: 'enum', hasDefault: true })
    expect(client.fieldByName.get('jobs')).toMatchObject({ kind: 'object', isList: true })
    expect(client.fieldByName.get('updatedAt')?.isUpdatedAt).toBe(true)

    const job = schema.modelByName.get('Job')!

    expect(job.fieldByName.get('client')).toMatchObject({
      kind: 'object',
      relationFields: ['clientId'],
    })
  })

  test('reads a composite id', () => {
    expect(schema.modelByName.get('Membership')?.idFields).toEqual(['clientId', 'teamId'])
  })

  test('records where each declaration starts', () => {
    const client = schema.modelByName.get('Client')!
    expect(SCHEMA.slice(client.position.offset).startsWith('model Client')).toBe(true)
    const name = client.fieldByName.get('name')!
    expect(SCHEMA.slice(name.position.offset).startsWith('name')).toBe(true)
  })
})
