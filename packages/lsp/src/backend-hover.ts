/**
 * Hover for an app's backend: the model a `model <Name> { }` settings block
 * in a database names (its `///` documentation and fields, read from the
 * block's @prisma schema) and each settings key; an app's `queries:` and
 * `streams:` and the queries and streams they name; a query's `output:`; and
 * the `query` and `stream` targets of policy grants.
 */
import type { Position, Range } from 'vscode-languageserver'
import type { TextDocument } from 'vscode-languageserver-textdocument'

import {
  extractSqlParams,
  type JsonSchemaLiteral,
  type PrismaSchemaModel,
  type QueryDecl,
  readPrismaSchema,
  resolveNamedSchemasFromDecls,
  type SourceRange,
  type StreamDecl,
  schemaToTypeScript,
  type SwirlsFile,
} from '@swirls/language'
import type { WorkspaceResourceIndex } from '@swirls/language/workspace'

import { getWordAtPosition } from './hover'
import { positionInRange } from './ts-service/virtual-docs'

export interface BackendHover {
  value: string
  range?: Range
}

const MODEL_SETTING_HOVERS: Record<string, string> = {
  title:
    '**title**: the field that names a row wherever the platform shows one (lists, search results, the timeline).',
  search:
    "**search**: the text fields the platform's search matches. Rows are found by any of them.",
  timeline:
    "**timeline**: record who changed which fields on each row and when, for the row's history.",
  unique:
    '**unique** `<name> { fields, where?, message? }`: no two rows share these fields. ' +
    'With `where`, only rows that match count. `message` is what a writer sees when a write breaks the rule.',
  immutable: '**immutable**: fields set when a row is created and never changed after.',
  readonly:
    '**readonly**: fields people cannot write from an app; workflows and the platform still can.',
  lock: '**lock** `{ when, except? }`: a row that matches `when` cannot change, except the fields in `except`.',
  append_only: '**append_only**: rows are only ever created; no update or delete.',
}

const APP_KEY_HOVERS: Record<string, string> = {
  queries:
    "**queries**: the `query` blocks this app may run. Each runs against a database the app lists in `databases:` and declares `output:`, so the app's SDK types its rows.",
  streams: '**streams**: the `stream` blocks whose records this app may read.',
}

const QUERY_OUTPUT_HOVER =
  '**output**: the JSON Schema of one row this query returns (an object schema), as `@json { … }` or the name of a `schema` block. ' +
  "An app that lists the query in `queries:` needs it to type the query's rows."

const GRANT_TARGET_HOVERS: Record<string, string> = {
  query: '**-> query** `<name>`: whether a role may run this query from an app. Takes no body.',
  stream:
    "**-> stream** `<name>`: whether a role may read this stream's records from an app. Takes no body.",
}

function sourceToLspRange(range: {
  start: { line: number; column: number }
  end: { line: number; column: number }
}): Range {
  return {
    start: { line: range.start.line - 1, character: range.start.column - 1 },
    end: { line: range.end.line - 1, character: range.end.column - 1 },
  }
}

function describeModel(database: string, model: PrismaSchemaModel): string {
  const lines = [`**model ${model.name}** in database \`${database}\``]

  if (model.documentation) {
    lines.push('', model.documentation)
  }

  const fields = model.fields.map((field) => {
    const type = `${field.type}${field.isList ? '[]' : ''}${field.isOptional ? '?' : ''}`
    const doc = field.documentation ? `  // ${field.documentation}` : ''
    return `  ${field.name}: ${type}${doc}`
  })

  lines.push('', '```', ...fields, '```')
  return lines.join('\n')
}

function lineAt(document: TextDocument, position: Position): string {
  return document.getText({
    start: { line: position.line, character: 0 },
    end: { line: position.line, character: 1 << 20 },
  })
}

function rowType(schema: JsonSchemaLiteral | undefined): string[] {
  return schema === undefined ? [] : ['', '```typescript', schemaToTypeScript(schema), '```']
}

function describeQuery(query: QueryDecl, output: JsonSchemaLiteral | undefined): string {
  const lines = [`**query ${query.name}** on database \`${query.database}\``]

  if (query.description) {
    lines.push('', query.description)
  }

  const sql = query.sql?.kind === 'sql_block' ? (query.sql.code ?? '') : ''
  const params = extractSqlParams(sql)

  if (params.length > 0) {
    lines.push('', `Params: ${params.map((p) => `\`${p}\``).join(', ')}`)
  }

  if (output === undefined) {
    lines.push('', 'No `output:` declared; its rows are untyped.')
  }

  lines.push(...rowType(output))
  return lines.join('\n')
}

function describeStream(stream: StreamDecl, schema: JsonSchemaLiteral | undefined): string {
  const lines = [`**stream ${stream.name}** (version \`${stream.version}\`)`]

  if (stream.description) {
    lines.push('', stream.description)
  }

  lines.push(...rowType(schema))
  return lines.join('\n')
}

interface BackendLookup {
  query(name: string): QueryDecl | undefined
  stream(name: string): StreamDecl | undefined
  schema(name: string): JsonSchemaLiteral | undefined
}

function backendLookup(ast: SwirlsFile, workspace?: WorkspaceResourceIndex): BackendLookup {
  const { map: localSchemas } = resolveNamedSchemasFromDecls(ast.schemas ?? [])

  return {
    query: (name) =>
      (ast.queries ?? []).find((q) => q.name === name) ?? workspace?.queryBlocks.get(name),
    stream: (name) =>
      (ast.streams ?? []).find((s) => s.name === name) ?? workspace?.streamBlocks?.get(name),
    schema: (name) => localSchemas.get(name) ?? workspace?.schemaLiterals.get(name),
  }
}

function queryOutput(query: QueryDecl, lookup: BackendLookup): JsonSchemaLiteral | undefined {
  return query.output ?? (query.outputRef ? lookup.schema(query.outputRef) : undefined)
}

function streamSchema(stream: StreamDecl, lookup: BackendLookup): JsonSchemaLiteral | undefined {
  const version = stream.versions.find((v) => v.key === stream.version)
  return version?.schema ?? (version?.schemaRef ? lookup.schema(version.schemaRef) : undefined)
}

function hoverQuery(name: string, range: SourceRange, lookup: BackendLookup): BackendHover | null {
  const query = lookup.query(name)
  return query
    ? { value: describeQuery(query, queryOutput(query, lookup)), range: sourceToLspRange(range) }
    : null
}

function hoverStream(name: string, range: SourceRange, lookup: BackendLookup): BackendHover | null {
  const stream = lookup.stream(name)
  return stream
    ? {
        value: describeStream(stream, streamSchema(stream, lookup)),
        range: sourceToLspRange(range),
      }
    : null
}

function inNamedList(
  position: Position,
  names: string[] | undefined,
  ranges: SourceRange[] | undefined,
): { name: string; range: SourceRange } | null {
  for (const [index, name] of (names ?? []).entries()) {
    const range = ranges?.[index]

    if (range && positionInRange(position.line, position.character, range)) {
      return { name, range }
    }
  }

  return null
}

/** Hover for an app's `queries:` and `streams:`, a query's `output:`, and query and stream grants. */
function getAppDataHover(
  document: TextDocument,
  position: Position,
  word: string,
  ast: SwirlsFile,
  workspace?: WorkspaceResourceIndex,
): BackendHover | null {
  const at = (range: SourceRange) => positionInRange(position.line, position.character, range)
  const lookup = backendLookup(ast, workspace)
  const line = lineAt(document, position)

  for (const app of ast.apps ?? []) {
    if (!at(app.range)) {
      continue
    }

    const query = inNamedList(position, app.queries, app.queriesRanges)

    if (query) {
      return hoverQuery(query.name, query.range, lookup)
    }

    const stream = inNamedList(position, app.streams, app.streamsRanges)

    if (stream) {
      return hoverStream(stream.name, stream.range, lookup)
    }

    const hover = APP_KEY_HOVERS[word]

    if (hover && new RegExp(`^\\s*${word}\\s*:`).test(line)) {
      return { value: hover }
    }
  }

  for (const query of ast.queries ?? []) {
    if (at(query.range) && word === 'output' && /^\s*output\s*:/.test(line)) {
      return { value: QUERY_OUTPUT_HOVER }
    }
  }

  for (const policy of ast.policies) {
    for (const grant of policy.grants) {
      if (!at(grant.range)) {
        continue
      }

      if (grant.query !== undefined && at(grant.agentRange)) {
        return hoverQuery(grant.query, grant.agentRange, lookup)
      }

      if (grant.stream !== undefined && at(grant.agentRange)) {
        return hoverStream(grant.stream, grant.agentRange, lookup)
      }

      const hover = GRANT_TARGET_HOVERS[word]

      if (hover && (grant.query !== undefined || grant.stream !== undefined)) {
        return { value: hover }
      }
    }
  }

  return null
}

/**
 * Hover for an app's backend: model settings in a database, an app's queries
 * and streams, a query's output, and query and stream grants. Null when the
 * position is on none of them.
 */
export function getBackendHover(
  document: TextDocument,
  position: Position,
  ast: SwirlsFile,
  workspace?: WorkspaceResourceIndex,
): BackendHover | null {
  const word = getWordAtPosition(document, position)

  if (!word) {
    return null
  }

  const appData = getAppDataHover(document, position, word, ast, workspace)

  if (appData) {
    return appData
  }

  for (const database of ast.databases ?? []) {
    for (const settings of database.models ?? []) {
      if (!positionInRange(position.line, position.character, settings.range)) {
        continue
      }

      if (positionInRange(position.line, position.character, settings.modelRange)) {
        const model = readPrismaSchema(database.schemaSource).modelByName.get(settings.model)

        return model
          ? {
              value: describeModel(database.name, model),
              range: sourceToLspRange(settings.modelRange),
            }
          : null
      }

      const line = document.getText({
        start: { line: position.line, character: 0 },
        end: { line: position.line, character: 1 << 20 },
      })

      const hover = MODEL_SETTING_HOVERS[word]

      if (hover && line.trimStart().startsWith(word)) {
        return { value: hover }
      }
    }
  }

  return null
}
