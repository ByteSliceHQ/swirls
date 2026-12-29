import type { CompletionItem, Position } from 'vscode-languageserver'
import { CompletionItemKind } from 'vscode-languageserver'
import type { TextDocument } from 'vscode-languageserver-textdocument'

import { type AIKind, aiKindSchema } from '@swirls/definition/schemas'
import type { SwirlsFile, WorkflowDecl } from '@swirls/language'
import type { WorkspaceResourceIndex } from '@swirls/language/workspace'

import { harnessProviderDetail, harnessProviders, harnessTypes } from './language-host'
import { parse } from './parse-cache'

/**
 * If position is inside a `node X { ... }` or `root { ... }` block within a graph, return that graph and node name.
 */
export function getNodeContextAtPosition(
  document: TextDocument,
  position: Position,
  ast: SwirlsFile,
): { graph: WorkflowDecl; nodeName: string } | null {
  const offset = document.offsetAt(position)
  const text = document.getText()

  const blocks: { start: number; nodeName: string }[] = []
  const rootRe = /\broot\s*\{/g
  const nodeRe = /\bnode\s+([a-zA-Z0-9_]+)\s*\{/g
  let m: RegExpExecArray | null = rootRe.exec(text)

  while (m !== null) {
    blocks.push({ start: m.index, nodeName: 'root' })
    m = rootRe.exec(text)
  }

  m = nodeRe.exec(text)

  while (m !== null) {
    blocks.push({ start: m.index, nodeName: m[1] })
    m = nodeRe.exec(text)
  }

  blocks.sort((a, b) => b.start - a.start)
  const block = blocks.find((b) => b.start <= offset)

  if (!block) {
    return null
  }

  const blockStart = block.start + text.slice(block.start).indexOf('{')
  let count = 1
  let pos = blockStart + 1

  while (count > 0 && pos < text.length) {
    const ch = text[pos]

    if (ch === '{') {
      count++
    } else if (ch === '}') {
      count--
    }

    pos++
  }

  const blockEnd = pos - 1

  if (offset > blockEnd) {
    return null
  }

  const textBeforeBlock = text.slice(0, block.start)

  const lastWorkflowMatch = Math.max(
    textBeforeBlock.lastIndexOf('workflow '),
    textBeforeBlock.lastIndexOf('graph '),
  )

  if (lastWorkflowMatch < 0) {
    return null
  }

  const afterWorkflow = text.slice(lastWorkflowMatch)

  const workflowNameMatch =
    afterWorkflow.match(/workflow\s+([a-zA-Z0-9_]+)\s*\{/) ??
    afterWorkflow.match(/graph\s+([a-zA-Z0-9_]+)\s*\{/)

  if (!workflowNameMatch) {
    return null
  }

  const graph = ast.workflows.find((g) => g.name === workflowNameMatch[1])

  if (!graph || !graph.nodes.some((n) => n.name === block.nodeName)) {
    return null
  }

  return { graph, nodeName: block.nodeName }
}

const TOP_LEVEL_KEYWORDS: CompletionItem[] = [
  {
    label: 'decision',
    kind: CompletionItemKind.Keyword,
    detail: 'Reusable typed Jev questions with explicit secret binding',
  },
  {
    label: 'form',
    kind: CompletionItemKind.Keyword,
    detail: 'Define a form resource',
  },
  {
    label: 'webhook',
    kind: CompletionItemKind.Keyword,
    detail: 'Define a webhook resource',
  },
  {
    label: 'schedule',
    kind: CompletionItemKind.Keyword,
    detail: 'Define a schedule resource',
  },
  {
    label: 'graph',
    kind: CompletionItemKind.Keyword,
    detail: 'Define a workflow',
  },
  {
    label: 'workflow',
    kind: CompletionItemKind.Keyword,
    detail: 'Define a workflow',
  },
  {
    label: 'goal',
    kind: CompletionItemKind.Keyword,
    detail: 'Define a verifiable operational goal contract',
  },
  {
    label: 'swarm',
    kind: CompletionItemKind.Keyword,
    detail: 'Define a persistent peer-to-peer agent team on a managed message board',
  },
  {
    label: 'trigger',
    kind: CompletionItemKind.Keyword,
    detail: 'Define a trigger',
  },
  {
    label: 'secret',
    kind: CompletionItemKind.Keyword,
    detail: 'Define a secret keys block',
  },
  {
    label: 'auth',
    kind: CompletionItemKind.Keyword,
    detail: 'Define an auth configuration',
  },
  {
    label: 'postgres',
    kind: CompletionItemKind.Keyword,
    detail: 'Define a PostgreSQL database connection and table schemas',
  },
  {
    label: 'disk',
    kind: CompletionItemKind.Keyword,
    detail: 'Declare a platform-managed shared disk for disk nodes and agents',
  },
  {
    label: 'computer',
    kind: CompletionItemKind.Keyword,
    detail: 'Declare a named Linux guest bound by shell nodes',
  },
  {
    label: 'operation',
    kind: CompletionItemKind.Keyword,
    detail: 'Declare a script that device nodes run on enrolled devices',
  },
  {
    label: 'skill',
    kind: CompletionItemKind.Keyword,
    detail: 'Declare a local knowledge skill from .agents/skills/',
  },
  {
    label: 'agent',
    kind: CompletionItemKind.Keyword,
    detail: 'Declare an agent profile (provider, model, secrets, tools, roles) for agent nodes',
  },
  {
    label: 'mcp',
    kind: CompletionItemKind.Keyword,
    detail: 'Declare an MCP server slot (label, description) for agents',
  },
  {
    label: 'connector',
    kind: CompletionItemKind.Keyword,
    detail: 'Declare an inbound OAuth application slot (label, description) for MCP channels',
  },
  {
    label: 'identity',
    kind: CompletionItemKind.Keyword,
    detail: 'Declare who signs in the customers of your apps, and the claims made about them',
  },
  {
    label: 'network',
    kind: CompletionItemKind.Keyword,
    detail: 'Declare a private connectivity boundary and exposure allowlist',
  },
  {
    label: 'stream',
    kind: CompletionItemKind.Keyword,
    detail: 'Define a named stream for graph output (schema, condition, prepare)',
  },
  {
    label: 'app',
    kind: CompletionItemKind.Keyword,
    detail: 'Declare a web application and its Swirls resource bindings',
  },
]

const NODE_TYPES: CompletionItem[] = [
  {
    label: 'decision',
    kind: CompletionItemKind.Value,
    detail: 'Evaluate a reusable Jev decision',
  },
  {
    label: 'ai',
    kind: CompletionItemKind.Constant,
    detail: `AI node (${aiKindSchema.options.join(', ')})`,
  },
  {
    label: 'code',
    kind: CompletionItemKind.Constant,
    detail: 'Code transformation node',
  },
  {
    label: 'http',
    kind: CompletionItemKind.Constant,
    detail: 'HTTP request node',
  },
  {
    label: 'integration',
    kind: CompletionItemKind.Constant,
    detail: 'Fabric integration proxy node (OAuth via connection block)',
  },
  {
    label: 'email',
    kind: CompletionItemKind.Constant,
    detail: 'Email node (Resend-backed)',
  },
  {
    label: 'switch',
    kind: CompletionItemKind.Constant,
    detail: 'Switch/branch node',
  },
  {
    label: 'scrape',
    kind: CompletionItemKind.Constant,
    detail: 'Web scrape node (Firecrawl-backed)',
  },
  {
    label: 'search',
    kind: CompletionItemKind.Constant,
    detail: 'Web search node (Firecrawl default, or Telem)',
  },
  {
    label: 'parallel',
    kind: CompletionItemKind.Constant,
    detail: 'Parallel.ai web search and URL extract',
  },
  { label: 'wait', kind: CompletionItemKind.Constant, detail: 'Wait node' },
  {
    label: 'graph',
    kind: CompletionItemKind.Constant,
    detail: 'Workflow node (call another workflow)',
  },
  {
    label: 'workflow',
    kind: CompletionItemKind.Constant,
    detail: 'Workflow node (call another workflow)',
  },
  {
    label: 'map',
    kind: CompletionItemKind.Constant,
    detail: 'Map over array (child workflow per item)',
  },
  {
    label: 'fanout',
    kind: CompletionItemKind.Constant,
    detail: 'Bounded concurrent child workflow per item',
  },
  {
    label: 'while',
    kind: CompletionItemKind.Constant,
    detail: 'While loop (child workflow per iteration)',
  },
  { label: 'stream', kind: CompletionItemKind.Constant, detail: 'Stream node' },
  {
    label: 'postgres',
    kind: CompletionItemKind.Constant,
    detail: 'Postgres SELECT or INSERT node',
  },
  {
    label: 'disk',
    kind: CompletionItemKind.Constant,
    detail: 'Mounted disk: run bash remotely (e.g. Archil disk.exec)',
  },
  {
    label: 'shell',
    kind: CompletionItemKind.Constant,
    detail: 'Run one bash command on a fresh computer guest',
  },
  {
    label: 'device',
    kind: CompletionItemKind.Constant,
    detail: 'Run an operation on an enrolled device or a group of devices',
  },
  {
    label: 'agent',
    kind: CompletionItemKind.Constant,
    detail: 'LLM agent node: bind to top-level agent block, optional tools + roles',
  },
  {
    label: 'swarm',
    kind: CompletionItemKind.Constant,
    detail: 'Swarm board node: post a message or create a task on a swarm channel',
  },
]

const PROPERTY_KEYS: CompletionItem[] = [
  {
    label: 'decision',
    kind: CompletionItemKind.Property,
    detail: 'Named decision declaration',
    insertText: 'decision: ',
  },
  {
    label: 'state',
    kind: CompletionItemKind.Property,
    detail: 'Decision state: literal or @ts',
    insertText: 'state: ',
  },
  {
    label: 'label',
    kind: CompletionItemKind.Property,
    detail: 'Display label',
  },
  {
    label: 'description',
    kind: CompletionItemKind.Property,
    detail: 'Optional description',
  },
  {
    label: 'enabled',
    kind: CompletionItemKind.Property,
    detail: 'Enable/disable',
  },
  {
    label: 'concurrency',
    kind: CompletionItemKind.Property,
    detail: 'Maximum concurrent work',
  },
  {
    label: 'execution_token_ttl',
    kind: CompletionItemKind.Property,
    detail: 'Execution authorization lifetime (5m–24h, default 150m)',
  },
  {
    label: 'items',
    kind: CompletionItemKind.Property,
    detail: '@ts block returning iteration items',
  },
  {
    label: 'max_items',
    kind: CompletionItemKind.Property,
    detail: 'Maximum number of iteration items',
  },
  {
    label: 'max_iterations',
    kind: CompletionItemKind.Property,
    detail: 'Maximum while-loop iterations',
  },
  {
    label: 'subgraph',
    kind: CompletionItemKind.Property,
    detail: 'Inline child workflow block',
  },
  {
    label: 'input',
    kind: CompletionItemKind.Property,
    detail: '@ts block returning child or loop input',
  },
  {
    label: 'workflow',
    kind: CompletionItemKind.Property,
    detail: 'Name of a child workflow',
  },
  {
    label: 'graph',
    kind: CompletionItemKind.Property,
    detail: 'Legacy alias for child workflow',
  },
  { label: 'schema', kind: CompletionItemKind.Property, detail: 'JSON Schema' },
  { label: 'type', kind: CompletionItemKind.Property, detail: 'Node type' },
  {
    label: 'stream',
    kind: CompletionItemKind.Property,
    detail: 'Stream node: name of the stream block to read',
  },
  {
    label: 'version',
    kind: CompletionItemKind.Property,
    detail: "Stream node: version of the records to read (default: the stream's current version)",
  },
  {
    label: 'filter',
    kind: CompletionItemKind.Property,
    detail:
      'Stream node: which records, as { field: { eq | ne | gt | gte | lt | lte | in | contains | exists: value } } with and, or, not; or @ts returning one',
  },
  {
    label: 'since',
    kind: CompletionItemKind.Property,
    detail:
      'Stream node: records written at or after an ISO time, or a duration back from now ("90d")',
  },
  {
    label: 'until',
    kind: CompletionItemKind.Property,
    detail: 'Stream node: records written before an ISO time, or a duration back from now',
  },
  {
    label: 'order',
    kind: CompletionItemKind.Property,
    detail: 'Stream node: newest (default), oldest, or { field: <path>, direction: asc | desc }',
  },
  {
    label: 'limit',
    kind: CompletionItemKind.Property,
    detail: 'Stream node: records to return, 1,000 by default and 10,000 at most',
  },
  {
    label: 'after',
    kind: CompletionItemKind.Property,
    detail: "Stream node: cursor from an earlier read's next",
  },
  {
    label: 'group_by',
    kind: CompletionItemKind.Property,
    detail: 'Stream node summary: hour, day, week, month, or a field',
  },
  {
    label: 'measure',
    kind: CompletionItemKind.Property,
    detail: 'Stream node summary columns: { name: count | { sum | min | max | avg: <field> } }',
    insertText: 'measure: { records: count }',
  },
  {
    label: 'operation',
    kind: CompletionItemKind.Property,
    detail: 'Node operation (e.g. bucket: download | upload; parallel: search | extract)',
  },
  {
    label: 'kind',
    kind: CompletionItemKind.Property,
    detail: `AI kind (${aiKindSchema.options.join(', ')})`,
  },
  {
    label: 'options',
    kind: CompletionItemKind.Property,
    detail: 'AI options specific to the kind (image, audio, video, embed)',
  },
  {
    label: 'cron',
    kind: CompletionItemKind.Property,
    detail: 'Cron expression',
  },
  {
    label: 'timezone',
    kind: CompletionItemKind.Property,
    detail: 'Timezone (IANA)',
  },
  {
    label: 'code',
    kind: CompletionItemKind.Property,
    detail: 'TypeScript code block',
  },
  {
    label: 'prompt',
    kind: CompletionItemKind.Property,
    detail: '@ts prompt body (AI nodes, agent nodes, etc.)',
  },
  { label: 'model', kind: CompletionItemKind.Property, detail: 'LLM model' },
  {
    label: 'mode',
    kind: CompletionItemKind.Property,
    detail: 'Parallel search: one-shot | agentic | fast',
  },
  { label: 'url', kind: CompletionItemKind.Property, detail: 'URL' },
  {
    label: 'query',
    kind: CompletionItemKind.Property,
    detail: 'Search query (string or @ts returning string)',
  },
  {
    label: 'limit',
    kind: CompletionItemKind.Property,
    detail: 'Search: max results (1–20, default 5)',
  },
  {
    label: 'sources',
    kind: CompletionItemKind.Property,
    detail: 'Search: web | news | images',
  },
  {
    label: 'categories',
    kind: CompletionItemKind.Property,
    detail: 'Search: github | research | pdf',
  },
  {
    label: 'location',
    kind: CompletionItemKind.Property,
    detail: 'Search: location bias (string)',
  },
  {
    label: 'country',
    kind: CompletionItemKind.Property,
    detail: 'Search: country code (e.g. US)',
  },
  {
    label: 'tbs',
    kind: CompletionItemKind.Property,
    detail: 'Search: time-based filter (e.g. qdr:w)',
  },
  {
    label: 'include_domains',
    kind: CompletionItemKind.Property,
    detail: 'Search: only include these domains',
  },
  {
    label: 'exclude_domains',
    kind: CompletionItemKind.Property,
    detail: 'Search: exclude these domains',
  },
  {
    label: 'scrape_formats',
    kind: CompletionItemKind.Property,
    detail: 'Search: attach page content (e.g. ["markdown"])',
  },
  {
    label: 'urls',
    kind: CompletionItemKind.Property,
    detail: 'Parallel extract: URLs to read (@ts block returning string[])',
  },
  { label: 'method', kind: CompletionItemKind.Property, detail: 'HTTP method' },
  {
    label: 'input_schema',
    kind: CompletionItemKind.Property,
    detail: 'Input JSON Schema',
  },
  {
    label: 'output_schema',
    kind: CompletionItemKind.Property,
    detail: 'Output JSON Schema',
  },
  {
    label: 'review',
    kind: CompletionItemKind.Property,
    detail: 'Human review (true or { enabled, title, description, content, schema, actions })',
  },
  {
    label: 'objective',
    kind: CompletionItemKind.Property,
    detail: 'Parallel: natural-language objective (@ts block)',
  },
  {
    label: 'search_queries',
    kind: CompletionItemKind.Property,
    detail: 'Parallel search: keyword queries (@ts block returning string[])',
  },
  {
    label: 'excerpts_max_chars_per_result',
    kind: CompletionItemKind.Property,
    detail: 'Parallel search: max chars per result (number)',
  },
  {
    label: 'excerpts_max_chars_total',
    kind: CompletionItemKind.Property,
    detail: 'Parallel search: max chars total across results (number)',
  },
  {
    label: 'full_content',
    kind: CompletionItemKind.Property,
    detail: 'Parallel extract: include full page content (boolean)',
  },
  {
    label: 'excerpts',
    kind: CompletionItemKind.Property,
    detail: 'Parallel extract: include excerpts (boolean)',
  },
  {
    label: 'postgres',
    kind: CompletionItemKind.Property,
    detail: 'Name of a top-level postgres block',
  },
  {
    label: 'disk',
    kind: CompletionItemKind.Property,
    detail: 'Name of a top-level disk block',
  },
  {
    label: 'computer',
    kind: CompletionItemKind.Property,
    detail: 'Name of a top-level computer block',
  },
  {
    label: 'device',
    kind: CompletionItemKind.Property,
    detail: 'Id of one enrolled device (quoted string or @ts returning one)',
  },
  {
    label: 'devices',
    kind: CompletionItemKind.Property,
    detail: 'Selector for a group of devices: tags, os, or both',
    insertText: 'devices: { tags: ["kiosk"], os: windows }',
  },
  {
    label: 'timeout_seconds',
    kind: CompletionItemKind.Property,
    detail: 'Seconds the command may run before it is stopped and the step fails, 1 to 3600',
  },
  {
    label: 'wait_seconds',
    kind: CompletionItemKind.Property,
    detail: 'Seconds to wait for a device to collect its run, 30 to 3600 (default 300)',
  },
  {
    label: 'command',
    kind: CompletionItemKind.Property,
    detail: 'Bash command (quoted string or @ts returning a string)',
  },
  {
    label: 'agent',
    kind: CompletionItemKind.Property,
    detail: 'Name of a top-level agent block',
  },
  {
    label: 'role',
    kind: CompletionItemKind.Property,
    detail: 'Agent node: role name defined on agent block',
  },
  {
    label: 'tools',
    kind: CompletionItemKind.Property,
    detail: 'Workflow names [ a, b ] exposed as LLM-callable tools',
  },
  {
    label: 'team',
    kind: CompletionItemKind.Property,
    detail: 'Agent block names [ a, b ] delegated to as subagents',
  },
  {
    label: 'disks',
    kind: CompletionItemKind.Property,
    detail:
      "Shared disk block names [ a, b ] the agent's file tools reach: on its computer, or with no machine when it has none",
  },
  {
    label: 'mcp',
    kind: CompletionItemKind.Property,
    detail: 'MCP block names [ a, b ] exposed to the agent as tool servers',
  },
  {
    label: 'system',
    kind: CompletionItemKind.Property,
    detail: '@ts system prompt snippet (agent, role, or node override)',
  },
  {
    label: 'max_steps',
    kind: CompletionItemKind.Property,
    detail: 'Agent block: maximum model/tool steps per run (default 10)',
  },
  {
    label: 'provider',
    kind: CompletionItemKind.Property,
    detail: 'Search: firecrawl | telem; LLM: openai | anthropic | google | openrouter | swirls',
  },
  {
    label: 'select',
    kind: CompletionItemKind.Property,
    detail: '@sql SELECT block',
  },
  {
    label: 'insert',
    kind: CompletionItemKind.Property,
    detail: '@sql INSERT block',
  },
  {
    label: 'update',
    kind: CompletionItemKind.Property,
    detail: '@sql UPDATE block',
  },
  {
    label: 'delete',
    kind: CompletionItemKind.Property,
    detail: '@sql DELETE block',
  },
  {
    label: 'params',
    kind: CompletionItemKind.Property,
    detail: '@ts block returning named parameters for {{key}} placeholders',
  },
  {
    label: 'condition',
    kind: CompletionItemKind.Property,
    detail: 'Optional @ts block (write nodes): skip write when false',
  },
]

const TRIGGER_RESOURCE_PREFIXES: CompletionItem[] = [
  { label: 'form:', kind: CompletionItemKind.Keyword, detail: 'Form trigger' },
  {
    label: 'webhook:',
    kind: CompletionItemKind.Keyword,
    detail: 'Webhook trigger',
  },
  {
    label: 'schedule:',
    kind: CompletionItemKind.Keyword,
    detail: 'Schedule trigger',
  },
  {
    label: 'stream:',
    kind: CompletionItemKind.Keyword,
    detail: 'Stream trigger: runs for each new record of a stream',
  },
  {
    label: 'data:',
    kind: CompletionItemKind.Keyword,
    detail: 'Data trigger: runs when a row is created, updated or deleted (data: db.Model.op)',
  },
]

/** What each ai kind outputs. Keyed by kind, so a kind added to the definition must be described. */
const AI_KIND_DETAILS: Record<AIKind, string> = {
  text: 'Plain text output',
  object: 'Structured output (use output_schema)',
  image: 'Generate image (a file handle, or a list when options.n is above 1)',
  audio: 'Generate speech from the prompt (a file handle)',
  video: 'Generate video (a file handle)',
  embed: 'Embedding(s): one vector for a string, a list of vectors for a list of strings',
}

/** The values offered for an ai node's `kind`: every kind of the definition, in its order. */
export const AI_KIND_VALUES: CompletionItem[] = aiKindSchema.options.map((kind) => ({
  label: kind,
  kind: CompletionItemKind.Constant,
  detail: AI_KIND_DETAILS[kind],
}))

const GRAPH_LEVEL_KEYWORDS: CompletionItem[] = [
  {
    label: 'flow',
    kind: CompletionItemKind.Keyword,
    detail: 'Edge connections (flow { ... })',
  },
  {
    label: 'root',
    kind: CompletionItemKind.Keyword,
    detail: 'Define the root node',
  },
  { label: 'node', kind: CompletionItemKind.Keyword, detail: 'Define a node' },
  {
    label: 'label',
    kind: CompletionItemKind.Property,
    detail: 'Workflow display label',
  },
  {
    label: 'description',
    kind: CompletionItemKind.Property,
    detail: 'Optional description',
  },
  {
    label: 'concurrency',
    kind: CompletionItemKind.Property,
    detail: 'Maximum ready nodes running at once (1–64, default 8)',
  },
  {
    label: 'execution_token_ttl',
    kind: CompletionItemKind.Property,
    detail: 'Execution authorization lifetime (5m–24h, default 150m)',
  },
]

function pickProperties(labels: string[]): CompletionItem[] {
  const set = new Set(labels)
  return PROPERTY_KEYS.filter((item) => set.has(item.label))
}

const FORM_PROPERTIES: CompletionItem[] = pickProperties([
  'label',
  'description',
  'enabled',
  'schema',
])

const WEBHOOK_PROPERTIES: CompletionItem[] = pickProperties([
  'label',
  'description',
  'enabled',
  'schema',
])

const SCHEDULE_PROPERTIES: CompletionItem[] = pickProperties([
  'label',
  'description',
  'cron',
  'timezone',
  'enabled',
])

const TRIGGER_PROPERTIES: CompletionItem[] = [
  ...pickProperties(['enabled']),
  ...TRIGGER_RESOURCE_PREFIXES,
  {
    label: 'filter',
    kind: CompletionItemKind.Property,
    detail: 'Stream triggers: which records fire it, as a filter object or @ts returning one',
  },
  {
    label: 'when',
    kind: CompletionItemKind.Property,
    detail: 'Data triggers on created or updated: which rows fire it, as { field: value, … }',
  },
  {
    label: 'target',
    kind: CompletionItemKind.Property,
    detail: 'What the trigger runs: workflow <name>, goal <name> or swarm <name>',
  },
]

const STREAM_PROPERTIES: CompletionItem[] = [
  ...pickProperties(['label', 'description', 'enabled']),
  {
    label: 'retention',
    kind: CompletionItemKind.Property,
    detail: 'How long each record is kept, such as "90d" (default 90 days, at most 400)',
    insertText: 'retention: "90d"',
  },
  {
    label: 'version',
    kind: CompletionItemKind.Property,
    detail: 'Active writer version (v1, v2, …) — must match a key in versions { }',
  },
  {
    label: 'versions',
    kind: CompletionItemKind.Keyword,
    detail: 'Per-version schema, condition, and prepare: versions { v1 { … } v2 { … } }',
  },
  {
    label: 'graph',
    kind: CompletionItemKind.Property,
    detail: 'Name of the workflow whose completed runs feed this stream',
  },
  {
    label: 'workflow',
    kind: CompletionItemKind.Property,
    detail: 'Name of the workflow whose completed runs feed this stream',
  },
]

const SECRET_BLOCK_PROPERTIES: CompletionItem[] = [
  ...pickProperties(['label', 'description']),
  {
    label: 'vars',
    kind: CompletionItemKind.Property,
    detail: 'Secret key names [ KEY1, KEY2 ]',
  },
]

const AUTH_BLOCK_PROPERTIES: CompletionItem[] = [
  ...pickProperties(['label', 'description']),
  {
    label: 'type',
    kind: CompletionItemKind.Property,
    detail: 'oauth | api_key | basic | bearer',
  },
  {
    label: 'secrets',
    kind: CompletionItemKind.Property,
    detail: 'Name of a secret block',
  },
  {
    label: 'grant_type',
    kind: CompletionItemKind.Property,
    detail: 'OAuth grant type (e.g. client_credentials)',
  },
  {
    label: 'client_id',
    kind: CompletionItemKind.Property,
    detail: 'OAuth client id (var from secret block)',
  },
  {
    label: 'client_secret',
    kind: CompletionItemKind.Property,
    detail: 'OAuth client secret (var from secret block)',
  },
  {
    label: 'token_url',
    kind: CompletionItemKind.Property,
    detail: 'OAuth token endpoint URL',
  },
  {
    label: 'key',
    kind: CompletionItemKind.Property,
    detail: 'API key value (var from secret block)',
  },
  {
    label: 'header',
    kind: CompletionItemKind.Property,
    detail: 'HTTP header name for API key',
  },
  {
    label: 'query_param',
    kind: CompletionItemKind.Property,
    detail: 'Query parameter name for API key',
  },
  {
    label: 'username',
    kind: CompletionItemKind.Property,
    detail: 'Basic auth username (var from secret block)',
  },
  {
    label: 'password',
    kind: CompletionItemKind.Property,
    detail: 'Basic auth password (var from secret block)',
  },
  {
    label: 'token',
    kind: CompletionItemKind.Property,
    detail: 'Bearer token (var from secret block)',
  },
]

const POSTGRES_BLOCK_PROPERTIES: CompletionItem[] = [
  {
    label: 'label',
    kind: CompletionItemKind.Property,
    detail: 'Display label',
  },
  {
    label: 'secrets',
    kind: CompletionItemKind.Property,
    detail: 'Name of a secret block',
  },
  {
    label: 'connection',
    kind: CompletionItemKind.Property,
    detail: 'Connection credential (secret var or literal string)',
  },
  {
    label: 'network',
    kind: CompletionItemKind.Property,
    detail: 'Private connectivity boundary for this database',
  },
  {
    label: 'table',
    kind: CompletionItemKind.Keyword,
    detail: 'Declare a table schema',
  },
]

const SKILL_BLOCK_PROPERTIES: CompletionItem[] = [
  {
    label: 'name',
    kind: CompletionItemKind.Property,
    detail: 'On-disk skill slug under .agents/skills/<name>/',
  },
]

const MCP_BLOCK_PROPERTIES: CompletionItem[] = [
  {
    label: 'label',
    kind: CompletionItemKind.Property,
    detail: 'Display label for the MCP server slot',
  },
  {
    label: 'description',
    kind: CompletionItemKind.Property,
    detail: 'Optional description of what the MCP server exposes',
  },
  {
    label: 'network',
    kind: CompletionItemKind.Property,
    detail: 'Private connectivity boundary for this MCP server',
  },
]

const IDENTITY_BLOCK_PROPERTIES: CompletionItem[] = [
  {
    label: 'label',
    kind: CompletionItemKind.Property,
    detail: 'Display label for the identity',
  },
  {
    label: 'description',
    kind: CompletionItemKind.Property,
    detail: 'Who signs in with it',
  },
  {
    label: 'claims',
    kind: CompletionItemKind.Property,
    detail: 'What the provider says about a person, which roles and grants may test',
  },
]

const NETWORK_BLOCK_PROPERTIES: CompletionItem[] = [
  {
    label: 'label',
    kind: CompletionItemKind.Property,
    detail: 'Display label for the network',
  },
  {
    label: 'description',
    kind: CompletionItemKind.Property,
    detail: 'Optional network purpose and scope',
  },
  {
    label: 'expose',
    kind: CompletionItemKind.Keyword,
    detail: 'Central allowlist of project interfaces exposed to the network',
  },
  ...['apps', 'channels', 'forms', 'webhooks', 'services', 'databases'].map(
    (label): CompletionItem => ({
      label,
      kind: CompletionItemKind.Property,
      detail: 'Network exposure allowlist',
    }),
  ),
]

const CONNECTOR_BLOCK_PROPERTIES: CompletionItem[] = [
  {
    label: 'label',
    kind: CompletionItemKind.Property,
    detail: 'Display label for the inbound OAuth connector application',
  },
  {
    label: 'description',
    kind: CompletionItemKind.Property,
    detail: 'Optional description of the connector application',
  },
]

const OPERATION_BLOCK_PROPERTIES: CompletionItem[] = [
  {
    label: 'label',
    kind: CompletionItemKind.Property,
    detail: 'Display label',
  },
  {
    label: 'description',
    kind: CompletionItemKind.Property,
    detail: 'Optional description',
  },
  {
    label: 'platform',
    kind: CompletionItemKind.Property,
    detail: 'Only run on devices with this system: windows, linux or macos',
  },
  {
    label: 'run_as',
    kind: CompletionItemKind.Property,
    detail: 'Identity the script runs as: system (default) or signed_in_user',
  },
  {
    label: 'timeout',
    kind: CompletionItemKind.Property,
    detail: 'Seconds the script may run, 1 to 3600 (default 300)',
  },
  {
    label: 'input_schema',
    kind: CompletionItemKind.Property,
    detail: 'JSON Schema the node input is checked against before signing',
    insertText: 'input_schema: @json {\n  { "type": "object" }\n}',
  },
  {
    label: 'output_schema',
    kind: CompletionItemKind.Property,
    detail: 'JSON Schema for the JSON the script prints, returned as result',
    insertText: 'output_schema: @json {\n  { "type": "object" }\n}',
  },
  {
    label: 'command',
    kind: CompletionItemKind.Property,
    detail: 'The script: @ps { } or @sh { }, or @ps "file.ps1" / @sh "file.sh"',
    insertText: 'command: @ps {\n  \n}',
  },
]

const COMPUTER_BLOCK_PROPERTIES: CompletionItem[] = [
  {
    label: 'label',
    kind: CompletionItemKind.Property,
    detail: 'Display label',
  },
  {
    label: 'description',
    kind: CompletionItemKind.Property,
    detail: 'Optional description',
  },
  {
    label: 'software',
    kind: CompletionItemKind.Property,
    detail: 'Pinned catalog packages beyond the PATH baseline',
    insertText: 'software: { pkg: "1.0.0" }',
  },
  {
    label: 'disks',
    kind: CompletionItemKind.Property,
    detail: 'Disk blocks mounted at /mnt/disks/<name>',
    insertText: 'disks: [disk]',
  },
  {
    label: 'resources',
    kind: CompletionItemKind.Property,
    detail: 'Guest sizing fixed on the snapshot',
    insertText: 'resources: { cpus: 2, memory_mib: 1024 }',
  },
  {
    label: 'harness',
    kind: CompletionItemKind.Property,
    detail: `Coding harness on the guest (${harnessProviders.map((entry) => entry.name).join(' | ')}); at most one`,
    insertText: 'harness: { type: coding, provider: codex }',
  },
  {
    label: 'repos',
    kind: CompletionItemKind.Property,
    detail:
      'Working copies of repositories each step starts with: self, a quoted name, or { repo, path, ref, access, title, depth, submodules, lfs }',
    insertText: 'repos: [self]',
  },
  {
    label: 'egress',
    kind: CompletionItemKind.Property,
    detail:
      'Hosts the machine may reach, exact or "*.example.com", or { host, secrets } for a host that may receive secrets; none when absent',
    insertText: 'egress: ["api.example.com"]',
  },
  {
    label: 'idle',
    kind: CompletionItemKind.Property,
    detail: 'How long a machine may sit with no step running before it stops, such as "15m"',
    insertText: 'idle: "15m"',
  },
  {
    label: 'keep',
    kind: CompletionItemKind.Property,
    detail: 'Keep one machine for the business, deleted after this long unused, such as "7d"',
    insertText: 'keep: "7d"',
  },
]

const HARNESS_BLOCK_PROPERTIES: CompletionItem[] = [
  {
    label: 'type',
    kind: CompletionItemKind.Property,
    detail: `Kind of harness (${harnessTypes.map((entry) => entry.name).join(' | ')})`,
    insertText: 'type: ',
  },
  {
    label: 'provider',
    kind: CompletionItemKind.Property,
    detail: `Harness provider (${harnessProviders.map((entry) => entry.name).join(' | ')})`,
    insertText: 'provider: ',
  },
]

const HARNESS_TYPE_VALUES: CompletionItem[] = harnessTypes.map((entry) => ({
  label: entry.name,
  kind: CompletionItemKind.EnumMember,
  detail: entry.description,
}))

const HARNESS_PROVIDER_VALUES: CompletionItem[] = harnessProviders.map((entry) => ({
  label: entry.name,
  kind: CompletionItemKind.EnumMember,
  detail: harnessProviderDetail(entry),
}))

/** Value completions for `type:` and `provider:` inside `harness: { }`. */
function harnessValueCompletions(trimmed: string): CompletionItem[] | null {
  if (/\btype\s*:\s*\w*$/.test(trimmed)) {
    return HARNESS_TYPE_VALUES
  }

  if (/\bprovider\s*:\s*\w*$/.test(trimmed)) {
    return HARNESS_PROVIDER_VALUES
  }

  return null
}

const DISK_BLOCK_PROPERTIES: CompletionItem[] = [
  {
    label: 'label',
    kind: CompletionItemKind.Property,
    detail: 'Display label',
  },
  {
    label: 'region',
    kind: CompletionItemKind.Property,
    detail: 'Optional control-plane region (e.g. aws-us-east-1)',
  },
]

const AGENT_BLOCK_PROPERTIES: CompletionItem[] = [
  ...pickProperties([
    'label',
    'description',
    'secrets',
    'provider',
    'model',
    'system',
    'temperature',
    'max_tokens',
    'max_steps',
    'tools',
    'skills',
    'mcp',
    'team',
    'disks',
    'sandbox',
    'wallet',
  ]),
  {
    label: 'computer',
    kind: CompletionItemKind.Property,
    detail:
      'Named computer the agent runs on, with shell and file tools. Cannot be combined with sandbox.',
  },
]

/** `profile { }` is nested in an agent; its body must not offer `computer:`. */
function cursorInsideProfile(text: string, offset: number): boolean {
  const before = text.slice(0, offset)
  const profileBlock = /\bprofile\s+[a-zA-Z0-9_]+\s*\{/g
  let match = profileBlock.exec(before)

  while (match !== null) {
    const openBrace = match.index + match[0].indexOf('{')
    const closingBrace = findBlockEnd(text, openBrace)
    const end = closingBrace < 0 ? text.length : closingBrace

    if (offset <= end) {
      return true
    }

    match = profileBlock.exec(before)
  }

  return false
}

function agentBodyCompletions(text: string, offset: number): CompletionItem[] {
  const items = [...AGENT_BODY_LINE_KEYWORDS, ...AGENT_BLOCK_PROPERTIES]

  if (!cursorInsideProfile(text, offset)) {
    return items
  }

  return items.filter((item) => item.label !== 'computer')
}

const AGENT_ROLE_BODY_PROPERTIES: CompletionItem[] = pickProperties([
  'description',
  'system',
  'tools',
  'skills',
  'mcp',
])

const AGENT_BODY_LINE_KEYWORDS: CompletionItem[] = [
  {
    label: 'role',
    kind: CompletionItemKind.Keyword,
    detail: 'Nested role block — optional description, tools subset, system @ts snippet',
  },
]

const ROOT_NODE_PROPERTIES: CompletionItem[] = pickProperties([
  'type',
  'label',
  'description',
  'code',
  'input_schema',
  'output_schema',
  'review',
])

const COMMON_NODE_PROPERTIES: CompletionItem[] = pickProperties([
  'type',
  'label',
  'description',
  'code',
  'schema',
  'review',
])

const NODE_TYPE_EXTRA_PROPERTY_LABELS: Record<string, string[]> = {
  ai: ['kind', 'options', 'model', 'prompt', 'temperature', 'max_tokens'],
  code: ['code'],
  switch: ['cases', 'router'],
  http: ['url', 'method', 'headers', 'body', 'auth', 'connection', 'network'],
  integration: ['connection', 'action', 'method', 'path', 'params'],
  scrape: ['url'],
  search: [
    'provider',
    'query',
    'limit',
    'sources',
    'categories',
    'location',
    'country',
    'tbs',
    'include_domains',
    'exclude_domains',
    'scrape_formats',
  ],
  parallel: [
    'operation',
    'objective',
    'urls',
    'search_queries',
    'mode',
    'excerpts',
    'full_content',
    'excerpts_max_chars_per_result',
    'excerpts_max_chars_total',
  ],
  wait: [],
  graph: ['workflow', 'graph', 'input'],
  workflow: ['workflow', 'graph', 'input'],
  map: ['items', 'max_items', 'subgraph', 'body', 'workflow', 'graph'],
  fanout: ['items', 'max_items', 'concurrency', 'subgraph', 'body', 'workflow', 'graph'],
  while: [
    'input',
    'condition',
    'update',
    'max_iterations',
    'subgraph',
    'body',
    'workflow',
    'graph',
  ],
  stream: [
    'stream',
    'version',
    'filter',
    'since',
    'until',
    'order',
    'limit',
    'after',
    'group_by',
    'measure',
  ],
  email: ['from', 'to', 'subject'],
  postgres: ['postgres', 'select', 'insert', 'update', 'delete', 'params', 'condition'],
  disk: ['disk', 'command', 'operation', 'path', 'file', 'overwrite'],
  shell: ['computer', 'command', 'timeout_seconds'],
  device: ['operation', 'device', 'devices', 'input', 'wait_seconds'],
  agent: ['agent', 'prompt', 'profile', 'role', 'tools', 'system', 'model'],
  decision: ['decision', 'state', 'model'],
  artifact: ['artifact', 'data', 'meta', 'items', 'validate', 'on_violation'],
  swarm: ['swarm', 'channel', 'action', 'for', 'text'],
}

function getNodePropertiesForType(nodeType: string): CompletionItem[] {
  const extraLabels = NODE_TYPE_EXTRA_PROPERTY_LABELS[nodeType] ?? []
  const extra = pickProperties(extraLabels)
  const seen = new Set(COMMON_NODE_PROPERTIES.map((c) => c.label))
  const merged = [...COMMON_NODE_PROPERTIES]

  for (const item of extra) {
    if (!seen.has(item.label)) {
      seen.add(item.label)
      merged.push(item)
    }
  }

  return merged
}

type BlockContextType =
  | 'form'
  | 'webhook'
  | 'schedule'
  | 'graph'
  | 'stream'
  | 'trigger'
  | 'secret'
  | 'auth'
  | 'postgres'
  | 'disk'
  | 'computer'
  | 'computer_harness'
  | 'operation'
  | 'skill'
  | 'agent'
  | 'swarm'
  | 'swarm_member'
  | 'decision'
  | 'agent_role'
  | 'mcp'
  | 'connector'
  | 'channel'
  | 'network'
  | 'identity'
  | 'node'
  | 'root'
  | 'flow'
  | null

interface BlockSpan {
  type: BlockContextType
  start: number
  end: number
}

const BLOCK_PATTERNS: { type: BlockContextType; regex: RegExp }[] = [
  { type: 'form', regex: /\bform\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'webhook', regex: /\bwebhook\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'schedule', regex: /\bschedule\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'graph', regex: /\bgraph\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'graph', regex: /\bworkflow\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'trigger', regex: /\btrigger\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'secret', regex: /\bsecret\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'auth', regex: /\bauth\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'postgres', regex: /\bpostgres\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'disk', regex: /\bdisk\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'computer', regex: /\bcomputer\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'operation', regex: /\boperation\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'computer_harness', regex: /\bharness\s*:\s*\{/g },
  { type: 'skill', regex: /\bskill\s+[a-zA-Z0-9_]+\s*\{/g },
  {
    type: 'agent_role',
    regex: /\brole\s+[a-zA-Z0-9_]+\s*\{/g,
  },
  { type: 'decision', regex: /\bdecision\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'agent', regex: /\bagent\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'swarm_member', regex: /\bmember\s+(?:[a-zA-Z0-9_]+|"[^"]+")\s*\{/g },
  { type: 'swarm', regex: /\bswarm\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'mcp', regex: /\bmcp\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'channel', regex: /\bchannel\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'connector', regex: /\bconnector\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'identity', regex: /\bidentity\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'network', regex: /\bnetwork\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'stream', regex: /\bstream\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'node', regex: /\bnode\s+[a-zA-Z0-9_]+\s*\{/g },
  { type: 'root', regex: /\broot\s*\{/g },
  { type: 'flow', regex: /\bflow\s*\{/g },
]

function findBlockEnd(text: string, openBraceOffset: number): number {
  let depth = 0
  let pos = openBraceOffset

  while (pos < text.length) {
    const ch = text[pos]

    if (ch === '{') {
      depth++
    } else if (ch === '}') {
      depth--
    }

    if (depth === 0) {
      return pos
    }

    pos++
  }

  return -1
}

/**
 * Returns the innermost block type containing the given offset, or null if outside all blocks.
 */
export function getBlockContext(text: string, offset: number): BlockContextType {
  const spans: BlockSpan[] = []
  const before = text.slice(0, offset)

  for (const { type, regex } of BLOCK_PATTERNS) {
    regex.lastIndex = 0
    let m = regex.exec(before)

    while (m !== null) {
      const openBrace = m.index + m[0].indexOf('{')
      const closingBrace = findBlockEnd(text, openBrace)
      const end = closingBrace < 0 ? text.length : closingBrace

      if (offset <= end) {
        spans.push({ type, start: openBrace, end })
      }

      m = regex.exec(before)
    }
  }

  if (spans.length === 0) {
    return null
  }

  // Innermost = largest start position that still contains offset
  spans.sort((a, b) => b.start - a.start)
  return spans[0].type
}

/**
 * The text before the innermost `{` still open at `offset`, on that brace's
 * line (e.g. `app command`), or null at the top level.
 */
function enclosingBlockHeader(text: string, offset: number): string | null {
  let depth = 0

  for (let pos = offset - 1; pos >= 0; pos--) {
    const ch = text[pos]

    if (ch === '}') {
      depth++
    } else if (ch === '{') {
      if (depth === 0) {
        const lineStart = text.lastIndexOf('\n', pos - 1) + 1
        return text.slice(lineStart, pos).trim()
      }

      depth--
    }
  }

  return null
}

/** Keys of an `app` block body. */
const APP_BLOCK_PROPERTIES: CompletionItem[] = [
  ['label', 'Display label'],
  ['description', 'What the app is for'],
  ['repo', 'Repository slug the app lives in (defaults to this one)'],
  ['path', 'Relative path of the app inside the repository'],
  ['framework', 'Web framework, e.g. tanstack_start'],
  ['access', 'public | staff | custom'],
  ['identity', 'Identity block that signs in the customers of a custom app'],
  ['private_database', 'Provision a database only this app reaches'],
  ['databases', 'Database blocks [ a, b ] the app binds'],
  ['workflows', 'Workflows [ a, b ] the app may run'],
  ['agents', 'Agents [ a, b ] the app may chat with'],
  ['webhooks', 'Webhooks [ a, b ] the app may call'],
  ['streams', 'Streams [ a, b ] whose records the app may read'],
  ['disks', 'Disks [ a, b ] the app may access'],
  ['actions', 'Action blocks [ a, b ] the app may call directly'],
  ['queries', 'Query blocks [ a, b ] the app may run; each declares output: and a bound database'],
  ['secrets', 'Secret references [ block.VAR ] injected into the app'],
  ['migrate', 'Database migration command run before cutover'],
  ['health_path', 'Health check path, e.g. "/healthz"'],
  ['crons', 'Endpoints the platform calls on a schedule'],
].map(([label, detail]) => ({ label: label!, kind: CompletionItemKind.Property, detail }))

/** Keys of a `query` block body. */
const QUERY_BLOCK_PROPERTIES: CompletionItem[] = [
  ['label', 'Display label'],
  ['description', 'What the query answers'],
  ['enabled', 'Whether the query can run (default true)'],
  ['database', 'Database block the query runs against'],
  ['sql', '@sql { SELECT … } with {{param}} placeholders'],
  ['output', 'JSON Schema of one row: @json { … } or the name of a schema block'],
].map(([label, detail]) => ({ label: label!, kind: CompletionItemKind.Property, detail }))

/** What a policy grant may name after `->`. */
const GRANT_TARGET_KINDS: CompletionItem[] = [
  ['agent', 'An agent block, or * for every agent'],
  ['workflow', 'A workflow block'],
  ['goal', 'A goal block'],
  ['swarm', 'A swarm block'],
  ['database', 'A database block: { read, write, where <Model>: { … } }'],
  ['action', 'An action block an app may call'],
  ['query', 'A query block an app may run'],
  ['stream', 'A stream whose records an app may read'],
].map(([label, detail]) => ({ label: label!, kind: CompletionItemKind.Keyword, detail }))

function referenceItems(names: Iterable<string>, detail: string): CompletionItem[] {
  return [...new Set(names)].map((label) => ({
    label,
    kind: CompletionItemKind.Reference,
    detail,
  }))
}

/**
 * Completions for what an app reads: the keys of `app` and `query` bodies,
 * the names in an app's `queries:` and `streams:`, and the target of a
 * policy grant. Null when none applies.
 */
function appDataCompletions(
  text: string,
  offset: number,
  trimmed: string,
  ast: SwirlsFile,
  workspace?: WorkspaceResourceIndex,
): CompletionItem[] | null {
  const queryNames = () =>
    referenceItems(
      [...(ast.queries ?? []).map((q) => q.name), ...(workspace?.queryBlocks.keys() ?? [])],
      'Declared query',
    )

  const streamNames = () =>
    referenceItems(
      [...(ast.streams ?? []).map((st) => st.name), ...(workspace?.streamBlocks?.keys() ?? [])],
      'Declared stream',
    )

  if (/^(allow|deny)\s+\w+\s*->\s*query\s+\w*$/.test(trimmed)) {
    return queryNames()
  }

  if (/^(allow|deny)\s+\w+\s*->\s*stream\s+\w*$/.test(trimmed)) {
    return streamNames()
  }

  if (/^(allow|deny)\s+\w+\s*->\s*[a-z]*$/.test(trimmed)) {
    return GRANT_TARGET_KINDS
  }

  const header = enclosingBlockHeader(text, offset)

  if (header === null) {
    return null
  }

  const keyPrefix = trimmed === '' || /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(trimmed)

  if (/^app\s+[a-zA-Z0-9_]+$/.test(header)) {
    if (/^queries\s*:\s*\[[^\]]*$/.test(trimmed)) {
      return queryNames()
    }

    if (/^streams\s*:\s*\[[^\]]*$/.test(trimmed)) {
      return streamNames()
    }

    return keyPrefix ? APP_BLOCK_PROPERTIES : null
  }

  if (/^query\s+[a-zA-Z0-9_]+$/.test(header) && keyPrefix) {
    return QUERY_BLOCK_PROPERTIES
  }

  return null
}

function getLineBeforeCursor(document: TextDocument, position: Position): string {
  const offset = document.offsetAt(position)
  const text = document.getText()
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1
  return text.slice(lineStart, offset)
}

export function getCompletions(
  document: TextDocument,
  position: Position,
  workspace?: WorkspaceResourceIndex,
): CompletionItem[] {
  const text = document.getText()
  const offset = document.offsetAt(position)
  const linePrefix = getLineBeforeCursor(document, position)
  const trimmed = linePrefix.replace(/^\s*/, '')
  const result = parse(text)
  const ast = result.ast
  const blockContext = getBlockContext(text, offset)
  const appData = appDataCompletions(text, offset, trimmed, ast, workspace)

  if (appData) {
    return appData
  }

  if (
    (blockContext === 'channel' && /^workflows\s*:\s*\[[^\]]*$/.test(trimmed)) ||
    /^(allow|deny)\s+\w+\s*->\s*workflow\s+\w*$/.test(trimmed)
  ) {
    return [
      ...new Set([
        ...ast.workflows.map((workflow) => workflow.name),
        ...(workspace?.workflowBlocks.keys() ?? []),
      ]),
    ].map((label) => ({ label, kind: CompletionItemKind.Reference }))
  }

  if (/^decision\s*:\s*\w*$/.test(trimmed)) {
    return [
      ...new Set([
        ...(ast.decisions ?? []).map((d) => d.name),
        ...(workspace?.decisionBlocks?.keys() ?? []),
      ]),
    ].map((label) => ({
      label,
      kind: CompletionItemKind.Reference,
      detail: 'Declared decision',
    }))
  }

  if (blockContext === 'decision' && /^secrets\s*:\s*\w*$/.test(trimmed)) {
    return [
      ...new Set([...ast.secrets.map((s) => s.name), ...(workspace?.secrets.keys() ?? [])]),
    ].map((label) => ({
      label,
      kind: CompletionItemKind.Reference,
      detail: 'Explicit secret block binding',
    }))
  }

  function completionsForEmptyLine(): CompletionItem[] {
    switch (blockContext) {
      case null:
        return []
      case 'graph':
        return GRAPH_LEVEL_KEYWORDS
      case 'root':
        return ROOT_NODE_PROPERTIES

      case 'node': {
        const nodeContext = getNodeContextAtPosition(document, position, ast)

        if (!nodeContext) {
          return COMMON_NODE_PROPERTIES
        }

        const node = nodeContext.graph.nodes.find((n) => n.name === nodeContext.nodeName)
        const nodeType = node?.type ?? 'code'
        return getNodePropertiesForType(nodeType)
      }

      case 'flow':
        return []
      case 'form':
        return FORM_PROPERTIES
      case 'webhook':
        return WEBHOOK_PROPERTIES
      case 'schedule':
        return SCHEDULE_PROPERTIES
      case 'trigger':
        return TRIGGER_PROPERTIES
      case 'secret':
        return SECRET_BLOCK_PROPERTIES
      case 'auth':
        return AUTH_BLOCK_PROPERTIES
      case 'postgres':
        return POSTGRES_BLOCK_PROPERTIES
      case 'disk':
        return DISK_BLOCK_PROPERTIES
      case 'computer':
        return COMPUTER_BLOCK_PROPERTIES
      case 'operation':
        return OPERATION_BLOCK_PROPERTIES
      case 'computer_harness':
        return HARNESS_BLOCK_PROPERTIES
      case 'skill':
        return SKILL_BLOCK_PROPERTIES
      case 'decision':
        return [
          'label',
          'description',
          'provider',
          'model',
          'secrets',
          'input_schema',
          'questions',
        ].map((label) => ({
          label,
          kind: CompletionItemKind.Property,
          insertText: `${label}: `,
        }))
      case 'agent':
        return agentBodyCompletions(text, offset)
      case 'agent_role':
        return AGENT_ROLE_BODY_PROPERTIES
      case 'swarm':
        return [
          'label',
          'description',
          'objective',
          'goals',
          'instructions',
          'channels',
          'tasks',
          'poll',
          'enabled',
          'budget',
          'member',
        ].map((label) => ({ label, kind: CompletionItemKind.Property }))
      case 'swarm_member':
        return ['agent', 'profile', 'description', 'channels', 'rest', 'retries', 'tasks'].map(
          (label) => ({ label, kind: CompletionItemKind.Property }),
        )
      case 'mcp':
        return MCP_BLOCK_PROPERTIES
      case 'channel':
        return [
          'label',
          'description',
          'platform',
          'agent',
          'swarm',
          'channel',
          'workflows',
          'connector',
          'connection',
          'enabled',
          'mode',
        ].map((label) => ({ label, kind: CompletionItemKind.Property }))
      case 'connector':
        return CONNECTOR_BLOCK_PROPERTIES
      case 'network':
        return NETWORK_BLOCK_PROPERTIES
      case 'identity':
        return IDENTITY_BLOCK_PROPERTIES
      case 'stream':
        return STREAM_PROPERTIES
      default:
        return []
    }
  }

  if (trimmed.length === 0) {
    return completionsForEmptyLine()
  }

  if (blockContext === 'computer_harness') {
    const values = harnessValueCompletions(trimmed)

    if (values) {
      return values
    }
  }

  if (
    /^(form|webhook|schedule|graph|stream|trigger|secret|auth|postgres|disk|skill|agent|swarm|mcp|connector|network|identity)\s+[a-zA-Z0-9_]*$/.test(
      trimmed,
    )
  ) {
    return []
  }

  if (
    /^(form|webhook|schedule|graph|stream|trigger|secret|auth|postgres|disk|skill|agent|swarm|mcp|connector|network|identity)\s*$/.test(
      trimmed,
    )
  ) {
    if (blockContext !== null) {
      return []
    }

    return TOP_LEVEL_KEYWORDS.filter((k) => k.label !== trimmed.split(/\s/)[0])
  }

  if (/^node\s+[a-zA-Z0-9_]*$/.test(trimmed) || /^node\s*$/.test(trimmed)) {
    return []
  }

  if (
    (trimmed.endsWith('type') || trimmed.endsWith('type ')) &&
    (blockContext === 'node' || blockContext === 'root')
  ) {
    return NODE_TYPES
  }

  if (/\btype\s*:\s*$/.test(trimmed) && (blockContext === 'node' || blockContext === 'root')) {
    return NODE_TYPES
  }

  if (/^[a-zA-Z_][a-zA-Z0-9_]*\s*:\s*$/.test(trimmed)) {
    return []
  }

  if (trimmed.match(/^\s*(form|webhook|schedule)\s*:\s*$/) && blockContext === 'trigger') {
    const resourceType = trimmed.includes('form')
      ? 'form'
      : trimmed.includes('webhook')
        ? 'webhook'
        : 'schedule'

    const names: CompletionItem[] =
      resourceType === 'form'
        ? ast.forms.map((f) => ({
            label: f.name,
            kind: CompletionItemKind.Reference,
            detail: `Form: ${f.label}`,
          }))
        : resourceType === 'webhook'
          ? ast.webhooks.map((w) => ({
              label: w.name,
              kind: CompletionItemKind.Reference,
              detail: `Webhook: ${w.label}`,
            }))
          : ast.schedules.map((s) => ({
              label: s.name,
              kind: CompletionItemKind.Reference,
              detail: `Schedule: ${s.label}`,
            }))

    return names
  }

  if (
    trimmed.match(/^\s*(form|webhook|schedule)\s*:\s*[a-zA-Z0-9_]+\s*->\s*$/) &&
    blockContext === 'trigger'
  ) {
    return ast.workflows.map((g) => ({
      label: g.name,
      kind: CompletionItemKind.Reference,
      detail: `Graph: ${g.label}`,
    }))
  }

  if (/^\s*[a-zA-Z_][a-zA-Z0-9_]*\s*->\s*$/.test(trimmed)) {
    if (blockContext !== 'flow') {
      return []
    }

    const lastWorkflowMatch = Math.max(
      text.slice(0, offset).lastIndexOf('workflow '),
      text.slice(0, offset).lastIndexOf('graph '),
    )

    if (lastWorkflowMatch >= 0) {
      const afterWorkflow = text.slice(lastWorkflowMatch)

      const workflowNameMatch =
        afterWorkflow.match(/workflow\s+([a-zA-Z0-9_]+)\s*\{/) ??
        afterWorkflow.match(/graph\s+([a-zA-Z0-9_]+)\s*\{/)

      if (workflowNameMatch) {
        const graph = ast.workflows.find((g) => g.name === workflowNameMatch[1])

        if (graph) {
          return graph.nodes.map((node) => ({
            label: node.name,
            kind: CompletionItemKind.Reference,
            detail: node.label,
          }))
        }
      }
    }

    return []
  }

  if (
    /^\s*[a-zA-Z_][a-zA-Z0-9_]*\s*$/.test(trimmed) &&
    !trimmed.includes(':') &&
    blockContext === 'flow'
  ) {
    const lastWorkflowMatch = Math.max(
      text.slice(0, offset).lastIndexOf('workflow '),
      text.slice(0, offset).lastIndexOf('graph '),
    )

    const slice = text.slice(lastWorkflowMatch)

    const workflowNameMatch =
      slice.match(/workflow\s+([a-zA-Z0-9_]+)\s*\{/) ?? slice.match(/graph\s+([a-zA-Z0-9_]+)\s*\{/)

    if (workflowNameMatch) {
      const graph = ast.workflows.find((g) => g.name === workflowNameMatch[1])

      if (graph) {
        return graph.nodes.map((node) => ({
          label: node.name,
          kind: CompletionItemKind.Reference,
          detail: `Edge target: ${node.label}`,
        }))
      }
    }
  }

  const inBlock = /\{\s*$/.test(text.slice(0, offset)) || blockContext !== null

  if (
    inBlock &&
    (trimmed.endsWith(' ') ||
      trimmed.endsWith(':') ||
      /^\s+[a-zA-Z_][a-zA-Z0-9_]*\s*$/.test(trimmed) ||
      /^[a-zA-Z_][a-zA-Z0-9_]*\s*$/.test(trimmed))
  ) {
    switch (blockContext) {
      case 'root':
        return ROOT_NODE_PROPERTIES

      case 'node': {
        const nodeContext = getNodeContextAtPosition(document, position, ast)

        if (nodeContext) {
          const node = nodeContext.graph.nodes.find((n) => n.name === nodeContext.nodeName)
          const isAiNode = node?.type === 'ai'

          const completingKindValue =
            /\bkind\s*:\s*$/.test(trimmed) || /\bkind\s*:\s*\S*$/.test(trimmed)

          if (isAiNode && completingKindValue) {
            return AI_KIND_VALUES
          }

          const nodeType = node?.type ?? 'code'
          return getNodePropertiesForType(nodeType)
        }

        return COMMON_NODE_PROPERTIES
      }

      case 'graph':
        return GRAPH_LEVEL_KEYWORDS
      case 'flow':
        return []
      case 'form':
        return FORM_PROPERTIES
      case 'webhook':
        return WEBHOOK_PROPERTIES
      case 'schedule':
        return SCHEDULE_PROPERTIES
      case 'trigger':
        return TRIGGER_PROPERTIES
      case 'secret':
        return SECRET_BLOCK_PROPERTIES
      case 'auth':
        return AUTH_BLOCK_PROPERTIES
      case 'postgres':
        return POSTGRES_BLOCK_PROPERTIES
      case 'disk':
        return DISK_BLOCK_PROPERTIES
      case 'computer':
        return COMPUTER_BLOCK_PROPERTIES
      case 'operation':
        return OPERATION_BLOCK_PROPERTIES
      case 'computer_harness':
        return HARNESS_BLOCK_PROPERTIES
      case 'skill':
        return SKILL_BLOCK_PROPERTIES
      case 'decision':
        return [
          'label',
          'description',
          'provider',
          'model',
          'secrets',
          'input_schema',
          'questions',
        ].map((label) => ({
          label,
          kind: CompletionItemKind.Property,
          insertText: `${label}: `,
        }))
      case 'agent':
        return agentBodyCompletions(text, offset)
      case 'agent_role':
        return AGENT_ROLE_BODY_PROPERTIES
      case 'swarm':
        return [
          'label',
          'description',
          'objective',
          'goals',
          'instructions',
          'channels',
          'tasks',
          'poll',
          'enabled',
          'budget',
          'member',
        ].map((label) => ({ label, kind: CompletionItemKind.Property }))
      case 'swarm_member':
        return ['agent', 'profile', 'description', 'channels', 'rest', 'retries', 'tasks'].map(
          (label) => ({ label, kind: CompletionItemKind.Property }),
        )
      case 'mcp':
        return MCP_BLOCK_PROPERTIES
      case 'connector':
        return CONNECTOR_BLOCK_PROPERTIES
      case 'network':
        return NETWORK_BLOCK_PROPERTIES
      case 'identity':
        return IDENTITY_BLOCK_PROPERTIES
      case 'stream':
        return STREAM_PROPERTIES
      default:
        return []
    }
  }

  if (trimmed.length < 3 && /^(f|w|s|g|t|n|a|p)$/.test(trimmed) && blockContext === null) {
    const keywordMap: Record<string, string> = {
      f: 'form',
      w: 'webhook',
      s: 'schedule',
      g: 'graph',
      t: 'trigger',
      n: 'node',
      a: 'auth',
      p: 'postgres',
    }

    const full = keywordMap[trimmed]

    if (full) {
      return TOP_LEVEL_KEYWORDS.filter((keyword) => keyword.label === full)
    }
  }

  if (blockContext === null && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(trimmed)) {
    const matches = TOP_LEVEL_KEYWORDS.filter((k) => k.label.startsWith(trimmed))

    if (matches.length > 0) {
      return matches
    }
  }

  return []
}
