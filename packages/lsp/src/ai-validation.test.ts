import { describe, expect, test } from 'bun:test'
import * as fs from 'node:fs'
import * as path from 'node:path'

import type { NodeDecl } from '@swirls/language'
import { parse } from '@swirls/language'

import { getAiNodeOptionsDiagnostics } from './ai-validation'

const EXAMPLES_DIR = path.join(import.meta.dir, '../../language/examples')

function hasMessage(diags: ReturnType<typeof getAiNodeOptionsDiagnostics>, sub: string): boolean {
  return diags.some((d) => d.message.includes(sub))
}

describe('getAiNodeOptionsDiagnostics', () => {
  test('ai-tasks.swirls AI nodes produce zero diagnostics', () => {
    const p = path.join(EXAMPLES_DIR, 'ai-tasks.swirls')
    const content = fs.readFileSync(p, 'utf8')
    const { ast } = parse(content)
    const nodes = ast.workflows[0]?.nodes
    const diags = getAiNodeOptionsDiagnostics(nodes)
    expect(diags).toEqual([])
  })

  test('AI node with unknown root property produces diagnostic', () => {
    const r = {
      start: { line: 1, column: 1, offset: 0 },
      end: { line: 1, column: 10, offset: 9 },
    }

    const node: NodeDecl = {
      name: 'ai',
      type: 'ai',
      label: 'AI',
      configFields: {
        kind: { kind: 'string', value: 'text', range: r },
        model: { kind: 'string', value: 'gpt-4', range: r },
        prompt: {
          kind: 'ts_block',
          code: 'return "x"',
          range: r,
          innerRange: r,
        },
        unknownKey: { kind: 'string', value: 'x', range: r },
      },
      range: r,
    }

    const diags = getAiNodeOptionsDiagnostics([node])
    expect(hasMessage(diags, 'Unknown property')).toBe(true)
    expect(hasMessage(diags, 'unknownKey')).toBe(true)
  })

  test('AI node without prompt produces diagnostic', () => {
    const r = {
      start: { line: 1, column: 1, offset: 0 },
      end: { line: 1, column: 10, offset: 9 },
    }

    const node: NodeDecl = {
      name: 'ai',
      type: 'ai',
      label: 'AI',
      configFields: {
        kind: { kind: 'string', value: 'text', range: r },
        model: { kind: 'string', value: 'gpt-4', range: r },
      },
      range: r,
    }

    const diags = getAiNodeOptionsDiagnostics([node])
    expect(hasMessage(diags, 'requires "prompt"')).toBe(true)
  })

  test('AI image node with valid options (n, size) produces no option diagnostics', () => {
    const r = {
      start: { line: 1, column: 1, offset: 0 },
      end: { line: 1, column: 10, offset: 9 },
    }

    const node: NodeDecl = {
      name: 'ai',
      type: 'ai',
      label: 'AI',
      configFields: {
        kind: { kind: 'string', value: 'image', range: r },
        model: { kind: 'string', value: 'dall-e', range: r },
        prompt: {
          kind: 'ts_block',
          code: 'return "x"',
          range: r,
          innerRange: r,
        },
        options: {
          kind: 'object',
          value: {
            n: { kind: 'number', value: 1, range: r },
            size: { kind: 'string', value: '1024x1024', range: r },
          },
          range: r,
        },
      },
      range: r,
    }

    const diags = getAiNodeOptionsDiagnostics([node])
    expect(hasMessage(diags, 'Unknown option')).toBe(false)
  })

  test('AI image node with invalid option in options produces diagnostic', () => {
    const r = {
      start: { line: 1, column: 1, offset: 0 },
      end: { line: 1, column: 10, offset: 9 },
    }

    const node: NodeDecl = {
      name: 'ai',
      type: 'ai',
      label: 'AI',
      configFields: {
        kind: { kind: 'string', value: 'image', range: r },
        model: { kind: 'string', value: 'dall-e', range: r },
        prompt: {
          kind: 'ts_block',
          code: 'return "x"',
          range: r,
          innerRange: r,
        },
        options: {
          kind: 'object',
          value: {
            temperature: { kind: 'number', value: 0.5, range: r },
          },
          range: r,
        },
      },
      range: r,
    }

    const diags = getAiNodeOptionsDiagnostics([node])
    expect(hasMessage(diags, 'Unknown option')).toBe(true)
    expect(hasMessage(diags, 'temperature')).toBe(true)
  })
})

/** Diagnostics for one ai node of `kind` whose body also holds `fields`. */
function diagnosticsFor(kind: string, fields: string) {
  const { ast, errors } = parse(`
workflow g {
  label: "G"
  root {
    type: ai
    label: "AI"
    kind: ${kind}
    model: "x"
    prompt: "Say hello."
    ${fields}
  }
}
`)

  expect(errors).toEqual([])

  return getAiNodeOptionsDiagnostics(ast.workflows[0]?.nodes ?? [])
}

describe('ai node root fields', () => {
  test('provider is a root field', () => {
    expect(diagnosticsFor('text', 'provider: openai')).toEqual([])
  })

  test('every root field is accepted together', () => {
    expect(
      diagnosticsFor(
        'text',
        'provider: openrouter\n    temperature: 0.2\n    max_tokens: 100\n    options: {}',
      ),
    ).toEqual([])
  })

  test('an unknown root field is named, with the fields that are allowed', () => {
    const diags = diagnosticsFor('text', 'voice: "af_heart"')

    expect(diags.map((d) => d.message)).toEqual([
      'Unknown property "voice" for ai node. Root-level allowed: kind, provider, model, prompt, temperature, max_tokens, options',
    ])
  })
})

describe('ai node options per kind', () => {
  const optionsByKind: Record<string, string> = {
    image:
      'n: 2, size: "1024x1024", aspectRatio: "16:9", resolution: "2K", quality: "high", format: "png", background: "transparent", seed: 7',
    audio: 'voice: "af_heart", format: "mp3", speed: 1.1, instructions: "Calm."',
    video:
      'duration: 4, resolution: "720p", aspectRatio: "16:9", size: "1280x720", audio: true, seed: 7',
    embed: 'dimensions: 512',
  }

  for (const [kind, options] of Object.entries(optionsByKind)) {
    test(`${kind} accepts each of its options`, () => {
      expect(diagnosticsFor(kind, `options: { ${options} }`)).toEqual([])
    })
  }

  test('an option of another kind is unknown, and the message lists the options of the kind', () => {
    expect(diagnosticsFor('audio', 'options: { n: 2 }').map((d) => d.message)).toEqual([
      'Unknown option "n" for ai kind "audio". Kind-specific options: format, instructions, speed, voice',
    ])

    expect(diagnosticsFor('video', 'options: { voice: "af_heart" }').map((d) => d.message)).toEqual(
      [
        'Unknown option "voice" for ai kind "video". Kind-specific options: aspect_ratio, audio, duration, resolution, seed, size',
      ],
    )

    expect(diagnosticsFor('embed', 'options: { size: "2K" }').map((d) => d.message)).toEqual([
      'Unknown option "size" for ai kind "embed". Kind-specific options: dimensions',
    ])

    expect(diagnosticsFor('image', 'options: { voice: "af_heart" }').map((d) => d.message)).toEqual(
      [
        'Unknown option "voice" for ai kind "image". Kind-specific options: aspect_ratio, background, format, n, quality, resolution, seed, size',
      ],
    )
  })

  test('text and object take no options', () => {
    for (const kind of ['text', 'object']) {
      expect(diagnosticsFor(kind, 'options: { seed: 7 }').map((d) => d.message)).toEqual([
        `Unknown option "seed" for ai kind "${kind}". Kind-specific options: none (omit options)`,
      ])
    }
  })

  test('a kind the definition does not have is left to the validator', () => {
    expect(diagnosticsFor('speech', 'options: { voice: "af_heart" }')).toEqual([])
  })
})
