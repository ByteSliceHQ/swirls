import type { TsCaptureBinding } from './ast'

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*/
const RESOURCE_NAME = /^[A-Za-z0-9_]+/

const RESERVED_CAPTURE_NAMES = new Set([
  'arguments',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'context',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'eval',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'interface',
  'let',
  'new',
  'null',
  'package',
  'private',
  'protected',
  'public',
  'return',
  'static',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'typeof',
  'var',
  'void',
  'while',
  'with',
  'yield',
])

export class TsCaptureSyntaxError extends Error {
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(`${message} at offset ${offset}`)
    this.name = 'TsCaptureSyntaxError'
  }
}

export function parseTsCaptures(source: string): TsCaptureBinding[] {
  const captures: TsCaptureBinding[] = []
  const names = new Set<string>()
  let offset = 0

  const fail = (message: string): never => {
    throw new TsCaptureSyntaxError(message, offset)
  }

  const skipTrivia = (): boolean => {
    let sawNewline = false

    while (offset < source.length) {
      const ch = source[offset] ?? ''

      if (ch === '\n') {
        sawNewline = true
        offset++
        continue
      }

      if (/\s/.test(ch)) {
        offset++
        continue
      }

      if (source.startsWith('//', offset)) {
        offset += 2

        while (offset < source.length && source[offset] !== '\n') {
          offset++
        }

        continue
      }

      if (source.startsWith('/*', offset)) {
        const end = source.indexOf('*/', offset + 2)

        if (end === -1) {
          fail('Unterminated block comment')
        }

        if (source.slice(offset, end + 2).includes('\n')) {
          sawNewline = true
        }

        offset = end + 2
        continue
      }

      break
    }

    return sawNewline
  }

  const readIdentifier = (): string => {
    const match = IDENTIFIER.exec(source.slice(offset))

    if (!match) {
      throw new TsCaptureSyntaxError('Expected identifier', offset)
    }

    offset += match[0].length
    return match[0]
  }

  const readResourceName = (): string => {
    const match = RESOURCE_NAME.exec(source.slice(offset))

    if (!match) {
      throw new TsCaptureSyntaxError('Expected resource name', offset)
    }

    offset += match[0].length
    return match[0]
  }

  skipTrivia()

  if (offset >= source.length) {
    fail('Capture list cannot be empty')
  }

  while (offset < source.length) {
    const name = readIdentifier()

    if (RESERVED_CAPTURE_NAMES.has(name)) {
      fail(`Capture name "${name}" is reserved`)
    }

    if (names.has(name)) {
      fail(`Duplicate capture name "${name}"`)
    }

    names.add(name)

    skipTrivia()

    if (source[offset] !== '=') {
      fail('Expected "=" after capture name')
    }

    offset++
    skipTrivia()

    const path = [readResourceName()]

    while (source[offset] === '.') {
      offset++
      path.push(readIdentifier())
    }

    if (path.length < 2) {
      fail('Capture path must contain at least two segments')
    }

    captures.push({ name, path })

    const sawNewline = skipTrivia()

    if (offset >= source.length) {
      break
    }

    if (source[offset] === ',') {
      offset++
      skipTrivia()
      // Allow an optional trailing comma (e.g. in multiline capture lists).
      continue
    }

    if (!sawNewline) {
      fail('Separate captures with a comma or newline')
    }
  }

  return captures
}

function formatPropertyChain(base: string, segments: readonly string[]): string {
  if (segments.length === 0) {
    return base
  }

  return `${base}.${segments.join('.')}`
}

/**
 * Compile a capture binding's path into its `context.*` JavaScript expression.
 *
 * Supported roots:
 * - `root.<...>` -> `context.nodes.root.<...>`
 * - `iteration.<...>` -> `context.iteration.<...>`
 * - `reviews.<node>[.<...>]` -> `context.reviews["<node>"][.<...>]`
 * - `secrets.<block>.<VAR>[.<...>]` -> `context.secrets["<block>"]["<VAR>"][.<...>]`
 * - `vars.<key>[.<...>]` -> `context.vars["<key>"][.<...>]`
 * - `apps.<name>.<url|token>[.<...>]` -> `context.apps["<name>"].<url|token>[.<...>]`
 * - `<nodeName>.<...>` -> `context.nodes["<nodeName>"].<...>`
 */
export function tsCaptureExpression(capture: TsCaptureBinding): string {
  const [first, ...rest] = capture.path

  if (!first) {
    throw new TsCaptureSyntaxError('Capture path cannot be empty', 0)
  }

  if (first === 'iteration') {
    return formatPropertyChain('context.iteration', rest)
  }

  if (first === 'root') {
    return formatPropertyChain('context.nodes.root', rest)
  }

  if (first === 'reviews') {
    const [nodeName, ...tail] = rest

    if (!nodeName) {
      throw new TsCaptureSyntaxError('reviews capture must name a node', 0)
    }

    return formatPropertyChain(`context.reviews[${JSON.stringify(nodeName)}]`, tail)
  }

  if (first === 'secrets') {
    const [blockName, varName, ...tail] = rest

    if (!blockName || !varName) {
      throw new TsCaptureSyntaxError('secrets capture must name a block and variable', 0)
    }

    return formatPropertyChain(
      `context.secrets[${JSON.stringify(blockName)}][${JSON.stringify(varName)}]`,
      tail,
    )
  }

  if (first === 'vars') {
    const [varKey, ...tail] = rest

    if (!varKey) {
      throw new TsCaptureSyntaxError('vars capture must name a variable', 0)
    }

    return formatPropertyChain(`context.vars[${JSON.stringify(varKey)}]`, tail)
  }

  if (first === 'apps') {
    const [appName, prop, ...tail] = rest

    if (!appName || !prop) {
      throw new TsCaptureSyntaxError(
        'apps capture must use apps.<name>.url or apps.<name>.token',
        0,
      )
    }

    return formatPropertyChain(`context.apps[${JSON.stringify(appName)}]`, [prop, ...tail])
  }

  return formatPropertyChain(`context.nodes[${JSON.stringify(first)}]`, rest)
}

export function tsCapturePrelude(captures?: readonly TsCaptureBinding[]): string {
  if (!captures || captures.length === 0) {
    return ''
  }

  return captures
    .map((capture) => `const ${capture.name} = ${tsCaptureExpression(capture)};\n`)
    .join('')
}

export function expandTsCaptures(code: string, captures?: readonly TsCaptureBinding[]): string {
  return tsCapturePrelude(captures) + code
}
