/**
 * Parsing for `computer` top-level blocks. Called from the main parser via delegation.
 */

import type { SourceRange } from '../ast'
import { readDurationValue } from '../duration'
import { fieldNameInSource } from '../field-names'
import type { Token } from '../lexer'
import type { ResourceParserDelegate } from '../parser-delegate'
import type {
  ComputerDecl,
  ComputerEgressHost,
  ComputerEgressSecretDecl,
  ComputerHarnessDecl,
  ComputerRepoDecl,
  ComputerResourcesDecl,
  ComputerSoftwarePin,
} from './ast'

function rangeFromTokens(start: Token, end: Token): SourceRange {
  return {
    start: { ...start.range.start },
    end: { ...end.range.end },
  }
}

/**
 * A software key is a bare name (`gh`) or a quoted one (`"claude-code"`).
 * Flox package names can contain `-`, which a bare identifier cannot.
 */
function parseSoftwarePackageName(d: ResourceParserDelegate): string | null {
  const t = d.peek()

  if (t?.kind === 'string' && typeof t.value === 'string') {
    d.advance()
    return t.value
  }

  return d.parsePropertyKey()
}

function parseSoftwarePins(d: ResourceParserDelegate): ComputerSoftwarePin[] | null {
  if (!d.expect('lbrace')) {
    d.error('software: expected {', d.peek())
    return null
  }

  const pins: ComputerSoftwarePin[] = []

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    const keyTok = t
    const key = parseSoftwarePackageName(d)

    if (!key) {
      break
    }

    if (!d.expect('colon')) {
      d.error('Expected : after software package name', d.peek())
      break
    }

    const valTok = d.peek()

    if (valTok?.kind === 'string') {
      d.advance()

      pins.push({
        packageName: key,
        pin: valTok.value as string,
        range: valTok.range,
      })

      continue
    }

    d.error(`software pin for "${key}" must be a non-empty quoted string`, valTok ?? keyTok)

    if (valTok) {
      d.parseValue()
    }
  }

  d.expect('rbrace')
  return pins
}

function parseResources(
  d: ResourceParserDelegate,
  valueStart: Token,
): ComputerResourcesDecl | null {
  if (!d.expect('lbrace')) {
    d.error('resources: expected {', d.peek())
    return null
  }

  let cpus: number | undefined
  let cpusRange: SourceRange | undefined
  let memoryMiB: number | undefined
  let memoryMiBRange: SourceRange | undefined
  let diskGiB: number | undefined
  let diskGiBRange: SourceRange | undefined

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    const key = d.parsePropertyKey()

    if (!key) {
      break
    }

    if (!d.expect('colon')) {
      d.error('Expected : after resources key', d.peek())
      break
    }

    const valTok = d.peek()
    const val = d.parseValue()

    if (key !== 'cpus' && key !== 'memoryMiB' && key !== 'diskGiB') {
      d.error(`Unknown computer resources property "${key}"`, t)
      continue
    }

    if (typeof val !== 'number') {
      d.error(`resources.${fieldNameInSource(key)} must be a number`, valTok)
      continue
    }

    const range = valTok?.range

    if (key === 'cpus') {
      cpus = val
      cpusRange = range
    } else if (key === 'memoryMiB') {
      memoryMiB = val
      memoryMiBRange = range
    } else {
      diskGiB = val
      diskGiBRange = range
    }
  }

  const endTok = d.expect('rbrace') ?? d.peek() ?? valueStart
  return {
    cpus,
    cpusRange,
    memoryMiB,
    memoryMiBRange,
    diskGiB,
    diskGiBRange,
    range: rangeFromTokens(valueStart, endTok),
  }
}

function parseDiskList(d: ResourceParserDelegate): {
  names: string[]
  ranges: SourceRange[]
} | null {
  if (!d.expect('lbracket')) {
    d.error('disks: expected [', d.peek())
    return null
  }

  const names: string[] = []
  const ranges: SourceRange[] = []

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbracket') {
      break
    }

    if (t.kind === 'block_comment') {
      d.advance()
      continue
    }

    if (t.kind === 'identifier' || t.kind === 'keyword') {
      const tok = d.advance()

      if (!tok) {
        break
      }

      names.push(tok.value as string)
      ranges.push(tok.range)
    } else {
      d.error('Expected disk block name', t)
      d.skipToNextBlock()
      return null
    }

    d.expect('comma')
  }

  if (!d.expect('rbracket')) {
    d.error('Expected ] after disks list', d.peek())
    return null
  }

  return { names, ranges }
}

const HARNESS_KEYS = ['type', 'provider'] as const

type HarnessKey = (typeof HARNESS_KEYS)[number]

function isHarnessKey(value: string): value is HarnessKey {
  return HARNESS_KEYS.some((key) => key === value)
}

function formatAllowed(names: readonly string[]): string {
  return names.join(', ')
}

/** A bare name such as `coding` or `codex`. Keywords count, since `type` is one. */
function bareName(token: Token | null): string | null {
  if (
    token &&
    (token.kind === 'identifier' || token.kind === 'keyword') &&
    typeof token.value === 'string'
  ) {
    return token.value
  }

  return null
}

/**
 * Consume one authored value. Bare names are taken directly; anything else goes
 * through `parseValue`, except a closing brace or comma, which belong to the
 * enclosing block.
 */
function skipHarnessValue(d: ResourceParserDelegate): void {
  const t = d.peek()

  if (!t || t.kind === 'rbrace' || t.kind === 'comma') {
    return
  }

  if (bareName(t) !== null) {
    d.advance()
    return
  }

  d.parseValue()
}

/**
 * Parse `harness: { type: coding, provider: codex }`. Values are bare names,
 * which `parseValue` cannot read because it rejects bare identifiers. Which
 * names exist is the runtime's decision, so that is checked by the validator
 * against the host's harness catalog. Returns null when the block is
 * incomplete; each problem is reported as an error.
 */
function parseHarness(d: ResourceParserDelegate, harnessKey: Token): ComputerHarnessDecl | null {
  if (!d.expect('lbrace')) {
    d.error('harness: expected { type: coding, provider: <name> }', d.peek() ?? harnessKey)
    skipHarnessValue(d)
    return null
  }

  let type: string | undefined
  let typeRange: SourceRange | undefined
  let provider: string | undefined
  let providerRange: SourceRange | undefined
  const seen = new Set<HarnessKey>()
  let valid = true

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    const key = d.parsePropertyKey()

    if (!key) {
      d.error('Expected harness property name', t)
      valid = false
      break
    }

    if (!d.expect('colon')) {
      d.error(`Expected : after harness property "${key}"`, d.peek())
      valid = false
      break
    }

    const valTok = d.peek()
    const value = bareName(valTok)
    skipHarnessValue(d)

    if (!isHarnessKey(key)) {
      d.error(`Unknown harness property "${key}"; expected ${formatAllowed(HARNESS_KEYS)}`, t)
      valid = false
      continue
    }

    if (seen.has(key)) {
      d.error(`Duplicate harness property "${key}"`, t)
      valid = false
      continue
    }

    seen.add(key)

    if (value === null) {
      d.error(`harness.${key} must be a bare name, not a quoted string`, valTok ?? t)
      valid = false
      continue
    }

    if (key === 'type') {
      type = value
      typeRange = valTok?.range
    } else {
      provider = value
      providerRange = valTok?.range
    }
  }

  const endTok = d.expect('rbrace')

  if (!endTok) {
    d.error('Expected } after harness block', d.peek())
    return null
  }

  if (!seen.has('type')) {
    d.error('harness requires "type"', harnessKey)
    valid = false
  }

  if (!seen.has('provider')) {
    d.error('harness requires "provider"', harnessKey)
    valid = false
  }

  if (
    !valid ||
    type === undefined ||
    typeRange === undefined ||
    provider === undefined ||
    providerRange === undefined
  ) {
    return null
  }

  return {
    type,
    typeRange,
    provider,
    providerRange,
    range: rangeFromTokens(harnessKey, endTok),
  }
}

/** Keys of a `repos:` entry written as an object. */
export const COMPUTER_REPO_KEYS = [
  'repo',
  'path',
  'ref',
  'access',
  'title',
  'depth',
  'submodules',
  'lfs',
] as const

type ComputerRepoKey = (typeof COMPUTER_REPO_KEYS)[number]

function isComputerRepoKey(value: string): value is ComputerRepoKey {
  return COMPUTER_REPO_KEYS.some((key) => key === value)
}

/** Skip one value, leaving a closing bracket or brace for the caller. */
function skipEntryValue(d: ResourceParserDelegate): void {
  const t = d.peek()

  if (!t || t.kind === 'rbrace' || t.kind === 'rbracket' || t.kind === 'comma') {
    return
  }

  if (bareName(t) !== null) {
    d.advance()
    return
  }

  d.parseValue()
}

/** `self` or a quoted repository name, as an entry or as the value of `repo:`. */
function parseRepoName(d: ResourceParserDelegate, at: Token): ComputerRepoDecl['repo'] | null {
  const tok = d.peek()

  if (tok?.kind === 'string' && typeof tok.value === 'string') {
    d.advance()
    return { value: { kind: 'named', name: tok.value }, range: tok.range }
  }

  const bare = bareName(tok)

  if (bare === 'self' && tok) {
    d.advance()
    return { value: { kind: 'self' }, range: tok.range }
  }

  if (bare !== null && tok) {
    d.advance()

    d.error(
      `repos: write the repository name in quotes ("${bare}"), or self for the repository this file is in`,
      tok,
    )

    return null
  }

  d.error('repos: expected a quoted repository name or self', tok ?? at)
  skipEntryValue(d)
  return null
}

/** A quoted string value inside a `repos:` entry. */
function parseRepoString(
  d: ResourceParserDelegate,
  key: string,
): { value: string; range: SourceRange } | null {
  const tok = d.peek()

  if (tok?.kind === 'string' && typeof tok.value === 'string') {
    d.advance()
    return { value: tok.value, range: tok.range }
  }

  d.error(`repos: ${key} must be a quoted string`, tok)
  skipEntryValue(d)
  return null
}

/** A bare word value inside a `repos:` entry (`access: change`). */
function parseRepoWord(
  d: ResourceParserDelegate,
  key: string,
): { value: string; range: SourceRange } | null {
  const tok = d.peek()
  const bare = bareName(tok)

  if (bare !== null && tok) {
    d.advance()
    return { value: bare, range: tok.range }
  }

  if (tok?.kind === 'string' && typeof tok.value === 'string') {
    d.advance()
    d.error(`repos: ${key} takes a bare word, not a quoted string; write ${key}: ${tok.value}`, tok)
    return null
  }

  d.error(`repos: ${key} must be a bare word`, tok)
  skipEntryValue(d)
  return null
}

function parseRepoBoolean(
  d: ResourceParserDelegate,
  key: string,
): { value: boolean; range: SourceRange } | null {
  const tok = d.peek()

  if (tok?.kind === 'boolean' && typeof tok.value === 'boolean') {
    d.advance()
    return { value: tok.value, range: tok.range }
  }

  d.error(`repos: ${key} must be true or false`, tok)
  skipEntryValue(d)
  return null
}

/** `ref: deployed`, `ref: head`, or a quoted branch or commit. */
function parseRepoRef(d: ResourceParserDelegate): ComputerRepoDecl['ref'] | null {
  const tok = d.peek()

  if (tok?.kind === 'string' && typeof tok.value === 'string') {
    d.advance()
    return { value: { text: tok.value, bare: false }, range: tok.range }
  }

  const bare = bareName(tok)

  if (bare !== null && tok) {
    d.advance()
    return { value: { text: bare, bare: true }, range: tok.range }
  }

  d.error('repos: ref must be deployed, head, or a quoted branch or commit', tok)
  skipEntryValue(d)
  return null
}

function parseRepoObject(d: ResourceParserDelegate, open: Token): ComputerRepoDecl | null {
  d.advance()

  const seen = new Set<ComputerRepoKey>()
  let repo: ComputerRepoDecl['repo'] | null = null
  const entry: Omit<ComputerRepoDecl, 'repo' | 'short' | 'range'> = {}
  let valid = true

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace' || t.kind === 'rbracket') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    const key = d.parsePropertyKey()

    if (!key) {
      d.error('repos: expected a key such as repo, path or access', t)
      d.advance()
      valid = false
      continue
    }

    if (!d.expect('colon')) {
      d.error(`repos: expected : after ${key}`, d.peek())
      valid = false
      continue
    }

    if (!isComputerRepoKey(key)) {
      d.error(
        `Unknown repos property "${key}"; expected one of ${COMPUTER_REPO_KEYS.join(', ')}`,
        t,
      )

      skipEntryValue(d)
      valid = false
      continue
    }

    if (seen.has(key)) {
      d.error(`repos: "${key}" is written twice in one entry`, t)
      skipEntryValue(d)
      valid = false
      continue
    }

    seen.add(key)

    switch (key) {
      case 'repo': {
        repo = parseRepoName(d, t)
        break
      }

      case 'path':

      case 'title': {
        const value = parseRepoString(d, key)

        if (value) {
          entry[key] = value
        }

        break
      }

      case 'access':

      case 'depth': {
        const value = parseRepoWord(d, key)

        if (value) {
          entry[key] = value
        }

        break
      }

      case 'submodules':

      case 'lfs': {
        const value = parseRepoBoolean(d, key)

        if (value) {
          entry[key] = value
        }

        break
      }

      case 'ref': {
        const value = parseRepoRef(d)

        if (value) {
          entry.ref = value
        }

        break
      }
    }
  }

  const close = d.expect('rbrace')

  if (!close) {
    d.error('repos: expected } to close the entry', d.peek())
    return null
  }

  if (!seen.has('repo')) {
    d.error('repos: an entry needs repo, a quoted repository name or self', open)
    return null
  }

  if (!repo || !valid) {
    return null
  }

  return { repo, short: false, ...entry, range: rangeFromTokens(open, close) }
}

function parseRepoList(d: ResourceParserDelegate, key: Token): ComputerRepoDecl[] | null {
  if (!d.expect('lbracket')) {
    d.error('repos: expected [', d.peek() ?? key)
    skipEntryValue(d)
    return null
  }

  const repos: ComputerRepoDecl[] = []

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbracket') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    if (t.kind === 'lbrace') {
      const entry = parseRepoObject(d, t)

      if (entry) {
        repos.push(entry)
      }

      continue
    }

    const before = t
    const repo = parseRepoName(d, t)

    if (repo) {
      repos.push({ repo, short: true, range: repo.range })
    } else if (d.peek() === before) {
      d.advance()
    }
  }

  if (!d.expect('rbracket')) {
    d.error('Expected ] after repos list', d.peek())
    return null
  }

  return repos
}

/** `block.VAR`: the secret an egress host may receive. */
function parseEgressSecretRef(
  d: ResourceParserDelegate,
  at: Token,
): { block: string; variable: string; range: SourceRange } | null {
  const first = d.peek()
  const block = bareName(first)

  if (block === null || !first) {
    d.error(
      'egress: secret must be written as block.VARIABLE, such as model_keys.OPENAI_API_KEY',
      first ?? at,
    )

    skipEntryValue(d)
    return null
  }

  d.advance()

  if (d.peek()?.kind !== 'dot') {
    d.error(
      `egress: secret must name a variable of the block, as in ${block}.VARIABLE`,
      d.peek() ?? first,
    )

    skipEntryValue(d)
    return null
  }

  d.advance()
  const last = d.peek()
  const variable = bareName(last)

  if (variable === null || !last) {
    d.error(`egress: expected a variable name after ${block}.`, last ?? first)
    skipEntryValue(d)
    return null
  }

  d.advance()

  return { block, variable, range: rangeFromTokens(first, last) }
}

const EGRESS_SECRET_KEYS = ['secret', 'header', 'format'] as const

type EgressSecretKey = (typeof EGRESS_SECRET_KEYS)[number]

function isEgressSecretKey(value: string): value is EgressSecretKey {
  return EGRESS_SECRET_KEYS.some((key) => key === value)
}

/** `{ secret: block.VAR, header: "authorization", format: bearer }`. */
function parseEgressSecret(
  d: ResourceParserDelegate,
  open: Token,
): ComputerEgressSecretDecl | null {
  d.advance()

  const seen = new Set<EgressSecretKey>()
  let ref: { block: string; variable: string; range: SourceRange } | null = null

  const entry: Pick<ComputerEgressSecretDecl, 'header' | 'headerRange' | 'format' | 'formatRange'> =
    {}

  let valid = true

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace' || t.kind === 'rbracket') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    const key = d.parsePropertyKey()

    if (!key) {
      d.error('egress: expected secret, header or format', t)
      d.advance()
      valid = false
      continue
    }

    if (!d.expect('colon')) {
      d.error(`egress: expected : after ${key}`, d.peek())
      valid = false
      continue
    }

    if (!isEgressSecretKey(key)) {
      d.error(
        `Unknown egress secret property "${key}"; expected one of ${EGRESS_SECRET_KEYS.join(', ')}`,
        t,
      )

      skipEntryValue(d)
      valid = false
      continue
    }

    if (seen.has(key)) {
      d.error(`egress: "${key}" is written twice in one secret`, t)
      skipEntryValue(d)
      valid = false
      continue
    }

    seen.add(key)

    if (key === 'secret') {
      ref = parseEgressSecretRef(d, t)
      continue
    }

    const tok = d.peek()

    if (key === 'header') {
      if (tok?.kind === 'string' && typeof tok.value === 'string') {
        d.advance()
        entry.header = tok.value
        entry.headerRange = tok.range
      } else {
        d.error('egress: header must be a quoted header name, such as "authorization"', tok ?? t)
        skipEntryValue(d)
        valid = false
      }

      continue
    }

    const word = bareName(tok)

    if (word !== null && tok) {
      d.advance()
      entry.format = word
      entry.formatRange = tok.range
    } else {
      d.error('egress: format must be bearer or plain', tok ?? t)
      skipEntryValue(d)
      valid = false
    }
  }

  const close = d.expect('rbrace')

  if (!close) {
    d.error('egress: expected } to close the secret', d.peek())
    return null
  }

  if (!seen.has('secret')) {
    d.error('egress: each secret needs secret: block.VARIABLE', open)
    return null
  }

  if (!seen.has('header')) {
    d.error('egress: each secret needs header, the request header its value goes in', open)
    return null
  }

  if (!ref || !valid) {
    return null
  }

  return {
    block: ref.block,
    variable: ref.variable,
    secretRange: ref.range,
    ...entry,
    range: rangeFromTokens(open, close),
  }
}

/** `secrets: [ { ... }, ... ]` inside an egress entry. */
function parseEgressSecretList(
  d: ResourceParserDelegate,
  at: Token,
): ComputerEgressSecretDecl[] | null {
  if (!d.expect('lbracket')) {
    d.error(
      'egress: secrets expected [ { secret: block.VARIABLE, header: "..." } ]',
      d.peek() ?? at,
    )

    skipEntryValue(d)
    return null
  }

  const secrets: ComputerEgressSecretDecl[] = []
  let valid = true

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbracket') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    if (t.kind === 'lbrace') {
      const secret = parseEgressSecret(d, t)

      if (secret) {
        secrets.push(secret)
      } else {
        valid = false
      }

      continue
    }

    d.error('egress: each secret is { secret: block.VARIABLE, header: "...", format: bearer }', t)
    valid = false
    const before = d.peek()
    skipEntryValue(d)

    if (d.peek() === before) {
      d.advance()
    }
  }

  if (!d.expect('rbracket')) {
    d.error('Expected ] after egress secrets', d.peek())
    return null
  }

  return valid ? secrets : null
}

const EGRESS_ENTRY_KEYS = ['host', 'secrets'] as const

type EgressEntryKey = (typeof EGRESS_ENTRY_KEYS)[number]

function isEgressEntryKey(value: string): value is EgressEntryKey {
  return EGRESS_ENTRY_KEYS.some((key) => key === value)
}

/** `{ host: "api.example.com", secrets: [...] }`. */
function parseEgressObject(d: ResourceParserDelegate, open: Token): ComputerEgressHost | null {
  d.advance()

  const seen = new Set<EgressEntryKey>()
  let host: string | null = null
  let secrets: ComputerEgressSecretDecl[] | null = null
  let valid = true

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace' || t.kind === 'rbracket') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    const key = d.parsePropertyKey()

    if (!key) {
      d.error('egress: expected host or secrets', t)
      d.advance()
      valid = false
      continue
    }

    if (!d.expect('colon')) {
      d.error(`egress: expected : after ${key}`, d.peek())
      valid = false
      continue
    }

    if (!isEgressEntryKey(key)) {
      d.error(
        `Unknown egress property "${key}"; expected one of ${EGRESS_ENTRY_KEYS.join(', ')}`,
        t,
      )

      skipEntryValue(d)
      valid = false
      continue
    }

    if (seen.has(key)) {
      d.error(`egress: "${key}" is written twice in one entry`, t)
      skipEntryValue(d)
      valid = false
      continue
    }

    seen.add(key)

    if (key === 'host') {
      const tok = d.peek()

      if (tok?.kind === 'string' && typeof tok.value === 'string') {
        d.advance()
        host = tok.value
      } else {
        d.error('egress: host must be a quoted string, such as "api.example.com"', tok ?? t)
        skipEntryValue(d)
        valid = false
      }

      continue
    }

    secrets = parseEgressSecretList(d, t)

    if (secrets === null) {
      valid = false
    }
  }

  const close = d.expect('rbrace')

  if (!close) {
    d.error('egress: expected } to close the entry', d.peek())
    return null
  }

  if (!seen.has('host')) {
    d.error('egress: an entry needs host, a quoted host name', open)
    return null
  }

  if (host === null || !valid) {
    return null
  }

  return { host, secrets: secrets ?? [], range: rangeFromTokens(open, close) }
}

function parseEgressList(d: ResourceParserDelegate, key: Token): ComputerEgressHost[] | null {
  if (!d.expect('lbracket')) {
    d.error('egress: expected [ "host", ... ]', d.peek() ?? key)
    skipEntryValue(d)
    return null
  }

  const hosts: ComputerEgressHost[] = []

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbracket') {
      break
    }

    if (t.kind === 'block_comment' || t.kind === 'comma') {
      d.advance()
      continue
    }

    if (t.kind === 'string' && typeof t.value === 'string') {
      d.advance()
      hosts.push({ host: t.value, range: t.range })
      continue
    }

    if (t.kind === 'lbrace') {
      const entry = parseEgressObject(d, t)

      if (entry) {
        hosts.push(entry)
      }

      continue
    }

    d.error(
      'egress: each entry must be a quoted host, such as "api.example.com", or { host: "...", secrets: [...] }',
      t,
    )

    const before = d.peek()
    skipEntryValue(d)

    if (d.peek() === before) {
      d.advance()
    }
  }

  if (!d.expect('rbracket')) {
    d.error('Expected ] after egress list', d.peek())
    return null
  }

  return hosts
}

export function parseComputerBlock(
  d: ResourceParserDelegate,
  docComment: string | undefined,
): ComputerDecl | null {
  const start = d.expect('keyword')

  if (!start || (start.value as string) !== 'computer') {
    return null
  }

  const nameTok = d.advance()

  if (!nameTok || nameTok.kind !== 'identifier') {
    d.error('Expected computer block name', nameTok)
    d.skipToNextBlock()
    return null
  }

  if (!d.expect('lbrace')) {
    d.error('Expected {', d.peek())
    d.skipToNextBlock()
    return null
  }

  let label: string | undefined
  let description: string | undefined
  let software: ComputerSoftwarePin[] | undefined
  let disks: string[] | undefined
  let disksRanges: SourceRange[] | undefined
  let resources: ComputerResourcesDecl | undefined
  let harness: ComputerHarnessDecl | undefined
  let harnessSeen = false

  const lifecycle: Pick<
    ComputerDecl,
    | 'repos'
    | 'reposKeyRange'
    | 'egress'
    | 'egressKeyRange'
    | 'idle'
    | 'idleKeyRange'
    | 'keep'
    | 'keepKeyRange'
  > = {}

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace') {
      break
    }

    if (t.kind === 'block_comment') {
      d.advance()
      continue
    }

    const key = d.parsePropertyKey()

    if (!key) {
      break
    }

    if (!d.expect('colon')) {
      d.error('Expected :', d.peek())
      break
    }

    if (key === 'label' || key === 'description') {
      const v = d.parseValue()

      if (typeof v === 'string') {
        if (key === 'label') {
          label = v
        } else {
          description = v
        }
      }

      continue
    }

    if (key === 'software') {
      const vs = d.peek()

      if (!vs) {
        break
      }

      const pins = parseSoftwarePins(d)

      if (pins) {
        software = pins
      }

      continue
    }

    if (key === 'disks') {
      const parsed = parseDiskList(d)

      if (parsed) {
        disks = parsed.names
        disksRanges = parsed.ranges
      }

      continue
    }

    if (key === 'resources') {
      const vs = d.peek()

      if (!vs) {
        break
      }

      const decl = parseResources(d, vs)

      if (decl) {
        resources = decl
      }

      continue
    }

    if (key === 'harness') {
      const decl = parseHarness(d, t)

      if (harnessSeen) {
        d.error(`Computer "${String(nameTok.value)}" declares more than one harness block`, t)
        continue
      }

      harnessSeen = true

      if (decl) {
        harness = decl
      }

      continue
    }

    if (key === 'repos') {
      if (lifecycle.reposKeyRange) {
        d.error(`Computer "${String(nameTok.value)}" writes repos: twice`, t)
      }

      lifecycle.reposKeyRange = t.range
      const parsed = parseRepoList(d, t)

      if (parsed) {
        lifecycle.repos = parsed
      }

      continue
    }

    if (key === 'egress') {
      if (lifecycle.egressKeyRange) {
        d.error(`Computer "${String(nameTok.value)}" writes egress: twice`, t)
      }

      lifecycle.egressKeyRange = t.range
      const parsed = parseEgressList(d, t)

      if (parsed) {
        lifecycle.egress = parsed
      }

      continue
    }

    if (key === 'idle' || key === 'keep') {
      const parsed = readDurationValue(d, `Computer "${String(nameTok.value)}" ${key}`)

      if (key === 'idle') {
        lifecycle.idleKeyRange = t.range

        if (parsed) {
          lifecycle.idle = parsed
        }
      } else {
        lifecycle.keepKeyRange = t.range

        if (parsed) {
          lifecycle.keep = parsed
        }
      }

      continue
    }

    d.error(`Unknown computer property "${key}"`, t)
    d.parseValue()
  }

  const end = d.expect('rbrace') ?? d.peek()

  return {
    name: nameTok.value as string,
    label,
    description,
    software,
    disks,
    disksRanges,
    resources,
    harness,
    ...lifecycle,
    docComment,
    range: rangeFromTokens(start, end ?? nameTok),
  }
}
