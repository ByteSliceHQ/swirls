/**
 * AST types for identity-scoped access control: top-level `role` and `policy`
 * blocks. Declaring a policy with grants opts the deployment into
 * deny-by-default enforcement; without one, access stays open within the org.
 */

import type { FileRetention } from '@swirls/definition/file-values'
import type { SwarmAccessLevel } from '@swirls/definition/swarm'

import type { SourceRange } from '../ast'
import type { ConditionDecl } from '../condition/ast'

/**
 * One condition inside a role's `match { }` block. A scalar value is an
 * equality test (`op: 'eq'`); a list value is a membership test (`op: 'in'`).
 * Values are normalized to strings to mirror how they are compared as macaroon
 * caveats at execution-token mint time.
 */
export interface ClaimCondition {
  /** Verified principal attribute key, e.g. `department` or `org_role`. */
  claim: string
  claimRange: SourceRange
  op: 'eq' | 'in'
  /** Single value for `eq`; the allowed set for `in`. */
  values: string[]
  valueRange: SourceRange
  range: SourceRange
}

/**
 * `role <name> { match { <claim>: <value> } }` — derives a named role from
 * verified principal attributes. The claim keys referenced across all role
 * `match` blocks are the only attributes the policy engine ever reads.
 */
export interface RoleDecl {
  name: string
  description?: string
  descriptionRange?: SourceRange
  /**
   * Conditions AND together. A role with no conditions is assigned: people
   * hold it because it was given to them, not because of their claims.
   */
  match: ClaimCondition[]
  /** Range of the `match` keyword, when written. */
  matchRange?: SourceRange
  docComment?: string
  range: SourceRange
}

/**
 * `allow|deny <role> -> agent <name>|*` grant inside a `policy { }` block. The
 * other targets are `workflow`, `goal`, `swarm`, `database`, `action`, `query`
 * and `stream`. The
 * grant attaches to a role name; the target is a declared agent block, or `*`
 * for every agent (expanded to concrete names at mint time). An omitted body
 * grants all of the agent's workflows and tools; `workflows`/`tools` narrow it.
 */
interface PolicyGrantBase {
  effect: 'allow' | 'deny'
  effectRange: SourceRange
  /** Name of a `role` block this grant applies to. */
  role: string
  roleRange: SourceRange
  agentRange: SourceRange
  /** Subset of the agent's workflows; undefined grants all. */
  workflows?: string[]
  workflowsRanges?: SourceRange[]
  /** Further narrowing within the granted workflows; undefined grants all. */
  tools?: string[]
  toolsRanges?: SourceRange[]
  range: SourceRange
}

/** `read: *` or `read: [Models]` in a database grant. */
export type DatabaseGrantModelsDecl =
  | { all: true; range: SourceRange }
  | { all: false; names: string[]; ranges: SourceRange[]; range: SourceRange }

/** `where <Model>: { … }` in a database grant: the rows of that model the role reaches. */
export interface DatabaseGrantWhereDecl {
  model: string
  modelRange: SourceRange
  condition: ConditionDecl
  range: SourceRange
}

/** Fields only a database grant has. */
export interface DatabaseGrantFields {
  read?: DatabaseGrantModelsDecl
  write?: DatabaseGrantModelsDecl
  where?: DatabaseGrantWhereDecl[]
  /** Deny form: these models, entirely. */
  models?: string[]
  modelsRanges?: SourceRange[]
}

type NoDatabaseGrantFields = {
  database?: never
  action?: never
  query?: never
  stream?: never
  read?: never
  write?: never
  where?: never
  models?: never
  modelsRanges?: never
}

/** What an action, query or stream grant (a bare name, no body) does not have. */
type NamedBackendGrantFields = {
  database?: never
  agent?: never
  workflow?: never
  goal?: never
  swarm?: never
  access?: never
  accessRange?: never
  read?: never
  write?: never
  where?: never
  models?: never
  modelsRanges?: never
}

export type PolicyGrant = PolicyGrantBase &
  (
    | ({
        agent: string
        workflow?: never
        goal?: never
        swarm?: never
        access?: never
        accessRange?: never
      } & NoDatabaseGrantFields)
    | ({
        workflow: string
        agent?: never
        goal?: never
        swarm?: never
        access?: never
        accessRange?: never
      } & NoDatabaseGrantFields)
    | ({
        goal: string
        agent?: never
        workflow?: never
        swarm?: never
        access?: never
        accessRange?: never
      } & NoDatabaseGrantFields)
    | ({
        swarm: string
        access?: SwarmAccessLevel
        accessRange?: SourceRange
        agent?: never
        workflow?: never
        goal?: never
      } & NoDatabaseGrantFields)
    | ({
        /** `-> database <name> { read, write, where <Model>: { … }, models }`. */
        database: string
        action?: never
        query?: never
        stream?: never
        agent?: never
        workflow?: never
        goal?: never
        swarm?: never
        access?: never
        accessRange?: never
      } & DatabaseGrantFields)
    | ({
        /** `-> action <name>`: an action block an app may call. */
        action: string
        query?: never
        stream?: never
      } & NamedBackendGrantFields)
    | ({
        /** `-> query <name>`: a query block an app may run. */
        query: string
        action?: never
        stream?: never
      } & NamedBackendGrantFields)
    | ({
        /** `-> stream <name>`: a stream whose records an app may read. */
        stream: string
        action?: never
        query?: never
      } & NamedBackendGrantFields)
  )

/** File retention settings inside `policy { files { … } }`. */
export interface FilePolicySettings {
  retention: FileRetention
  retentionRange: SourceRange
  range: SourceRange
}

/** `policy { allow <role> -> agent <name> { … } }` — grants attached to roles. */
export interface PolicyDecl {
  grants: PolicyGrant[]
  /** Workspace file-value settings (`files { retention: … }`). */
  files?: FilePolicySettings
  docComment?: string
  range: SourceRange
}
