import type {
  ConfigValue,
  Diagnostic,
  EdgeDecl,
  NodeDecl,
  SourceRange,
  SwirlsFile,
  TsCaptureBinding,
  WorkflowDecl,
} from './ast'
import { getLineageNodeNames } from './workflow'

function diag(
  message: string,
  range: SourceRange,
  severity: 'error' | 'warning' = 'error',
): Diagnostic {
  return { message, range, severity }
}

type SwitchReachMap = Map<string, Set<string>>

function switchMapsEqual(a: SwitchReachMap | undefined, b: SwitchReachMap): boolean {
  if (!a || a.size !== b.size) {
    return false
  }

  for (const [sw, aLabels] of a) {
    const bLabels = b.get(sw)

    if (!bLabels || aLabels.size !== bLabels.size) {
      return false
    }

    for (const label of aLabels) {
      if (!bLabels.has(label)) {
        return false
      }
    }
  }

  return true
}

interface WorkflowAvailability {
  /** Nodes reachable from any root node (no incoming edges). */
  reachable: Set<string>
  /** `dominators.get(v)` is the set of nodes on every path from roots to `v`. */
  dominators: Map<string, Set<string>>
  /**
   * `reachLabels.get(v)` maps each switch `S` that restricts ALL paths from roots to `v`
   * to the set of branch labels of `S` that can reach `v`. A switch absent from the map
   * does not restrict `v` (at least one path to `v` bypasses `S`).
   */
  reachLabels: Map<string, SwitchReachMap>
}

/**
 * Compute polynomial-time (`O(V * (V + E))`) control-flow availability for a workflow graph.
 *
 * Unlike exponential path/clause enumeration, this computes:
 * 1. Graph dominators (`dom[v]`) — nodes on every path from roots to `v`.
 * 2. Per-switch reachability label sets (`reachLabels[v]`) — bounded to at most `|switches|`
 *    entries per node regardless of how many sequential switches appear in the workflow.
 */
function analyzeWorkflowAvailability(workflow: WorkflowDecl): WorkflowAvailability {
  const nodesByName = new Map(workflow.nodes.map((node) => [node.name, node]))
  const incoming = new Map<string, EdgeDecl[]>()
  const outgoing = new Map<string, EdgeDecl[]>()

  for (const node of workflow.nodes) {
    incoming.set(node.name, [])
    outgoing.set(node.name, [])
  }

  for (const edge of workflow.edges) {
    if (nodesByName.has(edge.source) && nodesByName.has(edge.target)) {
      incoming.get(edge.target)?.push(edge)
      outgoing.get(edge.source)?.push(edge)
    }
  }

  // Roots = nodes with no incoming edges.
  const roots = workflow.nodes
    .filter((node) => (incoming.get(node.name)?.length ?? 0) === 0)
    .map((node) => node.name)

  // BFS to find reachable nodes and build an ordering (Kahn's topological order for DAGs,
  // with remaining reachable nodes appended for cyclic/malformed graphs).
  const reachable = new Set<string>(roots)
  const queue = [...roots]

  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]!

    for (const edge of outgoing.get(current) ?? []) {
      if (!reachable.has(edge.target)) {
        reachable.add(edge.target)
        queue.push(edge.target)
      }
    }
  }

  const inDegree = new Map<string, number>()

  for (const name of reachable) {
    const preds = (incoming.get(name) ?? []).filter((e) => reachable.has(e.source))
    inDegree.set(name, preds.length)
  }

  const order: string[] = []
  const ready = [...roots]

  for (let i = 0; i < ready.length; i++) {
    const current = ready[i]!
    order.push(current)

    for (const edge of outgoing.get(current) ?? []) {
      if (!reachable.has(edge.target)) {
        continue
      }

      const nextDeg = (inDegree.get(edge.target) ?? 0) - 1
      inDegree.set(edge.target, nextDeg)

      if (nextDeg === 0) {
        ready.push(edge.target)
      }
    }
  }

  // Append any reachable nodes participating in cycles so analysis still terminates cleanly.
  if (order.length < reachable.size) {
    const inOrder = new Set(order)

    for (const name of reachable) {
      if (!inOrder.has(name)) {
        order.push(name)
      }
    }
  }

  const rootSet = new Set(roots)
  const allReachable = new Set(reachable)

  // 1. Iterative dominator computation (1 iteration on a DAG).
  const dominators = new Map<string, Set<string>>()

  for (const name of reachable) {
    dominators.set(name, rootSet.has(name) ? new Set([name]) : new Set(allReachable))
  }

  let domChanged = true
  let domGuard = 0
  const maxIterations = Math.max(2, reachable.size + 1)

  while (domChanged && domGuard < maxIterations) {
    domChanged = false
    domGuard++

    for (const name of order) {
      if (rootSet.has(name)) {
        continue
      }

      const preds = (incoming.get(name) ?? [])
        .map((e) => e.source)
        .filter((src) => reachable.has(src))

      if (preds.length === 0) {
        continue
      }

      const firstDom = dominators.get(preds[0]!)!
      const next = new Set<string>()

      for (const candidate of firstDom) {
        let inAll = true

        for (let p = 1; p < preds.length; p++) {
          if (!dominators.get(preds[p]!)!.has(candidate)) {
            inAll = false
            break
          }
        }

        if (inAll) {
          next.add(candidate)
        }
      }

      next.add(name)
      const prev = dominators.get(name)!

      if (next.size !== prev.size) {
        dominators.set(name, next)
        domChanged = true
      }
    }
  }

  // 2. Per-switch reachability label sets (1 iteration on a DAG).
  const reachLabels = new Map<string, SwitchReachMap>()

  for (const name of roots) {
    reachLabels.set(name, new Map())
  }

  const mergeIncomingReach = (nodeName: string): SwitchReachMap | undefined => {
    const edges = (incoming.get(nodeName) ?? []).filter((e) => reachable.has(e.source))
    const edgeMaps: SwitchReachMap[] = []

    for (let edgeIdx = 0; edgeIdx < edges.length; edgeIdx++) {
      const edge = edges[edgeIdx]!
      const srcMap = reachLabels.get(edge.source)

      if (!srcMap) {
        continue
      }

      const copy: SwitchReachMap = new Map()

      for (const [sw, labels] of srcMap) {
        copy.set(sw, new Set(labels))
      }

      const sourceNode = nodesByName.get(edge.source)

      if (sourceNode?.type === 'switch') {
        const label = edge.label || `__unlabeled_${edgeIdx}`
        copy.set(edge.source, new Set([label]))
      }

      edgeMaps.push(copy)
    }

    if (edgeMaps.length === 0) {
      return undefined
    }

    // A switch constrains `nodeName` only if EVERY incoming edge is constrained on that switch.
    const first = edgeMaps[0]!
    const merged: SwitchReachMap = new Map()

    for (const [sw, firstLabels] of first) {
      let presentInAll = true
      const combined = new Set(firstLabels)

      for (let i = 1; i < edgeMaps.length; i++) {
        const otherLabels = edgeMaps[i]!.get(sw)

        if (!otherLabels) {
          presentInAll = false
          break
        }

        for (const label of otherLabels) {
          combined.add(label)
        }
      }

      if (presentInAll) {
        merged.set(sw, combined)
      }
    }

    return merged
  }

  let reachChanged = true
  let reachGuard = 0

  while (reachChanged && reachGuard < maxIterations) {
    reachChanged = false
    reachGuard++

    for (const name of order) {
      if (rootSet.has(name)) {
        continue
      }

      const merged = mergeIncomingReach(name)

      if (merged && !switchMapsEqual(reachLabels.get(name), merged)) {
        reachLabels.set(name, merged)
        reachChanged = true
      }
    }
  }

  return { reachable, dominators, reachLabels }
}

/**
 * Determine whether upstream ancestor `predecessor` is guaranteed to have completed
 * before `nodeName` executes.
 */
function isPredecessorGuaranteed(
  availability: WorkflowAvailability,
  nodeName: string,
  predecessor: string,
): boolean {
  if (!availability.reachable.has(nodeName) || !availability.reachable.has(predecessor)) {
    return false
  }

  // If `predecessor` dominates `nodeName`, every path from any root to `nodeName` goes through it.
  if (availability.dominators.get(nodeName)?.has(predecessor)) {
    return true
  }

  const predCond = availability.reachLabels.get(predecessor)
  const nodeCond = availability.reachLabels.get(nodeName)

  if (!predCond || !nodeCond) {
    return false
  }

  // If `predecessor` has no switch restrictions at all, it runs unconditionally on every execution
  // (e.g., parallel fan-in `root -> a`, `root -> b`, `a -> join`, `b -> join`).
  if (predCond.size === 0) {
    return true
  }

  // Count how many switches on `predecessor` have > 1 reachable label.
  // With 0 (pure conjunction) or 1, per-switch subset check is exact; with >= 2 disjunctive
  // switches and non-dominance, cross-switch correlation could make `predecessor` conditional,
  // so fail closed conservatively.
  let multiLabelSwitches = 0

  for (const labels of predCond.values()) {
    if (labels.size > 1) {
      multiLabelSwitches++
    }
  }

  if (multiLabelSwitches > 1) {
    return false
  }

  for (const [sw, predLabels] of predCond) {
    const nodeLabels = nodeCond.get(sw)

    if (!nodeLabels) {
      return false
    }

    for (const label of nodeLabels) {
      if (!predLabels.has(label)) {
        return false
      }
    }
  }

  return true
}

function valueHasCaptures(value: ConfigValue): boolean {
  if (value.kind === 'ts_block') {
    return (value.captures?.length ?? 0) > 0
  }

  if (value.kind === 'object') {
    return Object.values(value.value).some(valueHasCaptures)
  }

  if (value.kind === 'array') {
    return value.value.some(valueHasCaptures)
  }

  return false
}

export function validateTsCaptureRefs(
  workflow: WorkflowDecl,
  iterationAvailable = false,
  options?: { appNames?: ReadonlySet<string> },
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  const nodeNames = new Set(workflow.nodes.map((node) => node.name))
  let availability: WorkflowAvailability | undefined

  const getAvailability = (): WorkflowAvailability => {
    availability ??= analyzeWorkflowAvailability(workflow)
    return availability
  }

  const validateCaptureList = (
    captures: readonly TsCaptureBinding[],
    range: SourceRange,
    currentNode: NodeDecl,
    availableNodes: Set<string>,
    canCaptureIteration: boolean,
    isReviewField: boolean,
  ): void => {
    for (const capture of captures) {
      const first = capture.path[0]

      if (!first) {
        diagnostics.push(diag(`@ts capture "${capture.name}" has an empty path`, range))
        continue
      }

      if (first === 'iteration') {
        if (!canCaptureIteration) {
          diagnostics.push(
            diag(`@ts capture "${capture.name}" uses iteration outside a loop context`, range),
          )
        }

        continue
      }

      if (first === 'vars') {
        if (capture.path.length < 2) {
          diagnostics.push(
            diag(`@ts capture "${capture.name}" must name a variable under vars.<KEY>`, range),
          )
        }

        continue
      }

      if (first === 'apps') {
        const appName = capture.path[1]
        const prop = capture.path[2]

        if (!appName || !prop) {
          diagnostics.push(
            diag(
              `@ts capture "${capture.name}" must use apps.<name>.url or apps.<name>.token`,
              range,
            ),
          )

          continue
        }

        if (prop !== 'url' && prop !== 'token') {
          diagnostics.push(
            diag(
              `@ts capture "${capture.name}" references unknown app property "${prop}" — expected "url" or "token"`,
              range,
            ),
          )
        }

        if (!options?.appNames?.has(appName)) {
          diagnostics.push(
            diag(`@ts capture "${capture.name}" references undefined app "${appName}"`, range),
          )
        }

        continue
      }

      if (first === 'secrets') {
        const blockName = capture.path[1]
        const varName = capture.path[2]

        if (!blockName || !varName) {
          diagnostics.push(
            diag(
              `@ts capture "${capture.name}" must use secrets.<block>.<VAR> with both a secret block and variable name`,
              range,
            ),
          )

          continue
        }

        const declaredVars = currentNode.secretsMap?.[blockName]

        if (!declaredVars || !declaredVars.includes(varName)) {
          diagnostics.push(
            diag(
              `@ts capture "${capture.name}" references secret "${blockName}.${varName}" which is not declared in node "${currentNode.name}" secrets`,
              range,
            ),
          )
        }

        continue
      }

      if (first === 'reviews') {
        const reviewedNode = capture.path[1]

        if (!reviewedNode) {
          diagnostics.push(
            diag(`@ts capture "${capture.name}" must name a node under reviews.<node>`, range),
          )

          continue
        }

        if (!nodeNames.has(reviewedNode)) {
          diagnostics.push(
            diag(
              `@ts capture "${capture.name}" references review of unknown node "${reviewedNode}"`,
              range,
            ),
          )
        } else if (reviewedNode !== currentNode.name && !availableNodes.has(reviewedNode)) {
          diagnostics.push(
            diag(
              `@ts capture "${capture.name}" references review of node "${reviewedNode}" before it is guaranteed available`,
              range,
            ),
          )
        } else if (reviewedNode === currentNode.name && !isReviewField) {
          diagnostics.push(
            diag(
              `@ts capture "${capture.name}" cannot reference node "${currentNode.name}"'s own review before it runs`,
              range,
            ),
          )
        }

        continue
      }

      if (first === 'root') {
        if (currentNode.isRoot && capture.path[1] !== 'input' && !isReviewField) {
          diagnostics.push(
            diag(
              `@ts capture "${capture.name}" cannot reference the root node's own output`,
              range,
            ),
          )
        } else if (
          !currentNode.isRoot &&
          capture.path[1] !== 'input' &&
          !availableNodes.has('root')
        ) {
          diagnostics.push(
            diag(
              `@ts capture "${capture.name}" references node "root" before its output is guaranteed available`,
              range,
            ),
          )
        }

        continue
      }

      if (!nodeNames.has(first)) {
        diagnostics.push(
          diag(`@ts capture "${capture.name}" references unknown node "${first}"`, range),
        )
      } else if (first === currentNode.name) {
        if (!isReviewField) {
          diagnostics.push(
            diag(
              `@ts capture "${capture.name}" cannot reference node "${currentNode.name}"'s own output`,
              range,
            ),
          )
        }
      } else if (!availableNodes.has(first)) {
        diagnostics.push(
          diag(
            `@ts capture "${capture.name}" references node "${first}" before its output is guaranteed available`,
            range,
          ),
        )
      }
    }
  }

  const visitValue = (
    value: ConfigValue,
    currentNode: NodeDecl,
    availableNodes: Set<string>,
    canCaptureIteration: boolean,
  ): void => {
    if (value.kind === 'ts_block') {
      if (value.captures?.length) {
        validateCaptureList(
          value.captures,
          value.range,
          currentNode,
          availableNodes,
          canCaptureIteration,
          false,
        )
      }

      return
    }

    if (value.kind === 'object') {
      for (const child of Object.values(value.value)) {
        visitValue(child, currentNode, availableNodes, canCaptureIteration)
      }
    } else if (value.kind === 'array') {
      for (const child of value.value) {
        visitValue(child, currentNode, availableNodes, canCaptureIteration)
      }
    }
  }

  for (const node of workflow.nodes) {
    const configEntries = Object.entries(node.configFields)
    const reviewCaptureEntries = Object.entries(node.reviewConfigCaptures ?? {})

    const hasCaptures =
      configEntries.some(([, value]) => valueHasCaptures(value)) ||
      reviewCaptureEntries.some(([, captures]) => captures.length > 0)

    const availableNodes = hasCaptures
      ? new Set(
          getLineageNodeNames(workflow, node.name).filter((name) =>
            isPredecessorGuaranteed(getAvailability(), node.name, name),
          ),
        )
      : new Set<string>()

    for (const [key, value] of configEntries) {
      const canCaptureIteration =
        iterationAvailable || (node.type === 'while' && (key === 'condition' || key === 'update'))

      visitValue(value, node, availableNodes, canCaptureIteration)
    }

    for (const [, captures] of reviewCaptureEntries) {
      if (captures.length > 0) {
        validateCaptureList(captures, node.range, node, availableNodes, iterationAvailable, true)
      }
    }

    if (node.subgraph) {
      diagnostics.push(
        ...validateTsCaptureRefs(
          {
            name: `${workflow.name}__${node.name}`,
            label: '',
            nodes: node.subgraph.nodes,
            edges: node.subgraph.edges,
            range: node.subgraph.range,
          },
          node.type === 'map' || node.type === 'fanout' || node.type === 'while',
          options,
        ),
      )
    }
  }

  return diagnostics
}

export function validateCaptureLocations(ast: SwirlsFile): Diagnostic[] {
  const diagnostics: Diagnostic[] = []

  const reject = (value: ConfigValue | undefined, owner: string): void => {
    if (value?.kind === 'ts_block' && value.captures?.length) {
      diagnostics.push(
        diag(`@ts capture lists are not supported in ${owner}; use context directly`, value.range),
      )
    }
  }

  for (const stream of ast.streams ?? []) {
    for (const version of stream.versions) {
      reject(version.condition, `stream "${stream.name}" condition`)
      reject(version.prepare, `stream "${stream.name}" prepare`)
    }
  }

  for (const view of ast.views ?? []) {
    reject(view.columns, `view "${view.name}" columns`)

    for (const column of view.computed) {
      reject(column.input, `view "${view.name}" computed input`)
      reject(column.output, `view "${view.name}" computed output`)
    }
  }

  for (const migration of ast.migrations ?? []) {
    reject(migration.operation, `migration "${migration.name}" operation`)
  }

  for (const trigger of ast.triggers ?? []) {
    reject(trigger.filter, `trigger "${trigger.name}" filter`)
  }

  for (const goal of ast.goals ?? []) {
    for (const inv of goal.invariants) {
      reject(inv.check, `goal "${goal.name}" invariant "${inv.name}"`)
    }

    for (const check of goal.ensure) {
      reject(check.check, `goal "${goal.name}" ensure "${check.name}"`)
    }

    for (const opt of goal.optimize) {
      if (opt.kind === 'custom') {
        reject(opt.score, `goal "${goal.name}" optimize "${opt.name}"`)
      }
    }
  }

  for (const swarm of ast.swarms ?? []) {
    reject(swarm.instructions, `swarm "${swarm.name}" instructions`)
  }

  for (const mock of ast.mocks ?? []) {
    reject(mock.handler, `mock "${mock.name}" handler`)
  }

  for (const playbook of ast.playbooks ?? []) {
    for (const c of playbook.cases) {
      reject(c.judge?.ts, `playbook "${playbook.name}" case "${c.name}" judge`)
    }
  }

  return diagnostics
}
