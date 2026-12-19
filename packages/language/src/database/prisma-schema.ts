/**
 * A small, synchronous reader for the models-only `@prisma` island of a
 * `database` block. It reads what the language needs to check the `.swirls`
 * around the schema (models, fields, ids, enums) and keeps `///`
 * documentation, which becomes labels and help text.
 *
 * It is not a validator: Prisma's own toolchain owns schema correctness at
 * deploy time. Lines it does not understand are skipped.
 */

/** Prisma's scalar types. */
export const PRISMA_SCALAR_TYPES = [
  'String',
  'Int',
  'Float',
  'Boolean',
  'DateTime',
  'Json',
  'Bytes',
  'BigInt',
  'Decimal',
] as const

const SCALARS = new Set<string>(PRISMA_SCALAR_TYPES)

/** Where a declaration sits in the schema text: 0-based line and offset. */
export interface PrismaSchemaPosition {
  line: number
  offset: number
}

export interface PrismaSchemaField {
  name: string
  /** The type as written, without `?` or `[]` (`String`, `JobStatus`, `Client`). */
  type: string
  /** `scalar`, `enum` (a declared enum), `object` (a relation to a model) or `unsupported`. */
  kind: 'scalar' | 'enum' | 'object' | 'unsupported'
  isList: boolean
  isOptional: boolean
  /** `@id`, or the only field of `@@id([…])`. */
  isId: boolean
  /** `@unique`. */
  isUnique: boolean
  isUpdatedAt: boolean
  hasDefault: boolean
  /** `@relation(fields: [...])` on this field, when it holds the foreign key. */
  relationFields?: string[]
  /** `///` lines directly above the field, joined with newlines. */
  documentation?: string
  /** Field attributes as written (`@id`, `@default(uuid(7))`). */
  attributes: string[]
  position: PrismaSchemaPosition
}

export interface PrismaSchemaModel {
  name: string
  /** `@@map("…")`, when the table name differs from the model name. */
  dbName?: string
  documentation?: string
  fields: PrismaSchemaField[]
  fieldByName: ReadonlyMap<string, PrismaSchemaField>
  /** Fields of the primary key: one `@id` field, or `@@id([…])`. */
  idFields: string[]
  position: PrismaSchemaPosition
}

export interface PrismaSchemaEnumValue {
  name: string
  documentation?: string
}

export interface PrismaSchemaEnum {
  name: string
  documentation?: string
  values: PrismaSchemaEnumValue[]
  position: PrismaSchemaPosition
}

export interface PrismaSchemaInfo {
  models: PrismaSchemaModel[]
  enums: PrismaSchemaEnum[]
  modelByName: ReadonlyMap<string, PrismaSchemaModel>
  enumByName: ReadonlyMap<string, PrismaSchemaEnum>
}

interface RawBlock {
  keyword: 'model' | 'enum' | 'view'
  name: string
  documentation?: string
  lines: { text: string; documentation?: string; position: PrismaSchemaPosition }[]
  position: PrismaSchemaPosition
}

/** Strip a trailing `// comment` that is not inside a string. */
function stripLineComment(text: string): string {
  let inString = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]

    if (ch === '"' && text[i - 1] !== '\\') {
      inString = !inString
    } else if (!inString && ch === '/' && text[i + 1] === '/') {
      return text.slice(0, i)
    }
  }

  return text
}

function docOf(lines: string[]): string | undefined {
  return lines.length > 0 ? lines.join('\n') : undefined
}

/** Split the schema into model, view and enum blocks, keeping `///` docs. */
function readBlocks(source: string): RawBlock[] {
  const blocks: RawBlock[] = []
  const lines = source.split('\n')
  let pendingDoc: string[] = []
  let current: RawBlock | undefined
  let offset = 0

  for (const [index, rawLine] of lines.entries()) {
    const lineOffset = offset
    offset += rawLine.length + 1
    const trimmed = rawLine.trim()

    if (trimmed.startsWith('///')) {
      pendingDoc.push(trimmed.slice(3).trim())
      continue
    }

    if (trimmed === '' || trimmed.startsWith('//')) {
      if (trimmed === '') {
        // A blank line keeps docs attached only when they touch the declaration.
        pendingDoc = current ? pendingDoc : []
      }

      continue
    }

    const position = { line: index, offset: lineOffset + rawLine.indexOf(trimmed) }

    if (!current) {
      const head = /^(model|enum|view)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{\s*(.*)$/.exec(trimmed)

      if (head) {
        current = {
          keyword: head[1] as RawBlock['keyword'],
          name: head[2]!,
          documentation: docOf(pendingDoc),
          lines: [],
          position,
        }

        pendingDoc = []
        const rest = stripLineComment(head[3] ?? '').trim()

        if (rest.endsWith('}')) {
          // One-line block: `enum Status { open closed }`.
          const inner = rest.slice(0, -1).trim()

          if (inner) {
            current.lines.push({ text: inner, position })
          }

          blocks.push(current)
          current = undefined
        } else if (rest) {
          current.lines.push({ text: rest, position })
        }
      } else {
        pendingDoc = []
      }

      continue
    }

    const text = stripLineComment(trimmed).trim()

    if (text === '}' || text.startsWith('}')) {
      blocks.push(current)
      current = undefined
      pendingDoc = []
      continue
    }

    if (text.endsWith('}') && !text.includes('{')) {
      // Last member and the closing brace on one line.
      current.lines.push({
        text: text.slice(0, -1).trim(),
        documentation: docOf(pendingDoc),
        position,
      })

      blocks.push(current)
      current = undefined
      pendingDoc = []
      continue
    }

    current.lines.push({ text, documentation: docOf(pendingDoc), position })
    pendingDoc = []
  }

  if (current) {
    blocks.push(current)
  }

  return blocks
}

/** Split a line into tokens, keeping `@attr(...)` groups whole. */
function splitTokens(text: string): string[] {
  const tokens: string[] = []
  let current = ''
  let depth = 0
  let inString = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!

    if (ch === '"' && text[i - 1] !== '\\') {
      inString = !inString
    }

    if (!inString) {
      if (ch === '(' || ch === '[') {
        depth++
      } else if (ch === ')' || ch === ']') {
        depth--
      }

      if (depth === 0 && /\s/.test(ch)) {
        if (current) {
          tokens.push(current)
          current = ''
        }

        continue
      }
    }

    current += ch
  }

  if (current) {
    tokens.push(current)
  }

  return tokens
}

/** Names inside the first `[…]` of an attribute argument (`fields: [a, b]`). */
function bracketNames(text: string, label?: string): string[] | undefined {
  const pattern = label ? new RegExp(`${label}\\s*:\\s*\\[([^\\]]*)\\]`) : /\[([^\]]*)\]/

  const match = pattern.exec(text)

  if (!match) {
    return undefined
  }

  return match[1]!
    .split(',')
    .map((part) => part.trim().replace(/\(.*$/, '').trim())
    .filter((part) => part.length > 0)
}

function readModel(block: RawBlock, enumNames: Set<string>, modelNames: Set<string>) {
  const fields: PrismaSchemaField[] = []
  let compositeId: string[] | undefined
  let dbName: string | undefined

  for (const line of block.lines) {
    if (line.text.startsWith('@@')) {
      if (line.text.startsWith('@@id')) {
        compositeId = bracketNames(line.text, 'fields') ?? bracketNames(line.text)
      } else if (line.text.startsWith('@@map')) {
        dbName = /"([^"]*)"/.exec(line.text)?.[1]
      }

      continue
    }

    const [name, rawType, ...attributes] = splitTokens(line.text)

    if (!name || !rawType || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      continue
    }

    const isList = rawType.endsWith('[]')
    const isOptional = rawType.endsWith('?')
    const type = rawType.replace(/(\[\]|\?)$/, '')

    const kind: PrismaSchemaField['kind'] = type.startsWith('Unsupported(')
      ? 'unsupported'
      : SCALARS.has(type)
        ? 'scalar'
        : enumNames.has(type)
          ? 'enum'
          : modelNames.has(type)
            ? 'object'
            : 'unsupported'

    const relation = attributes.find((attr) => attr.startsWith('@relation'))
    const relationFields = relation ? bracketNames(relation, 'fields') : undefined

    fields.push({
      name,
      type,
      kind,
      isList,
      isOptional,
      isId: attributes.some((attr) => attr === '@id' || attr.startsWith('@id(')),
      isUnique: attributes.some((attr) => attr === '@unique' || attr.startsWith('@unique(')),
      isUpdatedAt: attributes.includes('@updatedAt'),
      hasDefault: attributes.some((attr) => attr.startsWith('@default(')),
      ...(relationFields ? { relationFields } : {}),
      ...(line.documentation !== undefined ? { documentation: line.documentation } : {}),
      attributes,
      position: line.position,
    })
  }

  const idFields = compositeId ?? fields.filter((f) => f.isId).map((f) => f.name)

  if (compositeId?.length === 1) {
    for (const field of fields) {
      if (field.name === compositeId[0]) {
        field.isId = true
      }
    }
  }

  const model: PrismaSchemaModel = {
    name: block.name,
    ...(dbName !== undefined ? { dbName } : {}),
    ...(block.documentation !== undefined ? { documentation: block.documentation } : {}),
    fields,
    fieldByName: new Map(fields.map((f) => [f.name, f])),
    idFields,
    position: block.position,
  }

  return model
}

function readEnum(block: RawBlock): PrismaSchemaEnum {
  const values: PrismaSchemaEnumValue[] = []

  for (const line of block.lines) {
    if (line.text.startsWith('@@')) {
      continue
    }

    // `enum Status { open closed }` puts several values on one line.
    const names = splitTokens(line.text).filter((token) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(token))

    for (const [i, name] of names.entries()) {
      values.push({
        name,
        ...(i === 0 && line.documentation !== undefined
          ? { documentation: line.documentation }
          : {}),
      })
    }
  }

  return {
    name: block.name,
    ...(block.documentation !== undefined ? { documentation: block.documentation } : {}),
    values,
    position: block.position,
  }
}

const cache = new Map<string, PrismaSchemaInfo>()
const MAX_CACHED = 64

/**
 * Read the models and enums of a models-only Prisma schema, with their `///`
 * documentation. Results are cached by schema text.
 */
export function readPrismaSchema(source: string): PrismaSchemaInfo {
  const cached = cache.get(source)

  if (cached) {
    return cached
  }

  const blocks = readBlocks(source)
  const enumNames = new Set(blocks.filter((b) => b.keyword === 'enum').map((b) => b.name))

  const modelNames = new Set(
    blocks.filter((b) => b.keyword === 'model' || b.keyword === 'view').map((b) => b.name),
  )

  const models = blocks
    .filter((b) => b.keyword === 'model' || b.keyword === 'view')
    .map((b) => readModel(b, enumNames, modelNames))

  const enums = blocks.filter((b) => b.keyword === 'enum').map(readEnum)

  const info: PrismaSchemaInfo = {
    models,
    enums,
    modelByName: new Map(models.map((m) => [m.name, m])),
    enumByName: new Map(enums.map((e) => [e.name, e])),
  }

  if (cache.size >= MAX_CACHED) {
    const oldest = cache.keys().next().value

    if (oldest !== undefined) {
      cache.delete(oldest)
    }
  }

  cache.set(source, info)
  return info
}
