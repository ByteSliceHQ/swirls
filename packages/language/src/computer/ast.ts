/**
 * AST types for top-level `computer name { }` blocks bound by `type: shell` nodes.
 * Runtime nouns (Flox, Daytona, snapshot) are not authored in the DSL.
 */

import type { SourceRange } from '../ast'

export interface ComputerSoftwarePin {
  packageName: string
  /** Quoted catalog pin. Empty string is a validator error. */
  pin: string
  range: SourceRange
}

export interface ComputerResourcesDecl {
  cpus?: number
  cpusRange?: SourceRange
  memoryMiB?: number
  memoryMiBRange?: SourceRange
  diskGiB?: number
  diskGiBRange?: SourceRange
  range: SourceRange
}

/** `harness: { type: coding, provider: codex }`. At most one per computer. */
export interface ComputerHarnessDecl {
  /** Any bare name; the host's harness catalog decides which are valid. */
  type: string
  typeRange: SourceRange
  provider: string
  providerRange: SourceRange
  /** From the `harness` key through the closing brace. */
  range: SourceRange
}

/** A value written in a `repos:` entry, with where it was written. */
export interface ComputerRepoValue<T> {
  value: T
  range: SourceRange
}

/**
 * One `repos:` entry. The short form (`"granby-site"` or `self`) sets only
 * `repo`. Values are kept as written; the validator checks them and
 * `@swirls/deploy` applies the defaults.
 */
export interface ComputerRepoDecl {
  /** `self` is the repository this file is in; any other value is a repository name. */
  repo: ComputerRepoValue<{ kind: 'self' } | { kind: 'named'; name: string }>
  /** Written as a bare string or `self`, not as an object. */
  short: boolean
  path?: ComputerRepoValue<string>
  /** `bare` is true for `deployed` and `head` written without quotes. */
  ref?: ComputerRepoValue<{ text: string; bare: boolean }>
  access?: ComputerRepoValue<string>
  title?: ComputerRepoValue<string>
  depth?: ComputerRepoValue<string>
  submodules?: ComputerRepoValue<boolean>
  lfs?: ComputerRepoValue<boolean>
  range: SourceRange
}

/**
 * One secret an egress host may receive, as written:
 * `{ secret: block.VAR, header: "authorization", format: bearer }`.
 */
export interface ComputerEgressSecretDecl {
  /** The `secret` block's name. */
  block: string
  /** The variable in that block. */
  variable: string
  secretRange: SourceRange
  /** The request header the gateway writes the value into, as written. */
  header?: string
  headerRange?: SourceRange
  /** `bearer` or `plain`, as written. Absent means `plain`. */
  format?: string
  formatRange?: SourceRange
  range: SourceRange
}

/**
 * One `egress:` entry as written: a quoted host, or `{ host: "...", secrets: [...] }`
 * naming the secrets the host may receive.
 */
export interface ComputerEgressHost {
  host: string
  range: SourceRange
  /** Present only for the object form, even when its list is empty. */
  secrets?: ComputerEgressSecretDecl[]
}

/** `idle:` or `keep:` as written, with the seconds it means (`null` when it does not parse). */
export interface ComputerDurationDecl {
  literal: string
  seconds: number | null
  range: SourceRange
}

export interface ComputerDecl {
  name: string
  label?: string
  description?: string
  software?: ComputerSoftwarePin[]
  disks?: string[]
  disksRanges?: SourceRange[]
  resources?: ComputerResourcesDecl
  harness?: ComputerHarnessDecl
  /** Working copies of repositories each step starts with. */
  repos?: ComputerRepoDecl[]
  /** Range of the `repos` key, for hover. */
  reposKeyRange?: SourceRange
  /** Hosts the machine may reach. Absent means none. */
  egress?: ComputerEgressHost[]
  egressKeyRange?: SourceRange
  /** How long a machine may sit with no step running before it stops. */
  idle?: ComputerDurationDecl
  idleKeyRange?: SourceRange
  /** Keep one machine for the business, deleted after this long unused. */
  keep?: ComputerDurationDecl
  keepKeyRange?: SourceRange
  docComment?: string
  range: SourceRange
}
