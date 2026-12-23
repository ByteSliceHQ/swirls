/**
 * Validates AI node config: root-level (model, prompt, etc.) and options (kind-specific only).
 */

import {
  type AIKind,
  aiAudioOptionsSchema,
  aiEmbedOptionsSchema,
  aiImageOptionsSchema,
  aiNodeConfigSchema,
  aiVideoOptionsSchema,
} from '@swirls/definition/schemas'
import {
  type ConfigValue,
  fieldNameInSource,
  type NodeDecl,
  type SourceRange,
} from '@swirls/language'

interface AiValidationDiagnostic {
  message: string
  range: SourceRange
  severity?: 'error' | 'warning'
}

/** The fields of an ai node's config in the definition, less `type`, which every node has. */
const ROOT_KEYS: readonly string[] = Object.keys(aiNodeConfigSchema.shape).filter(
  (key) => key !== 'type',
)

const rootKeySet = new Set(ROOT_KEYS)

/** Kind-specific keys allowed inside options (only these), read from the definition's schemas. */
const KIND_OPTIONS_KEYS: Record<AIKind, ReadonlySet<string>> = {
  text: new Set(),
  object: new Set(),
  image: new Set(Object.keys(aiImageOptionsSchema.shape)),
  audio: new Set(Object.keys(aiAudioOptionsSchema.shape)),
  video: new Set(Object.keys(aiVideoOptionsSchema.shape)),
  embed: new Set(Object.keys(aiEmbedOptionsSchema.shape)),
}

function isAiKind(kind: string): kind is AIKind {
  return Object.hasOwn(KIND_OPTIONS_KEYS, kind)
}

function getKindFromNode(node: NodeDecl): string | undefined {
  const cv = node.configFields.kind
  return cv && cv.kind === 'string' ? (cv.value as string) : undefined
}

function getOptionsFromNode(node: NodeDecl): Record<string, ConfigValue> | null {
  const cv = node.configFields.options

  if (!cv || cv.kind !== 'object') {
    return null
  }

  return cv.value
}

function getConfigFieldRange(node: NodeDecl, key: string): SourceRange | undefined {
  const cv = node.configFields[key]
  return cv?.range
}

/**
 * Returns validation diagnostics for all AI nodes in the given graph nodes.
 */
export function getAiNodeOptionsDiagnostics(nodes: NodeDecl[]): AiValidationDiagnostic[] {
  const out: AiValidationDiagnostic[] = []

  for (const node of nodes) {
    if (node.type !== 'ai') {
      continue
    }

    const kind = getKindFromNode(node)

    if (!kind) {
      continue
    }

    // An unknown kind is reported by the language's validator.
    if (!isAiKind(kind)) {
      continue
    }

    const allowedOptions = KIND_OPTIONS_KEYS[kind]

    for (const key of Object.keys(node.configFields)) {
      if (key === 'type' || key === 'label' || key === 'description') {
        continue
      }

      if (!rootKeySet.has(key)) {
        const range = getConfigFieldRange(node, key)

        if (range) {
          out.push({
            message: `Unknown property "${fieldNameInSource(key)}" for ai node. Root-level allowed: ${ROOT_KEYS.map(fieldNameInSource).join(', ')}`,
            range,
            severity: 'error',
          })
        }
      }
    }

    if (!('prompt' in node.configFields)) {
      out.push({
        message: `AI kind "${kind}" requires "prompt" at root level`,
        range: node.range,
        severity: 'error',
      })
    }

    const options = getOptionsFromNode(node)

    if (options) {
      for (const key of Object.keys(options)) {
        if (!allowedOptions.has(key)) {
          const cv = options[key]
          const allowed = [...allowedOptions].map(fieldNameInSource).sort()
          const allowedStr = allowed.length > 0 ? allowed.join(', ') : 'none (omit options)'

          out.push({
            message: `Unknown option "${fieldNameInSource(key)}" for ai kind "${kind}". Kind-specific options: ${allowedStr}`,
            range: cv.range,
            severity: 'error',
          })
        }
      }
    }
  }

  return out
}
