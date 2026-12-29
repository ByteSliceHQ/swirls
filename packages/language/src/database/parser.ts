/**
 * Parsing functions for `database` and `migration` blocks. Called from the main
 * parser via delegation, mirroring the view resource parser.
 */

import type { ConfigValue, SourceRange } from '../ast'
import { parseCondition } from '../condition/parser'
import type { Token } from '../lexer'
import type { ResourceParserDelegate } from '../parser-delegate'
import type {
  DatabaseConnectionDecl,
  DatabaseDecl,
  DatabaseLockDecl,
  DatabaseModelSettingsDecl,
  DatabaseUniqueRuleDecl,
  FieldListDecl,
  MigrationDecl,
  PrismaBlockInfo,
} from './ast'

function rangeFromTokens(start: Token, end: Token): SourceRange {
  return {
    start: { ...start.range.start },
    end: { ...end.range.end },
  }
}

/** Skip a `keyword name { ... }` block starting at the current keyword token. */
export function skipNamedBlock(d: ResourceParserDelegate): void {
  d.advance()
  d.advance()

  if (!d.expect('lbrace')) {
    return
  }

  let depth = 1

  while (!d.eof() && depth > 0) {
    const t = d.advance()

    if (!t) {
      break
    }

    if (t.kind === 'lbrace') {
      depth++
    } else if (t.kind === 'rbrace') {
      depth--
    }
  }
}

function isNameToken(t: Token | null): t is Token {
  return t !== null && (t.kind === 'identifier' || t.kind === 'keyword' || t.kind === 'string')
}

/** Skip one value of any shape so parsing stays aligned after an error. */
function skipAnyValue(d: ResourceParserDelegate): void {
  const first = d.peek()

  if (!first || first.kind === 'rbrace') {
    return
  }

  if (first.kind !== 'lbrace' && first.kind !== 'lbracket') {
    d.advance()
    return
  }

  let depth = 0

  while (!d.eof()) {
    const t = d.advance()

    if (!t) {
      return
    }

    if (t.kind === 'lbrace' || t.kind === 'lbracket') {
      depth++
    } else if (t.kind === 'rbrace' || t.kind === 'rbracket') {
      depth--

      if (depth === 0) {
        return
      }
    }
  }
}

/** `[field_a, field_b]`, keeping each name's range. */
function parseFieldList(d: ResourceParserDelegate, what: string): FieldListDecl | null {
  const open = d.peek()

  if (!open || open.kind !== 'lbracket') {
    d.error(`${what} must be a list of field names: [field, …]`, open)
    skipAnyValue(d)
    return null
  }

  d.advance()
  const names: string[] = []
  const ranges: SourceRange[] = []

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbracket') {
      break
    }

    if (t.kind === 'comma' || t.kind === 'block_comment') {
      d.advance()
      continue
    }

    if (isNameToken(t)) {
      d.advance()
      names.push(String(t.value))
      ranges.push({ ...t.range })
      continue
    }

    d.error('Expected a field name', t)
    skipAnyValue(d)
  }

  const close = d.expect('rbracket')

  if (!close) {
    d.error('Expected ]', d.peek())
  }

  return { names, ranges, range: rangeFromTokens(open, close ?? open) }
}

function parseBooleanSetting(d: ResourceParserDelegate, key: string): boolean | undefined {
  const vt = d.peek()

  if (vt?.kind === 'boolean') {
    d.advance()
    return Boolean(vt.value)
  }

  d.error(`${key} must be true or false`, vt)
  skipAnyValue(d)
  return undefined
}

/** Read `key:` inside a nested block; null when the block ends or a key is malformed. */
function parseNestedKey(d: ResourceParserDelegate): Token | null {
  while (d.peek()?.kind === 'comma' || d.peek()?.kind === 'block_comment') {
    d.advance()
  }

  const keyTok = d.peek()

  if (!keyTok || keyTok.kind === 'rbrace') {
    return null
  }

  if (!isNameToken(keyTok)) {
    d.error('Expected a setting name', keyTok)
    skipAnyValue(d)
    return parseNestedKey(d)
  }

  d.advance()
  return keyTok
}

/** `unique <name> { fields: [...], where: { … }, message: "…" }`. */
function parseUniqueRule(
  d: ResourceParserDelegate,
  startTok: Token,
): DatabaseUniqueRuleDecl | null {
  const nameTok = d.peek()

  if (!nameTok || (nameTok.kind !== 'identifier' && nameTok.kind !== 'keyword')) {
    d.error('Expected a rule name after unique (unique one_job_per_ref { … })', nameTok)
    skipAnyValue(d)
    return null
  }

  d.advance()

  if (d.peek()?.kind !== 'lbrace') {
    d.error(`Expected { after unique ${String(nameTok.value)}`, d.peek())
    return null
  }

  d.advance()

  const rule: DatabaseUniqueRuleDecl = {
    name: String(nameTok.value),
    nameRange: { ...nameTok.range },
    range: rangeFromTokens(startTok, nameTok),
  }

  while (!d.eof()) {
    const keyTok = parseNestedKey(d)

    if (!keyTok) {
      break
    }

    if (!d.expect('colon')) {
      d.error(`Expected : after ${String(keyTok.value)}`, d.peek())
      continue
    }

    const key = String(keyTok.value)

    if (key === 'fields') {
      rule.fields = parseFieldList(d, 'unique fields') ?? undefined
      continue
    }

    if (key === 'where') {
      rule.where = parseCondition(d) ?? undefined
      continue
    }

    if (key === 'message') {
      const vt = d.peek()

      if (vt?.kind === 'string') {
        d.advance()
        rule.message = String(vt.value)
        rule.messageRange = { ...vt.range }
      } else {
        d.error('unique message must be a string', vt)
        skipAnyValue(d)
      }

      continue
    }

    d.error(`Unknown unique property "${key}"; expected fields, where, message`, keyTok)
    skipAnyValue(d)
  }

  const end = d.expect('rbrace')

  if (!end) {
    d.error('Expected } to close unique', d.peek())
  }

  rule.range = rangeFromTokens(startTok, end ?? nameTok)
  return rule
}

/** `lock { when: { … }, except: [...] }`. */
function parseLock(d: ResourceParserDelegate, startTok: Token): DatabaseLockDecl | null {
  if (d.peek()?.kind !== 'lbrace') {
    d.error('Expected { after lock', d.peek())
    skipAnyValue(d)
    return null
  }

  d.advance()
  const lock: DatabaseLockDecl = { range: { ...startTok.range } }

  while (!d.eof()) {
    const keyTok = parseNestedKey(d)

    if (!keyTok) {
      break
    }

    if (!d.expect('colon')) {
      d.error(`Expected : after ${String(keyTok.value)}`, d.peek())
      continue
    }

    const key = String(keyTok.value)

    if (key === 'when') {
      lock.when = parseCondition(d) ?? undefined
      continue
    }

    if (key === 'except') {
      lock.except = parseFieldList(d, 'lock except') ?? undefined
      continue
    }

    d.error(`Unknown lock property "${key}"; expected when, except`, keyTok)
    skipAnyValue(d)
  }

  const end = d.expect('rbrace')

  if (!end) {
    d.error('Expected } to close lock', d.peek())
  }

  lock.range = rangeFromTokens(startTok, end ?? startTok)
  return lock
}

/** Settings a `model` block inside a `database` accepts, for messages. */
const MODEL_SETTING_KEYS = 'title, search, timeline, unique, immutable, readonly, lock, append_only'

/** `model <Name> { title, search, timeline, unique, immutable, readonly, lock, append_only }`. */
function parseModelSettings(
  d: ResourceParserDelegate,
  docComment: string | undefined,
): DatabaseModelSettingsDecl | null {
  const start = d.advance()! // `model`
  const nameTok = d.peek()

  if (!nameTok || nameTok.kind !== 'identifier') {
    d.error('Expected a model name after model', nameTok)
    skipAnyValue(d)
    return null
  }

  d.advance()

  if (d.peek()?.kind !== 'lbrace') {
    d.error(`Expected { after model ${String(nameTok.value)}`, d.peek())
    return null
  }

  d.advance()

  const settings: DatabaseModelSettingsDecl = {
    model: String(nameTok.value),
    modelRange: { ...nameTok.range },
    unique: [],
    ...(docComment !== undefined ? { docComment } : {}),
    range: rangeFromTokens(start, nameTok),
  }

  while (!d.eof()) {
    while (d.peek()?.kind === 'comma') {
      d.advance()
    }

    const t = d.peek()

    if (!t || t.kind === 'rbrace') {
      break
    }

    if (t.kind === 'block_comment') {
      d.advance()
      continue
    }

    if (!isNameToken(t)) {
      d.error(`Expected a model setting (${MODEL_SETTING_KEYS})`, t)
      skipAnyValue(d)
      continue
    }

    d.advance()
    const key = String(t.value)

    if (key === 'unique' && d.peek()?.kind !== 'colon') {
      const rule = parseUniqueRule(d, t)

      if (rule) {
        settings.unique.push(rule)
      }

      continue
    }

    if (key === 'lock' && d.peek()?.kind === 'lbrace') {
      if (settings.lock) {
        d.error(`Model "${settings.model}" has more than one lock`, t)
      }

      const lock = parseLock(d, t)

      if (lock) {
        settings.lock = lock
      }

      continue
    }

    if (!d.expect('colon')) {
      d.error(`Expected : after ${key}`, d.peek())
      continue
    }

    if (key === 'title') {
      const vt = d.peek()

      if (isNameToken(vt)) {
        d.advance()
        settings.title = String(vt.value)
        settings.titleRange = { ...vt.range }
      } else {
        d.error('title must be a field name', vt)
        skipAnyValue(d)
      }

      continue
    }

    if (key === 'search' || key === 'immutable' || key === 'readonly') {
      const list = parseFieldList(d, key)

      if (list) {
        settings[key] = list
      }

      continue
    }

    if (key === 'timeline') {
      const vt = d.peek()
      const value = parseBooleanSetting(d, 'timeline')

      if (value !== undefined && vt) {
        settings.timeline = value
        settings.timelineRange = { ...vt.range }
      }

      continue
    }

    if (key === 'append_only') {
      const vt = d.peek()
      const value = parseBooleanSetting(d, 'append_only')

      if (value !== undefined && vt) {
        settings.appendOnly = value
        settings.appendOnlyRange = { ...vt.range }
      }

      continue
    }

    if (key === 'lock') {
      // `lock: { … }`, the same as `lock { … }`.
      const lock = parseLock(d, t)

      if (lock) {
        settings.lock = lock
      }

      continue
    }

    d.error(`Unknown model setting "${key}"; expected ${MODEL_SETTING_KEYS}`, t)
    skipAnyValue(d)
  }

  const end = d.expect('rbrace')

  if (!end) {
    d.error(`Expected } to close model ${settings.model}`, d.peek())
  }

  settings.range = rangeFromTokens(start, end ?? nameTok)
  return settings
}

/** `connection <name> { … }`, after its keyword `start`. */
function parseDatabaseConnectionDecl(
  d: ResourceParserDelegate,
  start: Token,
): DatabaseConnectionDecl | null {
  const nameTok = d.advance()

  if (!nameTok || (nameTok.kind !== 'identifier' && nameTok.kind !== 'keyword')) {
    d.error('Expected connection name', nameTok)
    d.skipToNextBlock()
    return null
  }

  if (!d.expect('lbrace')) {
    d.error('Expected { after connection name', d.peek())
    d.skipToNextBlock()
    return null
  }

  let label: string | undefined
  let description: string | undefined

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

    if (key === 'label') {
      const v = d.parseValue()

      if (typeof v === 'string') {
        label = v
      }

      continue
    }

    if (key === 'description') {
      const v = d.parseValue()

      if (typeof v === 'string') {
        description = v
      }

      continue
    }

    d.parseValue()
  }

  const end = d.expect('rbrace') ?? d.peek()

  return {
    name: nameTok.value as string,
    label,
    description,
    range: rangeFromTokens(start, end ?? nameTok),
  }
}

export function parseDatabaseBlock(
  d: ResourceParserDelegate,
  docComment: string | undefined,
): DatabaseDecl | null {
  const start = d.expect('keyword')

  if (!start || (start.value as string) !== 'database') {
    return null
  }

  const nameTok = d.advance()

  if (!nameTok || nameTok.kind !== 'identifier') {
    d.error('Expected database block name', nameTok)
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
  let schemaSource = ''
  let schemaBlock: PrismaBlockInfo | undefined
  let connectionRef: string | undefined
  let connectionRefRange: SourceRange | undefined
  const connections: DatabaseConnectionDecl[] = []
  const models: DatabaseModelSettingsDecl[] = []
  let modelDoc: string | undefined

  while (!d.eof()) {
    const t = d.peek()

    if (!t || t.kind === 'rbrace') {
      break
    }

    if (t.kind === 'block_comment') {
      modelDoc = String(t.value)
      d.advance()
      continue
    }

    if (t.kind === 'identifier' && t.value === 'model') {
      const settings = parseModelSettings(d, modelDoc)
      modelDoc = undefined

      if (settings) {
        models.push(settings)
      }

      continue
    }

    modelDoc = undefined

    if (t.kind === 'keyword' && t.value === 'role') {
      d.error(
        'Nested "role" blocks were removed; use "connection <name> { }" inside database blocks instead',
        t,
      )

      skipNamedBlock(d)
      continue
    }

    if (t.kind === 'keyword' && t.value === 'connection') {
      d.advance()

      // `connection: shop_db` names the customer's own database; `connection app { … }`
      // declares a connection string of one Swirls manages.
      if (d.expect('colon')) {
        const refTok = d.peek()

        if (refTok?.kind === 'identifier' || refTok?.kind === 'keyword') {
          d.advance()
          connectionRef = String(refTok.value)
          connectionRefRange = { ...refTok.range }
        } else {
          d.error('database connection must be a connection block name', refTok)
          skipAnyValue(d)
        }

        continue
      }

      const connectionDecl = parseDatabaseConnectionDecl(d, t)

      if (connectionDecl) {
        connections.push(connectionDecl)
      }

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

    if (key === 'label') {
      const v = d.parseValue()

      if (typeof v === 'string') {
        label = v
      }

      continue
    }

    if (key === 'description') {
      const v = d.parseValue()

      if (typeof v === 'string') {
        description = v
      }

      continue
    }

    if (key === 'schema') {
      const next = d.peek()

      if (next?.kind === 'fenced_block' && next.fencedLang === 'prisma') {
        const tok = d.advance()!
        schemaSource = tok.fencedContent ?? ''

        if (tok.fencedContentRange) {
          schemaBlock = {
            content: schemaSource,
            contentRange: {
              start: { ...tok.fencedContentRange.start },
              end: { ...tok.fencedContentRange.end },
            },
          }
        }
      } else {
        d.error('database schema must be an @prisma { } block', next)
      }

      continue
    }

    d.parseValue()
  }

  const end = d.expect('rbrace') ?? d.peek()

  return {
    name: nameTok.value as string,
    label,
    description,
    docComment,
    schemaSource,
    schemaBlock,
    ...(connectionRef !== undefined ? { connectionRef, connectionRefRange } : {}),
    connections,
    ...(models.length > 0 ? { models } : {}),
    range: rangeFromTokens(start, end ?? nameTok),
  }
}

export function parseMigrationBlock(
  d: ResourceParserDelegate,
  docComment: string | undefined,
): MigrationDecl | null {
  const start = d.expect('keyword')

  if (!start || (start.value as string) !== 'migration') {
    return null
  }

  const nameTok = d.advance()

  if (!nameTok || nameTok.kind !== 'identifier') {
    d.error('Expected migration block name', nameTok)
    d.skipToNextBlock()
    return null
  }

  if (!d.expect('lbrace')) {
    d.error('Expected {', d.peek())
    d.skipToNextBlock()
    return null
  }

  let database = ''
  let databaseRange: SourceRange | undefined
  // NaN marks "no order declared"; the validator requires a non-negative integer.
  let order = Number.NaN
  let operation: ConfigValue | undefined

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

    if (key === 'database') {
      const refTok = d.advance()

      if (refTok && (refTok.kind === 'identifier' || refTok.kind === 'keyword')) {
        database = refTok.value as string
        databaseRange = { ...refTok.range }
      } else {
        d.error('migration database must be a database block name', refTok)
      }

      continue
    }

    if (key === 'order') {
      const v = d.parseValue()

      if (typeof v === 'number') {
        order = v
      } else {
        d.error('migration order must be a number', d.peek())
      }

      continue
    }

    if (key === 'operation') {
      const peeked = d.peek()
      const cv = peeked ? d.parseConfigValue(peeked) : undefined

      if (cv) {
        operation = cv
      }

      continue
    }

    d.parseValue()
  }

  const end = d.expect('rbrace') ?? d.peek()

  return {
    name: nameTok.value as string,
    database,
    databaseRange: databaseRange ?? { ...start.range },
    order,
    operation,
    docComment,
    range: rangeFromTokens(start, end ?? nameTok),
  }
}
