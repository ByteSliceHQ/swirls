import type { JsonBlockInfo, JsonSchemaLiteral } from '../ast'
import type { Token } from '../lexer'
import { parseShape, ShapeSyntaxError } from './shape'

export function isSchemaBlockToken(
  token: Token | null | undefined,
): token is Token & { fencedLang: 'json' | 'shape' } {
  return (
    token?.kind === 'fenced_block' && (token.fencedLang === 'json' || token.fencedLang === 'shape')
  )
}

export function parseSchemaBlockToken(token: Token): {
  schema: JsonSchemaLiteral
  block?: JsonBlockInfo
} {
  const code = token.fencedContent ?? ''
  const block = schemaBlockInfoFromToken(token)

  if (token.fencedLang === 'shape') {
    return { schema: parseShape(code), block }
  }

  const parsed: unknown = JSON.parse(code || '{}')

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Schema @json block must be a JSON object')
  }

  return { schema: parsed as JsonSchemaLiteral, block }
}

export function schemaBlockInfoFromToken(token: Token): JsonBlockInfo | undefined {
  return token.fencedContentRange
    ? {
        code: token.fencedContent ?? '',
        innerRange: {
          start: { ...token.fencedContentRange.start },
          end: { ...token.fencedContentRange.end },
        },
        lang: token.fencedLang === 'shape' ? ('shape' as const) : ('json' as const),
      }
    : undefined
}

export function schemaBlockErrorMessage(token: Token, field = 'schema', error?: unknown): string {
  if (token.fencedLang === 'shape') {
    const detail = error instanceof ShapeSyntaxError ? `: ${error.message}` : ''
    return `Invalid @shape in ${field} block${detail}`
  }

  return `Invalid JSON in ${field} block`
}
