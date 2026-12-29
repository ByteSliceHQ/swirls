import { describe, expect, test } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { parse } from '@swirls/language'
import { buildWorkspaceResourceIndex } from '@swirls/language/workspace'

import { buildVirtualTsContent, collectTsBlocks } from './virtual-docs'

const SUBGRAPH_WORKFLOW_PATH = path.join(
  import.meta.dir,
  '../../../language/examples/subgraph-workflow.swirls',
)

const STREAM_EXAMPLE_PATH = path.join(import.meta.dir, '../../../language/examples/stream.swirls')

const LOOP_INLINE_SUBGRAPH_FIXTURE = path.join(
  import.meta.dir,
  '../../../language/src/__fixtures__/loop-inline-subgraph.swirls',
)

const LOOP_BATCH_PIPELINE_EXAMPLE = path.join(
  import.meta.dir,
  '../../../language/examples/loop-batch-pipeline.swirls',
)

const VALID_INTEGRATION_FIXTURE = path.join(
  import.meta.dir,
  '../../../language/src/__fixtures__/valid-integration.swirls',
)

describe('TS block return type constraints', () => {
  test('graph node input block gets return type from subgraph root inputSchema', () => {
    const content = fs.readFileSync(SUBGRAPH_WORKFLOW_PATH, 'utf8')
    const result = parse(content)
    expect(result.errors).toHaveLength(0)
    const blocks = collectTsBlocks(result.ast)
    const inputBlock = blocks.find((b) => b.configKey === 'input' && b.nodeName === 'run_helper')
    expect(inputBlock).toBeDefined()
    const virtual = buildVirtualTsContent(inputBlock!)
    expect(virtual).toContain('type __ExpectedReturn = ')
    expect(virtual).toContain('async function __expr(): Promise<__ExpectedReturn> {')
    // helper_graph root node inputSchema is { value: number }
    expect(virtual).toContain('value: number')
  })

  test('code block with outputSchema gets return type', () => {
    const content = fs.readFileSync(SUBGRAPH_WORKFLOW_PATH, 'utf8')
    const result = parse(content)
    const blocks = collectTsBlocks(result.ast)

    // root node in main_graph has outputSchema { value: number }
    const rootCodeBlock = blocks.find(
      (b) => b.configKey === 'code' && b.nodeName === 'root' && b.workflowName === 'main_graph',
    )

    expect(rootCodeBlock).toBeDefined()
    const virtual = buildVirtualTsContent(rootCodeBlock!)
    expect(virtual).toContain('type __ExpectedReturn = ')
    expect(virtual).toContain('value: number')
  })

  test('code block with schema: named ref gets return type from top-level schema', () => {
    const content = `
schema shared {
  label: "S"
  schema: @json {
    { "type": "object", "properties": { "k": { "type": "number" } } }
  }
}
graph g {
  label: "G"
  root {
    type: code
    label: "R"
    output_schema: shared
    code: @ts { return { k: 1 } }
  }
}
`

    const result = parse(content)
    expect(result.errors).toHaveLength(0)
    const blocks = collectTsBlocks(result.ast)
    const codeBlock = blocks.find((b) => b.configKey === 'code' && b.nodeName === 'root')
    expect(codeBlock).toBeDefined()
    const virtual = buildVirtualTsContent(codeBlock!)
    expect(virtual).toContain('k?: number')
  })

  test('prompt block gets string return type', () => {
    const content = `
form f { label: "F" schema: {} }
graph g {
  node n {
    type: ai
    kind: text
    prompt: @ts {
      return "hello"
    }
  }
  flow { n -> n }
}
`

    const result = parse(content)
    expect(result.errors).toHaveLength(0)
    const blocks = collectTsBlocks(result.ast)
    const promptBlock = blocks.find((b) => b.configKey === 'prompt' && b.nodeName === 'n')
    expect(promptBlock).toBeDefined()
    const virtual = buildVirtualTsContent(promptBlock!)
    expect(virtual).toContain('type __ExpectedReturn = string')
    expect(virtual).toContain('async function __expr(): Promise<__ExpectedReturn> {')
  })

  test('embed prompt block may return a string or a list of strings', () => {
    const content = `
form f { label: "F" schema: {} }
graph g {
  node n {
    type: ai
    kind: embed
    prompt: @ts {
      return ["hello", "world"]
    }
  }
  flow { n -> n }
}
`

    const result = parse(content)
    expect(result.errors).toHaveLength(0)
    const blocks = collectTsBlocks(result.ast)
    const promptBlock = blocks.find((b) => b.configKey === 'prompt' && b.nodeName === 'n')
    expect(promptBlock).toBeDefined()
    const virtual = buildVirtualTsContent(promptBlock!)
    expect(virtual).toContain('type __ExpectedReturn = string | string[]')
    expect(virtual).toContain('async function __expr(): Promise<__ExpectedReturn> {')
  })

  test('audio prompt block gets string return type', () => {
    const content = `
form f { label: "F" schema: {} }
graph g {
  node n {
    type: ai
    kind: audio
    prompt: @ts {
      return "hello"
    }
    options: { voice: "af_heart" }
  }
  flow { n -> n }
}
`

    const result = parse(content)
    expect(result.errors).toHaveLength(0)
    const blocks = collectTsBlocks(result.ast)
    const promptBlock = blocks.find((b) => b.configKey === 'prompt' && b.nodeName === 'n')
    expect(promptBlock).toBeDefined()
    const virtual = buildVirtualTsContent(promptBlock!)
    expect(virtual).toContain('type __ExpectedReturn = string\n')
  })

  test('code block after an audio node reads its output as a file handle', () => {
    const content = `
graph g {
  root {
    type: ai
    kind: audio
    label: "Speak"
    model: "hexgrad/kokoro-82m"
    prompt: "Hello."
    options: { voice: "af_heart" }
  }
  node next {
    type: code
    label: "Next"
    code: @ts { return context.nodes.root.output.mediaType }
  }
  flow {
    root -> next
  }
}
`

    const result = parse(content)
    expect(result.errors).toHaveLength(0)
    const blocks = collectTsBlocks(result.ast)
    const codeBlock = blocks.find((b) => b.configKey === 'code' && b.nodeName === 'next')
    expect(codeBlock).toBeDefined()
    const virtual = buildVirtualTsContent(codeBlock!)

    expect(virtual).toContain(
      "root: { output: { kind: 'swirls.file'; id: string; mediaType: string; name: string; size: number; sha256?: string } }",
    )
  })

  test('switch router block gets union of case labels', () => {
    const content = `
form f { label: "F" schema: {} }
graph g {
  node classify {
    type: switch
    cases: ["urgent", "normal", "low"]
    router: @ts {
      return "urgent"
    }
  }
  flow { classify -> classify }
}
`

    const result = parse(content)
    expect(result.errors).toHaveLength(0)
    const blocks = collectTsBlocks(result.ast)
    const routerBlock = blocks.find((b) => b.configKey === 'router' && b.nodeName === 'classify')
    expect(routerBlock).toBeDefined()
    const virtual = buildVirtualTsContent(routerBlock!)
    expect(virtual).toContain('type __ExpectedReturn = ')
    expect(virtual).toContain('"urgent" | "normal" | "low"')
    expect(virtual).toContain('async function __expr(): Promise<__ExpectedReturn> {')
  })

  test('database query params: one value for each placeholder of the query block', () => {
    const content = `
database db {
  schema: @prisma { model Item { id Int @id score Int } }
}
query big_items {
  label: "Items"
  database: db
  sql: @sql { SELECT id FROM "Item" WHERE score > {{min}} AND score < {{max}} AND id > {{min}} }
}
graph g {
  root {
    type: database
    query: big_items
    params: @ts { return { min: 1, max: 5 } }
  }
  flow { root -> root }
}
`

    const result = parse(content)
    expect(result.errors).toHaveLength(0)
    const blocks = collectTsBlocks(result.ast)
    const paramsBlock = blocks.find((b) => b.configKey === 'params' && b.nodeName === 'root')
    expect(paramsBlock).toBeDefined()
    const virtual = buildVirtualTsContent(paramsBlock!)
    expect(virtual).toContain('type __ExpectedReturn = { min: unknown; max: unknown }')
  })

  test('stream condition block gets boolean return type', () => {
    const content = fs.readFileSync(STREAM_EXAMPLE_PATH, 'utf8')
    const result = parse(content)
    expect(result.errors).toHaveLength(0)
    const blocks = collectTsBlocks(result.ast)

    const cond = blocks.find(
      (b) => b.streamDecl?.name === 'store_topic_tokens' && b.configKey === 'condition',
    )

    expect(cond).toBeDefined()
    const virtual = buildVirtualTsContent(cond!)
    expect(virtual).toContain('type __ExpectedReturn = boolean')
  })

  test('stream prepare block gets return type from stream schema', () => {
    const content = fs.readFileSync(STREAM_EXAMPLE_PATH, 'utf8')
    const result = parse(content)
    expect(result.errors).toHaveLength(0)
    const blocks = collectTsBlocks(result.ast)

    const prep = blocks.find(
      (b) => b.streamDecl?.name === 'store_topic_tokens' && b.configKey === 'prepare',
    )

    expect(prep).toBeDefined()
    const virtual = buildVirtualTsContent(prep!)
    expect(virtual).toContain('type __ExpectedReturn = ')
    expect(virtual).toContain('topic: string')
    expect(virtual).toContain('tokens: number')
  })

  test('map node items block expects array of subgraph root input type', () => {
    const content = fs.readFileSync(LOOP_INLINE_SUBGRAPH_FIXTURE, 'utf8')
    const result = parse(content)
    expect(result.errors).toHaveLength(0)
    const blocks = collectTsBlocks(result.ast)
    const items = blocks.find((b) => b.configKey === 'items' && b.nodeName === 'each_item')
    expect(items).toBeDefined()
    const virtual = buildVirtualTsContent(items!)
    expect(virtual).toContain('type __ExpectedReturn = ')
    expect(virtual).toContain('[]')
    expect(virtual).toContain('x: number')
  })

  test('subgraph inner @ts sees context.iteration for map', () => {
    const content = fs.readFileSync(LOOP_INLINE_SUBGRAPH_FIXTURE, 'utf8')
    const result = parse(content)
    expect(result.errors).toHaveLength(0)
    const blocks = collectTsBlocks(result.ast)

    const innerCode = blocks.find(
      (b) => b.workflowName.includes('subgraph') && b.nodeName === 'root' && b.configKey === 'code',
    )

    expect(innerCode).toBeDefined()

    if (!innerCode) {
      throw new Error('Expected map subgraph code block')
    }

    const virtual = buildVirtualTsContent(innerCode)
    expect(virtual).toContain('iteration: { index: number; item:')
    expect(virtual).toContain('x: number')
  })

  test('fanout iteration context omits sequential previous output', () => {
    const result = parse(`workflow parent {
  root {
    type: code
    code: @ts { return { items: [{ x: 1 }] } }
  }
  node each_item {
    type: fanout
    items: @ts { return context.nodes.root.output.items }
    max_items: 10
    concurrency: 2
    subgraph {
      root {
        type: code
        input_schema: @json { { "type": "object", "properties": { "x": { "type": "number" } } } }
        code: @ts { return context.iteration.item }
      }
    }
  }
  flow { root -> each_item }
}`)

    expect(result.errors).toHaveLength(0)
    const blocks = collectTsBlocks(result.ast)

    const innerCode = blocks.find(
      (block) =>
        block.workflowName.includes('subgraph') &&
        block.nodeName === 'root' &&
        block.configKey === 'code',
    )

    expect(innerCode).toBeDefined()

    if (!innerCode) {
      throw new Error('Expected fanout subgraph code block')
    }

    const virtual = buildVirtualTsContent(innerCode)
    expect(virtual).toContain('iteration: { index: number; item: { x?: number }; total: number }')
  })

  test('while condition and update on parent graph include context.iteration', () => {
    const content = fs.readFileSync(LOOP_BATCH_PIPELINE_EXAMPLE, 'utf8')
    const result = parse(content)
    expect(result.errors).toHaveLength(0)
    const blocks = collectTsBlocks(result.ast)
    const cond = blocks.find((b) => b.nodeName === 'refine_digest' && b.configKey === 'condition')
    const upd = blocks.find((b) => b.nodeName === 'refine_digest' && b.configKey === 'update')
    expect(cond?.loopHost?.type).toBe('while')
    expect(upd?.loopHost?.type).toBe('while')

    for (const b of [cond, upd]) {
      expect(b).toBeDefined()
      const virtual = buildVirtualTsContent(b!)
      expect(virtual).toContain('iteration: { index: number; input:')
      expect(virtual).toContain('draft: string')
    }
  })

  test('integration action params block gets typed return from action input schema', () => {
    const content = fs.readFileSync(VALID_INTEGRATION_FIXTURE, 'utf8')
    const result = parse(content)
    expect(result.errors).toHaveLength(0)
    const blocks = collectTsBlocks(result.ast)
    const paramsBlock = blocks.find((b) => b.nodeName === 'post_slack' && b.configKey === 'params')
    expect(paramsBlock).toBeDefined()
    const virtual = buildVirtualTsContent(paramsBlock!)
    expect(virtual).toContain('type __ExpectedReturn = {')
    expect(virtual).toContain('channel: string')
    expect(virtual).toContain('text: string')
  })

  test('integration action infers downstream output type from action block schema', () => {
    const source = `
action slack_post_message {
  provider: slack
  method: POST
  path: "/chat.postMessage"
  input: @json {
    {
      "type": "object",
      "required": ["channel", "text"],
      "properties": {
        "channel": { "type": "string" },
        "text": { "type": "string" }
      }
    }
  }
  output: @json {
    {
      "type": "object",
      "required": ["ok"],
      "properties": { "ok": { "type": "boolean" } }
    }
  }
}
connection team_slack { provider: slack }
workflow notify {
  label: "Notify"
  root { type: code code: @ts { return { channel: "C1", text: "hi" } } }
  node post_slack {
    type: integration
    connection: team_slack
    action: slack_post_message
    params: @ts { return { channel: "C1", text: "hi" } }
  }
  node after {
    type: code
    code: @ts { return context.nodes.post_slack.output.ok }
  }
  flow {
    root -> post_slack
    post_slack -> after
  }
}
`

    const result = parse(source)
    expect(result.errors).toHaveLength(0)
    const blocks = collectTsBlocks(result.ast)
    const afterBlock = blocks.find((b) => b.nodeName === 'after' && b.configKey === 'code')
    expect(afterBlock).toBeDefined()
    const virtual = buildVirtualTsContent(afterBlock!)
    expect(virtual).toContain('post_slack: { output: { ok: boolean')
  })

  test('integration action typing resolves cross-file connection via workspace', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swirls-lsp-int-'))

    try {
      fs.writeFileSync(
        path.join(dir, 'connections.swirls'),
        `connection team_slack { provider: slack }
`,
        'utf-8',
      )

      fs.writeFileSync(
        path.join(dir, 'actions.swirls'),
        `action slack_post_message {
  provider: slack
  method: POST
  path: "/chat.postMessage"
  input: @json {
    {
      "type": "object",
      "required": ["channel", "text"],
      "properties": {
        "channel": { "type": "string" },
        "text": { "type": "string" }
      }
    }
  }
}
`,
        'utf-8',
      )

      const workflowSource = `
workflow notify {
  label: "Notify"
  root { type: code code: @ts { return {} } }
  node post_slack {
    type: integration
    connection: team_slack
    action: slack_post_message
    params: @ts { return { channel: "C1", text: "hi" } }
  }
  flow { root -> post_slack }
}
`

      fs.writeFileSync(path.join(dir, 'notify.swirls'), workflowSource, 'utf-8')

      const { ast, errors } = parse(workflowSource)
      expect(errors).toHaveLength(0)

      const localBlock = collectTsBlocks(ast).find(
        (b) => b.nodeName === 'post_slack' && b.configKey === 'params',
      )

      expect(localBlock).toBeDefined()
      const localVirtual = buildVirtualTsContent(localBlock!)
      expect(localVirtual).not.toContain('channel: string')

      const workspace = buildWorkspaceResourceIndex({ cwd: dir })

      const wsBlock = collectTsBlocks(ast, { workspace }).find(
        (b) => b.nodeName === 'post_slack' && b.configKey === 'params',
      )

      expect(wsBlock).toBeDefined()
      const wsVirtual = buildVirtualTsContent(wsBlock!)
      expect(wsVirtual).toContain('channel: string')
      expect(wsVirtual).toContain('text: string')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('graphql integration params block emits alias declarations before __ExpectedReturn', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swirls-lsp-gql-params-'))
    const schemaPath = path.join(import.meta.dir, '../graphql-action/__fixtures__/users.graphql')

    try {
      fs.mkdirSync(path.join(dir, 'swirls/integrations/test'), {
        recursive: true,
      })

      fs.writeFileSync(
        path.join(dir, 'swirls/integrations/test/schema.graphql'),
        fs.readFileSync(schemaPath, 'utf-8'),
      )

      fs.writeFileSync(
        path.join(dir, 'swirls/integrations/test/list_issues.swirls'),
        `action test_list_issues {
  provider: test
  method: POST
  path: "/graphql"
  document: "query issues($first: Int, $filter: IssueFilter) { issues(first: $first, filter: $filter) { nodes { id } } }"
}
`,
      )

      fs.writeFileSync(
        path.join(dir, 'connections.swirls'),
        `connection test_conn { provider: test }
`,
      )

      const workflowSource = `
workflow list_issues {
  label: "List issues"
  root { type: code code: @ts { return {} } }
  node fetch_issues {
    type: integration
    connection: test_conn
    action: test_list_issues
    params: @ts {
      const input = context.nodes.root.output
      return { first: input.first ?? 50, filter: input.filter }
    }
  }
  flow { root -> fetch_issues }
}
`

      fs.writeFileSync(path.join(dir, 'list_issues.swirls'), workflowSource)

      const { ast, errors } = parse(workflowSource)
      expect(errors).toHaveLength(0)

      const workspace = buildWorkspaceResourceIndex({ cwd: dir })

      const readWorkspaceFile = (relativePath: string) => {
        const fullPath = path.join(dir, relativePath)

        if (!fs.existsSync(fullPath)) {
          return undefined
        }

        return fs.readFileSync(fullPath, 'utf-8')
      }

      const paramsBlock = collectTsBlocks(ast, {
        workspace,
        readWorkspaceFile,
      }).find((b) => b.nodeName === 'fetch_issues' && b.configKey === 'params')

      expect(paramsBlock).toBeDefined()

      const virtual = buildVirtualTsContent(paramsBlock!)
      expect(virtual).toContain('type IssueFilter =')
      expect(virtual).toContain('type __ExpectedReturn = {')
      expect(virtual).not.toContain('type __ExpectedReturn = type ')
      expect(virtual).toContain('"filter"?: IssueFilter')
      expect(virtual).toContain('"first"?: number')
      expect(virtual).toContain('async function __expr(): Promise<__ExpectedReturn> {')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('graphql integration infers downstream output type from document selection', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swirls-lsp-gql-output-'))
    const schemaPath = path.join(import.meta.dir, '../graphql-action/__fixtures__/users.graphql')

    try {
      fs.mkdirSync(path.join(dir, 'swirls/integrations/test'), {
        recursive: true,
      })

      fs.writeFileSync(
        path.join(dir, 'swirls/integrations/test/schema.graphql'),
        fs.readFileSync(schemaPath, 'utf-8'),
      )

      fs.writeFileSync(
        path.join(dir, 'swirls/integrations/test/list_issues.swirls'),
        `action test_list_issues {
  provider: test
  method: POST
  path: "/graphql"
  document: "query issues($first: Int) { issues(first: $first) { nodes { id name } } }"
}
`,
      )

      fs.writeFileSync(
        path.join(dir, 'connections.swirls'),
        `connection test_conn { provider: test }
`,
      )

      const workflowSource = `
workflow list_issues {
  label: "List issues"
  root { type: code code: @ts { return { first: 10 } } }
  node fetch_issues {
    type: integration
    connection: test_conn
    action: test_list_issues
    params: @ts { return { first: 10 } }
  }
  node after {
    type: code
    code: @ts { return context.nodes.fetch_issues.output.nodes[0].id }
  }
  flow {
    root -> fetch_issues
    fetch_issues -> after
  }
}
`

      fs.writeFileSync(path.join(dir, 'list_issues.swirls'), workflowSource)

      const { ast, errors } = parse(workflowSource)
      expect(errors).toHaveLength(0)

      const workspace = buildWorkspaceResourceIndex({ cwd: dir })

      const readWorkspaceFile = (relativePath: string) => {
        const fullPath = path.join(dir, relativePath)

        if (!fs.existsSync(fullPath)) {
          return undefined
        }

        return fs.readFileSync(fullPath, 'utf-8')
      }

      const afterBlock = collectTsBlocks(ast, {
        workspace,
        readWorkspaceFile,
      }).find((b) => b.nodeName === 'after' && b.configKey === 'code')

      expect(afterBlock).toBeDefined()

      const virtual = buildVirtualTsContent(afterBlock!)
      expect(virtual).toContain('fetch_issues: { output: { "nodes":')
      expect(virtual).toContain('"id": string')
      expect(virtual).toContain('"name": string')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
