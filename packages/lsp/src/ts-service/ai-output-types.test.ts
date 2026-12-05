import { describe, expect, test } from 'bun:test'

import { aiKindSchema } from '@swirls/definition/schemas'
import { type NodeDecl, parse } from '@swirls/language'

import { aiOutputTypeString, aiPromptReturnTypeString } from './ai-output-types'
import { getVirtualDiagnostics, toDocumentDiagnostics } from './block-diagnostics'
import { SWIRLS_FILE_HANDLE_TS } from './emitted-ts-literals'
import { buildVirtualTsContent, collectTsBlocks } from './virtual-docs'

/** An ai node of `kind` whose body also holds `fields`. */
function aiNode(kind: string, fields = 'prompt: "Say hello."'): NodeDecl {
  const { ast, errors } = parse(`
workflow g {
  label: "G"
  root {
    type: ai
    label: "AI"
    kind: ${kind}
    model: "x"
    ${fields}
  }
}
`)

  expect(errors).toEqual([])

  const node = ast.workflows[0]?.nodes[0]

  if (!node) {
    throw new Error('expected a node')
  }

  return node
}

describe('aiOutputTypeString', () => {
  test('text is a string', () => {
    expect(aiOutputTypeString(aiNode('text'))).toBe('string')
  })

  test('object is typed by its schema, not here', () => {
    expect(aiOutputTypeString(aiNode('object'))).toBeUndefined()
  })

  test('audio and video are one file handle', () => {
    expect(aiOutputTypeString(aiNode('audio'))).toBe(SWIRLS_FILE_HANDLE_TS)
    expect(aiOutputTypeString(aiNode('video'))).toBe(SWIRLS_FILE_HANDLE_TS)
  })

  test('image is one file handle with no options, no n, or n of 1', () => {
    expect(aiOutputTypeString(aiNode('image'))).toBe(SWIRLS_FILE_HANDLE_TS)

    expect(
      aiOutputTypeString(aiNode('image', 'prompt: "A cat."\n    options: { aspectRatio: "1:1" }')),
    ).toBe(SWIRLS_FILE_HANDLE_TS)

    expect(aiOutputTypeString(aiNode('image', 'prompt: "A cat."\n    options: { n: 1 }'))).toBe(
      SWIRLS_FILE_HANDLE_TS,
    )
  })

  test('image is a list of file handles when options.n is a number above 1', () => {
    expect(aiOutputTypeString(aiNode('image', 'prompt: "A cat."\n    options: { n: 4 }'))).toBe(
      `${SWIRLS_FILE_HANDLE_TS}[]`,
    )
  })

  test('image is either when options.n is not a number written in the file', () => {
    expect(aiOutputTypeString(aiNode('image', 'prompt: "A cat."\n    options: { n: "4" }'))).toBe(
      `${SWIRLS_FILE_HANDLE_TS} | ${SWIRLS_FILE_HANDLE_TS}[]`,
    )
  })

  test('embed is one vector for a prompt that is a string', () => {
    expect(aiOutputTypeString(aiNode('embed'))).toBe('number[]')

    expect(aiOutputTypeString(aiNode('embed', 'prompt: @ts { return "one line" }'))).toBe(
      'number[]',
    )

    expect(
      aiOutputTypeString(
        aiNode('embed', 'prompt: @ts { return `About ${context.meta.triggerId}` }'),
      ),
    ).toBe('number[]')

    expect(
      aiOutputTypeString(
        aiNode('embed', 'prompt: @ts { return "Title: " + context.nodes.root.input.title }'),
      ),
    ).toBe('number[]')
  })

  test('embed is a list of vectors for a prompt that returns a list', () => {
    expect(aiOutputTypeString(aiNode('embed', 'prompt: @ts { return ["a", "b"] }'))).toBe(
      'number[][]',
    )

    expect(
      aiOutputTypeString(
        aiNode(
          'embed',
          'prompt: @ts {\n      const topic = "x"\n      return [topic, `Summary: ${topic}`]\n    }',
        ),
      ),
    ).toBe('number[][]')
  })

  test('embed is either when the source of the prompt does not show which', () => {
    const either = 'number[] | number[][]'

    expect(
      aiOutputTypeString(aiNode('embed', 'prompt: @ts { return context.nodes.root.input.text }')),
    ).toBe(either)

    expect(
      aiOutputTypeString(
        aiNode(
          'embed',
          'prompt: @ts {\n      if (Math.random() > 0.5) return "a"\n      return ["a"]\n    }',
        ),
      ),
    ).toBe(either)

    expect(aiOutputTypeString(aiNode('embed', 'temperature: 0'))).toBe(either)
  })

  test('a return inside a nested function is not a return of the prompt', () => {
    expect(
      aiOutputTypeString(
        aiNode(
          'embed',
          'prompt: @ts {\n      const parts = ["a", "b"].map((part) => { return [part] })\n      return `${parts.length} parts`\n    }',
        ),
      ),
    ).toBe('number[]')
  })

  test('a kind the definition does not have has no type', () => {
    expect(aiOutputTypeString(aiNode('speech'))).toBeUndefined()
  })

  test('every kind of the definition is handled', () => {
    for (const kind of aiKindSchema.options) {
      const type = aiOutputTypeString(aiNode(kind))

      expect(type === undefined).toBe(kind === 'object')
    }
  })
})

describe('aiPromptReturnTypeString', () => {
  test('an embed prompt may return a string or a list of strings', () => {
    expect(aiPromptReturnTypeString(aiNode('embed'))).toBe('string | string[]')
  })

  test('every other prompt returns a string', () => {
    for (const kind of aiKindSchema.options.filter((option) => option !== 'embed')) {
      expect(aiPromptReturnTypeString(aiNode(kind))).toBe('string')
    }
  })
})

describe('ai node outputs inside @ts blocks', () => {
  /** TypeScript errors in the `code` of a node placed after one ai node of each kind. */
  function diagnose(code: string) {
    const { ast, errors } = parse(`
workflow media {
  label: "Media"
  root {
    type: code
    label: "Entry"
    code: @ts { return {} }
  }
  node write {
    type: ai
    label: "Write"
    kind: text
    model: "x"
    prompt: "Write a line."
  }
  node picture {
    type: ai
    label: "Picture"
    kind: image
    model: "x"
    prompt: "A cat."
  }
  node pictures {
    type: ai
    label: "Pictures"
    kind: image
    model: "x"
    prompt: "A cat."
    options: { n: 3 }
  }
  node speak {
    type: ai
    label: "Speak"
    kind: audio
    model: "x"
    prompt: "Hello."
    options: { voice: "af_heart" }
  }
  node film {
    type: ai
    label: "Film"
    kind: video
    model: "x"
    prompt: "A cat walking."
  }
  node embed_one {
    type: ai
    label: "Embed one"
    kind: embed
    model: "x"
    prompt: "A cat."
  }
  node embed_many {
    type: ai
    label: "Embed many"
    kind: embed
    model: "x"
    prompt: @ts { return ["A cat.", "A dog."] }
  }
  node use {
    type: code
    label: "Use"
    code: @ts {
      ${code}
    }
  }
  flow {
    root -> write
    write -> picture
    picture -> pictures
    pictures -> speak
    speak -> film
    film -> embed_one
    embed_one -> embed_many
    embed_many -> use
  }
}
`)

    expect(errors).toEqual([])

    const blocks = collectTsBlocks(ast).filter((block) => block.nodeName === 'use')
    const virtual = getVirtualDiagnostics(blocks.map(buildVirtualTsContent))

    return blocks
      .flatMap((block, i) => toDocumentDiagnostics(block, virtual[i] ?? []))
      .map((diagnostic) => diagnostic.message)
  }

  test('each output has the type of its kind', () => {
    expect(
      diagnose(`
      const line: string = context.nodes.write.output
      const picture: { kind: 'swirls.file'; id: string; mediaType: string } = context.nodes.picture.output
      const names: string[] = context.nodes.pictures.output.map((file) => file.name)
      const speech: 'swirls.file' = context.nodes.speak.output.kind
      const bytes: number = context.nodes.film.output.size
      const vector: number[] = context.nodes.embed_one.output
      const vectors: number[][] = context.nodes.embed_many.output
      return { line, picture, names, speech, bytes, vector, vectors }
    `),
    ).toEqual([])
  })

  test('a file handle is not a string, and one image is not a list', () => {
    const messages = diagnose(`
      const speech: string = context.nodes.speak.output
      const first = context.nodes.picture.output[0]
      return { speech, first }
    `)

    expect(messages).toHaveLength(2)
    expect(messages[0]).toContain("is not assignable to type 'string'")
    expect(messages[1]).toContain("expression of type '0' can't be used to index type")
  })
})
