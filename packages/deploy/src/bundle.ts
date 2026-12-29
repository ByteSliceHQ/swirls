import { z } from 'zod'

import type { DataTriggerSource } from '@swirls/definition/business-data'
import { type DecisionDefinition, decisionOutputSchema } from '@swirls/definition/decision'
import { parseDeploymentDefinition } from '@swirls/definition/deployment-definition'
import {
  agentNodeConfigSchema,
  integrationNodeConfigSchema,
  reviewConfigSchema,
} from '@swirls/definition/schemas'
import { type StreamFilter, streamFilterSchema } from '@swirls/definition/stream-query'
import type {
  ActionDecl,
  ConfigValue,
  JsonSchemaLiteral,
  LanguageHost,
  Diagnostic,
  SecretsDecl,
  SourceRange,
  SwirlsFile,
  WorkflowDecl,
} from '@swirls/language'
import {
  agentContextToDeploymentPayload,
  agentSandboxToDeploymentPayload,
  agentSuggestionsToDeploymentPayload,
  agentWalletToDeploymentPayload,
  channelResponsePolicyToDeploymentPayload,
  expandTsCaptures,
  extractSqlParams,
  inlineNamedSchemaRefs,
  isV2WebApp,
  REVIEW_CODE_FIELDS,
  parseDurationSeconds,
  resolveActionInputSchema,
  resolveActionOutputSchema,
  resolveAgentProvider,
  resolveDecisionDefinition,
  resolveNamedSchemasFromDecls,
  validateViewExecutionCycles,
} from '@swirls/language'
import {
  buildWorkspaceResourceIndex,
  collectSwirlsFiles as collectSwirlsFilesWorkspace,
  parseSwirlsFile,
  type SwirlsWorkspaceFileSystem,
  type WorkspaceResourceIndex,
} from '@swirls/language/workspace'

import {
  lowerBackendGrantTarget,
  lowerDatabaseModels,
  lowerDataTriggerSource,
} from './business-data'
import { compileComputerRecipe } from './computer/recipe'
import { lowerComputerRuntime } from './computer/runtime'
import { type DeployBundleFs, deployBundleToWorkspaceFileSystem } from './fs'
import { compileGoalBlock } from './goal'
import {
  connectionSite,
  createSiteIds,
  edgeSite,
  namedSite,
  nodeSite,
  type SiteIds,
  sourceMountOf,
  swarmMemberSite,
} from './ids-sites'
import {
  buildActionSchemaLiterals,
  buildActionsByName,
  inlineIntegrationActionConfig,
} from './inline-integration-action'
import {
  buildConfigValueKindsFromNodeDecl,
  buildWorkflowNodeConfigFromNodeDecl,
  flattenInlineSubgraphsInGraph,
  unwrapConfigValue,
} from './node-config'
import { normalizeHeaderName } from './normalize-header-name'
import { compileOperationBlock } from './operation'
import { sha256Hex } from './sha256'
import { stripEditorMetadata } from './strip-metadata'
import { compileSwarmBlock } from './swarm'

function configValueToDeploymentString(cv: ConfigValue): string | undefined {
  switch (cv.kind) {
    case 'string':
    case 'number':
    case 'null':
    case 'boolean':
      return String(cv.value)
    default:
      return undefined
  }
}

/** Inline @ts block body for deployment stream fields (file refs must be inlined separately). */
function streamTsBlockCode(cv: ConfigValue | undefined): string | undefined {
  if (!cv || cv.kind !== 'ts_block') {
    return undefined
  }

  const c = expandTsCaptures(cv.code, cv.captures).trim()
  return c || undefined
}

/**
 * A stream trigger's filter in the definition: the code of an `@ts` block, or
 * the literal filter object, checked against the definition's filter model.
 */
function lowerTriggerFilter(triggerName: string, cv: ConfigValue): string | StreamFilter {
  if (cv.kind === 'ts_block') {
    return expandTsCaptures(cv.code, cv.captures)
  }

  const parsed = streamFilterSchema.safeParse(unwrapConfigValue(cv))

  if (!parsed.success) {
    throw new Error(
      `Trigger "${triggerName}": filter is not a valid filter: ${parsed.error.issues[0]?.message ?? 'unknown problem'}`,
    )
  }

  return parsed.data
}

function sqlBlockCode(cv: ConfigValue | undefined): string | undefined {
  if (!cv || cv.kind !== 'sql_block') {
    return undefined
  }

  const c = cv.code?.trim()
  return c || undefined
}

function streamPrepareCode(cv: ConfigValue | undefined): string {
  return streamTsBlockCode(cv) ?? ''
}

/**
 * Extract the typed `@ts` body of a `migration` block's `operation`.
 *
 * `ts_file_ref` operations are inlined into `ts_block` at parse time by
 * `inlineTsFileRefs` (the same path streams/workflows use), so reaching a
 * `ts_file_ref` here means the AST was bundled without that inlining pass —
 * we throw a clear error rather than silently dropping the body.
 */
function migrationOperationCode(cv: ConfigValue | undefined, migrationName: string): string {
  if (cv?.kind === 'ts_block') {
    const code = expandTsCaptures(cv.code, cv.captures).trim()

    if (code) {
      return code
    }

    throw new Error(`Migration "${migrationName}" has an empty operation: @ts { … } block`)
  }

  if (cv?.kind === 'ts_file_ref') {
    throw new Error(
      `Migration "${migrationName}" operation references an un-inlined @ts file "${cv.path}"; inline ts file refs before bundling`,
    )
  }

  throw new Error(`Migration "${migrationName}" must define operation: @ts { … }`)
}

function brandTokenMapToPayload(
  map: Record<string, { value: string } | undefined>,
): Record<string, string> {
  const payload: Record<string, string> = {}

  for (const [key, entry] of Object.entries(map)) {
    if (entry === undefined) {
      continue
    }

    payload[key] = entry.value
  }

  return payload
}

function omitCredentialFieldsFromConfigFields(
  fields: Record<string, ConfigValue>,
): Record<string, ConfigValue> {
  const { auth: _auth, connection: _connection, ...rest } = fields
  return rest
}

function httpAuthRefFromConfigFields(
  nodeType: string,
  fields: Record<string, ConfigValue>,
): string | undefined {
  if (nodeType !== 'http') {
    return undefined
  }

  const auth = fields.auth

  if (!auth || auth.kind !== 'string') {
    return undefined
  }

  return auth.value
}

function nodeConnectionRefFromConfigFields(
  nodeType: string,
  fields: Record<string, ConfigValue>,
): string | undefined {
  if (nodeType !== 'http' && nodeType !== 'integration') {
    return undefined
  }

  const connection = fields.connection

  if (!connection || connection.kind !== 'string') {
    return undefined
  }

  return connection.value
}

function nodeActionRefFromConfigFields(
  nodeType: string,
  fields: Record<string, ConfigValue>,
): string | undefined {
  if (nodeType !== 'integration') {
    return undefined
  }

  const action = fields.action

  if (!action || action.kind !== 'string') {
    return undefined
  }

  return action.value
}

function markSource<T extends object>(decl: T, mount: string, filePath: string): T {
  Object.assign(decl, { sourcePath: filePath, sourceMount: mount })
  return decl
}

function markWorkflowSource(
  workflow: SwirlsFile['workflows'][number],
  mount: string,
  filePath: string,
) {
  markSource(workflow, mount, filePath)

  for (const node of workflow.nodes) {
    markSource(node, mount, filePath)

    for (const subNode of node.subgraph?.nodes ?? []) {
      markSource(subNode, mount, filePath)
    }
  }

  return workflow
}

function formatDeploymentDiagnostic(diagnostic: Diagnostic): string {
  const line = diagnostic.range.start.line
  const column = diagnostic.range.start.column
  return `${diagnostic.message} (line ${line}, column ${column})`
}

function assertNoMergedViewExecutionCycles(ast: SwirlsFile): void {
  const diagnostics = validateViewExecutionCycles(ast).filter((d) => d.severity !== 'warning')

  if (diagnostics.length === 0) {
    return
  }

  throw new Error(
    `Deployment contains view execution cycle(s):\n${diagnostics
      .map(formatDeploymentDiagnostic)
      .join('\n')}`,
  )
}

function secretVarsForRef(
  secrets: SecretsDecl[] | undefined,
  secretsRef?: string,
): string[] | undefined {
  const ref = secretsRef?.trim()

  if (!ref) {
    return undefined
  }

  const blk = secrets?.find((s) => s.name === ref)
  return blk?.vars
}

function mergedSecretsForAgentNode(opts: {
  nodeSecrets?: Record<string, string[]>
  agentSecretsRef?: string
  vars?: string[]
}): Record<string, string[]> | undefined {
  const ref = opts.agentSecretsRef?.trim()
  const vars = opts.vars

  const inferred =
    ref && vars && vars.length > 0 ? { [ref]: vars } : ({} as Record<string, string[]>)

  const nodeMap = opts.nodeSecrets ?? {}
  const merged = { ...inferred, ...nodeMap }
  return Object.keys(merged).length > 0 ? merged : undefined
}

export interface MergeProjectOptions {
  /**
   * The runtime's provider catalog, `@openui` checker and harness catalog.
   * Without it those runtime-specific checks are skipped.
   */
  host?: LanguageHost
}

export interface BuildDefinitionOptions {
  /** Makes the id of every resource and node. Defaults to a UUIDv7. */
  newId?: () => string
}

/** Where one declaration is: its mount, its mount-relative file and its range. */
export interface DeclSite {
  mount: string
  path: string
  range?: SourceRange
}

/** One directory of `.swirls` files to merge, read through `fileSystem` (which may confine it). */
export interface MergeMount {
  id: string
  /** The directory the mount's files sit under, as `fileSystem` names it. */
  dir: string
  fileSystem: SwirlsWorkspaceFileSystem
}

export interface MergeMountsResult {
  merged: SwirlsFile
  /** Every name of one kind declared more than once, with every site, in the order read. */
  duplicates: Array<{ kind: string; name: string; sites: DeclSite[] }>
  /** Every file that declares `version:`, in the order read. */
  versions: Array<{ mount: string; path: string; version: number }>
  /** Files that could not be read, parsed or have their `@ts` files inlined. */
  fileErrors: Array<{ mount: string; path: string; error: Error }>
  /** The first problem met in the order files were read: what `mergeProjectSwirlsFiles` throws. */
  firstProblem: Error | undefined
}

function emptySwirlsFile(): SwirlsFile {
  return {
    schemas: [],
    forms: [],
    webhooks: [],
    schedules: [],
    workflows: [],
    streams: [],
    views: [],
    triggers: [],
    secrets: [],
    auths: [],
    postgres: [],
    databases: [],
    migrations: [],
    disk: [],
    computer: [],
    operations: [],
    skill: [],
    agent: [],
    decisions: [],
    mcp: [],
    networks: [],
    identities: [],
    channels: [],
    queries: [],
    connections: [],
    connector: [],
    actions: [],
    roles: [],
    policies: [],
    goals: [],
    swarms: [],
    apps: [],
    mocks: [],
    playbooks: [],
  }
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

/**
 * Parse every `.swirls` file of every mount and merge them into one syntax tree.
 *
 * Nothing is thrown for a problem in the sources: a duplicate name is collected
 * with every site it is declared at, and a file that fails is collected with
 * its error. Each declaration is marked with `sourcePath` and `sourceMount`.
 */
export function mergeMounts(
  mounts: readonly MergeMount[],
  options: { host?: LanguageHost; workspace?: WorkspaceResourceIndex },
): MergeMountsResult {
  const merged = emptySwirlsFile()
  const sites = new Map<string, { kind: string; name: string; sites: DeclSite[] }>()
  const versions: MergeMountsResult['versions'] = []
  const fileErrors: MergeMountsResult['fileErrors'] = []
  let firstProblem: Error | undefined

  for (const mount of mounts) {
    for (const filePath of collectSwirlsFilesWorkspace({
      cwd: mount.dir,
      fileSystem: mount.fileSystem,
    })) {
      let ast: SwirlsFile | null

      try {
        ast = parseSwirlsFile({
          cwd: mount.dir,
          relativePath: filePath,
          fileSystem: mount.fileSystem,
          workspace: options.workspace,
          host: options.host,
        })
      } catch (error) {
        fileErrors.push({ mount: mount.id, path: filePath, error: asError(error) })
        firstProblem ??= asError(error)
        continue
      }

      if (!ast) {
        // parseSwirlsFile returns null only when the file cannot be read. The
        // path came from scanning this same filesystem, so skipping here would
        // silently deploy a bundle missing every schedule, trigger, stream, and
        // workflow the file defines — with outcome "success".
        const error = new Error(
          `Failed to read "${filePath}" while bundling the deployment. The file was found while scanning the workspace but could not be read, so the deploy was aborted instead of silently dropping the resources it defines.`,
        )

        fileErrors.push({ mount: mount.id, path: filePath, error })
        firstProblem ??= error
        continue
      }

      const record = (kind: string, decl: { name: string; range?: SourceRange }) => {
        const key = `${kind}:${decl.name}`
        const site: DeclSite = { mount: mount.id, path: filePath, range: decl.range }
        const known = sites.get(key)

        if (known === undefined) {
          sites.set(key, { kind, name: decl.name, sites: [site] })

          return
        }

        const first = known.sites[0]

        known.sites.push(site)

        firstProblem ??= new Error(
          `Duplicate ${kind} name "${decl.name}" in "${filePath}" and "${first?.path ?? ''}". Each resource name must be unique across all .swirls files in this project.`,
        )
      }

      const take = <T extends { name: string; range?: SourceRange }>(
        kind: string,
        decls: readonly T[] | undefined,
        into: T[] | undefined,
      ) => {
        for (const decl of decls ?? []) {
          record(kind, decl)
          into?.push(markSource(decl, mount.id, filePath))
        }
      }

      take('decision', ast.decisions, merged.decisions)
      take('form', ast.forms, merged.forms)
      take('webhook', ast.webhooks, merged.webhooks)
      take('schedule', ast.schedules, merged.schedules)

      for (const g of ast.workflows) {
        record('workflow', g)
        merged.workflows.push(markWorkflowSource(g, mount.id, filePath))
      }

      take('stream', ast.streams, merged.streams)
      take('view', ast.views, merged.views)
      take('trigger', ast.triggers, merged.triggers)
      take('secret', ast.secrets, merged.secrets)
      take('auth', ast.auths, merged.auths)
      take('postgres', ast.postgres, merged.postgres)
      take('database', ast.databases, merged.databases)
      take('migration', ast.migrations, merged.migrations)
      take('disk', ast.disk, merged.disk)
      take('computer', ast.computer, merged.computer)
      take('operation', ast.operations, merged.operations)
      take('skill', ast.skill, merged.skill)
      take('agent', ast.agent, merged.agent)
      take('mcp', ast.mcp, merged.mcp)
      take('network', ast.networks, merged.networks)
      take('identity', ast.identities, merged.identities)
      take('channel', ast.channels, merged.channels)
      take('query', ast.queries, merged.queries)
      take('connection', ast.connections, merged.connections)
      take('connector', ast.connector, merged.connector)
      take('action', ast.actions, merged.actions)
      take('schema', ast.schemas, merged.schemas)
      take('role', ast.roles, merged.roles)

      for (const p of ast.policies ?? []) {
        merged.policies.push(markSource(p, mount.id, filePath))
      }

      take('goal', ast.goals, merged.goals!)
      take('swarm', ast.swarms, merged.swarms!)
      take('app', ast.apps, merged.apps)
      take('mock', ast.mocks, merged.mocks)
      take('playbook', ast.playbooks, merged.playbooks)

      if (ast.version !== undefined) {
        versions.push({ mount: mount.id, path: filePath, version: ast.version })

        if (merged.version === undefined) {
          merged.version = ast.version
        }
      }
    }
  }

  return {
    merged,
    duplicates: [...sites.values()].filter((entry) => entry.sites.length > 1),
    versions,
    fileErrors,
    firstProblem,
  }
}

/**
 * Parse every `.swirls` file under `cwd` and merge into a single bundle.
 * Throws on the first problem: a file that cannot be parsed, or a resource name
 * of one kind declared in two places (the message names both files).
 */
export function mergeProjectSwirlsFiles(
  fs: DeployBundleFs,
  cwd: string,
  options?: MergeProjectOptions,
): SwirlsFile {
  const fileSystem = deployBundleToWorkspaceFileSystem(fs)

  const workspace = buildWorkspaceResourceIndex({
    cwd,
    fileSystem,
  })

  const result = mergeMounts([{ id: '.', dir: cwd, fileSystem }], {
    host: options?.host,
    workspace,
  })

  if (result.firstProblem) {
    throw result.firstProblem
  }

  return result.merged
}

function buildDeploymentWorkflowPayload(
  g: WorkflowDecl,
  ctx: {
    decisionsByName: Map<string, DecisionDefinition>
    agentsByName: Map<string, NonNullable<SwirlsFile['agent']>[number]>
    secrets: SecretsDecl[] | undefined
    actionsByName: Map<string, ActionDecl>
    schemaLiterals: Map<string, JsonSchemaLiteral>
    workspace?: WorkspaceResourceIndex
    /** Makes the id of a site of this workflow, in the workflow's mount. */
    id: (site: string) => string
  },
) {
  const { id: siteId } = ctx

  let executionTokenTtlSeconds: number | undefined

  if (g.executionTokenTtl !== undefined) {
    const parsedTtlSeconds = parseDurationSeconds(g.executionTokenTtl)

    if (parsedTtlSeconds === null || parsedTtlSeconds < 5 * 60 || parsedTtlSeconds > 24 * 60 * 60) {
      throw new Error(
        `Workflow "${g.name}": execution_token_ttl must be a quoted whole-number duration between 5m and 24h`,
      )
    }

    executionTokenTtlSeconds = parsedTtlSeconds
  }

  const workflowId = siteId(namedSite('workflow', g.name))
  const nameToNodeId = new Map<string, string>()

  for (const n of g.nodes) {
    nameToNodeId.set(n.name, siteId(nodeSite(g.name, n.name)))
  }

  const nodes = g.nodes.map((n) => {
    const id = nameToNodeId.get(n.name)

    if (!id) {
      throw new Error(`Workflow "${g.name}": internal error resolving node id`)
    }

    let reviewParsed: z.infer<typeof reviewConfigSchema> | null = null

    if (n.reviewConfig !== undefined) {
      const r = reviewConfigSchema.safeParse(n.reviewConfig)

      if (!r.success) {
        throw new Error(
          `Workflow "${g.name}", node "${n.name}": invalid review config\n${z.prettifyError(r.error)}`,
        )
      }

      reviewParsed = r.data

      if (n.reviewConfigCaptures) {
        const expanded: Record<string, unknown> = { ...reviewParsed }

        for (const field of REVIEW_CODE_FIELDS) {
          const captures = n.reviewConfigCaptures[field]
          const value = expanded[field]

          if (captures?.length && typeof value === 'string') {
            expanded[field] = expandTsCaptures(value, captures)
          }
        }

        reviewParsed = expanded as z.infer<typeof reviewConfigSchema>
      }
    }

    const authRef = httpAuthRefFromConfigFields(n.type, n.configFields)
    const connectionRef = nodeConnectionRefFromConfigFields(n.type, n.configFields)
    const actionRef = nodeActionRefFromConfigFields(n.type, n.configFields)

    let persistConfig = buildWorkflowNodeConfigFromNodeDecl({
      type: n.type,
      configFields: omitCredentialFieldsFromConfigFields(n.configFields),
    })

    if (persistConfig.type === 'decision') {
      const definition = ctx.decisionsByName.get(persistConfig.decision)

      if (!definition) {
        throw new Error(`Unknown decision: ${persistConfig.decision}`)
      }

      const block = ctx.secrets?.find((s) => s.name === definition.secrets)

      if (!block || !block.vars.includes('TYPESAFE_API_KEY')) {
        throw new Error(
          `Decision ${definition.name} requires an explicit secret block declaring TYPESAFE_API_KEY`,
        )
      }

      persistConfig = { ...persistConfig, definition }
    }

    if (n.type === 'integration') {
      const parsedIntegration = integrationNodeConfigSchema.safeParse(persistConfig)

      if (parsedIntegration.success) {
        persistConfig = inlineIntegrationActionConfig(parsedIntegration.data, {
          actionsByName: ctx.actionsByName,
          schemaLiterals: ctx.schemaLiterals,
          workspace: ctx.workspace,
          workflowName: g.name,
          nodeName: n.name,
        })
      }
    }

    const configValueKinds = buildConfigValueKindsFromNodeDecl({
      configFields: omitCredentialFieldsFromConfigFields(n.configFields),
      config: persistConfig,
      reviewConfig: reviewParsed,
      reviewConfigKinds: n.reviewConfigKinds,
    })

    let secretsMapPayload: Record<string, string[]> | undefined = n.secretsMap

    if (persistConfig.type === 'decision' && persistConfig.definition) {
      secretsMapPayload = {
        [persistConfig.definition.secrets]: ['TYPESAFE_API_KEY'],
      }
    }

    if (n.type === 'agent') {
      const parsedCfg = agentNodeConfigSchema.safeParse(persistConfig)

      if (parsedCfg.success) {
        const agentDecl = ctx.agentsByName.get(parsedCfg.data.agent.trim())
        const ref = agentDecl?.secretsRef

        secretsMapPayload = mergedSecretsForAgentNode({
          nodeSecrets: n.secretsMap ?? undefined,
          agentSecretsRef: ref,
          vars: secretVarsForRef(ctx.secrets, ref),
        })
      }
    }

    return {
      id,
      name: n.name,
      type: n.type,
      label: n.label,
      description: n.description,
      isRoot: n.isRoot,
      config: persistConfig,
      reviewConfig: reviewParsed,
      inputSchema: n.inputSchema ?? undefined,
      outputSchema:
        persistConfig.type === 'decision' && persistConfig.definition
          ? decisionOutputSchema(persistConfig.definition)
          : (n.outputSchema ?? undefined),
      ...(secretsMapPayload != null ? { secretsMap: secretsMapPayload } : {}),
      ...(authRef !== undefined ? { authRef } : {}),
      ...(connectionRef !== undefined ? { connectionRef } : {}),
      ...(actionRef !== undefined ? { actionRef } : {}),
      ...(configValueKinds != null ? { configValueKinds } : {}),
      ...(n.outputFormat !== undefined && n.outputFormat !== ''
        ? { outputFormat: n.outputFormat }
        : {}),
    }
  })

  const edges = g.edges.map((e) => {
    const sourceNodeId = nameToNodeId.get(e.source)
    const targetNodeId = nameToNodeId.get(e.target)

    if (!sourceNodeId || !targetNodeId) {
      throw new Error(
        `Workflow "${g.name}": edge references unknown node (source="${e.source}", target="${e.target}")`,
      )
    }

    return {
      id: siteId(edgeSite(g.name, e.source, e.target)),
      sourceNodeId,
      targetNodeId,
      label: e.label,
    }
  })

  return {
    id: workflowId,
    name: g.name,
    label: g.label,
    description: g.description,
    ...(g.concurrency !== undefined ? { concurrency: g.concurrency } : {}),
    ...(executionTokenTtlSeconds !== undefined ? { executionTokenTtlSeconds } : {}),
    ...(g.achieves !== undefined ? { achieves: g.achieves } : {}),
    nodes,
    edges,
  }
}

/**
 * Strip editor metadata, assign stable UUIDs, and build the API deployment definition shape.
 */
export function buildDeploymentDefinitionPayload(
  merged: SwirlsFile,
  options?: BuildDefinitionOptions,
): {
  definition: Record<string, unknown>
  parseError: z.ZodError | null
} {
  const newId = options?.newId

  return buildDefinitionPayloadWithSites(
    merged,
    createSiteIds(newId === undefined ? undefined : () => newId()),
  )
}

/** Answers the mount a declaration of `list` named `name` was marked with, or `''`. */
function mountLookup(): (
  list: ReadonlyArray<{ name: string }> | undefined,
  name: string,
) => string {
  const cache = new WeakMap<ReadonlyArray<{ name: string }>, Map<string, string>>()

  return (list, name) => {
    if (list === undefined) {
      return ''
    }

    let byName = cache.get(list)

    if (byName === undefined) {
      byName = new Map(list.map((decl) => [decl.name, sourceMountOf(decl)]))
      cache.set(list, byName)
    }

    return byName.get(name) ?? ''
  }
}

/**
 * `buildDeploymentDefinitionPayload` with every id made by `ids(site, mount)`:
 * the site says what the id is for, the mount which mount declares it.
 */
export function buildDefinitionPayloadWithSites(
  merged: SwirlsFile,
  ids: SiteIds,
): {
  definition: Record<string, unknown>
  parseError: z.ZodError | null
} {
  const mountIn = mountLookup()

  const blockId = (
    kind: string,
    list: ReadonlyArray<{ name: string }> | undefined,
    name: string,
  ): string => ids(namedSite(kind, name), mountIn(list, name))

  assertNoMergedViewExecutionCycles(merged)

  const inlined = inlineNamedSchemaRefs(merged)
  const stripped = stripEditorMetadata(inlined) as SwirlsFile

  const { map: resolvedSchemaLiterals } = resolveNamedSchemasFromDecls(merged.schemas ?? [])

  const schemasPayload = (merged.schemas ?? []).map((decl) => {
    const literal = resolvedSchemaLiterals.get(decl.name)

    if (literal === undefined) {
      throw new Error(`Schema "${decl.name}" could not be resolved — fix schema declarations`)
    }

    return {
      id: blockId('schema', merged.schemas, decl.name),
      name: decl.name,
      label: decl.label,
      description: decl.description,
      schema: literal,
    }
  })

  const forms = stripped.forms.map((f) => ({
    id: blockId('form', merged.forms, f.name),
    name: f.name,
    label: f.label,
    description: f.description,
    schema: f.schema ?? undefined,
    enabled: f.enabled,
    visibility: f.visibility,
    authName: f.authRef?.name,
  }))

  const webhooks = stripped.webhooks.map((w) => ({
    id: blockId('webhook', merged.webhooks, w.name),
    name: w.name,
    label: w.label,
    description: w.description,
    schema: w.schema ?? undefined,
    enabled: w.enabled,
    secretRefBlock: w.secretRef?.blockName,
    secretRefVar: w.secretRef?.varName,
    headerName: w.header ? normalizeHeaderName(w.header.value) : undefined,
  }))

  const schedules = stripped.schedules.map((s) => ({
    id: blockId('schedule', merged.schedules, s.name),
    name: s.name,
    label: s.label,
    description: s.description,
    cron: s.cron,
    timezone: s.timezone,
    enabled: s.enabled,
  }))

  const agentsByName = new Map((stripped.agent ?? []).map((a) => [a.name, a]))
  const actionsByName = buildActionsByName(stripped)
  const actionSchemaLiterals = buildActionSchemaLiterals(stripped)

  const decisionBlocks = (merged.decisions ?? []).map((d) =>
    resolveDecisionDefinition(d, resolvedSchemaLiterals),
  )

  const deployCtx = {
    decisionsByName: new Map(decisionBlocks.map((d) => [d.name, d])),
    agentsByName,
    secrets: stripped.secrets,
    actionsByName,
    schemaLiterals: actionSchemaLiterals,
  }

  const workflows = stripped.workflows.flatMap((decl) => {
    const { graph: flatGraph, synthesizedGraphs } = flattenInlineSubgraphsInGraph(decl)
    const mount = mountIn(merged.workflows, decl.name)
    const workflowCtx = { ...deployCtx, id: (site: string) => ids(site, mount) }

    return [
      buildDeploymentWorkflowPayload(flatGraph, workflowCtx),
      // Inline map/fanout/while subgraphs are flattened into synthetic graphs. They
      // are carried to the worker via `preloadedWorkflows` and intentionally
      // marked synthetic so deploy never persists them as workflow snapshots
      // (otherwise they'd surface as bogus entries in the workflow list / UI).
      ...synthesizedGraphs.map((g) => ({
        ...buildDeploymentWorkflowPayload(g, workflowCtx),
        synthetic: true,
      })),
    ]
  })

  const formByName = new Map(forms.map((f) => [f.name, f.id]))
  const webhookByName = new Map(webhooks.map((w) => [w.name, w.id]))
  const scheduleByName = new Map(schedules.map((s) => [s.name, s.id]))
  const workflowByName = new Map(workflows.map((g) => [g.name, g.id]))

  const goalIdByName = new Map(
    (stripped.goals ?? []).map((g) => [g.name, blockId('goal', merged.goals, g.name)]),
  )

  const swarmIdByName = new Map(
    (stripped.swarms ?? []).map((s) => [s.name, blockId('swarm', merged.swarms, s.name)]),
  )

  const triggers: Array<{
    id: string
    name: string
    resourceType: string
    resourceId: string
    workflowId?: string
    goalId?: string
    swarmId?: string
    swarmName?: string
    swarmChannel?: string
    swarmAction?: 'message' | 'task'
    enabled?: boolean
    filter?: string | StreamFilter
    data?: DataTriggerSource
  }> = []

  const databaseIdByName = new Map(
    (stripped.databases ?? []).map((d) => [d.name, blockId('database', merged.databases, d.name)]),
  )

  const streamIdByName = new Map(
    (stripped.streams ?? []).map((stream) => [
      stream.name,
      blockId('stream', merged.streams, stream.name),
    ]),
  )

  for (const t of stripped.triggers) {
    let workflowId: string | undefined
    let goalId: string | undefined
    let swarmId: string | undefined
    let swarmName: string | undefined
    let swarmChannel: string | undefined
    let swarmAction: 'message' | 'task' | undefined

    if (t.targetKind === 'goal') {
      goalId = t.goalName ? goalIdByName.get(t.goalName) : undefined

      if (!goalId) {
        throw new Error(`Trigger "${t.name}": references unknown goal "${t.goalName ?? ''}"`)
      }
    } else if (t.targetKind === 'swarm') {
      swarmId = t.swarmName ? swarmIdByName.get(t.swarmName) : undefined

      if (!swarmId || !t.swarmName) {
        throw new Error(`Trigger "${t.name}": references unknown swarm "${t.swarmName ?? ''}"`)
      }

      if (!t.swarmChannel) {
        throw new Error(`Trigger "${t.name}": swarm target requires a channel`)
      }

      swarmName = t.swarmName
      swarmChannel = t.swarmChannel
      swarmAction = t.swarmAction ?? 'message'
    } else if (t.targetKind === 'workflow') {
      workflowId = workflowByName.get(t.workflowName)

      if (!workflowId) {
        throw new Error(`Trigger "${t.name}": references unknown workflow "${t.workflowName}"`)
      }
    } else {
      const wfId = workflowByName.get(t.workflowName)
      const gId = goalIdByName.get(t.workflowName)

      if (wfId && gId) {
        throw new Error(
          `Trigger "${t.name}": target "${t.workflowName}" matches both a workflow and a goal`,
        )
      }

      if (wfId) {
        workflowId = wfId
      } else if (gId) {
        goalId = gId
      } else {
        throw new Error(`Trigger "${t.name}": references unknown workflow "${t.workflowName}"`)
      }
    }

    let resourceId: string | undefined

    switch (t.resourceType) {
      case 'form':
        resourceId = formByName.get(t.resourceName)
        break
      case 'webhook':
        resourceId = webhookByName.get(t.resourceName)
        break
      case 'schedule':
        resourceId = scheduleByName.get(t.resourceName)
        break
      case 'stream':
        resourceId = streamIdByName.get(t.resourceName)
        break
      case 'data':
        resourceId = databaseIdByName.get(t.resourceName)
        break
      default:
        throw new Error(`Trigger "${t.name}": unsupported resource type "${t.resourceType}"`)
    }

    if (!resourceId) {
      throw new Error(
        `Trigger "${t.name}": references unknown ${t.resourceType} "${t.resourceName}"`,
      )
    }

    triggers.push({
      id: blockId('trigger', merged.triggers, t.name),
      name: t.name,
      resourceType: t.resourceType,
      resourceId,
      ...(workflowId !== undefined ? { workflowId } : {}),
      ...(goalId !== undefined ? { goalId } : {}),
      ...(swarmId !== undefined ? { swarmId, swarmName, swarmChannel, swarmAction } : {}),
      ...(t.resourceType === 'data' ? { data: lowerDataTriggerSource(t) } : {}),
      enabled: t.enabled,
      ...(t.filter ? { filter: lowerTriggerFilter(t.name, t.filter) } : {}),
    })
  }

  const secretBlocks = (stripped.secrets ?? []).map((s) => ({
    id: blockId('secret', merged.secrets, s.name),
    name: s.name,
    label: s.label,
    description: s.description,
    type: s.type,
    vars: s.vars,
  }))

  const authBlocks = (stripped.auths ?? []).map((a) => {
    const config: Record<string, string> = {}

    for (const [k, v] of Object.entries(a.configFields)) {
      if (k === 'type' || k === 'secrets') {
        continue
      }

      const s = configValueToDeploymentString(v)

      if (s !== undefined) {
        config[k] = s
      }
    }

    return {
      id: blockId('auth', merged.auths, a.name),
      name: a.name,
      label: a.label,
      description: a.description,
      authType: a.authType,
      secretBlockName: a.secretsRef,
      config,
    }
  })

  const postgresBlocks = (stripped.postgres ?? []).map((p) => ({
    id: blockId('postgres', merged.postgres, p.name),
    name: p.name,
    secretsRef: p.secretsRef,
    connection: p.connection,
    connectionIsLiteral: p.connectionIsLiteral,
    ...(p.networkRef !== undefined ? { networkRef: p.networkRef } : {}),
    tables: p.tables.map((t) => ({
      name: t.name,
      schema: t.schema,
    })),
  }))

  const databaseBlocks = (stripped.databases ?? []).map((d) => {
    const schema = d.schemaSource ?? ''

    if (schema.trim().length === 0) {
      throw new Error(`Database "${d.name}" must define a non-empty schema: @prisma { … }`)
    }

    const models = lowerDatabaseModels(d)

    return {
      id: databaseIdByName.get(d.name) ?? blockId('database', merged.databases, d.name),
      name: d.name,
      label: d.label,
      description: d.description,
      schema,
      schemaChecksum: sha256Hex(schema),
      connections: (d.connections ?? []).map((connection) => ({
        id: ids(connectionSite(d.name, connection.name), mountIn(merged.databases, d.name)),
        name: connection.name,
        label: connection.label,
        description: connection.description,
      })),
      ...(models !== undefined ? { models } : {}),
    }
  })

  const declaredDatabaseNames = new Set(databaseBlocks.map((d) => d.name))
  const seenDatabaseOrder = new Set<string>()

  const databaseMigrations = (stripped.migrations ?? []).map((m) => {
    if (!declaredDatabaseNames.has(m.database)) {
      throw new Error(`Migration "${m.name}" references undeclared database "${m.database}"`)
    }

    const orderKey = `${m.database}#${m.order}`

    if (seenDatabaseOrder.has(orderKey)) {
      throw new Error(
        `Migration "${m.name}" reuses order ${m.order} for database "${m.database}"; (database, order) pairs must be unique`,
      )
    }

    seenDatabaseOrder.add(orderKey)
    return {
      id: blockId('migration', merged.migrations, m.name),
      name: m.name,
      database: m.database,
      order: m.order,
      operationCode: migrationOperationCode(m.operation, m.name),
    }
  })

  const diskBlocks = (stripped.disk ?? []).map((a) => ({
    id: blockId('disk', merged.disk, a.name),
    name: a.name,
    label: a.label,
    region: a.region,
  }))

  const skillBlocks = (stripped.skill ?? []).map((s) => ({
    id: blockId('skill', merged.skill, s.name),
    name: s.name,
    skillName: s.skillName,
  }))

  const agentBlocks = (stripped.agent ?? []).map((a) => ({
    id: blockId('agent', merged.agent, a.name),
    name: a.name,
    label: a.label,
    description: a.description,
    provider: resolveAgentProvider(a.provider),
    model: a.model,
    secretsRef: a.secretsRef,
    secretVars: secretVarsForRef(stripped.secrets ?? [], a.secretsRef),
    defaultSystemCode: a.systemCode,
    temperature: a.temperature,
    maxTokens: a.maxTokens,
    maxSteps: a.maxSteps,
    tools: a.tools,
    skills: a.skills,
    mcp: a.mcp,
    team: a.team,
    computer: a.computer,
    disks: a.disks,
    sandbox: agentSandboxToDeploymentPayload(a.sandbox),
    wallet: agentWalletToDeploymentPayload(a.wallet),
    context: agentContextToDeploymentPayload(a.context),
    roles: (a.profiles ?? []).map((r) => ({
      name: r.name,
      description: r.description,
      systemCode: r.systemCode,
      tools: r.tools,
      skills: r.skills,
      mcp: r.mcp,
      sandbox: agentSandboxToDeploymentPayload(r.sandbox),
    })),
    suggestions: agentSuggestionsToDeploymentPayload(a.suggestions),
    ...(a.achieves !== undefined ? { achieves: a.achieves } : {}),
  }))

  const agentByName = new Map(agentBlocks.map((a) => [a.name, a.id]))

  const goals = (stripped.goals ?? []).map((goal) =>
    compileGoalBlock(goal, {
      id: goalIdByName.get(goal.name) ?? blockId('goal', merged.goals, goal.name),
      workflowByName,
      agentByName,
    }),
  )

  const agentInfoByName = new Map(
    agentBlocks.map((a) => [
      a.name,
      { id: a.id, profileNames: new Set((a.roles ?? []).map((r) => r.name)) },
    ]),
  )

  const declaredGoalNames = new Set(goals.map((g) => g.name))

  const swarms = (stripped.swarms ?? []).map((swarm) => {
    const mount = mountIn(merged.swarms, swarm.name)

    return compileSwarmBlock(swarm, {
      id: swarmIdByName.get(swarm.name) ?? blockId('swarm', merged.swarms, swarm.name),
      memberId: (memberName) => ids(swarmMemberSite(swarm.name, memberName), mount),
      agentByName: agentInfoByName,
      goalNames: declaredGoalNames,
    })
  })

  const computerBlocks = (stripped.computer ?? []).map((computer) => {
    const compiled = compileComputerRecipe({
      name: computer.name,
      label: computer.label,
      description: computer.description,
      software: computer.software,
      disks: computer.disks,
      resources: computer.resources,
      ...(computer.harness
        ? {
            harness: {
              type: computer.harness.type,
              provider: computer.harness.provider,
            },
          }
        : {}),
    })

    return {
      id: blockId('computer', merged.computer, computer.name),
      ...compiled,
      ...lowerComputerRuntime(computer),
    }
  })

  const operationBlocks = (stripped.operations ?? []).map((operation) => ({
    id: blockId('operation', merged.operations, operation.name),
    ...compileOperationBlock(operation),
  }))

  const streams = (stripped.streams ?? []).map((s) => {
    const versionsPayload: Record<
      string,
      { schema: unknown; conditionCode?: string; prepareCode: string }
    > = {}

    for (const v of s.versions) {
      if (v.schema == null) {
        throw new Error(`Stream "${s.name}" version "${v.key}" must define a schema`)
      }

      if (versionsPayload[v.key] !== undefined) {
        throw new Error(`Stream "${s.name}" has duplicate version key "${v.key}"`)
      }

      versionsPayload[v.key] = {
        schema: v.schema,
        conditionCode: streamTsBlockCode(v.condition),
        prepareCode: streamPrepareCode(v.prepare),
      }
    }

    if (Object.keys(versionsPayload).length === 0) {
      throw new Error(`Stream "${s.name}" must declare versions { }`)
    }

    const active = (s.version ?? '').trim()

    if (!active || versionsPayload[active] === undefined) {
      throw new Error(`Stream "${s.name}" has invalid active version "${s.version ?? ''}"`)
    }

    return {
      id: streamIdByName.get(s.name) ?? blockId('stream', merged.streams, s.name),
      name: s.name,
      label: s.label,
      description: s.description,
      enabled: s.enabled,
      ...(s.retention?.seconds != null ? { retentionSeconds: s.retention.seconds } : {}),
      workflowName: s.workflowName,
      version: active,
      versions: versionsPayload,
    }
  })

  const views = (stripped.views ?? []).map((v) => {
    if (v.schema == null) {
      throw new Error(`View "${v.name}" must define a schema`)
    }

    const columnsCode = streamTsBlockCode(v.columns)

    if (!columnsCode) {
      throw new Error(`View "${v.name}" must define columns: @ts { … }`)
    }

    const seenComputed = new Set<string>()

    const computed = (v.computed ?? []).map((col) => {
      if (seenComputed.has(col.name)) {
        throw new Error(`View "${v.name}" has duplicate computed column "${col.name}"`)
      }

      seenComputed.add(col.name)

      const inputCode = streamTsBlockCode(col.input)

      if (!inputCode) {
        throw new Error(
          `View "${v.name}" computed column "${col.name}" must define input: @ts { … }`,
        )
      }

      return {
        name: col.name,
        workflowName: col.workflowName,
        inputCode,
        outputCode: streamTsBlockCode(col.output),
      }
    })

    return {
      id: blockId('view', merged.views, v.name),
      name: v.name,
      label: v.label,
      description: v.description,
      enabled: v.enabled,
      streams: v.streams.map((s) => s.name),
      schema: v.schema,
      columnsCode,
      computed,
    }
  })

  const channelsByName = new Map(
    (stripped.channels ?? []).map((channel) => [channel.name, channel]),
  )

  const apps = (stripped.apps ?? []).map((a) => {
    const id = blockId('app', merged.apps, a.name)

    if (isV2WebApp(a)) {
      return {
        id,
        name: a.name,
        label: a.label ?? a.name,
        ...(a.description !== undefined ? { description: a.description } : {}),
        kind: 'web' as const,
        ...(a.repo !== undefined ? { repo: a.repo } : {}),
        path: a.path ?? '.',
        framework: a.framework ?? 'tanstack_start',
        access: a.access ?? 'public',
        ...(a.identity !== undefined ? { identity: a.identity } : {}),
        privateDatabase: a.privateDatabase ?? false,
        ...(a.databases !== undefined ? { databases: a.databases } : {}),
        ...(a.workflows !== undefined ? { workflows: a.workflows } : {}),
        ...(a.agents !== undefined ? { agents: a.agents } : {}),
        ...(a.webhooks !== undefined ? { webhooks: a.webhooks } : {}),
        ...(a.streams !== undefined ? { streams: a.streams } : {}),
        ...(a.disks !== undefined ? { disks: a.disks } : {}),
        ...(a.actions !== undefined ? { actions: a.actions } : {}),
        ...(a.queries !== undefined && a.queries.length > 0 ? { queries: a.queries } : {}),
        ...(a.secrets !== undefined
          ? {
              secrets: a.secrets.map((ref) => ({
                block: ref.blockName,
                variable: ref.varName,
              })),
            }
          : {}),
        ...(a.migrate !== undefined ? { migrate: a.migrate } : {}),
        ...(a.healthPath !== undefined ? { healthPath: a.healthPath } : {}),
        ...(a.crons !== undefined
          ? {
              crons: a.crons.map((cron) => ({
                path: cron.path,
                schedule: cron.schedule,
              })),
            }
          : {}),
        pages: [],
      }
    }

    return {
      id,
      name: a.name,
      label: a.label ?? a.name,
      ...(a.description !== undefined ? { description: a.description } : {}),
      ...(a.icon !== undefined ? { icon: a.icon } : {}),
      ...(a.brand !== undefined
        ? {
            brand: {
              ...(a.brand.accent !== undefined ? { accent: a.brand.accent } : {}),
              ...(a.brand.logo !== undefined ? { logo: a.brand.logo } : {}),
              ...(a.brand.theme !== undefined ? { theme: a.brand.theme } : {}),
              ...(a.brand.tokens !== undefined
                ? {
                    tokens: {
                      ...(a.brand.tokens.light !== undefined
                        ? { light: brandTokenMapToPayload(a.brand.tokens.light) }
                        : {}),
                      ...(a.brand.tokens.dark !== undefined
                        ? { dark: brandTokenMapToPayload(a.brand.tokens.dark) }
                        : {}),
                    },
                  }
                : {}),
              ...(a.brand.avatar !== undefined
                ? {
                    avatar: {
                      ...(a.brand.avatar.variant !== undefined
                        ? { variant: a.brand.avatar.variant }
                        : {}),
                      ...(a.brand.avatar.colors !== undefined
                        ? { colors: [...a.brand.avatar.colors] }
                        : {}),
                      ...(a.brand.avatar.shape !== undefined
                        ? { shape: a.brand.avatar.shape }
                        : {}),
                    },
                  }
                : {}),
            },
          }
        : {}),
      ...(a.landing !== undefined
        ? {
            landing: {
              ...(a.landing.layout !== undefined ? { layout: a.landing.layout } : {}),
              ...(a.landing.image !== undefined ? { image: a.landing.image } : {}),
              ...(a.landing.title !== undefined ? { title: a.landing.title } : {}),
              ...(a.landing.subtitle !== undefined ? { subtitle: a.landing.subtitle } : {}),
              ...(a.landing.signInTitle !== undefined
                ? { signInTitle: a.landing.signInTitle }
                : {}),
              ...(a.landing.signInHint !== undefined ? { signInHint: a.landing.signInHint } : {}),
              ...(a.landing.footer !== undefined ? { footer: a.landing.footer } : {}),
              ...(a.landing.discover !== undefined
                ? {
                    discover: {
                      ...(a.landing.discover.index !== undefined
                        ? { index: a.landing.discover.index }
                        : {}),
                      ...(a.landing.discover.metaTitle !== undefined
                        ? { metaTitle: a.landing.discover.metaTitle }
                        : {}),
                      ...(a.landing.discover.metaDescription !== undefined
                        ? { metaDescription: a.landing.discover.metaDescription }
                        : {}),
                      ...(a.landing.discover.keywords !== undefined
                        ? { keywords: a.landing.discover.keywords }
                        : {}),
                      ...(a.landing.discover.ogImage !== undefined
                        ? { ogImage: a.landing.discover.ogImage }
                        : {}),
                      ...(a.landing.discover.canonical !== undefined
                        ? { canonical: a.landing.discover.canonical }
                        : {}),
                      ...(a.landing.discover.locale !== undefined
                        ? { locale: a.landing.discover.locale }
                        : {}),
                      ...(a.landing.discover.summary !== undefined
                        ? { summary: a.landing.discover.summary }
                        : {}),
                      ...(a.landing.discover.audience !== undefined
                        ? { audience: a.landing.discover.audience }
                        : {}),
                      ...(a.landing.discover.capabilities !== undefined
                        ? { capabilities: a.landing.discover.capabilities }
                        : {}),
                      ...(a.landing.discover.faq !== undefined
                        ? {
                            faq: a.landing.discover.faq.items.map((item) => ({
                              question: item.question,
                              answer: item.answer,
                            })),
                          }
                        : {}),
                      ...(a.landing.discover.organization !== undefined
                        ? { organization: a.landing.discover.organization }
                        : {}),
                      ...(a.landing.discover.organizationUrl !== undefined
                        ? { organizationUrl: a.landing.discover.organizationUrl }
                        : {}),
                      ...(a.landing.discover.applicationCategory !== undefined
                        ? {
                            applicationCategory: a.landing.discover.applicationCategory,
                          }
                        : {}),
                    },
                  }
                : {}),
            },
          }
        : {}),
      ...(a.audience !== undefined
        ? {
            audience: {
              admission: a.audience.admission,
              ...(a.audience.auth !== undefined ? { auth: a.audience.auth } : {}),
              ...(a.audience.idp !== undefined ? { idp: a.audience.idp } : {}),
              ...(a.audience.allowDomains !== undefined
                ? { allowDomains: a.audience.allowDomains }
                : {}),
              ...(a.audience.denyDomains !== undefined
                ? { denyDomains: a.audience.denyDomains }
                : {}),
            },
          }
        : {}),
      ...(a.shell !== undefined
        ? {
            shell: {
              ...(a.shell.preset !== undefined ? { preset: a.shell.preset } : {}),
              ...(a.shell.regions.length > 0
                ? {
                    regions: a.shell.regions.map((r) => ({
                      name: r.name,
                      props: r.props,
                    })),
                  }
                : {}),
            },
          }
        : {}),
      ...(a.nav !== undefined
        ? {
            nav: {
              sections: a.nav.sections.map((section) => ({
                title: section.title,
                entries: section.entries.map((entry) => ({
                  pageName: entry.pageName,
                  ...(entry.label !== undefined ? { label: entry.label } : {}),
                })),
              })),
            },
          }
        : {}),
      pages: a.pages.map((page) => {
        const channelDecl =
          page.channel !== undefined ? channelsByName.get(page.channel) : undefined

        return {
          name: page.name,
          ...(page.label !== undefined ? { label: page.label } : {}),
          ...(page.icon !== undefined ? { icon: page.icon } : {}),
          ...(page.viewport === 'full' ? { viewport: 'full' as const } : {}),
          ...(page.render !== undefined ? { openui: page.render.content } : {}),
          ...(page.channel !== undefined ? { channel: page.channel } : {}),
          ...(channelDecl?.agent !== undefined ? { agent: channelDecl.agent } : {}),
          ...(page.threads !== undefined ? { threads: page.threads } : {}),
          ...(page.reviews !== undefined ? { reviews: page.reviews } : {}),
        }
      }),
    }
  })

  const queryBlocks = (stripped.queries ?? []).map((q) => {
    const sql = sqlBlockCode(q.sql)

    if (!sql) {
      throw new Error(`Query "${q.name}" must define sql: @sql { … }`)
    }

    if (!q.database) {
      throw new Error(`Query "${q.name}" must declare database: <name>`)
    }

    return {
      id: blockId('query', merged.queries, q.name),
      name: q.name,
      label: q.label,
      description: q.description,
      enabled: q.enabled,
      database: q.database,
      sql,
      params: extractSqlParams(sql),
      ...(q.output !== undefined ? { output: q.output } : {}),
    }
  })

  const channelBlocks = (stripped.channels ?? []).map((c) => ({
    id: blockId('channel', merged.channels, c.name),
    name: c.name,
    label: c.label,
    description: c.description,
    platform: c.platform,
    agent: c.agent,
    ...(c.swarm !== undefined ? { swarm: c.swarm } : {}),
    ...(c.swarmChannel !== undefined ? { swarmChannel: c.swarmChannel } : {}),
    workflows: c.workflows,
    enabled: c.enabled,
    ...(c.connection !== undefined ? { connectionRef: c.connection } : {}),
    ...(c.connector !== undefined ? { connectorRef: c.connector } : {}),
    mode: c.mode,
    ...channelResponsePolicyToDeploymentPayload(c),
  }))

  const connectionBlocks = (stripped.connections ?? []).map((c) => ({
    id: blockId('connection', merged.connections, c.name),
    name: c.name,
    label: c.label,
    description: c.description,
    provider: c.provider,
    ...(c.baseUrl !== undefined ? { baseUrl: c.baseUrl } : {}),
    ...(c.authRef !== undefined ? { authRef: c.authRef } : {}),
    ...(c.networkRef !== undefined ? { networkRef: c.networkRef } : {}),
  }))

  const mcpBlocks = (stripped.mcp ?? []).map((m) => ({
    id: blockId('mcp', merged.mcp, m.name),
    name: m.name,
    label: m.label,
    description: m.description,
    url: m.url,
    auth: m.auth,
    ...(m.networkRef !== undefined ? { networkRef: m.networkRef } : {}),
  }))

  const identityBlocks = (stripped.identities ?? []).map((identity) => ({
    id: blockId('identity', merged.identities, identity.name),
    name: identity.name,
    label: identity.label,
    description: identity.description,
    claims: identity.claims.map((claim) => claim.name),
  }))

  const networkBlocks = (stripped.networks ?? []).map((network) => ({
    id: blockId('network', merged.networks, network.name),
    name: network.name,
    label: network.label,
    description: network.description,
    expose: {
      apps: network.expose?.apps.map((ref) => ref.name) ?? [],
      channels: network.expose?.channels.map((ref) => ref.name) ?? [],
      forms: network.expose?.forms.map((ref) => ref.name) ?? [],
      webhooks: network.expose?.webhooks.map((ref) => ref.name) ?? [],
      services: network.expose?.services.map((ref) => ref.name) ?? [],
      databases:
        network.expose?.databases.map((database) => ({
          database: database.database,
          connections: database.connections.map((ref) => ref.name),
        })) ?? [],
    },
  }))

  const connectorBlocks = (stripped.connector ?? []).map((c) => ({
    id: blockId('connector', merged.connector, c.name),
    name: c.name,
    label: c.label,
    description: c.description,
  }))

  const actionBlocks = (stripped.actions ?? []).map((a) => {
    const ws = {
      schemaLiterals: actionSchemaLiterals,
    } as WorkspaceResourceIndex

    const inputSchema = resolveActionInputSchema(a, ws)
    const outputSchema = resolveActionOutputSchema(a, ws)
    return {
      id: blockId('action', merged.actions, a.name),
      name: a.name,
      label: a.label,
      description: a.description,
      provider: a.provider,
      method: a.method,
      path: a.path,
      ...(a.encoding !== undefined ? { encoding: a.encoding } : {}),
      ...(a.scopes !== undefined ? { scopes: a.scopes } : {}),
      ...(inputSchema !== undefined ? { inputSchema } : {}),
      ...(outputSchema !== undefined ? { outputSchema } : {}),
    }
  })

  const roles = (stripped.roles ?? []).map((r) => ({
    name: r.name,
    description: r.description,
    match: r.match.map((c) => ({
      claim: c.claim,
      op: c.op,
      values: c.values,
    })),
    ...(r.match.length === 0 ? { assigned: true } : {}),
  }))

  const policies = (stripped.policies ?? []).map((p) => ({
    grants: p.grants.map((g) => ({
      effect: g.effect,
      role: g.role,
      ...(lowerBackendGrantTarget(g) ??
        (g.workflow !== undefined
          ? { workflow: g.workflow }
          : g.goal !== undefined
            ? { goal: g.goal }
            : g.swarm !== undefined
              ? { swarm: g.swarm, access: g.access ?? 'post' }
              : { agent: g.agent })),
      ...(g.workflows !== undefined ? { workflows: g.workflows } : {}),
      ...(g.tools !== undefined ? { tools: g.tools } : {}),
    })),
    ...(p.files
      ? {
          files: {
            retention: p.files.retention,
          },
        }
      : {}),
  }))

  const mockBlocks = (stripped.mocks ?? []).map((m) => ({
    id: blockId('mock', merged.mocks, m.name),
    ...m,
  }))

  const playbookBlocks = (stripped.playbooks ?? []).map((p) => ({
    id: blockId('playbook', merged.playbooks, p.name),
    ...p,
  }))

  const definition: Record<string, unknown> = {
    ...(stripped.version !== undefined ? { version: stripped.version } : {}),
    forms,
    webhooks,
    schedules,
    workflows,
    schemas: schemasPayload,
    triggers,
    secretBlocks,
    authBlocks,
    postgresBlocks,
    databaseBlocks,
    databaseMigrations,
    diskBlocks,
    computerBlocks,
    operationBlocks,
    skillBlocks,
    agentBlocks,
    decisionBlocks: decisionBlocks.map((d) => ({
      ...d,
      id: blockId('decision', merged.decisions, d.name),
    })),
    queryBlocks,
    channelBlocks,
    connectionBlocks,
    mcpBlocks,
    networkBlocks,
    ...(identityBlocks.length > 0 ? { identityBlocks } : {}),
    connectorBlocks,
    actionBlocks,
    streams,
    views,
    apps,
    roles,
    policies,
    ...(goals.length > 0 ? { goals } : {}),
    ...(swarms.length > 0 ? { swarms } : {}),
    mockBlocks,
    playbookBlocks,
  }

  const parsed = parseDeploymentDefinition(definition)

  if (!parsed.success) {
    return { definition, parseError: parsed.error }
  }

  return { definition, parseError: null }
}
