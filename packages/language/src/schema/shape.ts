import { SWIRLS_FILE_REF } from '@swirls/definition/file-values'

import type { JsonSchemaLiteral } from '../ast'

const MAX_SHAPE_DEPTH = 64

export class ShapeSyntaxError extends Error {
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(`${message} at offset ${offset}`)
    this.name = 'ShapeSyntaxError'
  }
}

type ShapeValue = JsonSchemaLiteral

const isConstSchema = (schema: ShapeValue): schema is { const: string | number | boolean } => {
  const keys = Object.keys(schema)
  return (
    keys.length === 1 &&
    keys[0] === 'const' &&
    (typeof schema.const === 'string' ||
      typeof schema.const === 'number' ||
      typeof schema.const === 'boolean')
  )
}

const isUnconstrainedSchema = (schema: ShapeValue): boolean => Object.keys(schema).length === 0

function formatDocComment(raw: string): string | undefined {
  // Strip leading `/**` and trailing `*/`, then clean leading `*` on each line.
  const inner = raw.slice(3, -2)

  const lines = inner
    .split('\n')
    .map((line) => line.replace(/^\s*\*\s?/, '').trimEnd())
    .filter((line, idx, arr) => {
      if (line.trim() !== '') {
        return true
      }

      return idx > 0 && idx < arr.length - 1
    })

  // Trim any leading/trailing blank lines after filtering.
  while (lines.length > 0 && lines[0]?.trim() === '') {
    lines.shift()
  }

  while (lines.length > 0 && lines[lines.length - 1]?.trim() === '') {
    lines.pop()
  }

  const text = lines.join('\n').trim()
  return text.length > 0 ? text : undefined
}

function attachDescription(schema: ShapeValue, description: string | undefined): ShapeValue {
  if (!description) {
    return schema
  }

  // Keep $ref clean by adding description alongside or wrapping if needed; JSON Schema draft-07+
  // allows description on any schema object, and form/LLM consumers read it directly.
  return { ...schema, description }
}

function lowerUnion(variants: ShapeValue[]): ShapeValue {
  // Flatten nested anyOf unions so `(string | number) | boolean` becomes a single flat union.
  const flat: ShapeValue[] = []

  for (const variant of variants) {
    if (Array.isArray(variant.anyOf) && Object.keys(variant).length === 1) {
      for (const nested of variant.anyOf) {
        flat.push(nested as ShapeValue)
      }
    } else {
      flat.push(variant)
    }
  }

  if (flat.length === 1 && flat[0]) {
    return flat[0]
  }

  // Collapse all-literal unions into compact JSON Schema `enum` (with `type` when homogeneous).
  // This is more concise, idiomatic for form renderers and structured-output LLM providers,
  // and natively understood by Ajv and schema-to-ts.
  if (flat.every(isConstSchema)) {
    const seen = new Set<string | number | boolean>()
    const values: Array<string | number | boolean> = []

    for (const item of flat) {
      if (!seen.has(item.const)) {
        seen.add(item.const)
        values.push(item.const)
      }
    }

    if (values.length === 1) {
      return { const: values[0] }
    }

    if (values.every((v): v is string => typeof v === 'string')) {
      return { type: 'string', enum: values }
    }

    if (values.every((v): v is number => typeof v === 'number')) {
      const allIntegers = values.every((v) => Number.isInteger(v))
      return { type: allIntegers ? 'integer' : 'number', enum: values }
    }

    if (values.every((v): v is boolean => typeof v === 'boolean')) {
      return { type: 'boolean' }
    }

    return { enum: values }
  }

  return { anyOf: flat }
}

class ShapeParser {
  private offset = 0
  private depth = 0
  private pendingDoc: string | undefined

  constructor(private readonly source: string) {}

  parse(): JsonSchemaLiteral {
    const schema = this.parseMembers(false)
    this.skipTrivia()

    if (!this.eof()) {
      this.fail(`Unexpected token "${this.peek()}"`)
    }

    return schema
  }

  private withDepth<T>(fn: () => T): T {
    if (this.depth >= MAX_SHAPE_DEPTH) {
      this.fail(`Shape nesting exceeds maximum depth of ${MAX_SHAPE_DEPTH}`)
    }

    this.depth++

    try {
      return fn()
    } finally {
      this.depth--
    }
  }

  private parseMembers(requireClosingBrace: boolean): JsonSchemaLiteral {
    return this.withDepth(() => {
      const propertyEntries: Array<[string, ShapeValue]> = []
      const propertyNames = new Set<string>()
      const required: string[] = []
      let indexSignature: ShapeValue | undefined

      while (true) {
        this.skipTrivia()

        if (requireClosingBrace && this.peek() === '}') {
          this.pendingDoc = undefined
          this.offset++
          break
        }

        if (this.eof()) {
          this.pendingDoc = undefined

          if (requireClosingBrace) {
            this.fail('Expected "}"')
          }

          break
        }

        // Index signature: `[key: string]: ValueType`
        if (this.peek() === '[') {
          this.pendingDoc = undefined

          if (indexSignature !== undefined) {
            this.fail('Duplicate index signature')
          }

          indexSignature = this.parseIndexSignature()
          this.skipTrivia()
          this.consumeFieldSeparator()
          continue
        }

        const doc = this.takePendingDoc()
        const name = this.parseFieldName()
        this.skipTrivia()
        const optional = this.consume('?')
        this.skipTrivia()
        this.expect(':')
        const type = attachDescription(this.parseUnion(), doc)

        if (propertyNames.has(name)) {
          this.fail(`Duplicate field "${name}"`)
        }

        propertyNames.add(name)
        propertyEntries.push([name, type])

        if (!optional) {
          required.push(name)
        }

        this.skipTrivia()
        this.consumeFieldSeparator()
      }

      const additionalProperties =
        indexSignature === undefined
          ? false
          : isUnconstrainedSchema(indexSignature)
            ? true
            : indexSignature

      const schema: JsonSchemaLiteral = {
        type: 'object',
        properties: Object.fromEntries(propertyEntries),
        additionalProperties,
      }

      if (required.length > 0) {
        schema.required = required
      }

      return schema
    })
  }

  private parseIndexSignature(): ShapeValue {
    this.expect('[')
    this.skipTrivia()
    this.parseIdentifier() // parameter name, e.g. `key`
    this.skipTrivia()
    this.expect(':')
    this.skipTrivia()
    const keyType = this.parseIdentifier()

    if (keyType !== 'string') {
      this.fail(`Index signature key type must be "string", got "${keyType}"`)
    }

    this.skipTrivia()
    this.expect(']')
    this.skipTrivia()
    this.expect(':')
    return this.parseUnion()
  }

  private parseUnion(): ShapeValue {
    this.skipTrivia()
    // Allow optional leading `|` for TypeScript-style multiline unions.
    this.consume('|')
    const variants = [this.parseArrayType()]
    this.skipTrivia()

    while (this.consume('|')) {
      variants.push(this.parseArrayType())
      this.skipTrivia()
    }

    return lowerUnion(variants)
  }

  private parseArrayType(): ShapeValue {
    let value = this.parseAtom()
    this.skipTrivia()

    while (this.source.startsWith('[]', this.offset)) {
      this.offset += 2
      value = { type: 'array', items: value }
      this.skipTrivia()
    }

    return value
  }

  private parseAtom(): ShapeValue {
    return this.withDepth(() => {
      this.skipTrivia()
      const ch = this.peek()

      if (ch === '{') {
        this.offset++
        return this.parseMembers(true)
      }

      if (ch === '(') {
        this.offset++
        const value = this.parseUnion()
        this.skipTrivia()
        this.expect(')')
        return value
      }

      if (ch === '"') {
        return { const: this.parseString() }
      }

      if (ch === '-' || this.isDigit(ch)) {
        return { const: this.parseNumber() }
      }

      const identifier = this.parseIdentifier()

      switch (identifier) {
        case 'string':
        case 'number':
        case 'integer':
        case 'boolean':
        case 'null':
          return { type: identifier }
        case 'unknown':
          return {}
        case 'file':
          return { $ref: SWIRLS_FILE_REF }
        case 'true':
          return { const: true }
        case 'false':
          return { const: false }
        case 'Array':
          return this.parseGenericArray()
        case 'Record':
          return this.parseGenericRecord()
        default:
          this.fail(`Unknown shape type "${identifier}"`)
      }
    })
  }

  private parseGenericArray(): ShapeValue {
    this.skipTrivia()
    this.expect('<')
    const itemType = this.parseUnion()
    this.skipTrivia()
    this.expect('>')
    return { type: 'array', items: itemType }
  }

  private parseGenericRecord(): ShapeValue {
    this.skipTrivia()
    this.expect('<')
    this.skipTrivia()
    const keyType = this.parseIdentifier()

    if (keyType !== 'string') {
      this.fail(`Record key type must be "string", got "${keyType}"`)
    }

    this.skipTrivia()
    this.expect(',')
    const valueType = this.parseUnion()
    this.skipTrivia()
    this.expect('>')
    return {
      type: 'object',
      additionalProperties: isUnconstrainedSchema(valueType) ? true : valueType,
    }
  }

  private parseFieldName(): string {
    this.skipTrivia()
    return this.peek() === '"' ? this.parseString() : this.parseIdentifier()
  }

  private parseIdentifier(): string {
    const start = this.offset
    const first = this.peek()

    if (!/[A-Za-z_]/.test(first)) {
      this.fail('Expected identifier')
    }

    this.offset++

    while (/[A-Za-z0-9_]/.test(this.peek())) {
      this.offset++
    }

    return this.source.slice(start, this.offset)
  }

  private parseString(): string {
    const start = this.offset
    this.offset++

    while (!this.eof()) {
      const ch = this.peek()
      this.offset++

      if (ch === '\\') {
        if (!this.eof()) {
          this.offset++
        }
      } else if (ch === '"') {
        const raw = this.source.slice(start, this.offset)

        try {
          return JSON.parse(raw) as string
        } catch {
          this.fail('Invalid string literal')
        }
      }
    }

    this.fail('Unterminated string literal')
  }

  private parseNumber(): number {
    const rest = this.source.slice(this.offset)
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(rest)

    if (!match) {
      this.fail('Invalid number literal')
    }

    this.offset += match[0].length
    const value = Number(match[0])

    if (!Number.isFinite(value)) {
      this.fail('Number literal must be finite')
    }

    return value
  }

  private consumeFieldSeparator(): void {
    if (!this.consume(',')) {
      this.consume(';')
    }
  }

  private takePendingDoc(): string | undefined {
    const doc = this.pendingDoc
    this.pendingDoc = undefined
    return doc
  }

  /**
   * Skip whitespace and comments, capturing any JSDoc comment (`/** ... *\/`)
   * in `pendingDoc` so the next field inherits it as its JSON Schema description.
   */
  private skipTrivia(): void {
    while (!this.eof()) {
      if (/\s/.test(this.peek())) {
        this.offset++
        continue
      }

      if (this.source.startsWith('//', this.offset)) {
        this.offset += 2

        while (!this.eof() && this.peek() !== '\n') {
          this.offset++
        }

        continue
      }

      if (this.source.startsWith('/*', this.offset)) {
        const end = this.source.indexOf('*/', this.offset + 2)

        if (end === -1) {
          this.fail('Unterminated block comment')
        }

        const raw = this.source.slice(this.offset, end + 2)

        if (raw.startsWith('/**') && !raw.startsWith('/***') && raw.length >= 5) {
          this.pendingDoc = formatDocComment(raw)
        }

        this.offset = end + 2
        continue
      }

      break
    }
  }

  private expect(value: string): void {
    if (!this.consume(value)) {
      this.fail(`Expected "${value}"`)
    }
  }

  private consume(value: string): boolean {
    if (!this.source.startsWith(value, this.offset)) {
      return false
    }

    this.offset += value.length
    return true
  }

  private peek(): string {
    return this.source[this.offset] ?? ''
  }

  private eof(): boolean {
    return this.offset >= this.source.length
  }

  private isDigit(value: string): boolean {
    return value >= '0' && value <= '9'
  }

  private fail(message: string): never {
    throw new ShapeSyntaxError(message, this.offset)
  }
}

export function parseShape(source: string): JsonSchemaLiteral {
  return new ShapeParser(source).parse()
}
