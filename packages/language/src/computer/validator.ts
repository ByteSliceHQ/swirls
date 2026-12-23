/**
 * Validation for `computer` blocks and `type: shell` nodes.
 */

import { resourceNameSchema, SHELL_NODE_TIMEOUT_SECONDS_MAX } from '@swirls/definition/schemas'

import type {
  AgentDecl,
  ConfigValue,
  Diagnostic,
  DiskDecl,
  NodeDecl,
  SourceRange,
  SwirlsFile,
  WorkflowDecl,
} from '../ast'
import { DURATION_SYNTAX_HINT } from '../duration'
import type { HarnessCatalog, LanguageHost } from '../host'
import type { WorkspaceResourceIndex } from '../workspace/workspace-resources'
import type {
  ComputerDecl,
  ComputerDurationDecl,
  ComputerEgressHost,
  ComputerRepoDecl,
} from './ast'

/** Flox catalog attribute names. */
const SOFTWARE_PACKAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/

/** Exact versions and node-semver ranges (`^1.2`, `>=2,<3`, `1.2.*`, `a || b`). */
const SOFTWARE_PIN = /^[A-Za-z0-9^~<>*][A-Za-z0-9._+*<>=,~^| -]*$/

function diag(
  message: string,
  range: SourceRange,
  severity: 'error' | 'warning' = 'error',
): Diagnostic {
  return { message, range, severity }
}

function validateResourceName(name: string, range: SourceRange, kind: string): Diagnostic[] {
  const result = resourceNameSchema.safeParse(name)

  if (result.success) {
    return []
  }

  const msg = result.error.issues[0]?.message ?? 'Invalid name'
  return [diag(`${kind} name: ${msg}`, range)]
}

function commandPresent(cv: ConfigValue | undefined): boolean {
  if (!cv) {
    return false
  }

  if (cv.kind === 'string') {
    return Boolean(cv.value.trim())
  }

  if (cv.kind === 'ts_block') {
    return Boolean(cv.code?.trim())
  }

  if (cv.kind === 'ts_file_ref') {
    return Boolean(cv.path?.trim())
  }

  return false
}

export function validateComputerBlocks(
  ast: SwirlsFile,
  options?: {
    workspace?: WorkspaceResourceIndex
    includeUnboundComputerWarnings?: boolean
    host?: LanguageHost
  },
): Diagnostic[] {
  const out: Diagnostic[] = []
  const blocks = ast.computer ?? []
  const names = new Set<string>()
  const diskByName = diskBlockMap(ast, options?.workspace)
  const secretVars = secretVarMap(ast, options?.workspace)

  for (const computer of blocks) {
    out.push(...validateResourceName(computer.name, computer.range, 'Computer block'))

    if (names.has(computer.name)) {
      out.push(diag(`Duplicate computer block name "${computer.name}"`, computer.range))
    }

    names.add(computer.name)

    for (const pin of computer.software ?? []) {
      if (!SOFTWARE_PACKAGE_NAME.test(pin.packageName)) {
        out.push(
          diag(
            `software package name "${pin.packageName}" may only contain letters, digits, ".", "_", "+", and "-"`,
            pin.range,
          ),
        )
      }

      if (!pin.pin.trim()) {
        out.push(
          diag(
            `software pin for "${pin.packageName}" must be a non-empty quoted string`,
            pin.range,
          ),
        )
      } else if (!SOFTWARE_PIN.test(pin.pin)) {
        out.push(
          diag(
            `software pin for "${pin.packageName}" must be a version or semver range (no quotes, brackets, "#", or newlines)`,
            pin.range,
          ),
        )
      }
    }

    const seenDisks = new Set<string>()

    for (let i = 0; i < (computer.disks ?? []).length; i++) {
      const diskName = computer.disks?.[i] ?? ''
      const range = computer.disksRanges?.[i] ?? computer.range

      if (seenDisks.has(diskName)) {
        out.push(
          diag(`Computer "${computer.name}" lists duplicate disk "${diskName}" in disks:`, range),
        )
      }

      seenDisks.add(diskName)

      if (!diskByName.has(diskName)) {
        out.push(
          diag(`Computer "${computer.name}" references undefined disk block "${diskName}"`, range),
        )
      }
    }

    if (computer.resources) {
      out.push(...validateResources(computer))
    }

    out.push(...validateHarness(computer, options?.host?.harnesses))
    out.push(...validateRepos(computer))
    out.push(...validateEgress(computer, secretVars))
    out.push(...validateLifecycle(computer))
  }

  if (options?.includeUnboundComputerWarnings) {
    const bound = boundComputerNames(ast, options.workspace)

    for (const computer of blocks) {
      if (!bound.has(computer.name)) {
        out.push(
          diag(
            `Computer "${computer.name}" is not bound by any shell node or agent`,
            computer.range,
            'warning',
          ),
        )
      }
    }
  }

  return out
}

function validateResources(computer: ComputerDecl): Diagnostic[] {
  const resources = computer.resources

  if (!resources) {
    return []
  }

  const out: Diagnostic[] = []
  const label = `Computer "${computer.name}"`

  if (resources.cpus !== undefined && resources.cpus < 1) {
    out.push(
      diag(`${label}: resources.cpus must be at least 1`, resources.cpusRange ?? resources.range),
    )
  }

  if (resources.memoryMiB !== undefined && resources.memoryMiB < 128) {
    out.push(
      diag(
        `${label}: resources.memory_mib must be at least 128`,
        resources.memoryMiBRange ?? resources.range,
      ),
    )
  }

  if (resources.diskGiB !== undefined && resources.diskGiB < 1) {
    out.push(
      diag(
        `${label}: resources.disk_gib must be at least 1`,
        resources.diskGiBRange ?? resources.range,
      ),
    )
  }

  return out
}

/** Vendor minimums for coding harness guests start at 2 CPUs and 4 GB. */
const HARNESS_MIN_CPUS = 2
const HARNESS_MIN_MEMORY_MIB = 4096

/** nixpkgs patches this binary with autoPatchelfHook, which Anthropic's hosted terms forbid. */
const NIX_CLAUDE_CODE_PACKAGE = 'claude-code'

/**
 * Harness rules: Swirls owns the harness version, so its package may not also
 * be pinned; guests below the vendor minimum size get a warning; and a Nix
 * `claude-code` pin gets a warning pointing at the claude harness.
 */
function validateHarness(
  computer: ComputerDecl,
  catalog: HarnessCatalog | undefined,
): Diagnostic[] {
  const out: Diagnostic[] = []
  const label = `Computer "${computer.name}"`
  const harness = computer.harness

  // Which harnesses exist is the runtime's call. With no catalog any bare
  // name passes and the package rules below have nothing to go on.
  const providerEntry = catalog?.providers.find((entry) => entry.name === harness?.provider)

  if (harness && catalog) {
    if (!catalog.types.some((entry) => entry.name === harness.type)) {
      out.push(
        diag(
          `Unknown harness type "${harness.type}"; expected one of ${catalog.types.map((entry) => entry.name).join(', ')}`,
          harness.typeRange,
        ),
      )
    }

    if (!providerEntry) {
      out.push(
        diag(
          `Unknown harness provider "${harness.provider}"; expected one of ${catalog.providers.map((entry) => entry.name).join(', ')}`,
          harness.providerRange,
        ),
      )
    }
  }

  const harnessPackage = providerEntry?.package
  const offersClaude = catalog?.providers.some((entry) => entry.name === 'claude') ?? false

  for (const pin of computer.software ?? []) {
    if (harness && pin.packageName === harnessPackage) {
      out.push(
        diag(
          `${label} declares harness provider "${harness.provider}", which ships "${harnessPackage}"; remove "${harnessPackage}" from software: because Swirls owns the harness version`,
          pin.range,
        ),
      )

      continue
    }

    if (offersClaude && pin.packageName === NIX_CLAUDE_CODE_PACKAGE) {
      out.push(
        diag(
          `${label} pins "${NIX_CLAUDE_CODE_PACKAGE}" in software:, but nixpkgs rewrites that binary and Anthropic's hosted conditions do not allow a modified binary; use harness: { type: coding, provider: claude } instead`,
          pin.range,
          'warning',
        ),
      )
    }
  }

  const resources = computer.resources

  if (!harness || !resources) {
    return out
  }

  if (resources.cpus !== undefined && resources.cpus < HARNESS_MIN_CPUS) {
    out.push(
      diag(
        `${label} runs the ${harness.provider} harness with resources.cpus: ${resources.cpus}; coding harnesses need at least ${HARNESS_MIN_CPUS} CPUs`,
        resources.cpusRange ?? resources.range,
        'warning',
      ),
    )
  }

  if (resources.memoryMiB !== undefined && resources.memoryMiB < HARNESS_MIN_MEMORY_MIB) {
    out.push(
      diag(
        `${label} runs the ${harness.provider} harness with resources.memory_mib: ${resources.memoryMiB}; coding harnesses need at least ${HARNESS_MIN_MEMORY_MIB} MiB`,
        resources.memoryMiBRange ?? resources.range,
        'warning',
      ),
    )
  }

  return out
}

function diskBlockMap(ast: SwirlsFile, workspace?: WorkspaceResourceIndex): Map<string, DiskDecl> {
  const m = new Map<string, DiskDecl>()

  for (const disk of ast.disk ?? []) {
    m.set(disk.name, disk)
  }

  if (workspace?.diskBlocks) {
    for (const [name, decl] of workspace.diskBlocks) {
      m.set(name, decl)
    }
  }

  return m
}

function computerBlockMap(
  ast: SwirlsFile,
  workspace?: WorkspaceResourceIndex,
): Map<string, ComputerDecl> {
  const m = new Map<string, ComputerDecl>()

  for (const computer of ast.computer ?? []) {
    m.set(computer.name, computer)
  }

  if (workspace?.computerBlocks) {
    for (const [name, decl] of workspace.computerBlocks) {
      m.set(name, decl)
    }
  }

  return m
}

function workflowsForBindings(ast: SwirlsFile, workspace?: WorkspaceResourceIndex): WorkflowDecl[] {
  const byName = new Map<string, WorkflowDecl>()

  for (const workflow of workspace?.workflowBlocks?.values() ?? []) {
    byName.set(workflow.name, workflow)
  }

  for (const workflow of ast.workflows ?? []) {
    byName.set(workflow.name, workflow)
  }

  return [...byName.values()]
}

function agentsForBindings(ast: SwirlsFile, workspace?: WorkspaceResourceIndex): AgentDecl[] {
  const byName = new Map<string, AgentDecl>()

  for (const agent of workspace?.agentBlocks?.values() ?? []) {
    byName.set(agent.name, agent)
  }

  for (const agent of ast.agent ?? []) {
    byName.set(agent.name, agent)
  }

  return [...byName.values()]
}

function boundComputerNames(ast: SwirlsFile, workspace?: WorkspaceResourceIndex): Set<string> {
  const names = new Set<string>()

  for (const workflow of workflowsForBindings(ast, workspace)) {
    for (const node of workflow.nodes) {
      if (node.type !== 'shell') {
        continue
      }

      const cv = node.configFields.computer

      if (cv?.kind === 'string' && cv.value.trim()) {
        names.add(cv.value.trim())
      }
    }
  }

  for (const agent of agentsForBindings(ast, workspace)) {
    const name = agent.computer?.trim()

    if (name) {
      names.add(name)
    }
  }

  return names
}

/** The guest environment flattens every `secrets:` block into one name space. */
function validateShellSecretVarsUnique(node: NodeDecl): Diagnostic[] {
  const out: Diagnostic[] = []
  const firstBlock = new Map<string, string>()

  for (const [blockName, vars] of Object.entries(node.secretsMap ?? {})) {
    for (const name of vars) {
      const first = firstBlock.get(name)

      if (first === undefined) {
        firstBlock.set(name, blockName)
        continue
      }

      if (first === blockName) {
        continue
      }

      const range =
        node.secretsMapBlockRanges?.find((entry) => entry.blockName === blockName)?.range ??
        node.range

      out.push(
        diag(
          `secret var "${name}" is listed by both "${first}" and "${blockName}"; a shell guest gets one value per name`,
          range,
        ),
      )
    }
  }

  return out
}

export function validateShellNodes(
  ast: SwirlsFile,
  options?: { workspace?: WorkspaceResourceIndex },
): Diagnostic[] {
  const out: Diagnostic[] = []
  const computers = computerBlockMap(ast, options?.workspace)

  function checkNode(node: NodeDecl) {
    if (node.type !== 'shell') {
      return
    }

    if (node.outputFormat) {
      out.push(diag('Node type "shell" does not accept "format"', node.range))
    }

    const computerCv = node.configFields.computer

    if (computerCv) {
      if (computerCv.kind !== 'string' || !computerCv.value.trim()) {
        out.push(
          diag('Shell node "computer" must name a top-level computer block', computerCv.range),
        )
      } else if (!computers.has(computerCv.value.trim())) {
        out.push(
          diag(
            `Shell node references undefined computer block "${computerCv.value.trim()}"`,
            computerCv.range,
          ),
        )
      }
    }

    const commandCv = node.configFields.command

    if (commandCv && !commandPresent(commandCv)) {
      out.push(
        diag('Shell node requires a non-empty "command" field', commandCv.range ?? node.range),
      )
    }

    const timeoutCv = node.configFields.timeoutSeconds

    if (
      timeoutCv &&
      (timeoutCv.kind !== 'number' ||
        !Number.isInteger(timeoutCv.value) ||
        timeoutCv.value < 1 ||
        timeoutCv.value > SHELL_NODE_TIMEOUT_SECONDS_MAX)
    ) {
      out.push(
        diag(
          `Shell node "timeout_seconds" must be a whole number of seconds from 1 to ${SHELL_NODE_TIMEOUT_SECONDS_MAX}`,
          timeoutCv.range ?? node.range,
        ),
      )
    }

    out.push(...validateShellSecretVarsUnique(node))
  }

  /**
   * A node on a computer hands its secrets to the machine only as placeholders the gateway swaps
   * for one of the computer's egress hosts. A secret no host may receive never reaches the machine.
   */
  function checkSecretsReachMachine(node: NodeDecl) {
    const computerCv = node.configFields.computer

    if (!computerCv || computerCv.kind !== 'string') {
      return
    }

    const computer = computers.get(computerCv.value.trim())

    if (!computer) {
      return
    }

    const allowed = new Set(
      (computer.egress ?? []).flatMap((entry) =>
        (entry.secrets ?? []).map((secret) => `${secret.block}.${secret.variable}`),
      ),
    )

    for (const [blockName, vars] of Object.entries(node.secretsMap ?? {})) {
      const range =
        node.secretsMapBlockRanges?.find((entry) => entry.blockName === blockName)?.range ??
        node.range

      for (const variable of vars) {
        const ref = `${blockName}.${variable}`

        if (!allowed.has(ref)) {
          out.push(
            diag(
              `Secret "${ref}" is not allowed for any egress host of computer "${computer.name}", so the machine will not receive it`,
              range,
              'warning',
            ),
          )
        }
      }
    }
  }

  for (const workflow of ast.workflows ?? []) {
    for (const node of workflow.nodes) {
      checkNode(node)
      checkSecretsReachMachine(node)
    }
  }

  return out
}

/** A commit id written in full: 40 hex characters (SHA-1) or 64 (SHA-256). */
const COMMIT_SHA = /^([0-9a-f]{40}|[0-9a-f]{64})$/

/** A working-copy path: names of letters, digits, `.`, `_` and `-`, joined by `/`. */
const REPO_PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/

/** The `ref` values written without quotes. */
const REPO_REF_WORDS = ['deployed', 'head'] as const

const REPO_ACCESS = ['read', 'change'] as const

const REPO_DEPTH = ['shallow', 'full'] as const

/** What a quoted `ref` names: a full commit id, or else a branch. */
export function classifyRepoRef(text: string): 'commit' | 'branch' {
  return COMMIT_SHA.test(text) ? 'commit' : 'branch'
}

/** True when the text holds whitespace or a control character. */
function hasSpaceOrControl(text: string): boolean {
  return [...text].some((char) => {
    const code = char.codePointAt(0) ?? 0

    return /\s/.test(char) || code < 0x20 || code === 0x7f
  })
}

/** Why a branch name is not one git accepts, or null when it is. */
function branchNameProblem(name: string): string | null {
  if (!name.trim()) {
    return 'is empty'
  }

  if (hasSpaceOrControl(name) || /[~^:?*[\\]/.test(name)) {
    return 'holds a space or one of ~ ^ : ? * [ \\'
  }

  if (name.includes('..') || name.includes('@{') || name.includes('//')) {
    return 'holds "..", "@{" or "//"'
  }

  if (name.startsWith('/') || name.endsWith('/') || name.endsWith('.') || name.endsWith('.lock')) {
    return 'starts or ends with "/", or ends with "." or ".lock"'
  }

  if (name === '@' || name.split('/').some((part) => part.startsWith('.'))) {
    return 'is "@" or has a part that starts with "."'
  }

  if (name.startsWith('-')) {
    return 'starts with "-"'
  }

  return null
}

/** Why a working-copy path cannot be used, or null when it can. */
function repoPathProblem(path: string): string | null {
  if (path.startsWith('/')) {
    return 'must be relative to the working folder, not start with "/"'
  }

  if (!REPO_PATH.test(path)) {
    return 'may only hold letters, digits, ".", "_" and "-" in names joined by "/"'
  }

  if (path.split('/').some((part) => part === '.' || part === '..')) {
    return 'may not hold "." or ".." as a name'
  }

  return null
}

/** The path an entry's working copy takes, when the language can know it. */
function repoPath(entry: ComputerRepoDecl): string | null {
  if (entry.path) {
    return entry.path.value
  }

  return entry.repo.value.kind === 'named' ? `repos/${entry.repo.value.name}` : null
}

function repoLabel(entry: ComputerRepoDecl): string {
  return entry.repo.value.kind === 'self' ? 'self' : `"${entry.repo.value.name}"`
}

function isOneOf<T extends string>(value: string, allowed: readonly T[]): value is T {
  return allowed.some((entry) => entry === value)
}

function validateRepoEntry(computer: ComputerDecl, entry: ComputerRepoDecl): Diagnostic[] {
  const out: Diagnostic[] = []
  const label = `Computer "${computer.name}" repos: ${repoLabel(entry)}`

  if (entry.repo.value.kind === 'named') {
    const name = entry.repo.value.name

    if (!name.trim() || hasSpaceOrControl(name)) {
      out.push(
        diag(`${label}: a repository name may not be empty or hold spaces`, entry.repo.range),
      )
    }
  }

  if (entry.path) {
    const problem = repoPathProblem(entry.path.value)

    if (problem) {
      out.push(diag(`${label}: path "${entry.path.value}" ${problem}`, entry.path.range))
    }
  }

  if (entry.ref) {
    const { text, bare } = entry.ref.value

    if (bare) {
      if (!isOneOf(text, REPO_REF_WORDS)) {
        out.push(
          diag(
            `${label}: ref ${text} is not deployed or head; write a branch or commit in quotes ("${text}")`,
            entry.ref.range,
          ),
        )
      }
    } else if (isOneOf(text, REPO_REF_WORDS)) {
      out.push(
        diag(
          `${label}: ref "${text}" in quotes names a branch called ${text}; write ref: ${text} without quotes for ${text === 'head' ? 'the tip of the deploying branch' : 'the commit this deployment runs'}`,
          entry.ref.range,
          'warning',
        ),
      )
    } else if (classifyRepoRef(text) === 'branch') {
      const problem = branchNameProblem(text)

      if (problem) {
        out.push(
          diag(
            `${label}: ref "${text}" is not a branch name git accepts (it ${problem}) or a full 40- or 64-character commit id`,
            entry.ref.range,
          ),
        )
      }
    }
  }

  if (entry.access && !isOneOf(entry.access.value, REPO_ACCESS)) {
    out.push(
      diag(
        `${label}: access must be read or change, got ${entry.access.value}`,
        entry.access.range,
      ),
    )
  }

  if (entry.depth && !isOneOf(entry.depth.value, REPO_DEPTH)) {
    out.push(
      diag(`${label}: depth must be shallow or full, got ${entry.depth.value}`, entry.depth.range),
    )
  }

  if (entry.title) {
    if (!entry.title.value.trim()) {
      out.push(diag(`${label}: title may not be empty`, entry.title.range))
    } else if (entry.access?.value !== 'change') {
      out.push(
        diag(
          `${label}: title names the change a step proposes, so it only applies with access: change`,
          entry.title.range,
          'warning',
        ),
      )
    }
  }

  return out
}

function validateRepos(computer: ComputerDecl): Diagnostic[] {
  const entries = computer.repos ?? []
  const out: Diagnostic[] = []
  const seenRepos = new Set<string>()
  const paths: Array<{ path: string; entry: ComputerRepoDecl }> = []

  for (const entry of entries) {
    out.push(...validateRepoEntry(computer, entry))

    const key = entry.repo.value.kind === 'self' ? 'self' : `name:${entry.repo.value.name}`

    if (seenRepos.has(key)) {
      out.push(
        diag(
          `Computer "${computer.name}" lists repository ${repoLabel(entry)} twice in repos:`,
          entry.repo.range,
        ),
      )

      continue
    }

    seenRepos.add(key)

    const path = repoPath(entry)

    if (path === null || repoPathProblem(path) !== null) {
      continue
    }

    const range = entry.path?.range ?? entry.range

    const clash = paths.find(
      (other) =>
        other.path === path ||
        path.startsWith(`${other.path}/`) ||
        other.path.startsWith(`${path}/`),
    )

    if (clash) {
      out.push(
        diag(
          clash.path === path
            ? `Computer "${computer.name}" puts ${repoLabel(entry)} and ${repoLabel(clash.entry)} at the same path "${path}"; give one a different path:`
            : `Computer "${computer.name}" puts ${repoLabel(entry)} at "${path}", inside or around ${repoLabel(clash.entry)} at "${clash.path}"; working copies may not nest`,
          range,
        ),
      )

      continue
    }

    paths.push({ path, entry })
  }

  return out
}

/** One DNS label: letters, digits and hyphens, not starting or ending with a hyphen. */
const DNS_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/

/** Why an egress entry is not a host the machine can be allowed, or null when it is. */
export function egressHostProblem(host: string): string | null {
  if (host === '*' || host === '*.*') {
    return 'opens every host; list the hosts the machine needs instead'
  }

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(host)) {
    return 'is a URL; write the host name alone, without a scheme'
  }

  if (host.includes('/')) {
    return 'holds a path; write the host name alone'
  }

  if (/:\d+$/.test(host)) {
    return 'holds a port; write the host name alone'
  }

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    return 'is an IP address; egress takes host names'
  }

  if (host !== host.toLowerCase()) {
    return 'must be written in lower case'
  }

  const name = host.startsWith('*.') ? host.slice(2) : host
  const labels = name.split('.')

  if (name.includes('*')) {
    return 'may only use * as the whole first label, as in "*.example.com"'
  }

  if (labels.length < 2 || name.length > 253 || !labels.every((label) => DNS_LABEL.test(label))) {
    return 'is not a host name such as "api.example.com" or "*.example.com"'
  }

  return null
}

/** An HTTP header name: an RFC 9110 token. */
const HEADER_TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/

/** Headers the gateway or the HTTP framing owns; a secret may not be written into them. */
const RESERVED_HEADERS = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'upgrade',
  'te',
  'trailer',
  'keep-alive',
  'proxy-authorization',
  'proxy-connection',
])

/** Header prefixes kept for the gateway that forwards a machine's requests. */
const RESERVED_HEADER_PREFIXES = ['archil-', 'x-swirls-']

/** The formats a secret's header value may take. */
export const EGRESS_SECRET_FORMATS = ['bearer', 'plain'] as const

/** Why a header name cannot carry a secret, or null when it can. */
export function egressHeaderProblem(header: string): string | null {
  if (!HEADER_TOKEN.test(header)) {
    return 'is not a header name; use letters, digits and hyphens, such as "authorization"'
  }

  const lower = header.toLowerCase()

  if (RESERVED_HEADERS.has(lower)) {
    return 'is set by the connection itself and cannot carry a secret'
  }

  if (RESERVED_HEADER_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return 'is kept for the gateway that forwards the machine’s requests'
  }

  return null
}

/** The variables of each declared `secret` block, from this file and the workspace. */
function secretVarMap(ast: SwirlsFile, workspace?: WorkspaceResourceIndex): Map<string, string[]> {
  const m = new Map<string, string[]>()

  if (workspace?.secrets) {
    for (const [name, entry] of workspace.secrets) {
      m.set(name, entry.vars)
    }
  }

  for (const block of ast.secrets ?? []) {
    m.set(block.name, block.vars)
  }

  return m
}

/** The secrets one egress entry may receive: each must be declared, once, into a header that can carry it. */
function validateEgressSecrets(
  computer: ComputerDecl,
  entry: ComputerEgressHost,
  secretVars: Map<string, string[]>,
): Diagnostic[] {
  const out: Diagnostic[] = []
  const label = `Computer "${computer.name}" egress "${entry.host}"`

  if (entry.secrets === undefined) {
    return out
  }

  if (entry.secrets.length === 0) {
    out.push(
      diag(
        `${label} lists no secrets; write the host as a plain string, "${entry.host}"`,
        entry.range,
        'warning',
      ),
    )

    return out
  }

  const seen = new Set<string>()

  for (const secret of entry.secrets) {
    const ref = `${secret.block}.${secret.variable}`
    const vars = secretVars.get(secret.block)

    if (vars === undefined) {
      out.push(
        diag(
          `${label} names secret "${ref}", but no secret block "${secret.block}" is declared`,
          secret.secretRange,
        ),
      )
    } else if (!vars.includes(secret.variable)) {
      out.push(
        diag(
          `${label} names secret "${ref}", but secret block "${secret.block}" has no variable "${secret.variable}"`,
          secret.secretRange,
        ),
      )
    }

    if (seen.has(ref)) {
      out.push(diag(`${label} lists secret "${ref}" twice`, secret.secretRange))
    }

    seen.add(ref)

    if (secret.header !== undefined) {
      const problem = egressHeaderProblem(secret.header)

      if (problem) {
        out.push(
          diag(`${label} header "${secret.header}" ${problem}`, secret.headerRange ?? secret.range),
        )
      }
    }

    if (
      secret.format !== undefined &&
      !EGRESS_SECRET_FORMATS.some((format) => format === secret.format)
    ) {
      out.push(
        diag(
          `${label} format "${secret.format}" is not one of ${EGRESS_SECRET_FORMATS.join(', ')}`,
          secret.formatRange ?? secret.range,
        ),
      )
    }
  }

  return out
}

function validateEgress(computer: ComputerDecl, secretVars: Map<string, string[]>): Diagnostic[] {
  const out: Diagnostic[] = []
  const seen = new Set<string>()
  const valid: string[] = []

  for (const entry of computer.egress ?? []) {
    out.push(...validateEgressSecrets(computer, entry, secretVars))

    const problem = egressHostProblem(entry.host)

    if (problem) {
      out.push(diag(`Computer "${computer.name}" egress "${entry.host}" ${problem}`, entry.range))
      continue
    }

    if (seen.has(entry.host)) {
      out.push(diag(`Computer "${computer.name}" lists egress "${entry.host}" twice`, entry.range))

      continue
    }

    seen.add(entry.host)
    valid.push(entry.host)
  }

  for (const entry of computer.egress ?? []) {
    const covering = valid.find(
      (other) =>
        other.startsWith('*.') && other !== entry.host && entry.host.endsWith(other.slice(1)),
    )

    if (covering && valid.includes(entry.host)) {
      out.push(
        diag(
          `Computer "${computer.name}" egress "${entry.host}" is already allowed by "${covering}"`,
          entry.range,
          'warning',
        ),
      )
    }
  }

  return out
}

function validateDuration(
  computer: ComputerDecl,
  key: 'idle' | 'keep',
  value: ComputerDurationDecl | undefined,
): Diagnostic[] {
  if (!value) {
    return []
  }

  if (value.seconds === null) {
    return [diag(`Computer "${computer.name}" ${key} must be ${DURATION_SYNTAX_HINT}`, value.range)]
  }

  if (value.seconds <= 0) {
    return [diag(`Computer "${computer.name}" ${key} must be longer than zero`, value.range)]
  }

  return []
}

function validateLifecycle(computer: ComputerDecl): Diagnostic[] {
  const out = [
    ...validateDuration(computer, 'idle', computer.idle),
    ...validateDuration(computer, 'keep', computer.keep),
  ]

  const idle = computer.idle?.seconds
  const keep = computer.keep?.seconds

  if (computer.keep && idle != null && keep != null && idle > 0 && keep > 0 && keep < idle) {
    out.push(
      diag(
        `Computer "${computer.name}" keeps its machine for ${computer.keep.literal}, less than idle: ${computer.idle?.literal ?? ''}; the machine would be deleted before it stops`,
        computer.keep.range,
        'warning',
      ),
    )
  }

  return out
}
