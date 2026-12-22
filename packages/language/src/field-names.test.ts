import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { fieldNameInSource, toSnakeCaseFields } from './field-names'
import { parse } from './parser'
import { validate } from './validator'

const CAMEL = `workflow triage {
  label: "Triage"
  executionTokenTtl: "150m"
  root {
    type: ai
    label: "Classify"
    kind: object
    provider: "openrouter"
    model: "openai/gpt-4o"
    prompt: @ts { return "maxTokens: 5" }
    maxTokens: 100
    inputSchema: @json { { "type": "object" } }
    failurePolicy: { maxRetries: 2, backoffMs: 100 }
  }
}

computer box {
  label: "Box"
  resources: { cpus: 1, memoryMiB: 2048, diskGiB: 10 }
}
`

const SNAKE = `workflow triage {
  label: "Triage"
  execution_token_ttl: "150m"
  root {
    type: ai
    label: "Classify"
    kind: object
    provider: "openrouter"
    model: "openai/gpt-4o"
    prompt: @ts { return "maxTokens: 5" }
    max_tokens: 100
    input_schema: @json { { "type": "object" } }
    failure_policy: { max_retries: 2, backoff_ms: 100 }
  }
}

computer box {
  label: "Box"
  resources: { cpus: 1, memory_mib: 2048, disk_gib: 10 }
}
`

/** An AST without the parts that depend on where the text sits. */
function withoutPositions(source: string): unknown {
  const { ast, errors } = parse(source)
  expect(errors).toEqual([])

  return JSON.parse(
    JSON.stringify(ast, (key, value: unknown) =>
      /range/i.test(key) || key === 'deprecatedFields' ? undefined : value,
    ),
  )
}

function deprecations(source: string) {
  return validate(parse(source).ast).filter((diagnostic) => diagnostic.deprecated)
}

describe('field names', () => {
  test('both spellings parse to the same AST', () => {
    expect(withoutPositions(SNAKE)).toEqual(withoutPositions(CAMEL))
  })

  test('snake_case is not reported', () => {
    expect(parse(SNAKE).ast.deprecatedFields).toBeUndefined()
    expect(deprecations(SNAKE)).toEqual([])
  })

  test('each camelCase use is a warning on the key that names the replacement', () => {
    const found = deprecations(CAMEL)

    expect(found.map(({ range }) => CAMEL.slice(range.start.offset, range.end.offset))).toEqual([
      'executionTokenTtl',
      'maxTokens',
      'inputSchema',
      'failurePolicy',
      'maxRetries',
      'backoffMs',
      'memoryMiB',
      'diskGiB',
    ])

    expect(found.every(({ severity }) => severity === 'warning')).toBe(true)
    expect(found[1]?.message).toContain('"maxTokens" is deprecated; write "max_tokens"')
  })

  test('both spellings of one field are a duplicate', () => {
    const { errors } = parse(SNAKE.replace('max_tokens: 100', 'max_tokens: 100\n    maxTokens: 5'))

    expect(errors.map(({ message }) => message).join('\n')).toMatch(/duplicate.*maxTokens/i)
  })

  test('the keys an author chooses are left alone', () => {
    const source = `workflow send {
  label: "Send"
  root {
    type: http
    label: "Post"
    method: POST
    url: "https://example.com"
    headers: { maxTokens: "1", max_tokens: "2" }
    body: { inputSchema: 1, max_tokens: 2 }
    output_schema: { type: object, properties: { maxTokens: { type: number } } }
  }
}
`

    const { ast } = parse(source)

    expect(ast.deprecatedFields).toBeUndefined()
    expect(toSnakeCaseFields(source)).toBe(source)
    expect(JSON.stringify(ast)).toContain('"max_tokens"')
  })

  test('toSnakeCaseFields rewrites the keys only, once', () => {
    expect(toSnakeCaseFields(CAMEL)).toBe(SNAKE)
    expect(toSnakeCaseFields(SNAKE)).toBe(SNAKE)
  })

  test('fieldNameInSource returns the name an author writes', () => {
    expect(fieldNameInSource('memoryMiB')).toBe('memory_mib')
    expect(fieldNameInSource('label')).toBe('label')
    expect(fieldNameInSource('someParameter')).toBe('someParameter')
  })

  test('the examples use no deprecated field', () => {
    const directory = join(import.meta.dir, '../examples')

    const files = readdirSync(directory).filter(
      (file) => file.endsWith('.swirls') && !file.endsWith('.ts.swirls'),
    )

    expect(files.length).toBeGreaterThan(0)

    for (const file of files) {
      const source = readFileSync(join(directory, file), 'utf8')

      expect({ file, deprecated: parse(source).ast.deprecatedFields }).toEqual({
        file,
        deprecated: undefined,
      })
    }
  })
})
