/**
 * The spelling of multi-word fields.
 *
 * Fields are written in snake_case (`max_tokens`). The AST and the deployment
 * definition name the same fields in camelCase (`maxTokens`), so
 * `normalizeFieldNames` rewrites the keys between the lexer and the parser and
 * no block parser has to know about the difference.
 *
 * The camelCase spelling is also still read from source. It is deprecated:
 * each use is returned, and the validator warns about it. To drop support,
 * report the uses as errors.
 *
 * Only keys listed in `FILE_SCOPE` are touched, each in the block it belongs
 * to. Keys an author chooses (headers, params, JSON Schema, secret names,
 * columns) are in no scope and always stay as written.
 */

import type { DeprecatedField } from './ast'
import { isKeyword, tokenize, type Token } from './lexer'

interface FieldScope {
  /** Multi-word fields of this block, by AST name. */
  readonly fields?: readonly string[]
  /** Nested blocks, whether written `name: {`, `name {` or `name label {`. */
  readonly children?: Readonly<Record<string, FieldScope>>
  /** Children that are blocks only without a colon; `name: {` is the author's data. */
  readonly dataWithColon?: readonly string[]
  /** The scope of a nested block whose name the author chooses. */
  readonly named?: FieldScope
}

const CONDITION: FieldScope = {
  fields: ['anyOf'],
  // `anyOf` lists conditions; any other key is a column holding an operator.
  get children() {
    return { anyOf: CONDITION }
  },
  named: { fields: ['notIn'] },
}

const FAILURE_POLICY: FieldScope = { fields: ['maxRetries', 'backoffMs', 'fallbackValue'] }

const REVIEW: FieldScope = {
  fields: [
    'allowPartial',
    'allowApproveWithErrors',
    'approvedOutput',
    'rejectedOutput',
    'onReject',
  ],
}

const NODE: FieldScope = {
  fields: [
    'inputSchema',
    'outputSchema',
    'failurePolicy',
    // ai
    'maxTokens',
    // email
    'replyTo',
    // map, fanout, while
    'maxItems',
    'maxIterations',
    // scrape
    'onlyMainContent',
    'maxAge',
    // search
    'includeDomains',
    'excludeDomains',
    'scrapeFormats',
    // parallel
    'searchQueries',
    'excerptsMaxCharsPerResult',
    'excerptsMaxCharsTotal',
    'fullContent',
    'entityType',
    'matchConditions',
    'matchLimit',
    'excludeList',
    'pollInterval',
    'pollIntervalUnit',
    'pollTimeout',
    'pollTimeoutUnit',
    // wait
    'secondsFromConfig',
    // shell, device
    'timeoutSeconds',
    'waitSeconds',
    // artifact
    'onViolation',
  ],
  get children() {
    return {
      failurePolicy: FAILURE_POLICY,
      options: { fields: ['aspectRatio'] },
      review: REVIEW,
      subgraph: WORKFLOW,
      body: WORKFLOW,
    }
  },
  // `body: { … }` is the payload of an http node.
  dataWithColon: ['body'],
}

const WORKFLOW: FieldScope = {
  fields: ['executionTokenTtl'],
  children: { root: NODE, node: NODE },
}

const SANDBOX: FieldScope = {
  fields: ['memoryMiB', 'diskGiB', 'autoStopMinutes', 'autoArchiveMinutes', 'autoDeleteMinutes'],
}

const PLAYBOOK_RUN: FieldScope = {
  children: { expect: { fields: ['notCalled'] }, judge: { fields: ['minScore'] } },
}

/** `allow <role> -> database <name> { where <Model>: { … } }` */
const GRANT: FieldScope = { named: CONDITION }

const SHELL_REGION: FieldScope = { fields: ['defaultState'] }

const FILE_SCOPE: FieldScope = {
  children: {
    workflow: WORKFLOW,
    graph: WORKFLOW,
    agent: {
      fields: ['maxTokens', 'maxSteps'],
      children: {
        sandbox: SANDBOX,
        wallet: { fields: ['maxPerCall'] },
        profile: { children: { sandbox: SANDBOX } },
      },
    },
    computer: { children: { resources: { fields: ['memoryMiB', 'diskGiB'] } } },
    operation: { fields: ['runAs', 'inputSchema', 'outputSchema'] },
    decision: { fields: ['inputSchema'] },
    app: {
      fields: ['privateDatabase', 'healthPath'],
      children: {
        shell: {
          children: { topbar: SHELL_REGION, leftbar: SHELL_REGION, rightbar: SHELL_REGION },
        },
      },
    },
    goal: { children: { invariant: { named: { fields: ['onViolation'] } } } },
    mock: { children: { review: { fields: ['formData'] } } },
    playbook: { children: { case: PLAYBOOK_RUN, eval: PLAYBOOK_RUN } },
    trigger: { children: { when: CONDITION } },
    policy: { children: { allow: GRANT, deny: GRANT } },
    database: {
      named: {
        children: {
          unique: { children: { where: CONDITION } },
          lock: { children: { when: CONDITION } },
        },
      },
    },
  },
}

/** `maxTokens` is `max_tokens`, and `memoryMiB` is `memory_mib`. */
function snakeCase(name: string): string {
  return name
    .replace(/[MG]iB$/, (unit) => `_${unit.toLowerCase()}`)
    .replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
}

function collectFieldNames(scope: FieldScope, seen = new Set<FieldScope>()): Set<string> {
  if (seen.has(scope)) {
    return new Set()
  }

  seen.add(scope)
  const names = new Set(scope.fields)

  for (const child of [
    ...Object.values(scope.children ?? {}),
    ...(scope.named ? [scope.named] : []),
  ]) {
    for (const name of collectFieldNames(child, seen)) {
      names.add(name)
    }
  }

  return names
}

const FIELD_NAMES: ReadonlySet<string> = collectFieldNames(FILE_SCOPE)

/**
 * How a field is written in source, given its AST name: for messages about a
 * key. A name that is not one of the renamed fields is returned unchanged.
 */
export function fieldNameInSource(name: string): string {
  return FIELD_NAMES.has(name) ? snakeCase(name) : name
}

const namesByScope = new WeakMap<FieldScope, ReadonlyMap<string, string>>()

/** The AST name of every field in `scope`, by its snake_case spelling. */
function namesBySource(scope: FieldScope): ReadonlyMap<string, string> {
  const known = namesByScope.get(scope)

  if (known) {
    return known
  }

  const names = new Map((scope.fields ?? []).map((name) => [snakeCase(name), name]))
  namesByScope.set(scope, names)
  return names
}

interface Frame {
  /** What the keys directly inside this `{ }` mean; absent when they are the author's data. */
  scope?: FieldScope
  /** The scope the next `{` opens. */
  next?: FieldScope
  /** The scope of the objects in this `[ ]`. */
  items?: FieldScope
}

/**
 * Rewrite field keys to their AST names, in place, and return each use of a
 * deprecated camelCase spelling. A rewritten token keeps its range, and the
 * spelling it had in `sourceValue`.
 */
export function normalizeFieldNames(tokens: readonly Token[]): DeprecatedField[] {
  const deprecated: DeprecatedField[] = []
  const frames: Frame[] = [{ scope: FILE_SCOPE }]
  let previous: Token['kind'] | undefined

  for (const [index, token] of tokens.entries()) {
    if (token.kind === 'block_comment') {
      continue
    }

    const before = previous
    previous = token.kind
    const frame = frames[frames.length - 1]

    if (!frame) {
      break
    }

    if (token.kind === 'lbrace') {
      frames.push({ scope: frame.next ?? frame.items })
      frame.next = undefined
      continue
    }

    if (token.kind === 'lbracket') {
      frames.push({ items: frame.next })
      frame.next = undefined
      continue
    }

    if (token.kind === 'rbrace' || token.kind === 'rbracket') {
      // A stray closer must not end the file's own scope.
      if (frames.length > 1) {
        frames.pop()
      }

      continue
    }

    const following = tokens[index + 1]?.kind

    // The value of the key before it, which therefore opens no block.
    if (before === 'colon' && following !== 'colon') {
      frame.next = undefined
      continue
    }

    const { scope } = frame
    const isWord = token.kind === 'identifier' || token.kind === 'keyword'

    if (!scope || (!isWord && token.kind !== 'string') || typeof token.value !== 'string') {
      continue
    }

    if (following === 'colon') {
      // A quoted key is always the author's.
      if (isWord) {
        const name = namesBySource(scope).get(token.value)

        if (name !== undefined) {
          token.sourceValue = token.value
          token.value = name
          token.kind = isKeyword(name) ? 'keyword' : 'identifier'
        } else if (scope.fields?.includes(token.value)) {
          deprecated.push({
            name: token.value,
            replacement: snakeCase(token.value),
            range: { ...token.range },
          })
        }
      }

      const isData = scope.dataWithColon?.includes(token.value) ?? false
      frame.next = isData ? undefined : (childScope(scope, token.value) ?? scope.named)
      continue
    }

    // `node`, in `node draft {`. The name after it does not start a new block.
    if (isWord && frame.next === undefined) {
      frame.next =
        childScope(scope, token.value) ?? (following === 'lbrace' ? scope.named : undefined)
    }
  }

  return deprecated
}

function childScope(scope: FieldScope, name: string): FieldScope | undefined {
  const { children } = scope
  return children && Object.hasOwn(children, name) ? children[name] : undefined
}

/** `source` with every deprecated camelCase field in snake_case, and nothing else changed. */
export function toSnakeCaseFields(source: string): string {
  let out = ''
  let copied = 0

  for (const { replacement, range } of normalizeFieldNames(tokenize(source))) {
    out += source.slice(copied, range.start.offset) + replacement
    copied = range.end.offset
  }

  return out + source.slice(copied)
}
