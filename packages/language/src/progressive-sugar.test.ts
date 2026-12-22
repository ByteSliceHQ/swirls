import { describe, expect, test } from 'bun:test'

import { tokenize } from './lexer'
import { parse } from './parser'
import { serialize } from './serializer'
import { validate } from './validator'

const hasDiagnostic = (diagnostics: ReturnType<typeof validate>, snippet: string): boolean =>
  diagnostics.some((d) => d.message.includes(snippet))

describe('@shape schemas and @ts capture lists', () => {
  test('lexer tokenizes @shape and @ts(...) with comments', () => {
    const tokens = tokenize(`
      schema: @shape { name: string, profile?: { active: boolean } }
      code: @ts(
        // capture input
        input = root.input,
        result = work.output
      ) { return result }
    `)

    const shapeTok = tokens.find((t) => t.kind === 'fenced_block' && t.fencedLang === 'shape')
    expect(shapeTok?.value).toBe('@shape')
    expect(shapeTok?.fencedContent?.trim()).toBe('name: string, profile?: { active: boolean }')

    const tsTok = tokens.find((t) => t.kind === 'fenced_block' && t.fencedLang === 'ts')
    expect(tsTok?.tsCaptureSource).toContain('input = root.input')
    expect(tsTok?.fencedContent?.trim()).toBe('return result')
  })

  test('parses @shape across every schema-bearing resource kind', () => {
    const source = `
schema contact {
  schema: @shape {
    email: string
    tone?: "friendly" | "formal"
  }
}

form contact_form {
  schema: @shape { email: string }
}

webhook inbound {
  schema: @shape { event: "created" | "updated" }
}

action lookup {
  provider: internal
  method: POST
  path: "/lookup"
  input: @shape { id: string }
  output: @shape { found: boolean }
}

postgres local_db {
  connection: "postgres://localhost/db"
  table items {
    schema: @shape { id: integer, label?: string }
  }
}

stream shaped_stream {
  workflow: process
  version: v1
  versions: {
    v1 {
      schema: @shape { id: integer, note?: string }
      prepare: @ts { return context.output }
    }
  }
}

view shaped_view {
  streams: [shaped_stream]
  schema: @shape { topic: string, tokens?: integer }
  columns: @ts { return {} }
}

operation run_check {
  platform: linux
  input_schema: @shape { target: string }
  output_schema: @shape { ok: boolean }
  command: @sh { echo ok }
}

decision pick_tier {
  label: "Pick tier"
  input_schema: @shape { seats: integer }
  secrets: billing
  questions: @json { [] }
}

goal greet_goal {
  label: "Greet"
  input: @shape { name: string }
  output: @shape { greeting: string }
  by: process
  ensure {
    non_empty {
      check: @ts { return context.output.greeting.length > 0 }
    }
  }
}

workflow process {
  root {
    type: code
    input_schema: @shape { name: string }
    output_schema: @shape { greeting: string }
    code: @ts(input = root.input) {
      return { greeting: "Hello " + input.name }
    }
    review: {
      enabled: true
      schema: @shape { approvedBy: string }
      title: @ts(input = root.input) { return "Review " + input.name }
    }
  }
}
`

    const { ast, errors } = parse(source)
    expect(errors).toEqual([])
    expect(ast.schemas[0]?.schemaBlock?.lang).toBe('shape')

    expect(ast.schemas[0]?.schema).toEqual({
      type: 'object',
      properties: {
        email: { type: 'string' },
        tone: { type: 'string', enum: ['friendly', 'formal'] },
      },
      required: ['email'],
      additionalProperties: false,
    })

    expect(ast.forms[0]?.schemaBlock?.lang).toBe('shape')
    expect(ast.webhooks[0]?.schemaBlock?.lang).toBe('shape')
    expect(ast.actions[0]?.inputBlock?.lang).toBe('shape')
    expect(ast.actions[0]?.outputBlock?.lang).toBe('shape')
    expect(ast.postgres[0]?.tables[0]?.schemaBlock?.lang).toBe('shape')
    expect(ast.streams[0]?.versions[0]?.schemaBlock?.lang).toBe('shape')
    expect(ast.views[0]?.schemaBlock?.lang).toBe('shape')
    expect(ast.operations[0]?.inputSchemaBlock?.lang).toBe('shape')
    expect(ast.operations[0]?.outputSchemaBlock?.lang).toBe('shape')

    expect(ast.decisions?.[0]?.fields.inputSchema).toMatchObject({
      type: 'object',
      required: ['seats'],
    })

    expect(ast.goals?.[0]?.inputSchemaBlock?.lang).toBe('shape')
    expect(ast.goals?.[0]?.outputSchemaBlock?.lang).toBe('shape')
    const root = ast.workflows[0]?.nodes[0]
    expect(root?.inputSchemaBlock?.lang).toBe('shape')
    expect(root?.outputSchemaBlock?.lang).toBe('shape')

    expect(root?.reviewConfig?.schema).toMatchObject({
      type: 'object',
      required: ['approvedBy'],
    })

    expect(root?.reviewConfigCaptures).toEqual({
      title: [{ name: 'input', path: ['root', 'input'] }],
    })
  })

  test('round-trips @shape blocks and @ts capture lists (including review fields and invalid shapes)', () => {
    const source = `
workflow transform {
  root {
    type: code
    input_schema: @shape { text: string }
    output_schema: @shape { normalized: string }
    code: @ts(input = root.input) {
      return { normalized: input.text.trim() }
    }
    review: {
      enabled: true
      when: @ts(out = root.output) { return out.normalized.length > 0 }
    }
  }
}
`

    const first = parse(source)
    expect(first.errors).toEqual([])
    const serialized = serialize(first.ast)
    expect(serialized).toContain('input_schema: @shape {')
    expect(serialized).toContain('output_schema: @shape {')
    expect(serialized).toContain('@ts(input = root.input) {')
    expect(serialized).toContain('@ts(out = root.output) {')

    const second = parse(serialized)
    expect(second.errors).toEqual([])

    expect(second.ast.workflows[0]?.nodes[0]?.inputSchema).toEqual(
      first.ast.workflows[0]?.nodes[0]?.inputSchema,
    )

    expect(second.ast.workflows[0]?.nodes[0]?.configFields.code).toMatchObject({
      captures: [{ name: 'input', path: ['root', 'input'] }],
    })

    expect(second.ast.workflows[0]?.nodes[0]?.reviewConfigCaptures).toEqual({
      when: [{ name: 'out', path: ['root', 'output'] }],
    })

    const invalid = parse(`
workflow invalid_shape {
  root {
    type: code
    input_schema: @shape { value: MissingType }
    code: @ts { return {} }
  }
}
`)

    expect(invalid.errors.some((e) => e.message.includes('Invalid @shape in input_schema'))).toBe(
      true,
    )

    const invalidSerialized = serialize(invalid.ast)
    expect(invalidSerialized).toContain('input_schema: @shape {')
    expect(invalidSerialized).toContain('value: MissingType')
  })

  test('validates @ts capture node, review, secret, var, and iteration references', () => {
    const parsed = parse(`
secret billing {
  vars: [API_KEY, OTHER_KEY]
}

workflow captured {
  root {
    type: code
    code: @ts(input = root.input, own = root.output) { return input }
  }
  node result {
    type: code
    secrets: { billing: [API_KEY] }
    code: @ts(
      missingVal = missing.output
      okKey = secrets.billing.API_KEY
      badKey = secrets.billing.OTHER_KEY
      envVar = vars.STAGE
    ) { return { missingVal, okKey, badKey, envVar } }
  }
  node later {
    type: code
    code: @ts(
      value = result.output
      rev = reviews.result
    ) { return { value, rev } }
  }
  node early {
    type: code
    code: @ts(value = later.output) { return value }
  }
  flow {
    root -> result
    result -> later
    root -> early
  }
}
`)

    expect(parsed.errors).toEqual([])
    const diagnostics = validate(parsed.ast)

    expect(
      hasDiagnostic(diagnostics, '@ts capture "missingVal" references unknown node "missing"'),
    ).toBe(true)

    expect(hasDiagnostic(diagnostics, '@ts capture "input" references unknown node')).toBe(false)

    expect(hasDiagnostic(diagnostics, '@ts capture "own" cannot reference the root node')).toBe(
      true,
    )

    expect(
      hasDiagnostic(
        diagnostics,
        '@ts capture "badKey" references secret "billing.OTHER_KEY" which is not declared',
      ),
    ).toBe(true)

    expect(hasDiagnostic(diagnostics, '@ts capture "okKey"')).toBe(false)
    expect(hasDiagnostic(diagnostics, '@ts capture "envVar"')).toBe(false)
    expect(hasDiagnostic(diagnostics, '@ts capture "rev"')).toBe(false)

    expect(
      hasDiagnostic(
        diagnostics,
        '@ts capture "value" references node "later" before its output is guaranteed available',
      ),
    ).toBe(true)
  })

  test('allows parallel fan-in captures and rejects optional switch-branch captures', () => {
    const parallel = parse(`
workflow parallel_join {
  root {
    type: code
    code: @ts { return {} }
  }
  node a {
    type: code
    code: @ts { return { value: "a" } }
  }
  node b {
    type: code
    code: @ts { return { value: "b" } }
  }
  node join {
    type: code
    code: @ts(aValue = a.output.value, bValue = b.output.value) {
      return { aValue, bValue }
    }
  }
  flow {
    root -> a
    root -> b
    a -> join
    b -> join
  }
}
`)

    expect(parallel.errors).toEqual([])
    expect(validate(parallel.ast).filter((d) => d.message.startsWith('@ts capture'))).toEqual([])

    const switched = parse(`
workflow switched {
  root {
    type: code
    code: @ts { return {} }
  }
  node route {
    type: switch
    cases: ["a", "b"]
    router: @ts { return "a" }
  }
  node a {
    type: code
    code: @ts { return { value: "a" } }
  }
  node after_a {
    type: code
    code: @ts(value = a.output.value) { return value }
  }
  node b {
    type: code
    code: @ts { return { value: "b" } }
  }
  node join {
    type: code
    code: @ts(value = a.output.value) { return value }
  }
  flow {
    root -> route
    route -["a"]-> a
    route -["b"]-> b
    a -> after_a
    a -> join
    b -> join
  }
}
`)

    expect(switched.errors).toEqual([])
    const diags = validate(switched.ast)

    expect(
      hasDiagnostic(
        diags,
        '@ts capture "value" references node "a" before its output is guaranteed available',
      ),
    ).toBe(true)

    // Only the join node's capture should fail, not after_a's.
    expect(diags.filter((d) => d.message.includes('references node "a"'))).toHaveLength(1)
  })

  test('scales polynomially across 40 sequential switches without failing closed on safe captures', () => {
    const nodes: string[] = []
    const edges: string[] = []
    let previous = 'root'

    for (let index = 0; index < 40; index++) {
      nodes.push(`
  node switch_${index} {
    type: switch
    cases: ["left", "right"]
    router: @ts { return "left" }
  }
  node left_${index} {
    type: code
    code: @ts { return { value: "left" } }
  }
  node right_${index} {
    type: code
    code: @ts { return { value: "right" } }
  }
  node join_${index} {
    type: code
    code: @ts { return {} }
  }`)

      edges.push(`
    ${previous} -> switch_${index}
    switch_${index} -["left"]-> left_${index}
    switch_${index} -["right"]-> right_${index}
    left_${index} -> join_${index}
    right_${index} -> join_${index}`)

      previous = `join_${index}`
    }

    nodes.push(`
  node result {
    type: code
    code: @ts(
      unsafe = left_0.output.value
      safeJoin = join_39.output
      safeRoot = root.output
    ) { return { unsafe, safeJoin, safeRoot } }
  }`)

    edges.push(`\n    ${previous} -> result`)

    const parsed = parse(`
workflow branch_heavy {
  root {
    type: code
    code: @ts { return {} }
  }
${nodes.join('\n')}
  flow {${edges.join('\n')}
  }
}
`)

    expect(parsed.errors).toEqual([])
    const diags = validate(parsed.ast)
    expect(hasDiagnostic(diags, '@ts capture "unsafe" references node "left_0"')).toBe(true)
    expect(hasDiagnostic(diags, '@ts capture "safeJoin"')).toBe(false)
    expect(hasDiagnostic(diags, '@ts capture "safeRoot"')).toBe(false)
  })

  test('enforces iteration capture scope in inline while/fanout bodies vs top-level workflows', () => {
    const validLoop = parse(`
workflow looped {
  root {
    type: code
    code: @ts { return { brief: "launch" } }
  }
  node revise {
    type: while
    max_iterations: 3
    input: @ts(brief = root.output.brief) { return { brief } }
    condition: @ts(prev = iteration.previous) { return !prev }
    update: @ts(curr = iteration.input) { return curr }
    body {
      root {
        type: code
        input_schema: @shape { brief: string }
        output_schema: @shape { draft: string }
        code: @ts(curr = iteration.input) { return { draft: curr.brief } }
      }
    }
  }
  flow { root -> revise }
}
`)

    expect(validLoop.errors).toEqual([])
    expect(validate(validLoop.ast).filter((d) => d.message.startsWith('@ts capture'))).toEqual([])

    const invalidRef = parse(`
workflow child {
  root {
    type: code
    code: @ts(item = iteration.item) { return item }
  }
}
workflow parent {
  root {
    type: code
    code: @ts { return { items: [] } }
  }
  node each {
    type: fanout
    items: @ts { return context.nodes.root.output.items }
    max_items: 10
    concurrency: 2
    workflow: child
  }
  flow { root -> each }
}
`)

    expect(invalidRef.errors).toEqual([])

    expect(
      hasDiagnostic(
        validate(invalidRef.ast),
        '@ts capture "item" uses iteration outside a loop context',
      ),
    ).toBe(true)
  })

  test('rejects @ts captures in non-workflow blocks', () => {
    const parsed = parse(`
agent helper {
  model: "openai/gpt-5"
  system: @ts(x = root.input) { return "hi" }
}
stream s {
  workflow: w
  version: v1
  versions: {
    v1 {
      schema: @shape { ok: boolean }
      prepare: @ts(x = root.input) { return x }
    }
  }
}
trigger on_s {
  stream:s -> w
  filter: @ts(x = root.input) { return {} }
}
workflow w {
  root {
    type: code
    code: @ts { return { ok: true } }
  }
}
`)

    expect(
      parsed.errors.some((e) =>
        e.message.includes('@ts capture lists are only supported in workflow node fields'),
      ),
    ).toBe(true)

    const diags = validate(parsed.ast)

    expect(hasDiagnostic(diags, '@ts capture lists are not supported in stream "s" prepare')).toBe(
      true,
    )

    expect(
      hasDiagnostic(diags, '@ts capture lists are not supported in trigger "on_s" filter'),
    ).toBe(true)
  })
})
