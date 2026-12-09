import {
  type ConfigValueKind,
  type NodeType,
  nodeTypeSchema,
  type ReviewConfig,
  type WorkflowNodeConfig,
  workflowNodeConfigSchema,
} from '@swirls/definition/schemas'
import {
  type ConfigValue,
  expandTsCaptures,
  lowerStreamGroupBy,
  lowerStreamMeasure,
  lowerStreamOrder,
  lowerStreamTimeBound,
  REVIEW_CODE_FIELDS,
  type ReviewCodeField,
  type ReviewConfigKind,
  type WorkflowDecl,
} from '@swirls/language'

function codeKindFromCv(cv: ConfigValue): ConfigValueKind | undefined {
  switch (cv.kind) {
    case 'ts_block':
    case 'ts_file_ref':
      return 'ts'
    case 'sql_block':
      return 'sql'
    default:
      return undefined
  }
}

/**
 * The key a review field's kind is recorded under in `configValueKinds`. A
 * config field name holds no dot, so it never collides with one.
 */
function reviewKindKey(field: ReviewCodeField): string {
  return `review.${field}`
}

/**
 * Build the `configValueKinds` sidecar from a node's parsed `configFields`.
 *
 * After lowering, a field written as `@ts { … }` or `@sql { … }` is a string
 * like any literal, so the definition records which fields were code. Every
 * field of the persisted `config` written as `@ts` or `@sql` gets an entry,
 * whatever the node type and whatever its code returns (a url, a headers
 * object, a list of params): a runtime evaluates by the kind, never by a list
 * of fields it expects to be code. A field with no entry is the value as
 * written.
 *
 * The same holds for the node's `review:` block. Its `title`, `description`,
 * `content`, `approvedOutput` and `rejectedOutput` are recorded as
 * `review.<field>` when the field is in the lowered `reviewConfig` and was
 * written as code. A review field with no entry is the value as written.
 */
export function buildConfigValueKindsFromNodeDecl(node: {
  configFields: Record<string, ConfigValue>
  config: WorkflowNodeConfig
  /** The lowered review config, when the node has one. */
  reviewConfig?: ReviewConfig | null
  /** How the parser saw each review field written (`NodeDecl.reviewConfigKinds`). */
  reviewConfigKinds?: Record<string, ReviewConfigKind>
}): Record<string, ConfigValueKind> | undefined {
  const kinds: Record<string, ConfigValueKind> = {}

  for (const [key, cv] of Object.entries(node.configFields)) {
    const kind = codeKindFromCv(cv)

    if (kind && key in node.config) {
      kinds[key] = kind
    }
  }

  if (node.reviewConfig && node.reviewConfigKinds) {
    for (const field of REVIEW_CODE_FIELDS) {
      const kind = node.reviewConfigKinds[field]

      if (kind !== undefined && node.reviewConfig[field] !== undefined) {
        kinds[reviewKindKey(field)] = kind
      }
    }
  }

  return Object.keys(kinds).length > 0 ? kinds : undefined
}

export function unwrapConfigValue(cv: ConfigValue): unknown {
  switch (cv.kind) {
    case 'string':
    case 'number':
    case 'null':
    case 'boolean':
      return cv.value
    case 'ts_file_ref':
      throw new Error('ts_file_ref must be inlined before lowering (run inlineTsFileRefs)')
    case 'ts_block':
      return expandTsCaptures(cv.code, cv.captures)
    case 'sql_block':
      return cv.code

    case 'object': {
      const out: Record<string, unknown> = {}

      for (const [k, v] of Object.entries(cv.value)) {
        out[k] = unwrapConfigValue(v)
      }

      return out
    }

    case 'array':
      return cv.value.map(unwrapConfigValue)
    default:
      return undefined
  }
}

/** Build a node's `config` in the definition from its parsed declaration. */
export function buildWorkflowNodeConfigFromNodeDecl(node: {
  type: string
  configFields: Record<string, ConfigValue>
}): WorkflowNodeConfig {
  const nodeType: NodeType = nodeTypeSchema.parse(node.type)
  const raw: Record<string, unknown> = { type: nodeType }

  for (const [key, cv] of Object.entries(node.configFields)) {
    if (nodeType === 'stream') {
      const [field, value] = streamConfigEntry(key, cv)
      raw[field] = value
      continue
    }

    raw[key] = unwrapConfigValue(cv)
  }

  return workflowNodeConfigSchema.parse(raw)
}

/**
 * A stream node's key as the definition holds it: `group_by` becomes
 * `groupBy`, and literal time bounds, orders and summaries take their typed
 * shapes. Code stays code, recorded in `configValueKinds`.
 */
function streamConfigEntry(key: string, cv: ConfigValue): [string, unknown] {
  switch (key) {
    case 'since':
    case 'until':
      return [key, lowerStreamTimeBound(cv)]
    case 'order':
      return [key, lowerStreamOrder(cv)]
    case 'group_by':
      return ['groupBy', lowerStreamGroupBy(cv)]
    case 'measure':
      return [key, lowerStreamMeasure(cv)]
    default:
      return [key, unwrapConfigValue(cv)]
  }
}

function makeUniqueSynthName(parentName: string, nodeName: string, used: Set<string>): string {
  const base = `${parentName}__${nodeName}__iter`
  let name = base
  let i = 0

  while (used.has(name)) {
    i++
    name = `${base}_${i}`
  }

  used.add(name)

  return name
}

/**
 * Inline `subgraph { }` on map/fanout/while nodes becomes a synthetic top-level
 * workflow and `graph: <synthName>` on the node. Recurses for nested subgraphs.
 */
function flattenWorkflowDeclRecursive(
  g: WorkflowDecl,
  acc: WorkflowDecl[],
  usedNames: Set<string>,
): WorkflowDecl {
  const nodes = g.nodes.map((node) => {
    if (!node.subgraph) {
      return node
    }

    const synthName = makeUniqueSynthName(g.name, node.name, usedNames)

    const rawChild: WorkflowDecl = {
      name: synthName,
      label: synthName,
      nodes: node.subgraph.nodes,
      edges: node.subgraph.edges,
      flowRange: node.subgraph.flowRange,
      range: node.subgraph.range,
    }

    const flattenedChild = flattenWorkflowDeclRecursive(rawChild, acc, usedNames)
    acc.push(flattenedChild)

    const graphCv: ConfigValue = {
      kind: 'string',
      value: synthName,
      range: node.range,
    }

    return {
      ...node,
      subgraph: undefined,
      configFields: {
        ...node.configFields,
        graph: graphCv,
      },
    }
  })

  return { ...g, nodes }
}

/** Replace inline subgraphs with synthetic workflow declarations. */
export function flattenInlineSubgraphsInGraph(graph: WorkflowDecl): {
  graph: WorkflowDecl
  synthesizedGraphs: WorkflowDecl[]
} {
  const acc: WorkflowDecl[] = []
  const usedNames = new Set<string>()
  const flat = flattenWorkflowDeclRecursive(graph, acc, usedNames)

  return { graph: flat, synthesizedGraphs: acc }
}
