/**
 * Write a SwirlsFile AST back out as `.swirls` source.
 *
 * The output parses to the same AST, embedded code is kept byte for byte, and
 * serializing the result again changes nothing. It is not a formatter: the AST
 * does not hold `//` comments or the order blocks were written in, so those are
 * lost and blocks come out grouped by kind. Do not wire it to format-on-save.
 */

import type { FileRetention } from '@swirls/definition/file-values'

import { DEFAULT_AGENT_PROVIDER } from './agent/provider'
import type {
  ActionDecl,
  AgentContextDecl,
  AgentDecl,
  AgentProfileDecl,
  AgentSandboxDecl,
  AgentWalletDecl,
  AppDecl,
  AuthDecl,
  ClaimCondition,
  ComputerDecl,
  ComputerEgressHost,
  ComputerRepoDecl,
  ConfigValue,
  ConnectionDecl,
  ConnectorDecl,
  DatabaseDecl,
  DiskDecl,
  EdgeDecl,
  FormDecl,
  GoalDecl,
  McpDecl,
  MigrationDecl,
  IdentityDecl,
  NetworkDecl,
  NodeDecl,
  PolicyDecl,
  PolicyGrant,
  PostgresDecl,
  ReviewConfigKind,
  RoleDecl,
  ScheduleDecl,
  SchemaDecl,
  SecretsDecl,
  SkillDecl,
  StreamDecl,
  SwarmChannelDecl,
  SwarmDecl,
  SwarmMemberDecl,
  SwirlsFile,
  TriggerDecl,
  TsCaptureBinding,
  ViewDecl,
  WebhookDecl,
  WorkflowDecl,
} from './ast'
import { isReviewCodeField } from './ast'
import type { ChannelDecl } from './channel/ast'
import type { ConditionDecl, ConditionScalarDecl } from './condition/ast'
import { toSnakeCaseFields } from './field-names'
import { AT_ME, claimNameOf, isClaimName } from './lexer'
import type { MockDecl } from './mock/ast'
import type { OperationDecl } from './operation/ast'
import type {
  ExpectAssertion,
  ExpectDecl,
  JudgeDecl,
  PlaybookCaseDecl,
  PlaybookDecl,
} from './playbook/ast'
import type { QueryDecl } from './query/ast'
import type { DatabaseGrantModelsDecl } from './rbac/ast'

function escapeString(s: string): string {
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"'
}

/** Emit `secrets: [ KEY1, key2 ]` — bare identifiers when valid, else quoted. */
function serializeSecretKeys(keys: string[]): string {
  const parts = keys.map((k) => (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k) ? k : escapeString(k)))
  return `[${parts.join(', ')}]`
}

/** Emit `secrets: { block: [ VAR1, VAR2 ] }` for root/node blocks. */
function serializeSecretsMap(map: Record<string, string[]>): string {
  const entries = Object.entries(map).map(([block, vars]) => {
    const blockKey = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(block) ? block : escapeString(block)
    return `      ${blockKey}: ${serializeSecretKeys(vars)}`
  })

  return `{\n${entries.join('\n')}\n    }`
}

function serializeObjectLiteral(obj: Record<string, unknown>, indent: string): string {
  const entries = Object.entries(obj).map(([k, v]) => {
    const key = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k) ? k : escapeString(k)

    if (v != null && typeof v === 'object' && !Array.isArray(v)) {
      return `${indent}  ${key}: ${serializeObjectLiteral(v as Record<string, unknown>, `${indent}  `)}`
    }

    if (Array.isArray(v)) {
      const items = v.map((item) =>
        typeof item === 'object' && item != null
          ? serializeObjectLiteral(item as Record<string, unknown>, `${indent}  `)
          : typeof item === 'string'
            ? escapeString(item)
            : String(item),
      )

      return `${indent}  ${key}: [${items.join(', ')}]`
    }

    if (typeof v === 'string') {
      return `${indent}  ${key}: ${escapeString(v)}`
    }

    return `${indent}  ${key}: ${String(v)}`
  })

  return entries.length ? `{\n${entries.join('\n')}\n${indent}}` : '{}'
}

function formatTsCaptureSuffix(captures: readonly TsCaptureBinding[] | undefined): string {
  if (!captures || captures.length === 0) {
    return ''
  }

  return `(${captures.map((capture) => `${capture.name} = ${capture.path.join('.')}`).join(', ')})`
}

/**
 * Serialize review config: schema as @json { }, and each code field as
 * @ts { } or @sql { } when `kinds` says it was written that way. A code field
 * with no kind is a literal and stays a quoted string, whatever it holds.
 */
function serializeReviewConfig(
  rc: Record<string, unknown>,
  indent: string,
  kinds: Record<string, ReviewConfigKind> | undefined,
  captures?: Record<string, TsCaptureBinding[]>,
): string {
  const entries: string[] = []

  for (const [k, v] of Object.entries(rc)) {
    const key = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k) ? k : escapeString(k)
    const keyIndent = `${indent}  `

    if (k === 'schemaRef') {
      if (typeof v === 'string') {
        entries.push(`${keyIndent}schema: ${v}`)
      }

      continue
    }

    if (k === 'schema') {
      if (v != null && typeof v === 'object' && !Array.isArray(v)) {
        const json = JSON.stringify(v, null, 2)

        entries.push(
          `${keyIndent}schema: @json {\n${json
            .split('\n')
            .map((line) => `${keyIndent}  ${line}`)
            .join('\n')}\n${keyIndent}}`,
        )
      } else if (v === null) {
        entries.push(`${keyIndent}schema: null`)
      }

      continue
    }

    if (isReviewCodeField(k) && typeof v === 'string') {
      const kind = kinds?.[k]

      if (kind !== undefined) {
        const suffix = kind === 'ts' ? formatTsCaptureSuffix(captures?.[k]) : ''
        entries.push(`${keyIndent}${key}: ${fenced(kind, v, keyIndent, suffix)}`)
      } else {
        entries.push(`${keyIndent}${key}: ${escapeString(v)}`)
      }

      continue
    }

    if (Array.isArray(v)) {
      const items = v.map((item) =>
        typeof item === 'object' && item != null
          ? serializeObjectLiteral(item as Record<string, unknown>, keyIndent)
          : typeof item === 'string'
            ? escapeString(item)
            : String(item),
      )

      entries.push(`${keyIndent}${key}: [${items.join(', ')}]`)
      continue
    }

    if (v != null && typeof v === 'object') {
      entries.push(
        `${keyIndent}${key}: ${serializeObjectLiteral(v as Record<string, unknown>, keyIndent)}`,
      )

      continue
    }

    if (typeof v === 'string') {
      entries.push(`${keyIndent}${key}: ${escapeString(v)}`)
      continue
    }

    if (typeof v === 'boolean' || typeof v === 'number') {
      entries.push(`${keyIndent}${key}: ${String(v)}`)
    }
  }

  return entries.length ? `{\n${entries.join('\n')}\n${indent}}` : '{}'
}

/**
 * Marks a line of embedded code while the output is assembled, so a caller
 * that indents a whole block (an inline subgraph) leaves it alone. Removed
 * before `serialize` returns.
 */
const VERBATIM = '\u0000'

/**
 * Write an embedded block back exactly as it was read. The body is everything
 * between the braces, so it is emitted verbatim: re-indenting it would change
 * the text of any multi-line template string inside, and would grow by one
 * level on every round trip. Only the whitespace before the closing brace is
 * normalised. A body built in code (no leading newline) is laid out on its own
 * lines, or kept inline when it is a single line.
 */
function fenced(lang: string, code: string | undefined, indent: string, headerSuffix = ''): string {
  const header = `@${lang}${headerSuffix}`
  const body = (code ?? '').replace(/\s+$/, '')

  if (body.trim() === '') {
    return `${header} {\n${indent}}`
  }

  const sourceShaped = /^[ \t]*\r?\n/.test(body)

  if (sourceShaped) {
    const lines = body.replace(/^([ \t]*\r?\n)+/, '').split('\n')
    return `${header} {\n${lines.map((line) => VERBATIM + line).join('\n')}\n${indent}}`
  }

  if (!body.includes('\n')) {
    return `${header} { ${body.trim()} }`
  }

  return `${header} {\n${body}\n${indent}}`
}

function serializeConfigValue(value: ConfigValue, indent: string): string {
  switch (value.kind) {
    case 'string':
      return escapeString(value.value)
    case 'number':
      return String(value.value)
    case 'null':
      return 'null'
    case 'boolean':
      return value.value ? 'true' : 'false'

    case 'object': {
      const entries = Object.entries(value.value)
        .map(
          ([k, v]) =>
            `${indent}  ${/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : escapeString(k)}: ${serializeConfigValue(v, `${indent}  `)}`,
        )
        .join('\n')

      return entries ? `{\n${entries}\n${indent}}` : '{}'
    }

    case 'array': {
      const items = value.value.map((v) => serializeConfigValue(v, `${indent}  `))

      return `[${items.join(', ')}]`
    }

    case 'ts_block': {
      return fenced('ts', value.code, indent, formatTsCaptureSuffix(value.captures))
    }

    case 'ts_file_ref':
      return `@ts ${escapeString(value.path)}`

    case 'sql_block': {
      return fenced('sql', value.code, indent)
    }

    default:
      return '""'
  }
}

function serializeForm(f: FormDecl): string {
  const lines = [`  label: ${escapeString(f.label)}`]

  if (f.description != null) {
    lines.push(`  description: ${escapeString(f.description)}`)
  }

  if (f.enabled != null) {
    lines.push(`  enabled: ${f.enabled}`)
  }

  // Skip emitting the default ('internal') so unmodified .swirls files round-
  // trip without an extra field being injected on serialize.
  if (f.visibility !== 'internal') {
    lines.push(`  visibility: ${f.visibility}`)
  }

  if (f.authRef) {
    lines.push(`  auth: ${f.authRef.name}`)
  }

  if (f.schemaRef != null && f.schemaRef !== '') {
    lines.push(`  schema: ${f.schemaRef}`)
  } else if (f.schema != null) {
    if (f.schemaBlock != null) {
      lines.push(`  schema: ${fenced(f.schemaBlock.lang ?? 'json', f.schemaBlock.code, '  ')}`)
    } else {
      lines.push(`  schema: ${serializeObjectLiteral(f.schema, '  ')}`)
    }
  }

  return `form ${f.name} {\n${lines.join('\n')}\n}\n`
}

function serializeWebhook(w: WebhookDecl): string {
  const lines = [`  label: ${escapeString(w.label)}`]

  if (w.description != null) {
    lines.push(`  description: ${escapeString(w.description)}`)
  }

  if (w.enabled != null) {
    lines.push(`  enabled: ${w.enabled}`)
  }

  if (w.schemaRef != null && w.schemaRef !== '') {
    lines.push(`  schema: ${w.schemaRef}`)
  } else if (w.schema != null) {
    if (w.schemaBlock != null) {
      lines.push(`  schema: ${fenced(w.schemaBlock.lang ?? 'json', w.schemaBlock.code, '  ')}`)
    } else {
      lines.push(`  schema: ${serializeObjectLiteral(w.schema, '  ')}`)
    }
  }

  if (w.secretRef) {
    lines.push(`  secret: ${w.secretRef.blockName}.${w.secretRef.varName}`)
  }

  if (w.header) {
    lines.push(`  header: ${escapeString(w.header.value)}`)
  }

  return `webhook ${w.name} {\n${lines.join('\n')}\n}\n`
}

function serializeSchedule(s: ScheduleDecl): string {
  const lines = [`  label: ${escapeString(s.label)}`, `  cron: ${escapeString(s.cron)}`]

  if (s.description != null) {
    lines.push(`  description: ${escapeString(s.description)}`)
  }

  if (s.timezone != null) {
    lines.push(`  timezone: ${escapeString(s.timezone)}`)
  }

  if (s.enabled != null) {
    lines.push(`  enabled: ${s.enabled}`)
  }

  return `schedule ${s.name} {\n${lines.join('\n')}\n}\n`
}

function serializeSecrets(s: SecretsDecl): string {
  const lines: string[] = [`  label: ${escapeString(s.label)}`]

  if (s.description != null) {
    lines.push(`  description: ${escapeString(s.description)}`)
  }

  if (s.type != null) {
    lines.push(`  type: ${s.type}`)
  }

  lines.push(`  vars: ${serializeSecretKeys(s.vars)}`)
  return `secret ${s.name} {\n${lines.join('\n')}\n}\n`
}

function serializeAuth(a: AuthDecl): string {
  const lines: string[] = [`    label: ${escapeString(a.label)}`]

  if (a.description != null) {
    lines.push(`    description: ${escapeString(a.description)}`)
  }

  lines.push(`    type: ${a.authType}`)

  if (a.secretsRef != null && a.secretsRef !== '') {
    lines.push(`    secrets: ${a.secretsRef}`)
  }

  const keys = Object.keys(a.configFields).sort()

  for (const k of keys) {
    lines.push(`    ${k}: ${serializeConfigValue(a.configFields[k]!, '    ')}`)
  }

  return `auth ${a.name} {\n${lines.join('\n')}\n}\n`
}

function serializeConnection(c: ConnectionDecl): string {
  const lines: string[] = []

  if (c.label != null && c.label !== '') {
    lines.push(`  label: ${escapeString(c.label)}`)
  }

  if (c.description != null) {
    lines.push(`  description: ${escapeString(c.description)}`)
  }

  lines.push(`  provider: ${c.provider}`)

  if (c.baseUrl != null) {
    lines.push(`  base_url: ${escapeString(c.baseUrl)}`)
  }

  if (c.authRef != null) {
    lines.push(`  auth: ${c.authRef}`)
  }

  if (c.networkRef != null) {
    lines.push(`  network: ${c.networkRef}`)
  }

  return `connection ${c.name} {\n${lines.join('\n')}\n}\n`
}

function serializeApp(a: AppDecl): string {
  const lines: string[] = []

  if (a.label != null) {
    lines.push(`  label: ${escapeString(a.label)}`)
  }

  if (a.description != null) {
    lines.push(`  description: ${escapeString(a.description)}`)
  }

  if (a.repo != null) {
    lines.push(`  repo: ${escapeString(a.repo)}`)
  }

  if (a.path != null) {
    lines.push(`  path: ${escapeString(a.path)}`)
  }

  if (a.framework != null) {
    const fw = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(a.framework)
      ? a.framework
      : escapeString(a.framework)

    lines.push(`  framework: ${fw}`)
  }

  if (a.access != null) {
    const acc = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(a.access) ? a.access : escapeString(a.access)
    lines.push(`  access: ${acc}`)
  }

  if (a.identity != null) {
    lines.push(`  identity: ${serializeName(a.identity)}`)
  }

  if (a.privateDatabase != null) {
    lines.push(`  private_database: ${a.privateDatabase}`)
  }

  if (a.databases != null) {
    lines.push(`  databases: [${a.databases.join(', ')}]`)
  }

  if (a.workflows != null) {
    lines.push(`  workflows: [${a.workflows.join(', ')}]`)
  }

  if (a.agents != null) {
    lines.push(`  agents: [${a.agents.join(', ')}]`)
  }

  if (a.webhooks != null) {
    lines.push(`  webhooks: [${a.webhooks.join(', ')}]`)
  }

  if (a.streams != null) {
    lines.push(`  streams: [${a.streams.join(', ')}]`)
  }

  if (a.disks != null) {
    lines.push(`  disks: [${a.disks.join(', ')}]`)
  }

  if (a.actions != null) {
    lines.push(`  actions: [${a.actions.join(', ')}]`)
  }

  if (a.queries != null) {
    lines.push(`  queries: [${a.queries.join(', ')}]`)
  }

  if (a.secrets != null) {
    lines.push(
      `  secrets: [${a.secrets.map((ref) => `${ref.blockName}.${ref.varName}`).join(', ')}]`,
    )
  }

  if (a.migrate != null) {
    lines.push(`  migrate: ${escapeString(a.migrate)}`)
  }

  if (a.healthPath != null) {
    lines.push(`  health_path: ${escapeString(a.healthPath)}`)
  }

  if (a.crons != null) {
    if (a.crons.length === 0) {
      lines.push('  crons: []')
    } else {
      lines.push('  crons: [')

      for (const [index, cron] of a.crons.entries()) {
        const suffix = index < a.crons.length - 1 ? ',' : ''

        lines.push(
          `    { path: ${escapeString(cron.path)}, schedule: ${escapeString(cron.schedule)} }${suffix}`,
        )
      }

      lines.push('  ]')
    }
  }

  if (a.icon != null) {
    lines.push(`  icon: ${escapeString(a.icon)}`)
  }

  if (a.brand != null) {
    lines.push('  brand {')

    if (a.brand.accent != null) {
      lines.push(`    accent: ${escapeString(a.brand.accent)}`)
    }

    if (a.brand.logo != null) {
      lines.push(`    logo: ${escapeString(a.brand.logo)}`)
    }

    if (a.brand.theme != null) {
      lines.push(`    theme: ${escapeString(a.brand.theme)}`)
    }

    if (a.brand.tokens != null) {
      lines.push('    tokens {')

      for (const mode of ['light', 'dark'] as const) {
        const map = a.brand.tokens[mode]

        if (map === undefined) {
          continue
        }

        lines.push(`      ${mode} {`)

        for (const [key, entry] of Object.entries(map)) {
          if (entry === undefined) {
            continue
          }

          lines.push(`        ${key}: ${escapeString(entry.value)}`)
        }

        lines.push('      }')
      }

      lines.push('    }')
    }

    if (a.brand.avatar != null) {
      lines.push('    avatar {')

      if (a.brand.avatar.variant != null) {
        lines.push(`      variant: ${escapeString(a.brand.avatar.variant)}`)
      }

      if (a.brand.avatar.colors != null && a.brand.avatar.colors.length > 0) {
        lines.push(
          `      colors: [${a.brand.avatar.colors.map((color) => escapeString(color)).join(', ')}]`,
        )
      }

      if (a.brand.avatar.shape != null) {
        lines.push(`      shape: ${escapeString(a.brand.avatar.shape)}`)
      }

      lines.push('    }')
    }

    lines.push('  }')
  }

  if (a.audience != null) {
    lines.push('  audience {')
    lines.push(`    admission: ${a.audience.admission}`)

    if (a.audience.auth != null) {
      lines.push(`    auth: ${a.audience.auth}`)
    }

    if (a.audience.idp != null) {
      lines.push(`    idp: ${a.audience.idp}`)
    }

    if (a.audience.allowDomains != null && a.audience.allowDomains.length > 0) {
      lines.push(
        `    allow_domains: [${a.audience.allowDomains.map((d) => escapeString(d)).join(', ')}]`,
      )
    }

    if (a.audience.denyDomains != null && a.audience.denyDomains.length > 0) {
      lines.push(
        `    deny_domains: [${a.audience.denyDomains.map((d) => escapeString(d)).join(', ')}]`,
      )
    }

    lines.push('  }')
  }

  if (a.landing != null) {
    lines.push('  landing {')

    if (a.landing.layout != null) {
      lines.push(`    layout: ${a.landing.layout}`)
    }

    if (a.landing.image != null) {
      lines.push(`    image: ${escapeString(a.landing.image)}`)
    }

    if (a.landing.title != null) {
      lines.push(`    title: ${escapeString(a.landing.title)}`)
    }

    if (a.landing.subtitle != null) {
      lines.push(`    subtitle: ${escapeString(a.landing.subtitle)}`)
    }

    if (a.landing.signInTitle != null) {
      lines.push(`    sign_in_title: ${escapeString(a.landing.signInTitle)}`)
    }

    if (a.landing.signInHint != null) {
      lines.push(`    sign_in_hint: ${escapeString(a.landing.signInHint)}`)
    }

    if (a.landing.footer != null) {
      lines.push(`    footer: ${escapeString(a.landing.footer)}`)
    }

    if (a.landing.discover != null) {
      lines.push('    discover {')
      const discover = a.landing.discover

      if (discover.index != null) {
        lines.push(`      index: ${discover.index}`)
      }

      if (discover.metaTitle != null) {
        lines.push(`      meta_title: ${escapeString(discover.metaTitle)}`)
      }

      if (discover.metaDescription != null) {
        lines.push(`      meta_description: ${escapeString(discover.metaDescription)}`)
      }

      if (discover.keywords != null && discover.keywords.length > 0) {
        lines.push(`      keywords: [${discover.keywords.map((k) => escapeString(k)).join(', ')}]`)
      }

      if (discover.ogImage != null) {
        lines.push(`      og_image: ${escapeString(discover.ogImage)}`)
      }

      if (discover.canonical != null) {
        lines.push(`      canonical: ${escapeString(discover.canonical)}`)
      }

      if (discover.locale != null) {
        lines.push(`      locale: ${escapeString(discover.locale)}`)
      }

      if (discover.summary != null) {
        lines.push(`      summary: ${escapeString(discover.summary)}`)
      }

      if (discover.audience != null) {
        lines.push(`      audience: ${escapeString(discover.audience)}`)
      }

      if (discover.capabilities != null && discover.capabilities.length > 0) {
        lines.push(
          `      capabilities: [${discover.capabilities.map((c) => escapeString(c)).join(', ')}]`,
        )
      }

      if (discover.faq != null && discover.faq.items.length > 0) {
        lines.push('      faq {')

        for (const item of discover.faq.items) {
          lines.push('        item {')
          lines.push(`          question: ${escapeString(item.question)}`)
          lines.push(`          answer: ${escapeString(item.answer)}`)
          lines.push('        }')
        }

        lines.push('      }')
      }

      if (discover.organization != null) {
        lines.push(`      organization: ${escapeString(discover.organization)}`)
      }

      if (discover.organizationUrl != null) {
        lines.push(`      organization_url: ${escapeString(discover.organizationUrl)}`)
      }

      if (discover.applicationCategory != null) {
        lines.push(`      application_category: ${escapeString(discover.applicationCategory)}`)
      }

      lines.push('    }')
    }

    lines.push('  }')
  }

  if (a.shell != null) {
    lines.push('  shell {')

    if (a.shell.preset != null) {
      lines.push(`    preset: ${a.shell.preset}`)
    }

    for (const region of a.shell.regions) {
      lines.push(`    ${region.name} {`)

      for (const [key, val] of Object.entries(region.props)) {
        if (Array.isArray(val)) {
          lines.push(`      ${key}: [${val.join(', ')}]`)
        } else if (typeof val === 'boolean') {
          lines.push(`      ${key}: ${val}`)
        } else {
          lines.push(`      ${key}: ${escapeString(val)}`)
        }
      }

      lines.push('    }')
    }

    lines.push('  }')
  }

  if (a.nav != null) {
    lines.push('  nav {')

    for (const section of a.nav.sections) {
      lines.push(`    section ${escapeString(section.title)} {`)

      for (const entry of section.entries) {
        const nameRhs = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(entry.pageName)
          ? entry.pageName
          : escapeString(entry.pageName)

        const tail = entry.label != null ? ` { label: ${escapeString(entry.label)} }` : ''
        lines.push(`      page: ${nameRhs}${tail}`)
      }

      lines.push('    }')
    }

    lines.push('  }')
  }

  for (const page of a.pages) {
    lines.push(`  page ${page.name} {`)

    if (page.label != null) {
      lines.push(`    label: ${escapeString(page.label)}`)
    }

    if (page.icon != null) {
      lines.push(`    icon: ${escapeString(page.icon)}`)
    }

    if (page.viewport != null) {
      lines.push(`    viewport: ${page.viewport}`)
    }

    if (page.channel != null) {
      lines.push(`    channel: ${page.channel}`)
    }

    if (page.threads != null) {
      lines.push(`    threads: [${page.threads.join(', ')}]`)
    }

    if (page.reviews != null) {
      lines.push(`    reviews: [${page.reviews.join(', ')}]`)
    }

    if (page.render != null) {
      lines.push(`    render: @openui {${page.render.content}}`)
    }

    lines.push('  }')
  }

  return `app ${a.name} {\n${lines.join('\n')}\n}\n`
}

function serializeMcp(m: McpDecl): string {
  const lines: string[] = []

  if (m.label != null && m.label !== '') {
    lines.push(`  label: ${escapeString(m.label)}`)
  }

  if (m.description != null) {
    lines.push(`  description: ${escapeString(m.description)}`)
  }

  lines.push(`  url: ${escapeString(m.url)}`)

  if (m.auth != null) {
    lines.push(`  auth: ${m.auth}`)
  }

  if (m.networkRef != null) {
    lines.push(`  network: ${m.networkRef}`)
  }

  return `mcp ${m.name} {\n${lines.join('\n')}\n}\n`
}

function serializeIdentity(i: IdentityDecl): string {
  const lines: string[] = []

  if (i.label != null) {
    lines.push(`  label: ${escapeString(i.label)}`)
  }

  if (i.description != null) {
    lines.push(`  description: ${escapeString(i.description)}`)
  }

  lines.push(`  claims: [${i.claims.map(({ name }) => serializeName(name)).join(', ')}]`)

  return `identity ${i.name} {\n${lines.join('\n')}\n}\n`
}

function serializeNetwork(n: NetworkDecl): string {
  const lines: string[] = []

  if (n.label != null) {
    lines.push(`  label: ${escapeString(n.label)}`)
  }

  if (n.description != null) {
    lines.push(`  description: ${escapeString(n.description)}`)
  }

  if (n.expose != null) {
    lines.push('  expose: {')

    const named = [
      ['apps', n.expose.apps],
      ['channels', n.expose.channels],
      ['forms', n.expose.forms],
      ['webhooks', n.expose.webhooks],
      ['services', n.expose.services],
    ] as const

    for (const [kind, refs] of named) {
      if (refs.length > 0) {
        lines.push(`    ${kind}: [${refs.map((ref) => ref.name).join(', ')}]`)
      }
    }

    if (n.expose.databases.length > 0) {
      lines.push('    databases: [')

      for (const database of n.expose.databases) {
        lines.push('      {')
        lines.push(`        database: ${database.database}`)

        lines.push(
          `        connections: [${database.connections.map((ref) => ref.name).join(', ')}]`,
        )

        lines.push('      }')
      }

      lines.push('    ]')
    }

    lines.push('  }')
  }

  return `network ${n.name} {\n${lines.join('\n')}\n}\n`
}

function serializeConnector(c: ConnectorDecl): string {
  const lines: string[] = []

  if (c.label != null && c.label !== '') {
    lines.push(`  label: ${escapeString(c.label)}`)
  }

  if (c.description != null) {
    lines.push(`  description: ${escapeString(c.description)}`)
  }

  if (lines.length === 0) {
    return `connector ${c.name} {\n}\n`
  }

  return `connector ${c.name} {\n${lines.join('\n')}\n}\n`
}

function serializeActionSchemaField(
  key: 'input' | 'output',
  ref: string | undefined,
  schema: ActionDecl['input'],
  block: ActionDecl['inputBlock'],
  indent = '  ',
): string | undefined {
  if (ref != null && ref !== '') {
    return `${indent}${key}: ${ref}`
  }

  if (schema != null) {
    if (block != null) {
      return `${indent}${key}: ${fenced(block.lang ?? 'json', block.code, indent)}`
    }

    return `${indent}${key}: ${serializeObjectLiteral(schema, indent)}`
  }

  return undefined
}

function serializeAction(a: ActionDecl): string {
  const lines: string[] = []

  if (a.label) {
    lines.push(`  label: ${escapeString(a.label)}`)
  }

  if (a.description != null) {
    lines.push(`  description: ${escapeString(a.description)}`)
  }

  if (a.provider) {
    lines.push(`  provider: ${a.provider}`)
  }

  if (a.method) {
    lines.push(`  method: ${a.method}`)
  }

  if (a.path) {
    lines.push(`  path: ${escapeString(a.path)}`)
  }

  if (a.encoding) {
    lines.push(`  encoding: ${a.encoding}`)
  }

  if (a.scopes?.length) {
    const scopeParts = a.scopes.map((s) => escapeString(s)).join(', ')
    lines.push(`  scopes: [${scopeParts}]`)
  }

  const inputLine = serializeActionSchemaField('input', a.inputRef, a.input, a.inputBlock)

  if (inputLine) {
    lines.push(inputLine)
  }

  const outputLine = serializeActionSchemaField('output', a.outputRef, a.output, a.outputBlock)

  if (outputLine) {
    lines.push(outputLine)
  }

  if (a.graphqlDocument) {
    lines.push(`  document: ${escapeString(a.graphqlDocument)}`)
  }

  return `action ${a.name} {\n${lines.join('\n')}\n}\n`
}

function serializeChannel(c: ChannelDecl): string {
  const lines: string[] = []

  if (c.label != null && c.label !== '') {
    lines.push(`  label: ${escapeString(c.label)}`)
  }

  if (c.description != null) {
    lines.push(`  description: ${escapeString(c.description)}`)
  }

  lines.push(`  platform: ${c.platform}`)

  if (c.agent) {
    lines.push(`  agent: ${c.agent}`)
  }

  if (c.swarm) {
    lines.push(`  swarm: ${c.swarm}`)
  }

  if (c.swarmChannel) {
    lines.push(
      `  channel: ${/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(c.swarmChannel) ? c.swarmChannel : escapeString(c.swarmChannel)}`,
    )
  }

  if (c.workflows) {
    lines.push(`  workflows: [${c.workflows.join(', ')}]`)
  }

  if (c.enabled != null) {
    lines.push(`  enabled: ${c.enabled}`)
  }

  if (c.connection != null) {
    lines.push(`  connection: ${c.connection}`)
  }

  if (c.connector != null) {
    lines.push(`  connector: ${c.connector}`)
  }

  // `mode:` and the response-policy knobs are meaningless for MCP channels and
  // the validator forbids them, so omit them there to keep the serialized form
  // round-trip valid.
  if (c.platform !== 'mcp') {
    lines.push(`  mode: ${c.mode}`)

    if (c.engagementTimeout != null) {
      lines.push(`  engagement_timeout: ${escapeString(c.engagementTimeout)}`)
    }

    if (c.cooldown != null) {
      lines.push(`  cooldown: ${escapeString(c.cooldown)}`)
    }

    if (c.maxUnpromptedPerHour != null) {
      lines.push(`  max_unprompted_per_hour: ${c.maxUnpromptedPerHour}`)
    }
  }

  return `channel ${c.name} {\n${lines.join('\n')}\n}\n`
}

function serializeQuery(q: QueryDecl): string {
  const lines: string[] = []

  if (q.label != null && q.label !== '') {
    lines.push(`  label: ${escapeString(q.label)}`)
  }

  if (q.description != null) {
    lines.push(`  description: ${escapeString(q.description)}`)
  }

  if (q.enabled != null) {
    lines.push(`  enabled: ${q.enabled}`)
  }

  lines.push(`  database: ${q.database}`)

  if (q.sql) {
    lines.push(`  sql: ${serializeConfigValue(q.sql, '  ')}`)
  }

  const outputLine = serializeActionSchemaField('output', q.outputRef, q.output, q.outputBlock)

  if (outputLine) {
    lines.push(outputLine)
  }

  return `query ${q.name} {\n${lines.join('\n')}\n}\n`
}

function serializeNodeType(type: string): string {
  return type === 'graph' ? 'workflow' : type
}

function serializeConfigFieldKey(key: string): string {
  return key === 'graph' ? 'workflow' : key
}

function serializeRoot(n: NodeDecl): string {
  const lines: string[] = [
    `    type: ${serializeNodeType(n.type)}`,
    `    label: ${escapeString(n.label)}`,
  ]

  if (n.description != null) {
    lines.push(`    description: ${escapeString(n.description)}`)
  }

  if (n.outputFormat != null && n.outputFormat !== '') {
    lines.push(`    format: ${n.outputFormat}`)
  }

  if (n.inputSchemaRef != null && n.inputSchemaRef !== '') {
    lines.push(`    input_schema: ${n.inputSchemaRef}`)
  } else if (n.inputSchema != null) {
    if (n.inputSchemaBlock != null) {
      lines.push(
        `    input_schema: ${fenced(n.inputSchemaBlock.lang ?? 'json', n.inputSchemaBlock.code, '    ')}`,
      )
    } else {
      lines.push(`    input_schema: ${serializeObjectLiteral(n.inputSchema, '    ')}`)
    }
  }

  if (n.outputArtifactSchemaType != null && n.outputArtifactSchemaType !== '') {
    lines.push(`    output_schema: artifact(${escapeString(n.outputArtifactSchemaType)})`)
  } else if (n.outputSchemaRef != null && n.outputSchemaRef !== '') {
    lines.push(`    output_schema: ${n.outputSchemaRef}`)
  } else if (n.outputSchema != null) {
    if (n.outputSchemaBlock != null) {
      lines.push(
        `    output_schema: ${fenced(n.outputSchemaBlock.lang ?? 'json', n.outputSchemaBlock.code, '    ')}`,
      )
    } else {
      lines.push(`    output_schema: ${serializeObjectLiteral(n.outputSchema, '    ')}`)
    }
  }

  if (n.reviewConfig != null && typeof n.reviewConfig === 'object') {
    const rc = n.reviewConfig as Record<string, unknown>
    const keys = Object.keys(rc)

    if (keys.length === 1 && keys[0] === 'enabled' && rc.enabled === true) {
      lines.push('    review: true')
    } else {
      lines.push(
        `    review: ${serializeReviewConfig(rc, '    ', n.reviewConfigKinds, n.reviewConfigCaptures)}`,
      )
    }
  }

  if (n.secretsMap != null && Object.keys(n.secretsMap).length > 0) {
    lines.push(`    secrets: ${serializeSecretsMap(n.secretsMap)}`)
  }

  for (const [key, value] of Object.entries(n.configFields)) {
    if (
      key === 'type' ||
      key === 'label' ||
      key === 'description' ||
      key === 'inputSchema' ||
      key === 'outputSchema' ||
      key === 'format'
    ) {
      continue
    }

    lines.push(`    ${serializeConfigFieldKey(key)}: ${serializeConfigValue(value, '    ')}`)
  }

  return `  root {\n${lines.join('\n')}\n  }\n`
}

function serializeNode(n: NodeDecl): string {
  const lines: string[] = [
    `    type: ${serializeNodeType(n.type)}`,
    `    label: ${escapeString(n.label)}`,
  ]

  if (n.description != null) {
    lines.push(`    description: ${escapeString(n.description)}`)
  }

  if (n.outputFormat != null && n.outputFormat !== '') {
    lines.push(`    format: ${n.outputFormat}`)
  }

  if (n.outputArtifactSchemaType != null && n.outputArtifactSchemaType !== '') {
    lines.push(`    schema: artifact(${escapeString(n.outputArtifactSchemaType)})`)
  } else if (n.outputSchemaRef != null && n.outputSchemaRef !== '') {
    lines.push(`    schema: ${n.outputSchemaRef}`)
  } else if (n.outputSchema != null) {
    if (n.outputSchemaBlock != null) {
      lines.push(
        `    schema: ${fenced(n.outputSchemaBlock.lang ?? 'json', n.outputSchemaBlock.code, '    ')}`,
      )
    } else {
      lines.push(`    schema: ${serializeObjectLiteral(n.outputSchema, '    ')}`)
    }
  }

  if (n.reviewConfig != null && typeof n.reviewConfig === 'object') {
    const rc = n.reviewConfig as Record<string, unknown>
    const keys = Object.keys(rc)

    if (keys.length === 1 && keys[0] === 'enabled' && rc.enabled === true) {
      lines.push('    review: true')
    } else {
      lines.push(
        `    review: ${serializeReviewConfig(rc, '    ', n.reviewConfigKinds, n.reviewConfigCaptures)}`,
      )
    }
  }

  if (n.secretsMap != null && Object.keys(n.secretsMap).length > 0) {
    lines.push(`    secrets: ${serializeSecretsMap(n.secretsMap)}`)
  }

  for (const [key, value] of Object.entries(n.configFields)) {
    if (
      key === 'type' ||
      key === 'label' ||
      key === 'description' ||
      key === 'schema' ||
      key === 'format'
    ) {
      continue
    }

    lines.push(`    ${serializeConfigFieldKey(key)}: ${serializeConfigValue(value, '    ')}`)
  }

  if (n.subgraph) {
    lines.push(serializeSubgraphBody(n.subgraph))
  }

  return `  node ${n.name} {\n${lines.join('\n')}\n  }\n`
}

/** Inline subgraph under a node (map/fanout/while): indent nested graph body by +4 spaces. */
function serializeSubgraphBody(sg: NonNullable<NodeDecl['subgraph']>): string {
  const nest = '    '
  const parts: string[] = [`${nest}subgraph {`]

  for (const node of sg.nodes) {
    const block = withDoc(node, node.isRoot ? serializeRoot(node) : serializeNode(node), '  ')

    const indented = block
      .split('\n')
      .map((line) => (line.length > 0 && !line.startsWith(VERBATIM) ? nest + line : line))
      .join('\n')

    parts.push(indented)
  }

  if (sg.edges.length > 0) {
    parts.push(`${nest}  flow {`)

    for (const e of sg.edges) {
      const inner = serializeEdge(e).trim()
      parts.push(`${nest}    ${inner}`)
    }

    parts.push(`${nest}  }`)
  }

  parts.push(`${nest}}`)
  return parts.join('\n')
}

function serializeEdge(e: EdgeDecl): string {
  const indent = '    '

  if (e.label != null && e.label !== '') {
    return `${indent}${e.source} -[${escapeString(e.label)}]-> ${e.target}\n`
  }

  return `${indent}${e.source} -> ${e.target}\n`
}

function serializePostgres(r: PostgresDecl): string {
  const lines: string[] = []

  if (r.label != null && r.label !== '') {
    lines.push(`  label: ${escapeString(r.label)}`)
  }

  if (r.secretsRef != null && r.secretsRef !== '') {
    lines.push(`  secrets: ${r.secretsRef}`)
  }

  if (r.connectionIsLiteral) {
    lines.push(`  connection: ${escapeString(r.connection)}`)
  } else if (r.connection) {
    lines.push(`  connection: ${r.connection}`)
  }

  if (r.networkRef != null) {
    lines.push(`  network: ${r.networkRef}`)
  }

  for (const t of r.tables) {
    const tableLines: string[] = []

    if (t.schemaBlock != null) {
      tableLines.push(
        `    schema: ${fenced(t.schemaBlock.lang ?? 'json', t.schemaBlock.code, '    ')}`,
      )
    } else if (t.schema != null) {
      const json = JSON.stringify(t.schema, null, 2)

      tableLines.push(
        '    schema: @json {\n' +
          json
            .split('\n')
            .map((line) => `      ${line}`)
            .join('\n') +
          '\n    }',
      )
    }

    lines.push(`\n  table ${t.name} {\n${tableLines.join('\n')}\n  }`)
  }

  return `postgres ${r.name} {\n${lines.join('\n')}\n}\n`
}

const BARE_WORD = /^[A-Za-z_][A-Za-z0-9_]*$/

function serializeName(name: string): string {
  return BARE_WORD.test(name) ? name : escapeString(name)
}

function serializeConditionScalar(v: ConditionScalarDecl): string {
  if (v.value === null) {
    return 'null'
  }

  if (typeof v.value === 'string') {
    if (v.value === AT_ME || isClaimName(claimNameOf(v.value) ?? '')) {
      return v.value
    }

    return v.bare && BARE_WORD.test(v.value) ? v.value : escapeString(v.value)
  }

  return String(v.value)
}

/** A data condition as a one-line object literal: `{ status: closed, ref: { in: [a, b] } }`. */
function serializeCondition(c: ConditionDecl): string {
  const parts = c.fields.map((f) => {
    const t = f.test
    let value: string

    if (t.op === 'eq') {
      value = serializeConditionScalar(t.value)
    } else if (t.op === 'in' || t.op === 'notIn') {
      value = `{ ${t.op}: [${t.values.map(serializeConditionScalar).join(', ')}] }`
    } else if (t.op === 'empty') {
      value = `{ empty: ${t.empty} }`
    } else {
      value = `{ ${t.operator}: null }`
    }

    // Bare, a column of this name would be the operator.
    const field = f.field === 'any_of' ? escapeString(f.field) : serializeName(f.field)
    return `${field}: ${value}`
  })

  if (c.anyOf !== undefined) {
    parts.push(`any_of: [${c.anyOf.map(serializeCondition).join(', ')}]`)
  }

  return parts.length > 0 ? `{ ${parts.join(', ')} }` : '{}'
}

function serializeFieldList(names: string[]): string {
  return `[${names.map(serializeName).join(', ')}]`
}

function serializeModelSettings(m: NonNullable<DatabaseDecl['models']>[number]): string {
  const lines: string[] = []

  if (m.title !== undefined) {
    lines.push(`    title: ${serializeName(m.title)}`)
  }

  if (m.search !== undefined) {
    lines.push(`    search: ${serializeFieldList(m.search.names)}`)
  }

  if (m.timeline !== undefined) {
    lines.push(`    timeline: ${m.timeline}`)
  }

  for (const rule of m.unique) {
    const body: string[] = []

    if (rule.fields !== undefined) {
      body.push(`      fields: ${serializeFieldList(rule.fields.names)}`)
    }

    if (rule.where !== undefined) {
      body.push(`      where: ${serializeCondition(rule.where)}`)
    }

    if (rule.message !== undefined) {
      body.push(`      message: ${escapeString(rule.message)}`)
    }

    lines.push(`    unique ${rule.name} {\n${body.join('\n')}\n    }`)
  }

  if (m.immutable !== undefined) {
    lines.push(`    immutable: ${serializeFieldList(m.immutable.names)}`)
  }

  if (m.readonly !== undefined) {
    lines.push(`    readonly: ${serializeFieldList(m.readonly.names)}`)
  }

  if (m.lock !== undefined) {
    const body: string[] = []

    if (m.lock.when !== undefined) {
      body.push(`      when: ${serializeCondition(m.lock.when)}`)
    }

    if (m.lock.except !== undefined) {
      body.push(`      except: ${serializeFieldList(m.lock.except.names)}`)
    }

    lines.push(`    lock {\n${body.join('\n')}\n    }`)
  }

  if (m.appendOnly !== undefined) {
    lines.push(`    append_only: ${m.appendOnly}`)
  }

  const doc = m.docComment ? `  /* ${m.docComment} */\n` : ''
  return `${doc}  model ${m.model} {\n${lines.join('\n')}\n  }`
}

function serializeDatabase(d: DatabaseDecl): string {
  const lines: string[] = []

  if (d.label != null && d.label !== '') {
    lines.push(`  label: ${escapeString(d.label)}`)
  }

  if (d.description != null) {
    lines.push(`  description: ${escapeString(d.description)}`)
  }

  lines.push(`  schema: ${fenced('prisma', d.schemaSource, '  ')}`)

  for (const connection of d.connections ?? []) {
    const connectionLines: string[] = []

    if (connection.label != null && connection.label !== '') {
      connectionLines.push(`    label: ${escapeString(connection.label)}`)
    }

    if (connection.description != null) {
      connectionLines.push(`    description: ${escapeString(connection.description)}`)
    }

    lines.push(`\n  connection ${connection.name} {\n${connectionLines.join('\n')}\n  }`)
  }

  for (const model of d.models ?? []) {
    lines.push(`\n${serializeModelSettings(model)}`)
  }

  return `database ${d.name} {\n${lines.join('\n')}\n}\n`
}

function serializeMigration(m: MigrationDecl): string {
  const lines: string[] = [`  database: ${m.database}`, `  order: ${m.order}`]

  if (m.operation != null) {
    lines.push(`  operation: ${serializeConfigValue(m.operation, '  ')}`)
  }

  return `migration ${m.name} {\n${lines.join('\n')}\n}\n`
}

function serializeIdentifierList(ids: string[] | undefined): string | undefined {
  if (!ids || ids.length === 0) {
    return undefined
  }

  return `[ ${ids.join(', ')} ]`
}

function serializeWallet(w: AgentWalletDecl, indent: string): string {
  const inner: string[] = []

  if (w.budget != null) {
    inner.push(`budget: ${w.budget}`)
  }

  if (w.cadence != null) {
    inner.push(`cadence: ${w.cadence}`)
  }

  if (w.maxPerCall != null) {
    inner.push(`max_per_call: ${w.maxPerCall}`)
  }

  return `${indent}wallet: { ${inner.join(', ')} }`
}

function serializeContext(c: AgentContextDecl, indent: string): string {
  const inner: string[] = []

  if (c.budget != null) {
    inner.push(`budget: ${c.budget}`)
  }

  if (c.compactAt != null) {
    inner.push(`compact_at: ${c.compactAt}`)
  }

  if (c.keepRecentTurns != null) {
    inner.push(`keep_recent_turns: ${c.keepRecentTurns}`)
  }

  if (c.pruneToolResultsAfter != null) {
    inner.push(`prune_tool_results_after: ${c.pruneToolResultsAfter}`)
  }

  if (c.cacheRetention != null) {
    inner.push(`cache_retention: ${c.cacheRetention}`)
  }

  // An empty declaration still says something, namely that the author looked at
  // these knobs and chose the managed defaults, so it round-trips as an empty
  // block rather than disappearing from the formatted output.
  if (inner.length === 0) {
    return `${indent}context: { }`
  }

  return `${indent}context: { ${inner.join(', ')} }`
}

function serializeSandbox(s: AgentSandboxDecl, indent: string): string {
  const inner: string[] = []

  if (s.cpus != null) {
    inner.push(`cpus: ${s.cpus}`)
  }

  if (s.memoryMiB != null) {
    inner.push(`memory_mib: ${s.memoryMiB}`)
  }

  if (s.diskGiB != null) {
    inner.push(`disk_gib: ${s.diskGiB}`)
  }

  if (s.autoStopMinutes != null) {
    inner.push(`auto_stop_minutes: ${s.autoStopMinutes}`)
  }

  if (s.autoArchiveMinutes != null) {
    inner.push(`auto_archive_minutes: ${s.autoArchiveMinutes}`)
  }

  if (s.autoDeleteMinutes != null) {
    inner.push(`auto_delete_minutes: ${s.autoDeleteMinutes}`)
  }

  if (s.ephemeral != null) {
    inner.push(`ephemeral: ${s.ephemeral}`)
  }

  return `${indent}sandbox: { ${inner.join(', ')} }`
}

function serializeAgentProfile(profile: AgentProfileDecl): string {
  const lines: string[] = []

  if (profile.description) {
    lines.push(`    description: ${escapeString(profile.description)}`)
  }

  if (profile.systemCode?.trim()) {
    lines.push(`    system: ${fenced('ts', profile.systemCode, '    ')}`)
  }

  const tools = serializeIdentifierList(profile.tools)

  if (tools) {
    lines.push(`    tools: ${tools}`)
  }

  const skills = serializeIdentifierList(profile.skills)

  if (skills) {
    lines.push(`    skills: ${skills}`)
  }

  const mcp = serializeIdentifierList(profile.mcp)

  if (mcp) {
    lines.push(`    mcp: ${mcp}`)
  }

  if (profile.sandbox) {
    lines.push(serializeSandbox(profile.sandbox, '    '))
  }

  return `  profile ${profile.name} {\n${lines.join('\n')}\n  }\n`
}

function serializeAgent(a: AgentDecl): string {
  const lines: string[] = []

  if (a.label != null && a.label !== '') {
    lines.push(`  label: ${escapeString(a.label)}`)
  }

  if (a.description) {
    lines.push(`  description: ${escapeString(a.description)}`)
  }

  if (a.provider && (a.providerRange != null || a.provider !== DEFAULT_AGENT_PROVIDER)) {
    lines.push(`  provider: ${a.provider}`)
  }

  if (a.model) {
    if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(a.model)) {
      lines.push(`  model: ${a.model}`)
    } else {
      lines.push(`  model: ${escapeString(a.model)}`)
    }
  }

  if (a.secretsRef) {
    lines.push(`  secrets: ${a.secretsRef}`)
  }

  if (a.systemCode?.trim()) {
    lines.push(`  system: ${fenced('ts', a.systemCode, '  ')}`)
  }

  if (a.temperature != null) {
    lines.push(`  temperature: ${a.temperature}`)
  }

  if (a.maxTokens != null) {
    lines.push(`  max_tokens: ${a.maxTokens}`)
  }

  if (a.maxSteps != null) {
    lines.push(`  max_steps: ${a.maxSteps}`)
  }

  const agentTools = serializeIdentifierList(a.tools)

  if (agentTools) {
    lines.push(`  tools: ${agentTools}`)
  }

  const agentSkills = serializeIdentifierList(a.skills)

  if (agentSkills) {
    lines.push(`  skills: ${agentSkills}`)
  }

  const agentMcp = serializeIdentifierList(a.mcp)

  if (agentMcp) {
    lines.push(`  mcp: ${agentMcp}`)
  }

  const agentTeam = serializeIdentifierList(a.team)

  if (agentTeam) {
    lines.push(`  team: ${agentTeam}`)
  }

  if (a.computer) {
    lines.push(`  computer: ${a.computer}`)
  }

  const agentDisks = serializeIdentifierList(a.disks)

  if (agentDisks) {
    lines.push(`  disks: ${agentDisks}`)
  }

  if (a.sandbox) {
    lines.push(serializeSandbox(a.sandbox, '  '))
  }

  if (a.wallet) {
    lines.push(serializeWallet(a.wallet, '  '))
  }

  if (a.context) {
    lines.push(serializeContext(a.context, '  '))
  }

  if (a.suggestions?.length) {
    const items = a.suggestions
      .map((s) => `{ label: ${escapeString(s.label)}, message: ${escapeString(s.message)} }`)
      .join(', ')

    lines.push(`  suggestions: [ ${items} ]`)
  }

  if (a.achieves) {
    lines.push(`  achieves: ${a.achieves}`)
  }

  let body = lines.join('\n')
  const profileParts = (a.profiles ?? []).map((p) => serializeAgentProfile(p))

  if (profileParts.length > 0) {
    body = [body, ...profileParts].filter((s) => s.trim().length > 0).join('\n')
  }

  return `agent ${a.name} {\n${body}\n}\n`
}

function serializeSkill(s: SkillDecl): string {
  return `skill ${s.name} {\n  name: ${escapeString(s.skillName)}\n}\n`
}

function serializeComputerRepoName(entry: ComputerRepoDecl): string {
  return entry.repo.value.kind === 'self' ? 'self' : escapeString(entry.repo.value.name)
}

function serializeComputerRepo(entry: ComputerRepoDecl): string {
  if (entry.short) {
    return serializeComputerRepoName(entry)
  }

  const parts = [`repo: ${serializeComputerRepoName(entry)}`]

  if (entry.path) {
    parts.push(`path: ${escapeString(entry.path.value)}`)
  }

  if (entry.ref) {
    const { text, bare } = entry.ref.value
    parts.push(`ref: ${bare ? text : escapeString(text)}`)
  }

  if (entry.access) {
    parts.push(`access: ${entry.access.value}`)
  }

  if (entry.title) {
    parts.push(`title: ${escapeString(entry.title.value)}`)
  }

  if (entry.depth) {
    parts.push(`depth: ${entry.depth.value}`)
  }

  if (entry.submodules) {
    parts.push(`submodules: ${entry.submodules.value}`)
  }

  if (entry.lfs) {
    parts.push(`lfs: ${entry.lfs.value}`)
  }

  return `{ ${parts.join(', ')} }`
}

/** Short entries stay on one line; a list holding an object puts one entry per line. */
function serializeComputerRepos(repos: ComputerRepoDecl[]): string {
  if (repos.every((entry) => entry.short)) {
    return `  repos: [${repos.map(serializeComputerRepo).join(', ')}]`
  }

  return `  repos: [\n${repos.map((entry) => `    ${serializeComputerRepo(entry)}`).join(',\n')}\n  ]`
}

function serializeComputerEgressEntry(entry: ComputerEgressHost): string {
  if (entry.secrets === undefined) {
    return escapeString(entry.host)
  }

  const secrets = entry.secrets.map((secret) => {
    const parts = [
      `secret: ${secret.block}.${secret.variable}`,
      ...(secret.header !== undefined ? [`header: ${escapeString(secret.header)}`] : []),
      ...(secret.format !== undefined ? [`format: ${secret.format}`] : []),
    ]

    return `{ ${parts.join(', ')} }`
  })

  return `{ host: ${escapeString(entry.host)}, secrets: [${secrets.join(', ')}] }`
}

function serializeComputerEgress(egress: ComputerEgressHost[]): string {
  if (egress.every((entry) => entry.secrets === undefined)) {
    return `  egress: [${egress.map(serializeComputerEgressEntry).join(', ')}]`
  }

  return `  egress: [\n${egress.map((entry) => `    ${serializeComputerEgressEntry(entry)}`).join(',\n')}\n  ]`
}

function serializeComputer(computer: ComputerDecl): string {
  const lines: string[] = []

  if (computer.label) {
    lines.push(`  label: ${escapeString(computer.label)}`)
  }

  if (computer.description) {
    lines.push(`  description: ${escapeString(computer.description)}`)
  }

  if (computer.harness) {
    lines.push(
      `  harness: { type: ${computer.harness.type}, provider: ${computer.harness.provider} }`,
    )
  }

  if (computer.software && computer.software.length > 0) {
    const pins = computer.software
      .map((pin) => {
        const name = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(pin.packageName)
          ? pin.packageName
          : escapeString(pin.packageName)

        return `${name}: ${escapeString(pin.pin)}`
      })
      .join(', ')

    lines.push(`  software: { ${pins} }`)
  }

  const disks = serializeIdentifierList(computer.disks)

  if (disks) {
    lines.push(`  disks: ${disks}`)
  }

  if (computer.resources) {
    const inner: string[] = []

    if (computer.resources.cpus != null) {
      inner.push(`cpus: ${computer.resources.cpus}`)
    }

    if (computer.resources.memoryMiB != null) {
      inner.push(`memory_mib: ${computer.resources.memoryMiB}`)
    }

    if (computer.resources.diskGiB != null) {
      inner.push(`disk_gib: ${computer.resources.diskGiB}`)
    }

    if (inner.length > 0) {
      lines.push(`  resources: { ${inner.join(', ')} }`)
    }
  }

  if (computer.repos) {
    lines.push(serializeComputerRepos(computer.repos))
  }

  if (computer.egress) {
    lines.push(serializeComputerEgress(computer.egress))
  }

  if (computer.idle) {
    lines.push(`  idle: ${escapeString(computer.idle.literal)}`)
  }

  if (computer.keep) {
    lines.push(`  keep: ${escapeString(computer.keep.literal)}`)
  }

  const body = lines.join('\n')

  if (body.length === 0) {
    return `computer ${computer.name} {\n}\n`
  }

  return `computer ${computer.name} {\n${body}\n}\n`
}

function serializeOperation(operation: OperationDecl): string {
  const lines: string[] = []

  if (operation.label) {
    lines.push(`  label: ${escapeString(operation.label)}`)
  }

  if (operation.description) {
    lines.push(`  description: ${escapeString(operation.description)}`)
  }

  if (operation.platform) {
    lines.push(`  platform: ${operation.platform}`)
  }

  if (operation.runAs) {
    lines.push(`  run_as: ${operation.runAs}`)
  }

  if (operation.timeout != null) {
    lines.push(`  timeout: ${operation.timeout}`)
  }

  const schemas = [
    { key: 'inputSchema', schema: operation.inputSchema, block: operation.inputSchemaBlock },
    { key: 'outputSchema', schema: operation.outputSchema, block: operation.outputSchemaBlock },
  ]

  for (const { key, schema, block } of schemas) {
    if (block) {
      lines.push(`  ${key}: ${fenced(block.lang ?? 'json', block.code, '  ')}`)
    } else if (schema) {
      const json = JSON.stringify(schema, null, 2)
        .split('\n')
        .map((line) => `    ${line}`)
        .join('\n')

      lines.push(`  ${key}: @json {\n${json}\n  }`)
    }
  }

  const { command } = operation

  if (command?.path !== undefined) {
    lines.push(`  command: @${command.lang} ${escapeString(command.path)}`)
  } else if (command?.script !== undefined) {
    // The parser strips the indentation a block's lines share, so indenting
    // the script here does not change what it is read back as.
    const script = command.script
      .trimEnd()
      .split('\n')
      .map((line) => (line === '' ? '' : `    ${line}`))
      .join('\n')

    lines.push(`  command: @${command.lang} {\n${script}\n  }`)
  }

  return `operation ${operation.name} {\n${lines.join('\n')}\n}\n`
}

function serializeDisk(r: DiskDecl): string {
  const lines: string[] = []

  if (r.label != null && r.label !== '') {
    lines.push(`  label: ${escapeString(r.label)}`)
  }

  if (r.region != null && r.region !== '') {
    if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(r.region)) {
      lines.push(`  region: ${r.region}`)
    } else {
      lines.push(`  region: ${escapeString(r.region)}`)
    }
  }

  const body = lines.join('\n')

  if (body.length === 0) {
    return `disk ${r.name} {\n}\n`
  }

  return `disk ${r.name} {\n${body}\n}\n`
}

function serializeSchemaDecl(s: SchemaDecl): string {
  const lines = [`  label: ${escapeString(s.label)}`]

  if (s.description != null) {
    lines.push(`  description: ${escapeString(s.description)}`)
  }

  if (s.schemaRef != null && s.schemaRef !== '') {
    lines.push(`  schema: ${s.schemaRef}`)
  } else if (s.schema != null) {
    if (s.schemaBlock != null) {
      lines.push(`  schema: ${fenced(s.schemaBlock.lang ?? 'json', s.schemaBlock.code, '  ')}`)
    } else {
      lines.push(`  schema: ${serializeObjectLiteral(s.schema, '  ')}`)
    }
  }

  return `schema ${s.name} {\n${lines.join('\n')}\n}\n`
}

function serializeWorkflow(w: WorkflowDecl): string {
  const lines: string[] = [`  label: ${escapeString(w.label)}`]

  if (w.description != null) {
    lines.push(`  description: ${escapeString(w.description)}`)
  }

  if (w.concurrency != null) {
    lines.push(`  concurrency: ${w.concurrency}`)
  }

  if (w.executionTokenTtl != null) {
    lines.push(`  execution_token_ttl: ${escapeString(w.executionTokenTtl)}`)
  }

  if (w.achieves != null) {
    lines.push(`  achieves: ${w.achieves}`)
  }

  for (const n of w.nodes) {
    lines.push(withDoc(n, n.isRoot ? serializeRoot(n) : serializeNode(n), '  '))
  }

  if (w.edges.length > 0) {
    lines.push('  flow {')

    for (const e of w.edges) {
      lines.push(serializeEdge(e).trim())
    }

    lines.push('  }')
  }

  return `workflow ${w.name} {\n${lines.join('\n')}\n}\n`
}

function serializeStream(s: StreamDecl): string {
  const lines: string[] = []

  if (s.enabled != null) {
    lines.push(`  enabled: ${s.enabled}`)
  }

  lines.push(`  label: ${escapeString(s.label)}`)

  if (s.description != null) {
    lines.push(`  description: ${escapeString(s.description)}`)
  }

  if (s.retention) {
    lines.push(`  retention: ${escapeString(s.retention.literal)}`)
  }

  const g = s.workflowName
  const workflowRhs = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(g) ? g : escapeString(g)
  lines.push(`  workflow: ${workflowRhs}`)

  const ver = s.version
  const rhs = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(ver) ? ver : escapeString(ver)
  lines.push(`  version: ${rhs}`)

  lines.push('  versions: {')

  for (const vv of s.versions) {
    const keyRhs = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(vv.key) ? vv.key : escapeString(vv.key)

    lines.push(`    ${keyRhs} {`)

    if (vv.schemaRef != null && vv.schemaRef !== '') {
      lines.push(`      schema: ${vv.schemaRef}`)
    } else if (vv.schemaBlock != null) {
      lines.push(
        `      schema: ${fenced(vv.schemaBlock.lang ?? 'json', vv.schemaBlock.code, '      ')}`,
      )
    } else if (vv.schema != null) {
      lines.push(`      schema: ${serializeObjectLiteral(vv.schema, '      ')}`)
    }

    if (vv.condition != null) {
      lines.push(`      condition: ${serializeConfigValue(vv.condition, '      ')}`)
    }

    if (vv.prepare != null) {
      lines.push(`      prepare: ${serializeConfigValue(vv.prepare, '      ')}`)
    }

    lines.push('    }')
  }

  lines.push('  }')

  return `stream ${s.name} {\n${lines.join('\n')}\n}\n`
}

function serializeView(v: ViewDecl): string {
  const lines: string[] = []

  if (v.enabled != null) {
    lines.push(`  enabled: ${v.enabled}`)
  }

  lines.push(`  label: ${escapeString(v.label)}`)

  if (v.description != null) {
    lines.push(`  description: ${escapeString(v.description)}`)
  }

  const streamRhs = v.streams
    .map((s) => (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s.name) ? s.name : escapeString(s.name)))
    .join(', ')

  lines.push(`  streams: [${streamRhs}]`)

  if (v.schemaRef != null && v.schemaRef !== '') {
    lines.push(`  schema: ${v.schemaRef}`)
  } else if (v.schemaBlock != null) {
    lines.push(`  schema: ${fenced(v.schemaBlock.lang ?? 'json', v.schemaBlock.code, '  ')}`)
  } else if (v.schema != null) {
    lines.push(`  schema: ${serializeObjectLiteral(v.schema, '  ')}`)
  }

  if (v.columns != null) {
    lines.push(`  columns: ${serializeConfigValue(v.columns, '  ')}`)
  }

  if (v.computed.length > 0) {
    lines.push('  computed {')

    for (const col of v.computed) {
      const keyRhs = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(col.name) ? col.name : escapeString(col.name)

      lines.push(`    ${keyRhs} {`)

      const g = col.workflowName

      if (g) {
        const graphRhs = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(g) ? g : escapeString(g)
        lines.push(`      graph: ${graphRhs}`)
      }

      if (col.input != null) {
        lines.push(`      input: ${serializeConfigValue(col.input, '      ')}`)
      }

      if (col.output != null) {
        lines.push(`      output: ${serializeConfigValue(col.output, '      ')}`)
      }

      lines.push('    }')
    }

    lines.push('  }')
  }

  return `view ${v.name} {\n${lines.join('\n')}\n}\n`
}

function serializeTrigger(t: TriggerDecl): string {
  const swarmCh = t.swarmChannel
    ? /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(t.swarmChannel)
      ? t.swarmChannel
      : escapeString(t.swarmChannel)
    : ''

  const target =
    t.targetKind === 'goal' && t.goalName
      ? `goal ${t.goalName}`
      : t.targetKind === 'swarm' && t.swarmName
        ? `swarm ${t.swarmName}.${swarmCh}`
        : t.targetKind === 'workflow'
          ? `workflow ${t.workflowName}`
          : t.workflowName

  const lines =
    t.resourceType === 'data'
      ? [
          `  data: ${t.resourceName}.${t.dataModel ?? ''}.${t.dataOp ?? ''}`,
          ...(t.when ? [`  when: ${serializeCondition(t.when)}`] : []),
          `  target: ${target}`,
        ]
      : [`  ${t.resourceType}:${t.resourceName} -> ${target}`]

  if (t.swarmAction != null) {
    lines.push(`  as: ${t.swarmAction}`)
  }

  if (t.enabled != null) {
    lines.push(`  enabled: ${t.enabled}`)
  }

  if (t.filter) {
    lines.push(`  filter: ${serializeConfigValue(t.filter, '  ')}`)
  }

  return `trigger ${t.name} {\n${lines.join('\n')}\n}\n`
}

function serializeClaimCondition(c: ClaimCondition): string {
  if (c.op === 'in') {
    const vals = c.values.map((v) => escapeString(v)).join(', ')
    return `    ${c.claim}: [ ${vals} ]`
  }

  return `    ${c.claim}: ${escapeString(c.values[0] ?? '')}`
}

function serializeRole(role: RoleDecl): string {
  const lines: string[] = []

  if (role.description) {
    lines.push(`  description: ${escapeString(role.description)}`)
  }

  if (role.match.length > 0) {
    const conds = role.match.map(serializeClaimCondition).join('\n')
    lines.push(`  match {\n${conds}\n  }`)
  } else if (role.matchRange) {
    lines.push('  match { }')
  }

  return `role ${role.name} {\n${lines.join('\n')}\n}\n`
}

function serializeGrantModels(models: DatabaseGrantModelsDecl): string {
  return models.all ? '*' : `[${models.names.join(', ')}]`
}

function serializeGrant(g: PolicyGrant): string {
  const target =
    g.workflow !== undefined
      ? `workflow ${g.workflow}`
      : g.goal !== undefined
        ? `goal ${g.goal}`
        : g.swarm !== undefined
          ? `swarm ${g.swarm}`
          : g.database !== undefined
            ? `database ${g.database}`
            : g.action !== undefined
              ? `action ${g.action}`
              : g.query !== undefined
                ? `query ${g.query}`
                : g.stream !== undefined
                  ? `stream ${g.stream}`
                  : `agent ${g.agent}`

  const head = `  ${g.effect} ${g.role} -> ${target}`
  const body: string[] = []

  if (g.read !== undefined) {
    body.push(`    read: ${serializeGrantModels(g.read)}`)
  }

  if (g.write !== undefined) {
    body.push(`    write: ${serializeGrantModels(g.write)}`)
  }

  for (const where of g.where ?? []) {
    body.push(`    where ${where.model}: ${serializeCondition(where.condition)}`)
  }

  if (g.models !== undefined) {
    body.push(`    models: [${g.models.join(', ')}]`)
  }

  if (g.swarm !== undefined && g.access !== undefined) {
    body.push(`    access: ${g.access}`)
  }

  if (g.workflows && g.workflows.length > 0) {
    body.push(`    workflows: [ ${g.workflows.join(', ')} ]`)
  }

  if (g.tools && g.tools.length > 0) {
    body.push(`    tools: [ ${g.tools.join(', ')} ]`)
  }

  return body.length > 0 ? `${head} {\n${body.join('\n')}\n  }` : head
}

function serializeFileRetention(retention: FileRetention): string {
  if (retention.mode === 'forever') {
    return 'forever'
  }

  return `${retention.days}d`
}

function serializePolicy(p: PolicyDecl): string {
  const lines: string[] = []

  if (p.files) {
    lines.push(`  files {\n    retention: ${serializeFileRetention(p.files.retention)}\n  }`)
  }

  lines.push(...p.grants.map(serializeGrant))
  return `policy {\n${lines.join('\n')}\n}\n`
}

function serializeMock(m: MockDecl): string {
  const lines: string[] = [`mock ${m.name} {`]

  if (m.mode) {
    lines.push(`  mode: ${m.mode}`)
  }

  if (m.only?.length) {
    lines.push(`  only: [${m.only.join(', ')}]`)
  }

  if (m.except?.length) {
    lines.push(`  except: [${m.except.join(', ')}]`)
  }

  if (m.action) {
    lines.push(`  action: ${m.action}`)
  }

  if (m.workflow) {
    lines.push(`  workflow: ${m.workflow}`)
  }

  if (m.node) {
    lines.push(`  node: ${m.node}`)
  }

  if (m.output) {
    lines.push(`  output: ${fenced('json', m.output.code, '  ')}`)
  } else if (m.outputLiteral) {
    lines.push(`  output: ${JSON.stringify(m.outputLiteral)}`)
  }

  if (m.handler?.kind === 'ts_block') {
    lines.push(`  handler: ${fenced('ts', m.handler.code, '  ')}`)
  } else if (m.handler?.kind === 'ts_file_ref') {
    lines.push(`  handler: @ts ${escapeString(m.handler.path)}`)
  }

  if (m.generate === true) {
    lines.push('  generate: true')
  } else if (m.generate && typeof m.generate === 'object') {
    const parts: string[] = []

    if (m.generate.provider) {
      parts.push(`provider: ${m.generate.provider}`)
    }

    if (m.generate.model) {
      parts.push(`model: ${JSON.stringify(m.generate.model)}`)
    }

    if (m.generate.instructions) {
      parts.push(`instructions: ${JSON.stringify(m.generate.instructions)}`)
    }

    lines.push(`  generate: { ${parts.join(', ')} }`)
  }

  if (m.review) {
    lines.push('  review: {')
    lines.push(`    auto: ${m.review.auto}`)

    if (m.review.formData) {
      lines.push(`    form_data: ${fenced('json', m.review.formData.code, '    ')}`)
    }

    lines.push('  }')
  }

  if (m.ai) {
    const parts: string[] = []

    if (m.ai.provider) {
      parts.push(`provider: ${m.ai.provider}`)
    }

    if (m.ai.model) {
      parts.push(`model: ${JSON.stringify(m.ai.model)}`)
    }

    if (m.ai.instructions) {
      parts.push(`instructions: ${JSON.stringify(m.ai.instructions)}`)
    }

    lines.push(`  ai: { ${parts.join(', ')} }`)
  }

  lines.push('}')
  return `${lines.join('\n')}\n`
}

function serializeExpect(expect: ExpectDecl, indent: string): string {
  const lines = [`${indent}expect {`]

  for (const a of expect.assertions) {
    lines.push(...serializeAssertion(a, `${indent}  `))
  }

  lines.push(`${indent}}`)
  return lines.join('\n')
}

function serializeAssertion(a: ExpectAssertion, indent: string): string[] {
  switch (a.kind) {
    case 'status':
      return [`${indent}status: ${a.status}`]
    case 'output':
      return a.value
        ? [`${indent}output: ${fenced('json', a.value.code, indent)}`]
        : [`${indent}output: ${JSON.stringify(a.literal ?? {})}`]
    case 'nodeOutput':
      return a.value
        ? [`${indent}node ${a.node}.output: ${fenced('json', a.value.code, indent)}`]
        : [`${indent}node ${a.node}.output: ${JSON.stringify(a.literal ?? {})}`]
    case 'nodeStatus':
      return [`${indent}node ${a.node}.status: ${a.status}`]
    case 'includes':
      return [`${indent}includes: ${JSON.stringify(a.value)}`]
    case 'matches':
      return [`${indent}matches: ${JSON.stringify(a.value)}`]
    case 'equals':
      return a.value
        ? [`${indent}equals: ${fenced('json', a.value.code, indent)}`]
        : [`${indent}equals: ${JSON.stringify(a.literal)}`]
    case 'similar':
      return [`${indent}similar: { to: ${JSON.stringify(a.to)}, min: ${a.min} }`]
    case 'events':
      return [`${indent}events: [${a.events.join(', ')}]`]
    case 'called':
      return [`${indent}called: [${a.names.join(', ')}]`]
    case 'notCalled':
      return [`${indent}not_called: [${a.names.join(', ')}]`]
    case 'order':
      return [`${indent}order: [${a.names.join(', ')}]`]
    case 'path':
      return [`${indent}path: [${a.names.join(', ')}]`]

    case 'budget': {
      const parts: string[] = []

      if (a.duration) {
        parts.push(`duration: ${JSON.stringify(a.duration)}`)
      }

      if (a.tokens != null) {
        parts.push(`tokens: ${a.tokens}`)
      }

      if (a.cost != null) {
        parts.push(`cost: ${a.cost}`)
      }

      return [`${indent}budget: { ${parts.join(', ')} }`]
    }

    default: {
      const exhaustive: never = a
      return exhaustive
    }
  }
}

function serializeJudge(judge: JudgeDecl, indent: string): string {
  if (judge.ts?.kind === 'ts_block') {
    return `${indent}judge: ${fenced('ts', judge.ts.code, indent)}`
  }

  if (judge.ts?.kind === 'ts_file_ref') {
    return `${indent}judge: @ts ${escapeString(judge.ts.path)}`
  }

  const parts: string[] = []

  if (judge.rubric) {
    parts.push(`rubric: ${judge.rubric}`)
  }

  if (judge.criteria) {
    parts.push(`criteria: ${JSON.stringify(judge.criteria)}`)
  }

  if (judge.minScore != null) {
    parts.push(`min_score: ${judge.minScore}`)
  }

  if (judge.severity) {
    parts.push(`severity: ${judge.severity}`)
  }

  if (judge.label) {
    parts.push(`label: ${JSON.stringify(judge.label)}`)
  }

  if (judge.model) {
    parts.push(`model: ${JSON.stringify(judge.model)}`)
  }

  return `${indent}judge: { ${parts.join(', ')} }`
}

function serializeCaseBody(entry: PlaybookCaseDecl, indent: string): string[] {
  const lines: string[] = []

  if (entry.goal) {
    lines.push(`${indent}goal: ${entry.goal}`)
  } else if (entry.workflow) {
    lines.push(`${indent}workflow: ${entry.workflow}`)
  }

  if (entry.by) {
    lines.push(`${indent}by: ${entry.by}`)
  }

  if (entry.input) {
    lines.push(`${indent}input: ${fenced('json', entry.input.code, indent)}`)
  } else if (entry.inputLiteral) {
    lines.push(`${indent}input: ${JSON.stringify(entry.inputLiteral)}`)
  }

  if (entry.dataset) {
    lines.push(`${indent}dataset: ${fenced('json', entry.dataset.code, indent)}`)
  }

  if (entry.timeout) {
    lines.push(`${indent}timeout: ${JSON.stringify(entry.timeout)}`)
  }

  if (entry.tags?.length) {
    lines.push(`${indent}tags: [${entry.tags.join(', ')}]`)
  }

  if (entry.skip) {
    lines.push(`${indent}skip: ${JSON.stringify(entry.skip)}`)
  }

  if (entry.retries != null) {
    lines.push(`${indent}retries: ${entry.retries}`)
  }

  if (entry.judge) {
    lines.push(serializeJudge(entry.judge, indent))
  }

  if (entry.expect) {
    lines.push(serializeExpect(entry.expect, indent))
  }

  return lines
}

function serializePlaybook(p: PlaybookDecl): string {
  const lines: string[] = [`playbook ${p.name} {`]

  if (p.label) {
    lines.push(`  label: ${JSON.stringify(p.label)}`)
  }

  if (p.description) {
    lines.push(`  description: ${JSON.stringify(p.description)}`)
  }

  if (p.mocks) {
    lines.push(`  mocks: ${p.mocks}`)
  }

  if (p.tags?.length) {
    lines.push(`  tags: [${p.tags.join(', ')}]`)
  }

  for (const c of p.cases) {
    lines.push(`  case ${c.name} {`)
    lines.push(...serializeCaseBody(c, '    '))
    lines.push('  }')
  }

  lines.push('}')
  return `${lines.join('\n')}\n`
}

function serializeTsConfigValue(cv: ConfigValue | undefined, indent: string): string | null {
  if (cv?.kind === 'ts_block') {
    return fenced('ts', cv.code, indent)
  }

  if (cv?.kind === 'ts_file_ref') {
    return `@ts ${escapeString(cv.path)}`
  }

  return null
}

function formatSwarmChannelToken(channel: string): string {
  return /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(channel) ? channel : escapeString(channel)
}

function serializeSwarmChannel(c: SwarmChannelDecl): string {
  const channelIdent = formatSwarmChannelToken(c.name)
  const lines: string[] = [`  channel ${channelIdent} {`]

  lines.push(`    mode: ${c.mode}`)

  if (c.description !== undefined) {
    lines.push(`    description: ${escapeString(c.description)}`)
  }

  if (c.maxPeerHops !== undefined) {
    lines.push(`    max_peer_hops: ${c.maxPeerHops}`)
  }

  if (c.maxWake !== undefined) {
    lines.push(`    max_wake: ${c.maxWake}`)
  }

  if (c.writers !== undefined) {
    if (Array.isArray(c.writers)) {
      const formatted = c.writers.map((w) =>
        /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(w) ? w : escapeString(w),
      )

      lines.push(`    writers: [${formatted.join(', ')}]`)
    } else {
      lines.push(`    writers: ${c.writers}`)
    }
  }

  if (c.wakeOnHumanWrite !== undefined) {
    lines.push(`    wake_on_human_write: ${c.wakeOnHumanWrite}`)
  }

  lines.push('  }')
  return lines.join('\n')
}

function serializeSwarmMember(m: SwarmMemberDecl): string {
  const memberIdent = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(m.name) ? m.name : escapeString(m.name)
  const lines: string[] = [`  member ${memberIdent} {`]

  lines.push(`    agent: ${m.agent}`)

  if (m.profile !== undefined) {
    lines.push(`    profile: ${m.profile}`)
  }

  lines.push(`    description: ${escapeString(m.description)}`)

  if (m.channels && m.channels.length > 0) {
    lines.push(`    channels: [${m.channels.map(formatSwarmChannelToken).join(', ')}]`)
  }

  if (m.rest !== undefined) {
    lines.push(`    rest: ${escapeString(m.rest)}`)
  }

  if (m.retries !== undefined) {
    lines.push(`    retries: ${m.retries}`)
  }

  if (m.tasks !== undefined) {
    lines.push(`    tasks: ${m.tasks}`)
  }

  lines.push('  }')
  return lines.join('\n')
}

function serializeSwarm(s: SwarmDecl): string {
  const lines: string[] = [`swarm ${s.name} {`]

  if (s.label !== s.name) {
    lines.push(`  label: ${escapeString(s.label)}`)
  }

  if (s.description !== undefined) {
    lines.push(`  description: ${escapeString(s.description)}`)
  }

  if (s.objective !== undefined) {
    lines.push(`  objective: ${escapeString(s.objective)}`)
  }

  if (s.goals && s.goals.length > 0) {
    lines.push(`  goals: [${s.goals.join(', ')}]`)
  }

  if (s.instructions) {
    lines.push(`  instructions: ${serializeConfigValue(s.instructions, '  ')}`)
  }

  if (s.channels && s.channels.length > 0) {
    lines.push(`  channels: [${s.channels.map(formatSwarmChannelToken).join(', ')}]`)
  }

  if (s.tasks !== undefined) {
    lines.push(`  tasks: ${s.tasks}`)
  }

  if (s.poll !== undefined) {
    lines.push(`  poll: ${s.poll === 'manual' ? 'manual' : escapeString(s.poll)}`)
  }

  if (s.enabled !== undefined) {
    lines.push(`  enabled: ${s.enabled}`)
  }

  if (s.budget) {
    const budgetLines: string[] = ['  budget {']

    if (s.budget.activations !== undefined) {
      budgetLines.push(`    activations: ${s.budget.activations}`)
    }

    if (s.budget.cadence !== undefined) {
      budgetLines.push(`    cadence: ${s.budget.cadence}`)
    }

    budgetLines.push('  }')
    lines.push(budgetLines.join('\n'))
  }

  for (const c of s.channelDecls ?? []) {
    lines.push(serializeSwarmChannel(c))
  }

  for (const m of s.members) {
    lines.push(serializeSwarmMember(m))
  }

  lines.push('}')
  return `${lines.join('\n')}\n`
}

function serializeGoal(g: GoalDecl): string {
  const lines: string[] = [`goal ${g.name} {`]

  if (g.label && g.label !== g.name) {
    lines.push(`  label: ${escapeString(g.label)}`)
  }

  if (g.description != null) {
    lines.push(`  description: ${escapeString(g.description)}`)
  }

  if (g.objective != null) {
    lines.push(`  objective: ${escapeString(g.objective)}`)
  }

  if (g.inputSchemaRef) {
    lines.push(`  input: ${g.inputSchemaRef}`)
  } else if (g.inputSchemaBlock) {
    lines.push(
      `  input: ${fenced(g.inputSchemaBlock.lang ?? 'json', g.inputSchemaBlock.code, '  ')}`,
    )
  } else if (g.inputSchema) {
    lines.push(`  input: ${fenced('json', JSON.stringify(g.inputSchema, null, 2), '  ')}`)
  }

  if (g.outputSchemaRef) {
    lines.push(`  output: ${g.outputSchemaRef}`)
  } else if (g.outputSchemaBlock) {
    lines.push(
      `  output: ${fenced(g.outputSchemaBlock.lang ?? 'json', g.outputSchemaBlock.code, '  ')}`,
    )
  } else if (g.outputSchema) {
    lines.push(`  output: ${fenced('json', JSON.stringify(g.outputSchema, null, 2), '  ')}`)
  }

  if (g.by) {
    lines.push(`  by: ${g.by}`)
  }

  if (g.invariants.length > 0) {
    lines.push('  invariant {')

    for (const inv of g.invariants) {
      lines.push(`    ${inv.name} {`)

      if (inv.before?.length) {
        lines.push(`      before: [${inv.before.join(', ')}]`)
      }

      if (inv.query) {
        lines.push(`      query: ${inv.query}`)
      }

      if (inv.onViolation) {
        lines.push(`      on_violation: ${inv.onViolation}`)
      }

      const checkText = serializeTsConfigValue(inv.check, '      ')

      if (checkText) {
        lines.push(`      check: ${checkText}`)
      }

      lines.push('    }')
    }

    lines.push('  }')
  }

  if (g.ensure.length > 0) {
    lines.push('  ensure {')

    for (const check of g.ensure) {
      lines.push(`    ${check.name} {`)

      if (check.query) {
        lines.push(`      query: ${check.query}`)
      }

      const checkText = serializeTsConfigValue(check.check, '      ')

      if (checkText) {
        lines.push(`      check: ${checkText}`)
      }

      lines.push('    }')
    }

    lines.push('  }')
  }

  if (g.optimize.length > 0) {
    lines.push('  optimize {')

    for (const opt of g.optimize) {
      if (opt.kind === 'builtin') {
        lines.push(`    ${opt.direction}: ${opt.metric}`)
      } else {
        const scoreText = serializeTsConfigValue(opt.score, '    ')

        lines.push(
          scoreText
            ? `    ${opt.direction}: ${opt.name} ${scoreText}`
            : `    ${opt.direction}: ${opt.name}`,
        )
      }
    }

    lines.push('  }')
  }

  if (g.budget) {
    lines.push('  budget {')

    if (g.budget.cost !== undefined) {
      lines.push(`    cost: ${g.budget.cost}`)
    }

    if (g.budget.tokens !== undefined) {
      lines.push(`    tokens: ${g.budget.tokens}`)
    }

    if (g.budget.duration !== undefined) {
      lines.push(`    duration: ${escapeString(g.budget.duration)}`)
    }

    if (g.budget.attempts !== undefined) {
      lines.push(`    attempts: ${g.budget.attempts}`)
    }

    lines.push('  }')
  }

  lines.push('}')
  return `${lines.join('\n')}\n`
}

/**
 * The `/** … *\/` comment written above a block. The AST keeps its text
 * without the delimiters.
 */
function docCommentFor(decl: object, indent: string): string {
  const doc = 'docComment' in decl && typeof decl.docComment === 'string' ? decl.docComment : ''

  if (doc === '') {
    return ''
  }

  const close = doc.includes('\n') ? `\n${indent} */` : ' */'
  return `${indent}/*${doc}${close}\n`
}

function withDoc(decl: object, text: string, indent = ''): string {
  return docCommentFor(decl, indent) + text
}

export function serialize(ast: SwirlsFile): string {
  const parts: string[] = []

  if (ast.version != null) {
    parts.push(`version: ${ast.version}\n`)
  }

  for (const sch of ast.schemas ?? []) {
    parts.push(withDoc(sch, serializeSchemaDecl(sch)))
  }

  for (const f of ast.forms) {
    parts.push(withDoc(f, serializeForm(f)))
  }

  for (const w of ast.webhooks) {
    parts.push(withDoc(w, serializeWebhook(w)))
  }

  for (const s of ast.schedules) {
    parts.push(withDoc(s, serializeSchedule(s)))
  }

  for (const sec of ast.secrets ?? []) {
    parts.push(withDoc(sec, serializeSecrets(sec)))
  }

  for (const a of ast.auths ?? []) {
    parts.push(withDoc(a, serializeAuth(a)))
  }

  for (const c of ast.connections ?? []) {
    parts.push(withDoc(c, serializeConnection(c)))
  }

  for (const c of ast.connector ?? []) {
    parts.push(withDoc(c, serializeConnector(c)))
  }

  for (const a of ast.actions ?? []) {
    parts.push(withDoc(a, serializeAction(a)))
  }

  for (const r of ast.postgres ?? []) {
    parts.push(withDoc(r, serializePostgres(r)))
  }

  for (const d of ast.databases ?? []) {
    parts.push(withDoc(d, serializeDatabase(d)))
  }

  for (const m of ast.migrations ?? []) {
    parts.push(withDoc(m, serializeMigration(m)))
  }

  for (const r of ast.disk ?? []) {
    parts.push(withDoc(r, serializeDisk(r)))
  }

  for (const computer of ast.computer ?? []) {
    parts.push(withDoc(computer, serializeComputer(computer)))
  }

  for (const operation of ast.operations ?? []) {
    parts.push(withDoc(operation, serializeOperation(operation)))
  }

  for (const s of ast.skill ?? []) {
    parts.push(withDoc(s, serializeSkill(s)))
  }

  for (const r of ast.agent ?? []) {
    parts.push(withDoc(r, serializeAgent(r)))
  }

  for (const m of ast.mcp ?? []) {
    parts.push(withDoc(m, serializeMcp(m)))
  }

  for (const identity of ast.identities ?? []) {
    parts.push(withDoc(identity, serializeIdentity(identity)))
  }

  for (const network of ast.networks ?? []) {
    parts.push(withDoc(network, serializeNetwork(network)))
  }

  for (const ch of ast.channels ?? []) {
    parts.push(withDoc(ch, serializeChannel(ch)))
  }

  for (const q of ast.queries ?? []) {
    parts.push(withDoc(q, serializeQuery(q)))
  }

  for (const g of ast.workflows) {
    parts.push(withDoc(g, serializeWorkflow(g)))
  }

  for (const goal of ast.goals ?? []) {
    parts.push(withDoc(goal, serializeGoal(goal)))
  }

  for (const swarm of ast.swarms ?? []) {
    parts.push(withDoc(swarm, serializeSwarm(swarm)))
  }

  for (const st of ast.streams ?? []) {
    parts.push(withDoc(st, serializeStream(st)))
  }

  for (const v of ast.views ?? []) {
    parts.push(withDoc(v, serializeView(v)))
  }

  for (const t of ast.triggers) {
    parts.push(withDoc(t, serializeTrigger(t)))
  }

  for (const role of ast.roles ?? []) {
    parts.push(withDoc(role, serializeRole(role)))
  }

  for (const p of ast.policies ?? []) {
    parts.push(withDoc(p, serializePolicy(p)))
  }

  for (const a of ast.apps ?? []) {
    parts.push(withDoc(a, serializeApp(a)))
  }

  for (const m of ast.mocks ?? []) {
    parts.push(withDoc(m, serializeMock(m)))
  }

  for (const p of ast.playbooks ?? []) {
    parts.push(withDoc(p, serializePlaybook(p)))
  }

  for (const d of ast.decisions ?? []) {
    parts.push(
      docCommentFor(d, '') +
        `decision ${d.name} {\n${Object.entries(d.fields)
          .map(
            ([k, v]) =>
              `  ${k}: ${k === 'secrets' ? (Array.isArray(v) ? `[${v.join(', ')}]` : String(v)) : k === 'inputSchema' && typeof v === 'string' ? String(v) : JSON.stringify(v)}`,
          )
          .join('\n')}\n}\n`,
    )
  }

  // Node config and nested objects are written from the AST, by their AST names.
  return toSnakeCaseFields(parts.join('\n').replaceAll(VERBATIM, ''))
}
