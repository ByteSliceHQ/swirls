/**
 * Source manifest version 2: where every named block of a definition built
 * from several mounts is declared. Version 1 (`buildDeploymentSourceManifest`)
 * stays as it is for a single directory.
 */
import { z } from 'zod'

import type { DeploymentDefinition } from '@swirls/definition/deployment-definition'
import {
  type DeploymentSourceResourceKind,
  deploymentSourceRangeSchema,
  deploymentSourceResourceKindSchema,
} from '@swirls/definition/deployment-source-schemas'
import type { SourceRange, SwirlsFile } from '@swirls/language'

import { sourceMountOf } from './ids-sites'

export type DeploymentSourceResourceKindV2 =
  | DeploymentSourceResourceKind
  | 'computer'
  | 'query'
  | 'operation'
  | 'role'
  | 'mock'
  | 'playbook'

export interface DeploymentSourceManifestV2 {
  version: 2
  mounts: { id: string; sources: string; skills: string }[]
  files: { mount: string; path: string; size: number; sha256: string }[]
  /**
   * Every named block of the definition. `id` is absent for a role, which has
   * none. Policies have no name and are not listed.
   */
  resources: {
    mount: string
    kind: DeploymentSourceResourceKindV2
    id?: string
    name: string
    path: string
    range: SourceRange
  }[]
  nodes: {
    mount: string
    workflowId: string
    workflowName: string
    nodeId: string
    nodeName: string
    path: string
    range: SourceRange
  }[]
  fingerprint: string
}

const sha256Schema = z.string().length(64)

const resourceKindV2Schema = z.enum([
  ...deploymentSourceResourceKindSchema.options,
  'computer',
  'query',
  'operation',
  'role',
  'mock',
  'playbook',
])

/** The schema of {@link DeploymentSourceManifestV2}. */
export const deploymentSourceManifestV2Schema: z.ZodType<DeploymentSourceManifestV2> = z.object({
  version: z.literal(2),
  mounts: z.array(z.object({ id: z.string().min(1), sources: sha256Schema, skills: sha256Schema })),
  files: z.array(
    z.object({
      mount: z.string().min(1),
      path: z.string().min(1),
      size: z.number().int().nonnegative(),
      sha256: sha256Schema,
    }),
  ),
  resources: z.array(
    z.object({
      mount: z.string().min(1),
      kind: resourceKindV2Schema,
      id: z.uuid().optional(),
      name: z.string(),
      path: z.string().min(1),
      range: deploymentSourceRangeSchema,
    }),
  ),
  nodes: z.array(
    z.object({
      mount: z.string().min(1),
      workflowId: z.uuid(),
      workflowName: z.string(),
      nodeId: z.uuid(),
      nodeName: z.string(),
      path: z.string().min(1),
      range: deploymentSourceRangeSchema,
    }),
  ),
  fingerprint: sha256Schema,
})

export function parseDeploymentSourceManifestV2(
  input: unknown,
): z.ZodSafeParseResult<DeploymentSourceManifestV2> {
  return deploymentSourceManifestV2Schema.safeParse(input)
}

type Located = { name: string; range: SourceRange; sourcePath?: string }

const ENTRIES = [
  ['schema', 'schemas', 'schemas'],
  ['form', 'forms', 'forms'],
  ['webhook', 'webhooks', 'webhooks'],
  ['schedule', 'schedules', 'schedules'],
  ['workflow', 'workflows', 'workflows'],
  ['stream', 'streams', 'streams'],
  ['view', 'views', 'views'],
  ['trigger', 'triggers', 'triggers'],
  ['secret', 'secretBlocks', 'secrets'],
  ['auth', 'authBlocks', 'auths'],
  ['postgres', 'postgresBlocks', 'postgres'],
  ['database', 'databaseBlocks', 'databases'],
  ['migration', 'databaseMigrations', 'migrations'],
  ['disk', 'diskBlocks', 'disk'],
  ['skill', 'skillBlocks', 'skill'],
  ['agent', 'agentBlocks', 'agent'],
  ['decision', 'decisionBlocks', 'decisions'],
  ['mcp', 'mcpBlocks', 'mcp'],
  ['network', 'networkBlocks', 'networks'],
  ['identity', 'identityBlocks', 'identities'],
  ['channel', 'channelBlocks', 'channels'],
  ['connection', 'connectionBlocks', 'connections'],
  ['connector', 'connectorBlocks', 'connector'],
  ['action', 'actionBlocks', 'actions'],
  ['goal', 'goals', 'goals'],
  ['swarm', 'swarms', 'swarms'],
  ['app', 'apps', 'apps'],
  ['computer', 'computerBlocks', 'computer'],
  ['query', 'queryBlocks', 'queries'],
  ['operation', 'operationBlocks', 'operations'],
  ['role', 'roles', 'roles'],
  ['mock', 'mockBlocks', 'mocks'],
  ['playbook', 'playbookBlocks', 'playbooks'],
] as const satisfies ReadonlyArray<
  readonly [DeploymentSourceResourceKindV2, keyof DeploymentDefinition, keyof SwirlsFile]
>

function listOf(value: unknown): object[] {
  return Array.isArray(value)
    ? value.filter((item) => typeof item === 'object' && item !== null)
    : []
}

function stringField(item: object, key: string): string | undefined {
  const value: unknown = Reflect.get(item, key)

  return typeof value === 'string' ? value : undefined
}

function located(decl: object): Located | undefined {
  const name = stringField(decl, 'name')
  const range: unknown = Reflect.get(decl, 'range')

  if (name === undefined || typeof range !== 'object' || range === null) {
    return undefined
  }

  return { name, range: range as SourceRange, sourcePath: stringField(decl, 'sourcePath') }
}

function byName(decls: unknown): Map<string, { decl: Located; mount: string }> {
  const out = new Map<string, { decl: Located; mount: string }>()

  for (const item of listOf(decls)) {
    const decl = located(item)

    if (decl !== undefined) {
      out.set(decl.name, { decl, mount: sourceMountOf(item) })
    }
  }

  return out
}

/**
 * Build manifest v2 from a definition and the merged syntax tree it was built
 * from (declarations marked with `sourcePath` and `sourceMount`).
 */
export function buildDeploymentSourceManifestV2({
  definition,
  ast,
  mounts,
  files,
  fingerprint,
}: {
  definition: Record<string, unknown>
  ast: SwirlsFile
  mounts: DeploymentSourceManifestV2['mounts']
  files: DeploymentSourceManifestV2['files']
  fingerprint: string
}): DeploymentSourceManifestV2 {
  const resources: DeploymentSourceManifestV2['resources'] = []
  const nodes: DeploymentSourceManifestV2['nodes'] = []

  for (const [kind, definitionKey, astKey] of ENTRIES) {
    const decls = byName(ast[astKey])

    for (const item of listOf(definition[definitionKey])) {
      const name = stringField(item, 'name')
      const found = name === undefined ? undefined : decls.get(name)

      if (name === undefined || found?.decl.sourcePath === undefined) {
        continue
      }

      const id = stringField(item, 'id')

      resources.push({
        mount: found.mount,
        kind,
        ...(id !== undefined ? { id } : {}),
        name,
        path: found.decl.sourcePath,
        range: found.decl.range,
      })
    }
  }

  const workflowDecls = new Map(ast.workflows.map((workflow) => [workflow.name, workflow]))

  for (const workflow of listOf(definition.workflows)) {
    const workflowName = stringField(workflow, 'name')
    const workflowId = stringField(workflow, 'id')
    const decl = workflowName === undefined ? undefined : workflowDecls.get(workflowName)

    if (workflowName === undefined || workflowId === undefined || decl === undefined) {
      continue
    }

    const nodeDecls = byName(decl.nodes)

    for (const node of listOf(Reflect.get(workflow, 'nodes'))) {
      const nodeName = stringField(node, 'name')
      const nodeId = stringField(node, 'id')
      const found = nodeName === undefined ? undefined : nodeDecls.get(nodeName)

      if (nodeName === undefined || nodeId === undefined || found?.decl.sourcePath === undefined) {
        continue
      }

      nodes.push({
        mount: sourceMountOf(decl),
        workflowId,
        workflowName,
        nodeId,
        nodeName,
        path: found.decl.sourcePath,
        range: found.decl.range,
      })
    }
  }

  return {
    version: 2,
    mounts,
    files,
    resources: resources.sort((a, b) => `${a.kind}:${a.name}`.localeCompare(`${b.kind}:${b.name}`)),
    nodes: nodes.sort((a, b) =>
      `${a.workflowName}:${a.nodeName}`.localeCompare(`${b.workflowName}:${b.nodeName}`),
    ),
    fingerprint,
  }
}
