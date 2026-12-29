import { decisionNodeConfigSchema } from './decision'
import { deviceSelectorSchema } from './device'
import { type FileHandle, fileHandleSchema } from './file-values'
import {
  STREAM_READ_MAX_LIMIT,
  streamFilterSchema,
  streamGroupBySchema,
  streamMeasureSchema,
  streamOrderSchema,
  streamTimeBoundSchema,
} from './stream-query'

export { decisionNodeConfigSchema } from './decision'

import type { JSONSchema7, JSONSchema7Type, JSONSchema7TypeName } from 'json-schema'
import { z } from 'zod'

export const positionSchema = z.object({ x: z.number(), y: z.number() })

export const jsonSchemaSchema: z.ZodType<JSONSchema7, JSONSchema7> = z.lazy(() =>
  z.object({
    $schema: z.string().optional(),
    $id: z.string().optional(),
    $ref: z.string().optional(),
    $defs: z.record(z.string(), jsonSchemaSchema).optional(),
    type: z
      .union([z.custom<JSONSchema7TypeName>(), z.array(z.custom<JSONSchema7TypeName>())])
      .optional(),
    properties: z.record(z.string(), jsonSchemaSchema).optional(),
    required: z.array(z.string()).optional(),
    title: z.string().optional(),
    description: z.string().optional(),
    default: z.custom<JSONSchema7Type>().optional(),
    examples: z.array(z.custom<JSONSchema7Type>()).optional(),
    items: z.union([jsonSchemaSchema, z.array(jsonSchemaSchema)]).optional(),
    additionalProperties: z.union([z.boolean(), jsonSchemaSchema]).optional(),
    patternProperties: z.record(z.string(), jsonSchemaSchema).optional(),
    // General validations
    enum: z.array(z.custom<JSONSchema7Type>()).optional(),
    const: z.custom<JSONSchema7Type>().optional(),
    // Number validations
    minimum: z.number().optional(),
    maximum: z.number().optional(),
    // String validations
    minLength: z.number().optional(),
    maxLength: z.number().optional(),
    pattern: z.string().optional(),
    /** RFC draft: hint for string encoding (e.g. text/markdown for markdown projection). */
    contentMediaType: z.string().optional(),
    // Array validations
    minItems: z.number().optional(),
    maxItems: z.number().optional(),
    uniqueItems: z.boolean().optional(),
    // Composition
    allOf: z.array(jsonSchemaSchema).optional(),
    anyOf: z.array(jsonSchemaSchema).optional(),
    oneOf: z.array(jsonSchemaSchema).optional(),
    not: jsonSchemaSchema.optional(),
    if: jsonSchemaSchema.optional(),
    else: jsonSchemaSchema.optional(),
    // oxlint-disable-next-line unicorn/no-thenable -- `then` is a JSON Schema keyword
    then: jsonSchemaSchema.optional(),
  }),
)

export const nodeTypeMap = {
  ai: 'ai',
  decision: 'decision',
  code: 'code',
  email: 'email',
  workflow: 'workflow',
  http: 'http',
  integration: 'integration',
  database: 'database',
  scrape: 'scrape',
  search: 'search',
  parallel: 'parallel',
  disk: 'disk',
  shell: 'shell',
  device: 'device',
  stream: 'stream',
  switch: 'switch',
  wait: 'wait',
  map: 'map',
  fanout: 'fanout',
  while: 'while',
  agent: 'agent',
  artifact: 'artifact',
  swarm: 'swarm',
} as const

export const nodeTypeSchema = z
  .union([z.enum(Object.values(nodeTypeMap)), z.literal('graph')])
  .transform((v) => (v === 'graph' ? nodeTypeMap.workflow : v))

/** Declared presentation format for node outputs (DSL `format:`). */
export const outputFormatSchema = z.enum([
  'markdown',
  'html',
  'text',
  'image',
  'video',
  'audio',
  'mixed',
  'json',
])

export type OutputFormat = z.infer<typeof outputFormatSchema>

/** How an executable config string was authored in the DSL (plain literal vs @ts/@sql). */
export const configValueKindSchema = z.enum(['literal', 'ts', 'sql'])

export type ConfigValueKind = z.infer<typeof configValueKindSchema>

/**
 * The content envelope: what a node output, or a review's `content`, is shown
 * as. `kind` says how to draw it.
 *
 * - `email` is a message as it will be sent: its headers, then the HTML body
 *   or the text body.
 * - `file` is a stored file, by its handle. It is shown as what its
 *   `mediaType` is: an image, a video, audio, or a download for anything else.
 * - `mixed` holds several parts, drawn in order.
 */
export type Content =
  | { kind: 'text'; text: string; data?: unknown }
  | { kind: 'markdown'; markdown: string; data?: unknown }
  | { kind: 'html'; html: string; data?: unknown }
  | {
      kind: 'image'
      url: string
      mime?: string
      alt?: string
      data?: unknown
    }
  | {
      kind: 'video'
      url: string
      mime?: string
      poster?: string
      data?: unknown
    }
  | { kind: 'audio'; url: string; mime?: string; data?: unknown }
  | {
      kind: 'email'
      from?: string
      to: string
      cc?: string
      bcc?: string
      replyTo?: string
      subject: string
      text?: string
      html?: string
    }
  | { kind: 'file'; file: FileHandle; alt?: string }
  | { kind: 'json'; value: unknown }
  | { kind: 'mixed'; parts: Content[] }

/** An email shown as a message (`kind: 'email'`). */
export type EmailContent = Extract<Content, { kind: 'email' }>

/** A stored file shown by its media type (`kind: 'file'`). */
export type FileContent = Extract<Content, { kind: 'file' }>

export const emailContentSchema = z.object({
  kind: z.literal('email'),
  from: z.string().optional(),
  to: z.string(),
  cc: z.string().optional(),
  bcc: z.string().optional(),
  replyTo: z.string().optional(),
  subject: z.string(),
  text: z.string().optional(),
  html: z.string().optional(),
})

export const fileContentSchema = z.object({
  kind: z.literal('file'),
  file: fileHandleSchema,
  alt: z.string().optional(),
})

export const contentSchema: z.ZodType<Content> = z.lazy(() =>
  z.union([
    z.object({
      kind: z.literal('text'),
      text: z.string(),
      data: z.unknown().optional(),
    }),
    z.object({
      kind: z.literal('markdown'),
      markdown: z.string(),
      data: z.unknown().optional(),
    }),
    z.object({
      kind: z.literal('html'),
      html: z.string(),
      data: z.unknown().optional(),
    }),
    z.object({
      kind: z.literal('image'),
      url: z.string(),
      mime: z.string().optional(),
      alt: z.string().optional(),
      data: z.unknown().optional(),
    }),
    z.object({
      kind: z.literal('video'),
      url: z.string(),
      mime: z.string().optional(),
      poster: z.string().optional(),
      data: z.unknown().optional(),
    }),
    z.object({
      kind: z.literal('audio'),
      url: z.string(),
      mime: z.string().optional(),
      data: z.unknown().optional(),
    }),
    emailContentSchema,
    fileContentSchema,
    z.object({
      kind: z.literal('json'),
      value: z.unknown(),
    }),
    z.object({
      kind: z.literal('mixed'),
      parts: z.array(contentSchema),
    }),
  ]),
)

/** True when value matches the persisted Content envelope shape (recursive). */
export function isContentEnvelope(value: unknown): value is Content {
  const parsed = contentSchema.safeParse(value)
  return parsed.success
}

/**
 * AI node kind, which fixes what the node outputs:
 *
 * - `text`: a string.
 * - `object`: JSON matching the node's schema.
 * - `image`: a stored file, as a file handle; a list of handles when `options.n` is above 1.
 * - `audio`: speech synthesized from the prompt, as one file handle.
 * - `video`: one file handle.
 * - `embed`: one vector (`number[]`) when the prompt is a string, a list of
 *   vectors (`number[][]`), in order, when it is a list of strings.
 */
export const aiKindSchema = z.enum(['text', 'object', 'image', 'audio', 'video', 'embed'])

/**
 * Who answers an `ai` node or an agent. `swirls` is Swirls inference: models the platform
 * serves and pays for, so it needs no key of the organization's and may be named with no
 * model, which is its default model.
 */
export const aiProviderSchema = z.enum(['openrouter', 'anthropic', 'openai', 'google', 'swirls'])

/**
 * `options` of a `kind: image` node.
 *
 * An ai node's `options` are specific to its kind, and every one is optional.
 * `text` and `object` take none. The option schemas of the other four kinds
 * are strict: a key a schema does not list is unknown for that kind and is
 * refused.
 */
export const aiImageOptionsSchema = z
  .object({
    /** How many images to make. Above 1, the node outputs a list of file handles. */
    n: z.number().int().min(1).max(10).optional(),
    /** Pixel size (`"1024x1024"`) or a tier (`"2K"`). */
    size: z.string().optional(),
    /** For example `"16:9"`. */
    aspectRatio: z.string().optional(),
    /** For example `"1K"` or `"2K"`. */
    resolution: z.string().optional(),
    /** For example `"low"`, `"medium"` or `"high"`. */
    quality: z.string().optional(),
    format: z.enum(['png', 'jpeg', 'webp']).optional(),
    background: z.enum(['auto', 'transparent', 'opaque']).optional(),
    seed: z.number().int().optional(),
  })
  .strict()

/** `options` of a `kind: audio` node. */
export const aiAudioOptionsSchema = z
  .object({
    /** Voices are specific to the model. Most models require one. */
    voice: z.string().optional(),
    /** The default is `mp3`. */
    format: z.enum(['mp3', 'wav']).optional(),
    speed: z.number().optional(),
    /** Tone, pacing, emotion. */
    instructions: z.string().optional(),
  })
  .strict()

/** `options` of a `kind: video` node. */
export const aiVideoOptionsSchema = z
  .object({
    /** Length in seconds. */
    duration: z.number().int().optional(),
    /** For example `"720p"`. */
    resolution: z.string().optional(),
    /** For example `"16:9"`. */
    aspectRatio: z.string().optional(),
    /** `"WIDTHxHEIGHT"`. */
    size: z.string().optional(),
    /** Generate a sound track. */
    audio: z.boolean().optional(),
    seed: z.number().int().optional(),
  })
  .strict()

/** `options` of a `kind: embed` node. */
export const aiEmbedOptionsSchema = z
  .object({
    /** Length of each vector. */
    dimensions: z.number().int().optional(),
  })
  .strict()

export const aiNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.ai),
  kind: aiKindSchema,
  /** Which upstream API to call for this node (defaults to openrouter). */
  provider: aiProviderSchema.optional(),
  /** Shared across kinds; at root. With `provider: swirls` it may be left out for Swirls' default. */
  model: z.string().optional(),
  prompt: z.string().optional(),
  temperature: z.number().optional(),
  maxTokens: z.number().optional(),
  /** Kind-specific options only: see the `ai*OptionsSchema` of the node's kind. */
  options: z.record(z.string(), z.unknown()).optional(),
})

export const codeNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.code),
  code: z.string().optional(),
})

export const httpNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.http),
  url: z.string().optional(),
  method: z.enum(['GET', 'POST', 'PUT', 'DELETE', 'PATCH']).optional(),
  headers: z.string().optional(),
  body: z.string().optional(),
  /** Private connectivity realm selected by the authoring declaration. */
  network: z.string().optional(),
})

export const integrationNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.integration),
  connection: z.string().optional(),
  action: z.string().optional(),
  method: z.enum(['GET', 'POST', 'PUT', 'DELETE', 'PATCH']).optional(),
  path: z.string().optional(),
  params: z.string().optional(),
  encoding: z.enum(['json', 'form', 'query', 'raw']).optional(),
  /** Resolved at deploy from the referenced action block's input schema. */
  actionInputSchema: jsonSchemaSchema.optional(),
  /** Resolved at deploy from the referenced action block's output schema. */
  actionOutputSchema: jsonSchemaSchema.optional(),
  /** Resolved at deploy from the referenced action block's GraphQL document. */
  actionGraphqlDocument: z.string().optional(),
})

/**
 * A `type: stream` node reads records from a stream block. With `groupBy` or
 * `measure` it returns a summary (`{ rows, through }`) instead of records
 * (`{ records, next, total, through }`).
 */
export const streamNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.stream),
  /** Stream block name in the deployment. */
  stream: z.string(),
  /** Version of the stream's records to read. Absent: the stream's current version. */
  version: z.string().optional(),
  /**
   * Which records to read. An object is a filter written as a literal; a
   * string is `@ts` code (recorded as `ts` in `configValueKinds`) that returns
   * a filter at run time, which a runtime checks with `streamFilterSchema`.
   */
  filter: z.union([z.string(), streamFilterSchema]).optional(),
  /** Records written at or after this time. */
  since: streamTimeBoundSchema.optional(),
  /** Records written before this time. */
  until: streamTimeBoundSchema.optional(),
  /** Absent: `newest`. */
  order: streamOrderSchema.optional(),
  /** Absent: `STREAM_READ_DEFAULT_LIMIT`. At most `STREAM_READ_MAX_LIMIT`. */
  limit: z.number().int().min(1).max(STREAM_READ_MAX_LIMIT).optional(),
  /** A cursor from an earlier read's `next`, literal or `@ts` code (see `configValueKinds`). */
  after: z.string().optional(),
  /** Written `group_by:` in source. */
  groupBy: streamGroupBySchema.optional(),
  /** Summary columns by name. */
  measure: z.record(z.string(), streamMeasureSchema).optional(),
})

export const emailNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.email),
  from: z.string().optional(),
  to: z.string().optional(),
  subject: z.string().optional(),
  text: z.string().optional(),
  html: z.string().optional(),
  replyTo: z.string().optional(),
})

/**
 * Governed operation for a managed `database` node (RFC 0013). Each value mints
 * a capability-narrowed view of the injected Prisma client; `transaction` runs
 * its body inside one interactive transaction with the full client.
 */
export const databaseOperationSchema = z.enum([
  'query',
  'insert',
  'update',
  'delete',
  'transaction',
])

export type DatabaseOperation = z.infer<typeof databaseOperationSchema>

/**
 * `type: database` node: an opt-in governed mutation surface over a managed
 * `database` block. `database` names the block, `operation` narrows the injected
 * client's capabilities, `run` is the typed Prisma body (@ts), and `condition`
 * optionally gates execution. A node with `query` runs that `query` block instead
 * and returns its rows; `params` (@ts) gives a value for each `{{name}}` in it.
 */
export const databaseNodeConfigSchema = z
  .object({
    type: z.literal(nodeTypeMap.database),
    database: z.string().optional(),
    operation: databaseOperationSchema.optional(),
    condition: z.string().optional(),
    run: z.string().optional(),
    query: z.string().optional(),
    params: z.string().optional(),
  })
  .superRefine((node, ctx) => {
    const writes = ['database', 'operation', 'run'] as const

    if (node.query === undefined) {
      for (const key of writes) {
        if (node[key] === undefined) {
          ctx.addIssue({ code: 'custom', path: [key], message: `a database node needs "${key}"` })
        }
      }

      return
    }

    for (const key of [...writes, 'condition'] as const) {
      if (node[key] !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `a database node with "query" does not take "${key}"`,
        })
      }
    }
  })

/**
 * The longest a shell node may ask its command to run (`timeoutSeconds`): an
 * hour. A runtime may hold a step to less, and says so when it stops one.
 */
export const SHELL_NODE_TIMEOUT_SECONDS_MAX = 3_600

/** One bash command on a fresh guest of a named `computer`. */
export const shellNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.shell),
  /** DSL name of a top-level `computer` block. */
  computer: z.string(),
  /** Bash command (@ts snippet or quoted string). */
  command: z.string(),
  /**
   * Seconds the command may run before it is stopped and the step fails: a
   * whole number from 1 to `SHELL_NODE_TIMEOUT_SECONDS_MAX`. Absent, the
   * runtime's default.
   */
  timeoutSeconds: z.number().int().min(1).max(SHELL_NODE_TIMEOUT_SECONDS_MAX).optional(),
})

/**
 * Longest a device node waits for a device to collect its run, and the
 * default. A workflow should not sit for a day on a machine that is off, so
 * this is much shorter than what a person can ask for from the dashboard.
 */
export const DEVICE_NODE_WAIT_SECONDS_MAX = 3_600
export const DEVICE_NODE_WAIT_SECONDS_DEFAULT = 300

/**
 * One `operation` run on an enrolled device, or on every device a selector
 * matches. Exactly one of `device` and `devices` is set; the deployment
 * definition checks that, since a member of this union cannot carry a refine.
 */
export const deviceNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.device),
  /** DSL name of a top-level `operation` block. */
  operation: z.string(),
  /** Id of one enrolled device (@ts snippet or quoted string). */
  device: z.string().optional(),
  /** Every active device with all of these tags and, when set, this os. */
  devices: deviceSelectorSchema.optional(),
  /** The operation's input: an object literal, or @ts returning an object. */
  input: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
  /** Seconds to wait for a device to collect the run before giving up on it. */
  waitSeconds: z.number().int().min(30).max(DEVICE_NODE_WAIT_SECONDS_MAX).optional(),
})

export const diskNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.disk),
  operation: z.enum(['exec', 'copy_file']).optional(),
  /** DSL name of a top-level `disk` block. */
  disk: z.string(),
  /** Bash command (@ts snippet or inlined string body) for exec. */
  command: z.string().optional(),
  /** Relative destination path for copy_file. */
  path: z.string().optional(),
  /** @ts snippet or literal resolving to a ready file handle for copy_file. */
  file: z.string().optional(),
  overwrite: z.literal('replace').optional(),
})

/** LLM harness node: binds to a top-level `agent` block + optional tool subgraphs + roles. */
export const agentNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.agent),
  /** DSL name of a top-level `agent` block (deployment `agentBlocks`). */
  agent: z.string(),
  model: z.string().optional(),
  /** Inlined @ts prompt body */
  prompt: z.string().optional(),
  /** Capability profile to narrow the agent's tools/sandbox for this node. */
  profile: z.string().optional(),
  /** Legacy name for `profile`, still read from older deployment snapshots. */
  role: z.string().optional(),
  tools: z.array(z.string()).optional(),
  /** Per-call system prompt @ts override (optional). */
  system: z.string().optional(),
})

export const scrapeNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.scrape),
  url: z.string().optional(),
  onlyMainContent: z.boolean().optional(),
  formats: z.array(z.string()).optional(),
  maxAge: z.number().optional(),
  parsers: z.array(z.string()).optional(),
})

export const searchProviderSchema = z.enum(['firecrawl', 'telem'])

export const TELEM_UNSUPPORTED_SEARCH_FIELDS = [
  'categories',
  'location',
  'country',
  'tbs',
  'includeDomains',
  'excludeDomains',
  'scrapeFormats',
] as const

/** Web discovery. Omitting provider preserves Firecrawl behavior. */
export const searchNodeConfigSchema = z
  .object({
    type: z.literal(nodeTypeMap.search),
    provider: searchProviderSchema.optional(),
    /** Search query (literal or @ts returning string). */
    query: z.string().optional(),
    /** Firecrawl: per source; Telem: total unique results (default 5, max 20). */
    limit: z.number().optional(),
    /** Result source types: web, news, images. */
    sources: z.array(z.enum(['web', 'news', 'images'])).optional(),
    /** Category filters: github, research, pdf. */
    categories: z.array(z.enum(['github', 'research', 'pdf'])).optional(),
    location: z.string().optional(),
    country: z.string().optional(),
    /** Time-based search (e.g. `qdr:w`); applies to web results. */
    tbs: z.string().optional(),
    includeDomains: z.array(z.string()).optional(),
    excludeDomains: z.array(z.string()).optional(),
    /** When set, pass `scrapeOptions.formats` so results include page content. */
    scrapeFormats: z.array(z.string()).optional(),
  })
  .superRefine((config, ctx) => {
    if (config.provider !== 'telem') {
      return
    }

    for (const field of TELEM_UNSUPPORTED_SEARCH_FIELDS) {
      if (config[field] !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: `Search "${field}" is not supported by Telem yet; use provider: firecrawl`,
        })
      }
    }

    if (
      config.sources !== undefined &&
      (config.sources.length !== 1 || config.sources[0] !== 'web')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['sources'],
        message:
          'Telem search only supports sources: ["web"]; use provider: firecrawl for other sources',
      })
    }
  })

export const parallelNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.parallel),
  operation: z.enum(['search', 'extract', 'findall']),
  objective: z.string().optional(),
  urls: z.string().optional(),
  searchQueries: z.string().optional(),
  mode: z.enum(['one-shot', 'agentic', 'fast']).optional(),
  /** Search: maps to API `excerpts.max_chars_per_result`. */
  excerptsMaxCharsPerResult: z.number().optional(),
  /** Search: maps to API `excerpts.max_chars_total`. */
  excerptsMaxCharsTotal: z.number().optional(),
  /** Extract: include relevant excerpts per URL. */
  excerpts: z.boolean().optional(),
  /** Extract: include full page content. */
  fullContent: z.boolean().optional(),
  /** FindAll: entity type string (@ts). */
  entityType: z.string().optional(),
  /** FindAll: generator tier. */
  generator: z.enum(['base', 'core', 'pro', 'preview']).optional(),
  /** FindAll: match conditions (@ts). */
  matchConditions: z.string().optional(),
  /** FindAll: match limit (API requires 5–1000). */
  matchLimit: z.number().optional(),
  /** FindAll: exclude list (@ts). */
  excludeList: z.string().optional(),
  /** FindAll: seconds between status polls (default 30). */
  pollInterval: z.number().optional(),
  pollIntervalUnit: z.enum(['seconds', 'minutes']).optional(),
  /** FindAll: max wall time before giving up (default 600). */
  pollTimeout: z.number().optional(),
  pollTimeoutUnit: z.enum(['seconds', 'minutes']).optional(),
})

export const waitNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.wait),
  amount: z.number().optional(),
  unit: z.enum(['seconds', 'minutes', 'hours', 'days']).optional(),
  secondsFromConfig: z.string().optional(),
})

const workflowNodeTypeSchema = z.union([z.literal(nodeTypeMap.workflow), z.literal('graph')])

export const subgraphNodeConfigSchema = z.object({
  type: workflowNodeTypeSchema,
  workflowId: z.uuid().optional(),
  workflow: z.string().optional(),
  graphId: z.uuid().optional(),
  graph: z.string().optional(),
  input: z.string().optional(),
})

/** Map node: iterate over items and run a child workflow per element (flattened to `workflow` ref). */
export const mapNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.map),
  items: z.string().optional(),
  maxItems: z.number().optional(),
  concurrency: z.number().optional(),
  workflowId: z.uuid().optional(),
  workflow: z.string().optional(),
  graphId: z.uuid().optional(),
  graph: z.string().optional(),
})

/** Fanout node: run independent child workflows with bounded concurrency. */
export const fanoutNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.fanout),
  items: z.string().optional(),
  maxItems: z.number().optional(),
  concurrency: z.number().optional(),
  workflowId: z.uuid().optional(),
  workflow: z.string().optional(),
  graphId: z.uuid().optional(),
  graph: z.string().optional(),
})

/** While node: repeated child workflow until condition is false or maxIterations. */
export const whileNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.while),
  input: z.string().optional(),
  condition: z.string().optional(),
  update: z.string().optional(),
  maxIterations: z.number().optional(),
  workflowId: z.uuid().optional(),
  workflow: z.string().optional(),
  graphId: z.uuid().optional(),
  graph: z.string().optional(),
})

export const switchNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.switch),
  cases: z
    .array(
      z
        .string()
        .min(1, 'Case name is required')
        .regex(/^[a-zA-Z0-9_]+$/, 'Case must contain only letters, numbers, and underscores'),
    )
    .min(1, 'At least one case is required'),
  router: z.string().optional(),
})

export const artifactOnViolationSchema = z.enum(['fail', 'review', 'warn'])

export const artifactNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.artifact),
  /** Registered artifact type URI for single-artifact mode (e.g. `"social.linkedin.post"`). */
  artifact: z.string().min(1).optional(),
  /** Single-artifact payload (`@ts` code or literal object). */
  data: z.unknown().optional(),
  /** Display-only metadata for single-artifact mode (`@ts` code or literal object). */
  meta: z.unknown().optional(),
  /** Batch items (`@ts` code or literal array of `{ id, type, data, ... }`). */
  items: z.unknown().optional(),
  /** Optional `@ts` validator returning custom `LintIssue[]`. */
  validate: z.string().optional(),
  /** Behavior when lint rules report severity `'error'`. */
  onViolation: artifactOnViolationSchema.optional(),
})

export const swarmNodeActionSchema = z.enum(['post', 'create_task'])
export type SwarmNodeAction = z.infer<typeof swarmNodeActionSchema>

export const swarmNodeConfigSchema = z.object({
  type: z.literal(nodeTypeMap.swarm),
  /** Name of a top-level `swarm` block in the deployment. */
  swarm: z.string().min(1),
  /** Target board channel on the swarm. */
  channel: z.string().min(1),
  /** Board action: post a message (default) or create a claimable task. */
  action: swarmNodeActionSchema.default('post'),
  /** Optional target member name (only valid when `action` is `'create_task'`). */
  for: z.string().min(1).optional(),
  /** Message/task body (literal string or `@ts` code recorded in `configValueKinds`). */
  text: z.string(),
})

export const reviewOutcomeSchema = z.enum(['approve', 'revise', 'reject'])

export const reviewActionSchema = z.object({
  id: z
    .string()
    .regex(/^[a-zA-Z0-9_]+$/, 'Action id must contain only letters, numbers, and underscores'),
  label: z.string().min(1, 'Label is required'),
  outcome: reviewOutcomeSchema,
})

export const reviewConfigSchema = z.object({
  enabled: z.boolean(),
  /** Optional `@ts` predicate evaluated before opening the review gate. */
  when: z.string().optional(),
  /** Artifact nodes: inline editability (`true`, `false`, or dot-path allowlist). */
  editable: z.union([z.boolean(), z.array(z.string().min(1))]).optional(),
  /** Artifact batch nodes: allow per-item approve / revise / reject. */
  allowPartial: z.boolean().optional(),
  /** Artifact nodes: allow approving items that still have error-level lint issues. */
  allowApproveWithErrors: z.boolean().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  content: z.string().optional(),
  /** Deprecated: retained so legacy `.swirls` files continue to pass inspection. */
  approvedOutput: z.string().optional(),
  /** Deprecated: retained so legacy `.swirls` files continue to pass inspection. */
  rejectedOutput: z.string().optional(),
  schema: jsonSchemaSchema.optional().nullable(),
  actions: z.array(reviewActionSchema).optional(),
  /** Behavior on reject: `'fail'` (default) fails the node; `'output'` settles with `outcome: 'reject'`. */
  onReject: z.enum(['fail', 'output']).optional(),
})

/** Failure policy when a node execution throws (used by durable DAG engine). */
export const failurePolicySchema = z.object({
  strategy: z.enum(['fail', 'retry', 'skip', 'fallback']),
  maxRetries: z.number().optional(),
  backoffMs: z.number().optional(),
  fallbackValue: z.unknown().optional(),
})

export const workflowNodeConfigSchema = z.intersection(
  z.discriminatedUnion('type', [
    aiNodeConfigSchema,
    decisionNodeConfigSchema,
    codeNodeConfigSchema,
    emailNodeConfigSchema,
    subgraphNodeConfigSchema,
    mapNodeConfigSchema,
    fanoutNodeConfigSchema,
    whileNodeConfigSchema,
    httpNodeConfigSchema,
    integrationNodeConfigSchema,
    databaseNodeConfigSchema,
    diskNodeConfigSchema,
    shellNodeConfigSchema,
    deviceNodeConfigSchema,
    agentNodeConfigSchema,
    scrapeNodeConfigSchema,
    searchNodeConfigSchema,
    parallelNodeConfigSchema,
    streamNodeConfigSchema,
    switchNodeConfigSchema,
    waitNodeConfigSchema,
    artifactNodeConfigSchema,
    swarmNodeConfigSchema,
  ]),
  z.object({
    failurePolicy: failurePolicySchema.optional(),
  }),
)

export const triggerTypeMap = {
  form: 'form',
  webhook: 'webhook',
  schedule: 'schedule',
  stream: 'stream',
  data: 'data',
} as const

export const triggerTypeSchema = z.enum(Object.values(triggerTypeMap))
export type TriggerType = keyof typeof triggerTypeMap

export const formTriggerConfigSchema = z.object({
  type: z.literal(triggerTypeMap.form),
})

export const webhookTriggerConfigSchema = z.object({
  type: z.literal(triggerTypeMap.webhook),
})

export const scheduleTriggerConfigSchema = z.object({
  type: z.literal(triggerTypeMap.schedule),
  cron: z.string(),
  timezone: z.string().optional(),
})

export const streamTriggerConfigSchema = z.object({
  type: z.literal(triggerTypeMap.stream),
})

/** A change to a managed database's rows (`data: crm.Job.updated`). */
export const dataTriggerConfigSchema = z.object({
  type: z.literal(triggerTypeMap.data),
})

export const triggerConfigSchema = z.discriminatedUnion('type', [
  formTriggerConfigSchema,
  webhookTriggerConfigSchema,
  scheduleTriggerConfigSchema,
  streamTriggerConfigSchema,
  dataTriggerConfigSchema,
])

export type {
  JSONSchema7 as JsonSchema,
  JSONSchema7Definition as JsonSchemaDefinition,
  JSONSchema7Type as JsonSchemaType,
  JSONSchema7TypeName as JsonSchemaTypeName,
} from 'json-schema'

export type AINodeConfig = z.infer<typeof aiNodeConfigSchema>
export type AIKind = z.infer<typeof aiKindSchema>
export type AIImageOptions = z.infer<typeof aiImageOptionsSchema>
export type AIAudioOptions = z.infer<typeof aiAudioOptionsSchema>
export type AIVideoOptions = z.infer<typeof aiVideoOptionsSchema>
export type AIEmbedOptions = z.infer<typeof aiEmbedOptionsSchema>
export type DiskNodeConfig = z.infer<typeof diskNodeConfigSchema>
export type ShellNodeConfig = z.infer<typeof shellNodeConfigSchema>
export type DeviceNodeConfig = z.infer<typeof deviceNodeConfigSchema>
export type AgentNodeConfig = z.infer<typeof agentNodeConfigSchema>
export type NodeType = keyof typeof nodeTypeMap
export type HTTPNodeConfig = z.infer<typeof httpNodeConfigSchema>
export type IntegrationNodeConfig = z.infer<typeof integrationNodeConfigSchema>
export type WorkflowNodeConfig = z.infer<typeof workflowNodeConfigSchema>
/** @deprecated Use `WorkflowNodeConfig` */
export type GraphNodeConfig = WorkflowNodeConfig
export type SubgraphNodeConfig = z.infer<typeof subgraphNodeConfigSchema>
export type CodeNodeConfig = z.infer<typeof codeNodeConfigSchema>
export type DatabaseNodeConfig = z.infer<typeof databaseNodeConfigSchema>
export type EmailNodeConfig = z.infer<typeof emailNodeConfigSchema>
export type ScrapeNodeConfig = z.infer<typeof scrapeNodeConfigSchema>
export type SearchNodeConfig = z.infer<typeof searchNodeConfigSchema>
export type ParallelNodeConfig = z.infer<typeof parallelNodeConfigSchema>
export type StreamNodeConfig = z.infer<typeof streamNodeConfigSchema>
export type SwitchNodeConfig = z.infer<typeof switchNodeConfigSchema>
export type WaitNodeConfig = z.infer<typeof waitNodeConfigSchema>
export type ArtifactOnViolation = z.infer<typeof artifactOnViolationSchema>
export type ArtifactNodeConfig = z.infer<typeof artifactNodeConfigSchema>
export type SwarmNodeConfig = z.infer<typeof swarmNodeConfigSchema>
export type FailurePolicy = z.infer<typeof failurePolicySchema>
export type ReviewOutcome = z.infer<typeof reviewOutcomeSchema>
export type ReviewAction = z.infer<typeof reviewActionSchema>
export type ReviewConfig = z.infer<typeof reviewConfigSchema>
export type FormTriggerConfig = z.infer<typeof formTriggerConfigSchema>
export type WebhookTriggerConfig = z.infer<typeof webhookTriggerConfigSchema>
export type ScheduleTriggerConfig = z.infer<typeof scheduleTriggerConfigSchema>
export type StreamTriggerConfig = z.infer<typeof streamTriggerConfigSchema>
export type DataTriggerConfig = z.infer<typeof dataTriggerConfigSchema>
export type TriggerConfig = z.infer<typeof triggerConfigSchema>
export type Position = z.infer<typeof positionSchema>

/** Alphanumeric + underscores only (snake_case-friendly). Used for graph, form, webhook, node, folder, etc. names. */
export const resourceNameSchema = z
  .string()
  .min(1, 'Name is required')
  .regex(/^[a-zA-Z0-9_]+$/, 'Name must contain only letters, numbers, and underscores')

export const formSubmissionResponseSchema = z.object({
  message: z.string(),
  executionIds: z.array(z.string()),
})

/**
 * Tier for AI model classification. Used to charge different credit amounts
 * based on the cost the model has on the upstream provider (OpenRouter).
 */
export type AIModelTier = 'embed' | 'cheap' | 'mid' | 'frontier' | 'image' | 'video'

/**
 * Credit policy for a node type. The shape varies by how the node is priced:
 *
 * - `flat`: same credit cost every execution.
 * - `vendor`: separate credit costs depending on whether the customer brought
 *   their own vendor key (BYOK) or used the platform default.
 * - `ai`: vendor-style discount layered on top of a tier picked from the AI
 *   model name and kind.
 */
export type NodeCreditPolicy =
  | { kind: 'flat'; credits: number }
  | { kind: 'vendor'; platform: number; byok: number }
  | {
      kind: 'ai'
      tiers: Record<AIModelTier, { platform: number; byok: number }>
    }

/**
 * Source of truth for per-node credit pricing. The executor calls
 * `computeNodeCredits` with the runtime context for each successful execution.
 * The pricing page reads this same constant to render the public table, so the
 * marketing copy and the billing system can never drift.
 */
export const NODE_CREDIT_POLICIES: Record<NodeType, NodeCreditPolicy> = {
  decision: { kind: 'vendor', platform: 25, byok: 25 },
  ai: {
    kind: 'ai',
    tiers: {
      embed: { platform: 25, byok: 25 },
      cheap: { platform: 25, byok: 25 },
      mid: { platform: 25, byok: 25 },
      frontier: { platform: 25, byok: 25 },
      image: { platform: 25, byok: 25 },
      video: { platform: 25, byok: 25 },
    },
  },
  agent: {
    kind: 'ai',
    tiers: {
      embed: { platform: 25, byok: 25 },
      cheap: { platform: 25, byok: 25 },
      mid: { platform: 25, byok: 25 },
      frontier: { platform: 25, byok: 25 },
      image: { platform: 25, byok: 25 },
      video: { platform: 25, byok: 25 },
    },
  },
  scrape: { kind: 'vendor', platform: 25, byok: 25 },
  search: { kind: 'vendor', platform: 25, byok: 25 },
  parallel: { kind: 'vendor', platform: 25, byok: 25 },
  disk: { kind: 'vendor', platform: 25, byok: 25 },
  // Guest time is unmetered until organization billing for computers is decided.
  shell: { kind: 'flat', credits: 0 },
  // Charged once per node, however many devices the run reaches.
  device: { kind: 'flat', credits: 1 },
  email: { kind: 'vendor', platform: 15, byok: 15 },
  stream: { kind: 'flat', credits: 5 },
  code: { kind: 'flat', credits: 1 },
  workflow: { kind: 'flat', credits: 1 },
  map: { kind: 'flat', credits: 0 },
  fanout: { kind: 'flat', credits: 0 },
  while: { kind: 'flat', credits: 0 },
  http: { kind: 'flat', credits: 1 },
  integration: { kind: 'flat', credits: 1 },
  database: { kind: 'flat', credits: 1 },
  switch: { kind: 'flat', credits: 0 },
  wait: { kind: 'flat', credits: 0 },
  artifact: { kind: 'flat', credits: 1 },
  swarm: { kind: 'flat', credits: 1 },
}

/**
 * Credits charged for one interactive agent chat turn: a single user message
 * that runs the agent. Mirrors the flat `agent` node charge so a turn costs the
 * same whether the agent runs inside a workflow or in a direct conversation.
 * One turn is billed once at the conversation entry point, regardless of how
 * many sub-agents it delegates to or tools it calls.
 */
export const AGENT_TURN_CREDITS = 25
