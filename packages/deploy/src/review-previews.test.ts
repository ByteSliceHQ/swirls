/**
 * Lowers `examples/review-previews.swirls` and reads the result the way a
 * runtime does: a review field is code when `configValueKinds` says so, and
 * the value as written otherwise. Each review's content is then run against
 * a small stand-in for the run's context, to hold the example to the content
 * kinds it says it shows.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

import { join } from 'pathe'

import {
  type DeploymentDefinition,
  parseDeploymentDefinition,
} from '@swirls/definition/deployment-definition'
import {
  FILE_HANDLE_KIND,
  type FileHandle,
  fileBlobSchema,
  isFileBlob,
} from '@swirls/definition/file-values'
import { contentSchema } from '@swirls/definition/schemas'
import { swirlsHost } from '@swirls/language'

import { lowerSwirlsSources } from './lower'

const EXAMPLE = 'review-previews.swirls'
const SOURCE = readFileSync(join(import.meta.dir, '../../language/examples', EXAMPLE), 'utf8')

type LoweredNode = NonNullable<DeploymentDefinition['workflows']>[number]['nodes'][number]

interface RunContext {
  nodes: Record<string, { input?: unknown; output?: unknown }>
}

function lowerExample(): LoweredNode[] {
  const result = lowerSwirlsSources({ [EXAMPLE]: SOURCE }, { host: swirlsHost })

  expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([])
  expect(result.ok).toBe(true)

  const parsed = parseDeploymentDefinition(result.definition)

  if (!parsed.success) {
    throw new Error('the lowered example is not a deployment definition')
  }

  return parsed.data.workflows?.find((workflow) => workflow.name === 'review_previews')?.nodes ?? []
}

/** Runs the body of an `@ts { … }` block. The example's blocks are plain JavaScript. */
function run(code: string, context: RunContext): unknown {
  return new Function('context', code)(context)
}

/** The body of a code node. */
function codeOf(node: LoweredNode): string {
  return node.config.type === 'code' ? (node.config.code ?? '') : ''
}

/** A field of a node's config or review: run it when its kind is `ts`, else as written. */
function evaluate(
  node: LoweredNode,
  key: string,
  value: string | undefined,
  context: RunContext,
): unknown {
  if (value === undefined) {
    return undefined
  }

  return node.configValueKinds?.[key] === 'ts' ? run(value, context) : value
}

/** What a runtime does with a node's output: store each blob, leave its handle. */
function storeBlobs(value: unknown, stored: FileHandle[]): unknown {
  if (isFileBlob(value)) {
    const handle: FileHandle = {
      kind: FILE_HANDLE_KIND,
      id: `file_${stored.length + 1}`,
      mediaType: value.mediaType,
      name: value.name,
      size: 'text' in value ? value.text.length : value.base64.length,
    }

    stored.push(handle)

    return handle
  }

  if (Array.isArray(value)) {
    return value.map((item) => storeBlobs(item, stored))
  }

  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, storeBlobs(item, stored)]),
    )
  }

  return value
}

describe('examples/review-previews.swirls', () => {
  const nodes = lowerExample()
  const byName = new Map(nodes.map((node) => [node.name, node]))

  const node = (name: string): LoweredNode => {
    const found = byName.get(name)

    if (!found) {
      throw new Error(`no node "${name}" in the example`)
    }

    return found
  }

  const stored: FileHandle[] = []

  const context: RunContext = {
    nodes: {
      root: { input: { customer: ' Acme ', email: ' Ada@Example.com ', quarter: 'Q3 2026' } },
    },
  }

  // The code nodes, in flow order. The gates only return a marker.
  for (const name of ['root', 'report', 'chart']) {
    const output = storeBlobs(run(codeOf(node(name)), context), stored)

    context.nodes[name] = { ...context.nodes[name], output }
  }

  const reviewContent = (name: string): unknown =>
    evaluate(node(name), 'review.content', node(name).reviewConfig?.content, context)

  test('records which review fields are code, beside the config kinds', () => {
    expect(Object.fromEntries(nodes.map((n) => [n.name, n.configValueKinds]))).toEqual({
      root: { code: 'ts' },
      report: { code: 'ts' },
      chart: { code: 'ts' },
      approve_report: { code: 'ts', 'review.title': 'ts', 'review.content': 'ts' },
      approve_media: { code: 'ts', 'review.content': 'ts' },
      approve_announcement: { code: 'ts', 'review.content': 'ts' },
      send_report: { to: 'ts', subject: 'ts', text: 'ts', html: 'ts', 'review.title': 'ts' },
    })
  })

  test('the report node declares format: markdown and marks its Markdown field', () => {
    expect(node('report').outputFormat).toBe('markdown')

    expect(node('report').outputSchema?.properties?.markdown).toMatchObject({
      contentMediaType: 'text/markdown',
    })

    const output = context.nodes.report?.output as { title: string; markdown: string }

    expect(output.title).toBe('Q3 2026 report for Acme')
    expect(output.markdown).toStartWith('# Q3 2026 report for Acme\n')
    expect(output.markdown).toContain('| September | $61k |')
  })

  test('the chart node returns a file blob, which becomes a file handle', () => {
    const raw = run(codeOf(node('chart')), { nodes: { root: context.nodes.root ?? {} } })

    const blob = fileBlobSchema.parse((raw as { chart: unknown }).chart)

    expect(blob).toMatchObject({ mediaType: 'image/svg+xml', name: 'revenue.svg' })
    expect('text' in blob ? blob.text : '').toStartWith('<svg xmlns="http://www.w3.org/2000/svg"')

    expect(stored).toHaveLength(1)
    expect(context.nodes.chart?.output).toEqual({ chart: stored[0] })
  })

  test('approve_report: computed Markdown content', () => {
    const gate = node('approve_report')

    expect(evaluate(gate, 'review.title', gate.reviewConfig?.title, context)).toBe(
      'Approve: Q3 2026 report for Acme',
    )

    // A literal is the value as written.
    expect(evaluate(gate, 'review.description', gate.reviewConfig?.description, context)).toBe(
      'Read the report as the customer will. Approve it to move on to the media kit.',
    )

    const content = reviewContent('approve_report')

    expect(content).toBeString()
    expect(content).toContain('# Q3 2026 report for Acme')
    expect(content).toContain('_Prepared for Acme (ada@example.com). Quarter total: $151k._')
  })

  test('approve_media: a mixed envelope with an image, a video, HTML and the stored chart', () => {
    const content = contentSchema.parse(reviewContent('approve_media'))

    expect(content.kind).toBe('mixed')

    const parts = content.kind === 'mixed' ? content.parts : []

    expect(parts.map((part) => part.kind)).toEqual(['markdown', 'image', 'video', 'html', 'file'])
    expect(parts[4]).toEqual({ kind: 'file', file: stored[0]!, alt: 'Revenue by month' })
  })

  test('approve_media: leaves the chart out when it was not stored', () => {
    const unstored: RunContext = {
      nodes: { ...context.nodes, chart: { output: { chart: { kind: 'swirls.blob' } } } },
    }

    const gate = node('approve_media')

    const content = contentSchema.parse(
      evaluate(gate, 'review.content', gate.reviewConfig?.content, unstored),
    )

    expect(content.kind === 'mixed' ? content.parts.map((part) => part.kind) : []).toEqual([
      'markdown',
      'image',
      'video',
      'html',
    ])
  })

  test('approve_announcement: an email envelope', () => {
    const content = contentSchema.parse(reviewContent('approve_announcement'))

    expect(content).toMatchObject({
      kind: 'email',
      from: 'Reports <noreply@swirls.ai>',
      to: 'account-team@example.com',
      cc: 'finance@example.com',
      replyTo: 'reports@example.com',
      subject: 'Going out today: Q3 2026 report for Acme',
    })

    expect(content.kind === 'email' ? content.html : '').toContain('<strong>Acme</strong>')
  })

  test('send_report: a review on an email node with no content', () => {
    const send = node('send_report')

    expect(send.type).toBe('email')
    expect(send.reviewConfig).toMatchObject({ enabled: true })
    expect(send.reviewConfig?.content).toBeUndefined()

    expect(send.reviewConfig?.actions).toEqual([
      { id: 'send', label: 'Send', outcome: 'approve' },
      { id: 'hold', label: 'Hold', outcome: 'reject' },
    ])

    expect(evaluate(send, 'review.title', send.reviewConfig?.title, context)).toBe(
      'Send to ada@example.com?',
    )

    // The node's own fields are what the preview is built from.
    const config = send.config.type === 'email' ? send.config : undefined

    const email = contentSchema.parse({
      kind: 'email',
      from: evaluate(send, 'from', config?.from, context),
      to: evaluate(send, 'to', config?.to, context),
      replyTo: evaluate(send, 'replyTo', config?.replyTo, context),
      subject: evaluate(send, 'subject', config?.subject, context),
      text: evaluate(send, 'text', config?.text, context),
      html: evaluate(send, 'html', config?.html, context),
    })

    expect(email).toMatchObject({
      kind: 'email',
      from: 'Reports <noreply@swirls.ai>',
      to: 'ada@example.com',
      replyTo: 'reports@example.com',
      subject: 'Q3 2026 report for Acme',
    })
  })
})
