/**
 * What an ai node outputs, and what its `prompt` may return, as TypeScript type
 * strings. Both follow from the node's `kind`.
 */

import ts from 'typescript'

import { aiKindSchema } from '@swirls/definition/schemas'
import type { ConfigValue, NodeDecl } from '@swirls/language'

import { SWIRLS_FILE_HANDLE_TS } from './emitted-ts-literals'

/** One embedding. */
const EMBED_VECTOR_TS = 'number[]'

/** One embedding per string of the prompt, in order. */
const EMBED_VECTORS_TS = 'number[][]'

/** What a prompt returns, as far as its source shows: one string, a list, or not known. */
type PromptShape = 'string' | 'list' | 'unknown'

function aiKindOf(node: NodeDecl) {
  const kindCv = node.configFields.kind
  const parsed = aiKindSchema.safeParse(kindCv?.kind === 'string' ? kindCv.value : undefined)

  return parsed.success ? parsed.data : undefined
}

/**
 * The shape of one returned expression, read from its syntax alone: an array
 * literal is a list; a string literal, a template, or a `+` with a string on
 * either side is a string. Anything else (a variable, a call, a property) is
 * not known without the type checker.
 */
function expressionShape(expression: ts.Expression | undefined): PromptShape {
  if (!expression) {
    return 'unknown'
  }

  if (ts.isParenthesizedExpression(expression)) {
    return expressionShape(expression.expression)
  }

  if (ts.isArrayLiteralExpression(expression)) {
    return 'list'
  }

  if (ts.isStringLiteralLike(expression) || ts.isTemplateExpression(expression)) {
    return 'string'
  }

  if (ts.isConditionalExpression(expression)) {
    const whenTrue = expressionShape(expression.whenTrue)

    return whenTrue === expressionShape(expression.whenFalse) ? whenTrue : 'unknown'
  }

  if (
    ts.isBinaryExpression(expression) &&
    expression.operatorToken.kind === ts.SyntaxKind.PlusToken &&
    (expressionShape(expression.left) === 'string' ||
      expressionShape(expression.right) === 'string')
  ) {
    return 'string'
  }

  return 'unknown'
}

/** The shape every `return` of an `@ts` body agrees on. Returns of nested functions are not its own. */
function tsBlockShape(code: string): PromptShape {
  const source = ts.createSourceFile(
    'prompt.ts',
    `async function __prompt() {\n${code}\n}`,
    ts.ScriptTarget.Latest,
    false,
  )

  const [wrapper, ...rest] = source.statements

  if (!wrapper || rest.length > 0 || !ts.isFunctionDeclaration(wrapper) || !wrapper.body) {
    return 'unknown'
  }

  const shapes = new Set<PromptShape>()

  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) {
      return
    }

    if (ts.isReturnStatement(node)) {
      shapes.add(expressionShape(node.expression))

      return
    }

    ts.forEachChild(node, visit)
  }

  ts.forEachChild(wrapper.body, visit)

  const [only, ...others] = shapes

  return only !== undefined && others.length === 0 ? only : 'unknown'
}

function promptShape(prompt: ConfigValue | undefined): PromptShape {
  if (prompt?.kind === 'string') {
    return 'string'
  }

  if (prompt?.kind === 'ts_block') {
    return tsBlockShape(prompt.code)
  }

  return 'unknown'
}

/**
 * An image node outputs one file handle, or a list of them when `options.n` is
 * above 1. Both when `n` is not a number written in the file.
 */
function imageOutputType(node: NodeDecl): string {
  const options = node.configFields.options

  if (!options) {
    return SWIRLS_FILE_HANDLE_TS
  }

  if (options.kind === 'object') {
    const n = options.value.n

    if (!n) {
      return SWIRLS_FILE_HANDLE_TS
    }

    if (n.kind === 'number') {
      return n.value > 1 ? `${SWIRLS_FILE_HANDLE_TS}[]` : SWIRLS_FILE_HANDLE_TS
    }
  }

  return `${SWIRLS_FILE_HANDLE_TS} | ${SWIRLS_FILE_HANDLE_TS}[]`
}

/**
 * An embed node outputs one vector for a prompt that returns a string and a
 * list of vectors for one that returns a list of strings. Both when the
 * prompt's source does not show which.
 */
function embedOutputType(node: NodeDecl): string {
  const shape = promptShape(node.configFields.prompt)

  switch (shape) {
    case 'string':
      return EMBED_VECTOR_TS
    case 'list':
      return EMBED_VECTORS_TS
    case 'unknown':
      return `${EMBED_VECTOR_TS} | ${EMBED_VECTORS_TS}`

    default: {
      const exhaustive: never = shape
      return exhaustive
    }
  }
}

/**
 * The type of an ai node's output when the node declares no schema, or
 * undefined when the kind does not fix one (`object`, whose output is its
 * schema, and a kind the definition does not have).
 */
export function aiOutputTypeString(node: NodeDecl): string | undefined {
  const kind = aiKindOf(node)

  switch (kind) {
    case undefined:
    case 'object':
      return undefined
    case 'text':
      return 'string'
    case 'image':
      return imageOutputType(node)
    case 'audio':
    case 'video':
      return SWIRLS_FILE_HANDLE_TS
    case 'embed':
      return embedOutputType(node)

    default: {
      const exhaustive: never = kind
      return exhaustive
    }
  }
}

/** What an ai node's `prompt` may return: a string, or for an embed node a string or a list of strings. */
export function aiPromptReturnTypeString(node: NodeDecl): string {
  return aiKindOf(node) === 'embed' ? 'string | string[]' : 'string'
}
