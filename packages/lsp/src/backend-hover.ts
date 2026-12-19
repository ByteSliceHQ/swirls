/**
 * Hover for an app's backend declared in a database block: the model a
 * `model <Name> { }` settings block names (its `///` documentation and
 * fields, read from the block's @prisma schema) and each settings key.
 */
import type { Position, Range } from 'vscode-languageserver'
import type { TextDocument } from 'vscode-languageserver-textdocument'

import { type PrismaSchemaModel, readPrismaSchema, type SwirlsFile } from '@swirls/language'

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

/** Hover for a model settings block in a database, or null when the position is not on one. */
export function getBackendHover(
  document: TextDocument,
  position: Position,
  ast: SwirlsFile,
): BackendHover | null {
  const word = getWordAtPosition(document, position)

  if (!word) {
    return null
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
