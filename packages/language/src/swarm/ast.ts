/**
 * AST types for top-level `swarm <name> { … }` blocks.
 */

import type {
  SwarmAccessLevel,
  SwarmBudgetCadence,
  SwarmChannelMode,
  SwarmChannelWriters,
  SwarmInstructionsKind,
  SwarmNodeAction,
  SwarmTriggerAction,
} from '@swirls/definition/swarm'

import type { ConfigValue, SourceRange } from '../ast'

export type {
  SwarmAccessLevel,
  SwarmBudgetCadence,
  SwarmChannelMode,
  SwarmChannelWriters,
  SwarmInstructionsKind,
  SwarmNodeAction,
  SwarmTriggerAction,
}

/** One typed channel declaration inside `swarm <name> { channel <channel_name> { … } }`. */
export interface SwarmChannelDecl {
  name: string
  nameRange: SourceRange
  mode: SwarmChannelMode
  modeRange?: SourceRange
  description?: string
  descriptionRange?: SourceRange
  maxPeerHops?: number
  maxPeerHopsRange?: SourceRange
  maxWake?: number
  maxWakeRange?: SourceRange
  writers?: SwarmChannelWriters
  writersRange?: SourceRange
  writersRanges?: SourceRange[]
  wakeOnHumanWrite?: boolean
  wakeOnHumanWriteRange?: SourceRange
  archived?: boolean
  archivedRange?: SourceRange
  docComment?: string
  range: SourceRange
}

/** Activation budget envelope inside `swarm.budget { … }`. */
export interface SwarmBudgetDecl {
  activations?: number
  activationsRange?: SourceRange
  cadence?: SwarmBudgetCadence
  cadenceRange?: SourceRange
  range: SourceRange
}

/** One named team member inside `swarm <name> { member <member_name> { … } }`. */
export interface SwarmMemberDecl {
  /** Set by deploy bundle / tooling; not produced by the parser. */
  id?: string
  name: string
  nameRange: SourceRange
  /** Top-level `agent` block name. */
  agent: string
  agentRange?: SourceRange
  /** Optional `profile` declared on `agent`. */
  profile?: string
  profileRange?: SourceRange
  /** Peer handoff description shown to teammates for `@mention` routing. */
  description: string
  descriptionRange?: SourceRange
  /** Channel subscriptions (e.g. `overdue`, `"support/"`). Omit for `@mention`-only. */
  channels?: string[]
  channelsRanges?: SourceRange[]
  /** Optional explicit allowlist of teammate names this member may wake. Empty `[]` allows waking nobody. */
  canWake?: string[]
  canWakeRange?: SourceRange
  canWakeRanges?: SourceRange[]
  /** Cooldown literal (e.g. `"30s"`). */
  rest?: string
  restSeconds?: number
  restRange?: SourceRange
  /** Retry count on failed activation (`0..10`). */
  retries?: number
  retriesRange?: SourceRange
  /** Optional per-member override of `swarm.tasks`. */
  tasks?: boolean
  tasksRange?: SourceRange
  docComment?: string
  range: SourceRange
}

/** Top-level `swarm <name> { … }` declaration. */
export interface SwarmDecl {
  /** Set by deploy bundle / tooling; not produced by the parser. */
  id?: string
  name: string
  label: string
  description?: string
  objective?: string
  /** Linked top-level `goal` block names. */
  goals?: string[]
  goalsRanges?: SourceRange[]
  /** Shared instructions: literal string, `@ts { … }`, or `@ts "path.ts.swirls"`. */
  instructions?: ConfigValue
  /** Optional shorthand board channel list (`channels: [a, b]`, defaults to `mode: threads`). */
  channels?: string[]
  channelsRanges?: SourceRange[]
  /** Optional typed board channel declarations (`channel <name> { mode: … }`). */
  channelDecls?: SwarmChannelDecl[]
  /** Whether board task tools are exposed to members (default `true`). */
  tasks?: boolean
  tasksRange?: SourceRange
  /** Periodic poll cadence: `'manual'` or quoted duration literal (default `'manual'`). */
  poll?: string
  pollSeconds?: number
  pollRange?: SourceRange
  /** Initial active state when deployed (default `true`). */
  enabled?: boolean
  enabledRange?: SourceRange
  /** Optional activation cap. */
  budget?: SwarmBudgetDecl
  /** 1..25 peer members. */
  members: SwarmMemberDecl[]
  docComment?: string
  range: SourceRange
}
