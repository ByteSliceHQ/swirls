import { describe, expect, test } from 'bun:test'

import { parse } from './parser'
import { inlineNamedSchemaRefs } from './schema/schema-refs'
import { serialize } from './serializer'
import { validate } from './validator'

describe('artifact node, inline while body, and upgraded review DSL', () => {
  test('parses, validates, inlines schemas, and round-trips single-mode artifact with review', () => {
    const src = `
workflow social_launch {
  root {
    type: code
    code: @ts { return { brief: "Launch v2" } }
  }

  node draft_ad {
    type: ai
    kind: object
    model: "google/gemini-2.5-flash"
    schema: artifact("ads.google.search")
    prompt: "Write a search ad"
  }

  node post {
    type: artifact
    label: "LinkedIn post"
    artifact: "social.linkedin.post"
    data: @ts { return { text: "Hello world" } }
    meta: @json { { "account": { "name": "ByteSlice" } } }
    validate: @ts { return [] }
    on_violation: review
    review: {
      enabled: true
      when: @ts { return true }
      editable: ["text", "scheduledAt"]
      allow_approve_with_errors: false
      on_reject: "output"
      title: "Review LinkedIn post"
      actions: [
        { id: "approve", label: "Approve", outcome: "approve" },
        { id: "revise", label: "Request changes", outcome: "revise" },
        { id: "reject", label: "Reject", outcome: "reject" }
      ]
    }
  }

  flow {
    root -> draft_ad
    draft_ad -> post
  }
}
`

    const parsed = parse(src)
    expect(parsed.errors).toEqual([])

    const diags = validate(parsed.ast)
    expect(diags.filter((d) => d.severity === 'error')).toEqual([])

    const draftNode = parsed.ast.workflows[0]!.nodes.find((n) => n.name === 'draft_ad')!
    expect(draftNode.outputArtifactSchemaType).toBe('ads.google.search')

    const postNode = parsed.ast.workflows[0]!.nodes.find((n) => n.name === 'post')!
    expect(postNode.type).toBe('artifact')
    expect(postNode.reviewConfigKinds).toEqual({ when: 'ts' })

    const inlined = inlineNamedSchemaRefs(parsed.ast)
    const inlinedDraft = inlined.workflows[0]!.nodes.find((n) => n.name === 'draft_ad')!

    expect(inlinedDraft.outputSchema).toMatchObject({
      type: 'object',
      required: ['headlines', 'descriptions', 'finalUrl'],
    })

    const serialized = serialize(parsed.ast)
    expect(serialized).toContain('schema: artifact("ads.google.search")')
    expect(serialized).toContain('type: artifact')
  })

  test('supports batch artifact node inside inline while body { ... } sugar', () => {
    const src = `
workflow launch_campaign {
  root {
    type: code
    code: @ts { return { brief: "Q4" } }
  }

  node revision_loop {
    type: while
    max_iterations: 4
    input: @ts { return { brief: context.nodes.root.output.brief, previous: null } }
    condition: @ts { return context.iteration.previous?.deliverables?.outcome === "revise" }
    update: @ts { return { brief: context.iteration.input.brief, previous: context.iteration.previous.deliverables } }
    body {
      root {
        type: ai
        kind: object
        model: "google/gemini-2.5-flash"
        input_schema: @json { { "type": "object", "properties": { "brief": { "type": "string" } } } }
        output_schema: artifact("social.x.post")
        prompt: "Draft a thread"
      }

      node deliverables {
        type: artifact
        items: @ts { return [{ id: "x_1", type: "social.x.post", data: context.nodes.root.output }] }
        review: {
          enabled: true
          editable: true
          allow_partial: true
        }
      }

      flow {
        root -> deliverables
      }
    }
  }

  flow {
    root -> revision_loop
  }
}
`

    const parsed = parse(src)
    expect(parsed.errors).toEqual([])

    const diags = validate(parsed.ast)
    expect(diags.filter((d) => d.severity === 'error')).toEqual([])

    const loopNode = parsed.ast.workflows[0]!.nodes.find((n) => n.name === 'revision_loop')!
    expect(loopNode.subgraph).toBeDefined()
    expect(loopNode.subgraph!.nodes.map((n) => n.name)).toEqual(['root', 'deliverables'])

    const inlined = inlineNamedSchemaRefs(parsed.ast)

    const innerRoot = inlined.workflows[0]!.nodes.find(
      (n) => n.name === 'revision_loop',
    )!.subgraph!.nodes.find((n) => n.name === 'root')!

    expect(innerRoot.outputSchema).toMatchObject({
      type: 'object',
      required: ['posts'],
    })
  })

  test('validates artifact node mode rules and unknown artifact("...") schemas', () => {
    const bad = `
workflow bad {
  root {
    type: code
    code: @ts { return {} }
  }

  node bad_schema {
    type: ai
    kind: object
    model: "google/gemini-2.5-flash"
    schema: artifact("unknown.type")
    prompt: "hi"
  }

  node empty_artifact {
    type: artifact
  }

  node both_modes {
    type: artifact
    artifact: "social.linkedin.post"
    data: @ts { return { text: "a" } }
    items: @ts { return [] }
  }

  flow {
    root -> bad_schema -> empty_artifact -> both_modes
  }
}
`

    const parsed = parse(bad)
    expect(parsed.errors).toEqual([])

    const errors = validate(parsed.ast)
      .filter((d) => d.severity === 'error')
      .map((d) => d.message)

    expect(errors.some((m) => m.includes('Unknown artifact schema "unknown.type"'))).toBe(true)
    expect(errors.some((m) => m.includes('requires either "artifact" + "data"'))).toBe(true)
    expect(errors.some((m) => m.includes('cannot declare both single-mode'))).toBe(true)
  })

  test('keeps deprecated approvedOutput and rejectedOutput passing with warning diagnostics', () => {
    const legacy = `
workflow legacy_review {
  root {
    type: code
    code: @ts { return {} }
  }

  node approve_step {
    type: code
    code: @ts { return {} }
    review: {
      enabled: true
      approved_output: @ts { return { ok: true } }
      rejected_output: @ts { return { ok: false } }
    }
  }

  flow {
    root -> approve_step
  }
}
`

    const parsed = parse(legacy)
    expect(parsed.errors).toEqual([])

    const diags = validate(parsed.ast)
    expect(diags.filter((d) => d.severity === 'error')).toEqual([])

    const warnings = diags.filter((d) => d.severity === 'warning').map((d) => d.message)
    expect(warnings.some((m) => m.includes('approved_output'))).toBe(true)
    expect(warnings.some((m) => m.includes('rejected_output'))).toBe(true)
  })
})
