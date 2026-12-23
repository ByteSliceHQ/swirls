/**
 * Rewrite deprecated camelCase fields (`maxTokens:`) as snake_case
 * (`max_tokens:`) in every `.swirls` file under the given paths.
 *
 *   bun run scripts/snake-case-fields.ts <file or directory>...
 */

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { toSnakeCaseFields } from '../packages/language/src/field-names'

const SKIPPED_DIRECTORIES = new Set(['node_modules', '.git', 'dist'])

function swirlsFiles(path: string): string[] {
  if (statSync(path).isFile()) {
    return [path]
  }

  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = join(path, entry.name)

    if (entry.isDirectory()) {
      return SKIPPED_DIRECTORIES.has(entry.name) ? [] : swirlsFiles(child)
    }

    // `.ts.swirls` files hold TypeScript, not blocks.
    const isBlocks = entry.name.endsWith('.swirls') && !entry.name.endsWith('.ts.swirls')
    return entry.isFile() && isBlocks ? [child] : []
  })
}

const paths = process.argv.slice(2)

if (paths.length === 0) {
  console.error('Usage: bun run scripts/snake-case-fields.ts <file or directory>...')
  process.exit(1)
}

for (const file of paths.flatMap(swirlsFiles)) {
  const source = readFileSync(file, 'utf8')
  const next = toSnakeCaseFields(source)

  if (next !== source) {
    writeFileSync(file, next)
    console.log(file)
  }
}
