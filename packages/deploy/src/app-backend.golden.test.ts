/**
 * Lowers the Marlow Kitchens workspace in `__fixtures__/marlow-kitchens`, an
 * app's backend declared in .swirls (a database with model settings, assigned
 * roles, database and action grants, data triggers and an app that lists
 * actions), and compares the definition with the one recorded in
 * `__golden__/workspaces/marlow-kitchens.json`. Ids are random, so they are
 * replaced by `id-<n>` in order of first appearance.
 *
 * To record a change on purpose, run
 * `RECORD_GOLDEN=1 bun test src/app-backend.golden.test.ts` from this package.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

import { join } from 'pathe'

import {
  type DeploymentDefinition,
  parseDeploymentDefinition,
} from '@swirls/definition/deployment-definition'
import { swirlsHost } from '@swirls/language'

import { computeDeploymentDefinitionFingerprint } from './deployment-fingerprint'
import { lowerSwirlsSources } from './lower'

const FIXTURE = join(import.meta.dir, '__fixtures__/marlow-kitchens')
const GOLDEN = join(import.meta.dir, '__golden__/workspaces/marlow-kitchens.json')

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g

function withStableIds(value: unknown): unknown {
  const seen = new Map<string, string>()

  const json = JSON.stringify(value).replace(UUID, (id) => {
    const known = seen.get(id)

    if (known) {
      return known
    }

    const stable = `id-${seen.size + 1}`
    seen.set(id, stable)

    return stable
  })

  return JSON.parse(json)
}

function workspace(): Record<string, string> {
  const files: Record<string, string> = {}

  for (const name of readdirSync(FIXTURE).sort()) {
    if (name.endsWith('.swirls')) {
      files[name] = readFileSync(join(FIXTURE, name), 'utf8')
    }
  }

  return files
}

function lowerFixture() {
  const result = lowerSwirlsSources(workspace(), { host: swirlsHost })

  return {
    result,
    golden: {
      definition: withStableIds(result.definition),
      definitionFingerprint: result.definition
        ? computeDeploymentDefinitionFingerprint(result.definition as DeploymentDefinition)
        : null,
    },
  }
}

describe('Marlow Kitchens workspace', () => {
  const { result, golden } = lowerFixture()

  test('lowers with no diagnostics', () => {
    expect(result.diagnostics).toEqual([])
    expect(result.ok).toBe(true)
    expect(parseDeploymentDefinition(result.definition).success).toBe(true)
  })

  test('matches the recorded definition', () => {
    if (process.env.RECORD_GOLDEN === '1') {
      writeFileSync(GOLDEN, `${JSON.stringify(golden, null, 2)}\n`)
    }

    expect(golden).toEqual(JSON.parse(readFileSync(GOLDEN, 'utf8')))
  })

  test('a data trigger points at its database block', () => {
    const definition = result.definition as DeploymentDefinition
    const crm = definition.databaseBlocks?.find((d) => d.name === 'crm')
    const triggers = (definition.triggers ?? []).filter((t) => t.resourceType === 'data')
    expect(triggers.map((t) => t.name)).toEqual(['new_lead', 'job_closed'])

    for (const trigger of triggers) {
      expect(trigger.resourceId).toBe(crm?.id ?? '')
    }
  })

  test('model settings change the definition fingerprint', () => {
    const definition = result.definition as DeploymentDefinition

    const without = {
      ...definition,
      databaseBlocks: definition.databaseBlocks?.map(({ models: _models, ...db }) => db),
    }

    expect(computeDeploymentDefinitionFingerprint(without)).not.toBe(
      computeDeploymentDefinitionFingerprint(definition),
    )
  })
})
