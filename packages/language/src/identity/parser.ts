import type { SourceRange } from '../ast'
import type { Token } from '../lexer'
import type { ResourceParserDelegate } from '../parser-delegate'
import type { IdentityClaimDecl, IdentityDecl } from './ast'

function rangeFromTokens(start: Token, end: Token): SourceRange {
  return {
    start: { ...start.range.start },
    end: { ...end.range.end },
  }
}

function parseClaims(
  d: ResourceParserDelegate,
  owner: string,
): { claims: IdentityClaimDecl[]; range?: SourceRange } {
  const token = d.peek()
  const value = token ? d.parseConfigValue(token) : undefined

  if (!value || value.kind !== 'array') {
    d.error(`Identity "${owner}" claims must be a list, for example claims: [org_id]`, token)
    return { claims: [] }
  }

  const claims: IdentityClaimDecl[] = []

  for (const item of value.value) {
    if (item.kind !== 'string') {
      d.error(`Identity "${owner}" claims must be names, for example claims: [org_id]`, token)
      continue
    }

    claims.push({ name: item.value, range: item.range })
  }

  return { claims, range: value.range }
}

/** Parse `identity <name> { label?: …; description?: …; claims: […] }`. */
export function parseIdentityBlock(
  d: ResourceParserDelegate,
  docComment?: string,
): IdentityDecl | null {
  const start = d.expect('keyword')

  if (!start || start.value !== 'identity') {
    return null
  }

  const nameToken = d.advance()

  if (!nameToken || nameToken.kind !== 'identifier') {
    d.error('Expected identity block name', nameToken)
    d.skipToNextBlock()
    return null
  }

  const name = nameToken.value as string

  if (!d.expect('lbrace')) {
    d.error('Expected {', d.peek())
    d.skipToNextBlock()
    return null
  }

  let label: string | undefined
  let description: string | undefined
  let claims: IdentityClaimDecl[] = []
  let claimsRange: SourceRange | undefined
  const seenKeys = new Set<string>()

  while (!d.eof()) {
    const token = d.peek()

    if (!token || token.kind === 'rbrace') {
      break
    }

    if (token.kind === 'block_comment') {
      d.advance()
      continue
    }

    const key = d.parsePropertyKey()

    if (!key) {
      break
    }

    if (seenKeys.has(key)) {
      d.error(`Duplicate identity property "${key}"`, token)
    }

    seenKeys.add(key)

    if (!d.expect('colon')) {
      d.error('Expected :', d.peek() ?? token)
      break
    }

    if (key === 'claims') {
      const parsed = parseClaims(d, name)
      claims = parsed.claims
      claimsRange = parsed.range ?? token.range
      continue
    }

    if (key === 'label' || key === 'description') {
      const valueToken = d.peek()
      const value = d.parseValue()

      if (typeof value !== 'string') {
        d.error(`Identity ${key} must be a quoted string`, valueToken)
      } else if (key === 'label') {
        label = value
      } else {
        description = value
      }

      continue
    }

    d.error(
      key === 'issuer' || key === 'audience' || key === 'jwks_uri'
        ? `An identity does not hold "${key}": which provider answers to "${name}" is set where the files are deployed, per environment`
        : `Unknown identity property "${key}"`,
      token,
    )

    d.parseValue()
  }

  const closing = d.expect('rbrace')

  if (!closing) {
    d.error('Expected } to close identity block', d.peek() ?? start)
  }

  return {
    name,
    label,
    description,
    claims,
    claimsRange,
    docComment,
    range: rangeFromTokens(start, closing ?? nameToken),
  }
}
