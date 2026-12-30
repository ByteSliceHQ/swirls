/**
 * Validation for top-level `swarm` blocks and `type: swarm` workflow nodes.
 */

import { resourceNameSchema } from '@swirls/definition/schemas'
import { SWARM_LIMITS, SWARM_MEMBER_NAME_PATTERN } from '@swirls/definition/swarm'

import type { AgentDecl } from '../agent/ast'
import type { Diagnostic, NodeDecl, SourceRange, SwirlsFile } from '../ast'
import { DURATION_SYNTAX_HINT } from '../duration'
import type { WorkspaceResourceIndex } from '../workspace/workspace-resources'
import { nameLookup } from '../workspace/workspace-resources'
import type { SwarmChannelMode, SwarmDecl } from './ast'

/** All declared channel names on a swarm (from shorthand `channels: [...]` and `channel <name> { … }`). */
export function declaredSwarmChannelNames(swarm: SwarmDecl): string[] {
  const names: string[] = []
  const seen = new Set<string>()

  for (const ch of swarm.channels ?? []) {
    if (!seen.has(ch)) {
      seen.add(ch)
      names.push(ch)
    }
  }

  for (const ch of swarm.channelDecls ?? []) {
    if (!seen.has(ch.name)) {
      seen.add(ch.name)
      names.push(ch.name)
    }
  }

  return names
}

/** Resolve the declared mode of a concrete channel or filter on `swarm` (defaults to `threads`). */
export function resolveSwarmChannelMode(swarm: SwarmDecl, candidate: string): SwarmChannelMode {
  const trimmed = candidate.trim()
  let bestMode: SwarmChannelMode = 'threads'
  let bestPrefixLen = -1

  for (const decl of swarm.channelDecls ?? []) {
    if (decl.name === trimmed) {
      return decl.mode
    }

    if (decl.name.endsWith('/')) {
      const prefix = decl.name.slice(0, -1)

      if (
        (trimmed === prefix || trimmed.startsWith(decl.name)) &&
        decl.name.length > bestPrefixLen
      ) {
        bestPrefixLen = decl.name.length
        bestMode = decl.mode
      }
    }
  }

  return bestMode
}

function diag(
  message: string,
  range: SourceRange,
  severity: Diagnostic['severity'] = 'error',
): Diagnostic {
  return { message, range, severity }
}

/**
 * Whether `candidate` (a concrete channel like `overdue` / `support/billing` or a
 * subtree filter like `support/`) matches at least one channel declared in `declared`.
 */
export function channelMatchesDeclared(declared: readonly string[], candidate: string): boolean {
  const candTrimmed = candidate.trim()

  if (!candTrimmed) {
    return false
  }

  const candNorm = candTrimmed.replace(/\/+$/, '')

  for (const rawDecl of declared) {
    const decl = rawDecl.trim()
    const declNorm = decl.replace(/\/+$/, '')

    if (decl === candTrimmed || declNorm === candNorm) {
      return true
    }

    // Concrete or nested subchannel under a declared root (e.g. declared `support`, candidate `support/billing`).
    if (candNorm.startsWith(`${declNorm}/`)) {
      return true
    }

    // Subtree filter (e.g. candidate `support/`) covering a declared subchannel (`support/billing`).
    if (candTrimmed.endsWith('/') && decl.startsWith(candTrimmed)) {
      return true
    }
  }

  return false
}

export function swarmBlockMap(
  ast: SwirlsFile,
  workspace?: WorkspaceResourceIndex,
): Map<string, SwarmDecl> {
  const map = new Map<string, SwarmDecl>()

  for (const [name, decl] of workspace?.swarmBlocks ?? []) {
    map.set(name, decl)
  }

  for (const decl of ast.swarms ?? []) {
    map.set(decl.name, decl)
  }

  return map
}

function agentBlockMap(
  ast: SwirlsFile,
  workspace?: WorkspaceResourceIndex,
): Map<string, AgentDecl> {
  const map = new Map<string, AgentDecl>()

  for (const [name, decl] of workspace?.agentBlocks ?? []) {
    map.set(name, decl)
  }

  for (const decl of ast.agent ?? []) {
    map.set(decl.name, decl)
  }

  return map
}

export function validateSwarmBlocks(
  ast: SwirlsFile,
  options?: { workspace?: WorkspaceResourceIndex },
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  const workspace = options?.workspace
  const agents = agentBlockMap(ast, workspace)
  const goalNames = nameLookup(new Set((ast.goals ?? []).map((g) => g.name)), workspace?.goals)
  const seenSwarms = new Set<string>()

  for (const swarm of ast.swarms ?? []) {
    const nameResult = resourceNameSchema.safeParse(swarm.name)

    if (!nameResult.success) {
      const msg = nameResult.error.issues[0]?.message ?? 'Invalid name'
      diagnostics.push(diag(`Swarm name: ${msg}`, swarm.range))
    }

    if (seenSwarms.has(swarm.name)) {
      diagnostics.push(diag(`Duplicate swarm "${swarm.name}"`, swarm.range))
    }

    seenSwarms.add(swarm.name)

    // Validate linked goals.
    const seenGoals = new Set<string>()

    for (let gi = 0; gi < (swarm.goals?.length ?? 0); gi++) {
      const goalName = swarm.goals![gi]!
      const goalRange = swarm.goalsRanges?.[gi] ?? swarm.range

      if (seenGoals.has(goalName)) {
        diagnostics.push(
          diag(`Swarm "${swarm.name}" lists duplicate goal "${goalName}"`, goalRange),
        )

        continue
      }

      seenGoals.add(goalName)

      if (!goalNames.has(goalName)) {
        diagnostics.push(
          diag(`Swarm "${swarm.name}" references unknown goal "${goalName}"`, goalRange),
        )
      }
    }

    // Validate instructions.
    if (swarm.instructions?.kind === 'ts_block' && swarm.instructions.code.trim() === '') {
      diagnostics.push(
        diag(
          `Swarm "${swarm.name}" instructions: @ts block cannot be empty`,
          swarm.instructions.range,
        ),
      )
    }

    // Validate top-level shorthand channels list & nested `channel <name> { … }` blocks.
    const declaredChannels = declaredSwarmChannelNames(swarm)
    const seenDeclaredChannels = new Set<string>()
    const memberNames = new Set(swarm.members.map((m) => m.name))

    for (let ci = 0; ci < (swarm.channels?.length ?? 0); ci++) {
      const ch = swarm.channels![ci]!
      const chRange = swarm.channelsRanges?.[ci] ?? swarm.range

      if (!ch.trim()) {
        diagnostics.push(diag(`Swarm "${swarm.name}" channel name cannot be empty`, chRange))
        continue
      }

      if (seenDeclaredChannels.has(ch)) {
        diagnostics.push(diag(`Swarm "${swarm.name}" lists duplicate channel "${ch}"`, chRange))
      }

      seenDeclaredChannels.add(ch)
    }

    for (const ch of swarm.channelDecls ?? []) {
      if (!ch.name.trim()) {
        diagnostics.push(diag(`Swarm "${swarm.name}" channel name cannot be empty`, ch.nameRange))
        continue
      }

      if (seenDeclaredChannels.has(ch.name)) {
        diagnostics.push(
          diag(`Swarm "${swarm.name}" declares duplicate channel "${ch.name}"`, ch.nameRange),
        )
      }

      seenDeclaredChannels.add(ch.name)

      if (ch.maxPeerHops !== undefined) {
        if (ch.mode === 'knowledge' || ch.mode === 'log') {
          diagnostics.push(
            diag(
              `Swarm "${swarm.name}" channel "${ch.name}" (${ch.mode}) does not support max_peer_hops`,
              ch.maxPeerHopsRange ?? ch.range,
            ),
          )
        } else {
          const maxAllowed =
            ch.mode === 'human_only'
              ? SWARM_LIMITS.maxHumanOnlyPeerHops
              : SWARM_LIMITS.maxThreadsPeerHops

          if (
            !Number.isInteger(ch.maxPeerHops) ||
            ch.maxPeerHops < SWARM_LIMITS.minPeerHops ||
            ch.maxPeerHops > maxAllowed
          ) {
            diagnostics.push(
              diag(
                `Swarm "${swarm.name}" channel "${ch.name}" max_peer_hops must be an integer between ${SWARM_LIMITS.minPeerHops} and ${maxAllowed}`,
                ch.maxPeerHopsRange ?? ch.range,
              ),
            )
          }
        }
      }

      if (ch.maxWake !== undefined) {
        if (ch.mode !== 'threads') {
          diagnostics.push(
            diag(
              `Swarm "${swarm.name}" channel "${ch.name}" (${ch.mode}) does not support max_wake`,
              ch.maxWakeRange ?? ch.range,
            ),
          )
        } else if (
          !Number.isInteger(ch.maxWake) ||
          ch.maxWake < SWARM_LIMITS.minWake ||
          ch.maxWake > SWARM_LIMITS.maxWake
        ) {
          diagnostics.push(
            diag(
              `Swarm "${swarm.name}" channel "${ch.name}" max_wake must be an integer between ${SWARM_LIMITS.minWake} and ${SWARM_LIMITS.maxWake}`,
              ch.maxWakeRange ?? ch.range,
            ),
          )
        }
      }

      if (ch.wakeOnHumanWrite !== undefined && ch.mode !== 'knowledge') {
        diagnostics.push(
          diag(
            `Swarm "${swarm.name}" channel "${ch.name}" (${ch.mode}) does not support wake_on_human_write`,
            ch.wakeOnHumanWriteRange ?? ch.range,
          ),
        )
      }

      if (Array.isArray(ch.writers)) {
        if (ch.writers.length === 0) {
          diagnostics.push(
            diag(
              `Swarm "${swarm.name}" channel "${ch.name}" writers list cannot be empty`,
              ch.writersRange ?? ch.range,
            ),
          )
        }

        for (let wi = 0; wi < ch.writers.length; wi++) {
          const writer = ch.writers[wi]!
          const writerRange = ch.writersRanges?.[wi] ?? ch.writersRange ?? ch.range

          if (!memberNames.has(writer)) {
            diagnostics.push(
              diag(
                `Swarm "${swarm.name}" channel "${ch.name}" writers references unknown member "${writer}"`,
                writerRange,
              ),
            )
          }
        }
      }
    }

    // Validate poll cadence.
    if (swarm.poll !== undefined && swarm.poll !== 'manual') {
      if (swarm.pollSeconds === undefined) {
        diagnostics.push(
          diag(
            `Swarm "${swarm.name}" poll is invalid — expected manual or ${DURATION_SYNTAX_HINT}`,
            swarm.pollRange ?? swarm.range,
          ),
        )
      } else if (swarm.pollSeconds * 1000 < SWARM_LIMITS.minPollMs) {
        diagnostics.push(
          diag(`Swarm "${swarm.name}" poll must be at least "10s"`, swarm.pollRange ?? swarm.range),
        )
      }
    }

    // Validate budget.
    if (swarm.budget) {
      const b = swarm.budget

      if (b.activations === undefined) {
        diagnostics.push(
          diag(
            `Swarm "${swarm.name}" budget requires activations (${SWARM_LIMITS.minBudgetActivations}..${SWARM_LIMITS.maxBudgetActivations})`,
            b.activationsRange ?? b.range,
          ),
        )
      } else if (
        !Number.isInteger(b.activations) ||
        b.activations < SWARM_LIMITS.minBudgetActivations ||
        b.activations > SWARM_LIMITS.maxBudgetActivations
      ) {
        diagnostics.push(
          diag(
            `Swarm "${swarm.name}" budget.activations must be an integer between ${SWARM_LIMITS.minBudgetActivations} and ${SWARM_LIMITS.maxBudgetActivations}`,
            b.activationsRange ?? b.range,
          ),
        )
      }
    }

    // Validate members count.
    if (swarm.members.length < SWARM_LIMITS.minMembers) {
      diagnostics.push(
        diag(
          `Swarm "${swarm.name}" must declare at least ${SWARM_LIMITS.minMembers} member block`,
          swarm.range,
        ),
      )
    } else if (swarm.members.length > SWARM_LIMITS.maxMembers) {
      diagnostics.push(
        diag(
          `Swarm "${swarm.name}" may declare at most ${SWARM_LIMITS.maxMembers} members (found ${swarm.members.length})`,
          swarm.range,
        ),
      )
    }

    const seenMembers = new Set<string>()
    const channelSubscribers = new Map<string, Array<{ name: string; range: SourceRange }>>()

    for (const member of swarm.members) {
      if (!SWARM_MEMBER_NAME_PATTERN.test(member.name)) {
        diagnostics.push(
          diag(
            `Swarm "${swarm.name}" member name "${member.name}" must match /^[a-z][a-z0-9-]*$/`,
            member.nameRange,
          ),
        )
      }

      if (seenMembers.has(member.name)) {
        diagnostics.push(
          diag(`Duplicate member "${member.name}" in swarm "${swarm.name}"`, member.nameRange),
        )
      }

      seenMembers.add(member.name)

      if (!member.agent) {
        diagnostics.push(
          diag(
            `Swarm "${swarm.name}" member "${member.name}" requires agent: <agent_name>`,
            member.agentRange ?? member.range,
          ),
        )
      } else {
        const agentDecl = agents.get(member.agent)

        if (!agentDecl) {
          diagnostics.push(
            diag(
              `Swarm "${swarm.name}" member "${member.name}" references unknown agent "${member.agent}"`,
              member.agentRange ?? member.range,
            ),
          )
        } else if (
          member.profile !== undefined &&
          !agentDecl.profiles.some((p) => p.name === member.profile)
        ) {
          diagnostics.push(
            diag(
              `Swarm "${swarm.name}" member "${member.name}" references unknown profile "${member.profile}" on agent "${member.agent}"`,
              member.profileRange ?? member.range,
            ),
          )
        }
      }

      if (!member.description.trim()) {
        diagnostics.push(
          diag(
            `Swarm "${swarm.name}" member "${member.name}" requires a non-empty description`,
            member.descriptionRange ?? member.range,
          ),
        )
      }

      if (member.rest !== undefined) {
        if (member.restSeconds === undefined) {
          diagnostics.push(
            diag(
              `Swarm "${swarm.name}" member "${member.name}" rest is invalid — expected ${DURATION_SYNTAX_HINT}`,
              member.restRange ?? member.range,
            ),
          )
        } else if (member.restSeconds * 1000 < SWARM_LIMITS.minRestMs) {
          diagnostics.push(
            diag(
              `Swarm "${swarm.name}" member "${member.name}" rest must be at least "5s"`,
              member.restRange ?? member.range,
            ),
          )
        }
      }

      if (
        member.retries !== undefined &&
        (!Number.isInteger(member.retries) ||
          member.retries < SWARM_LIMITS.minRetries ||
          member.retries > SWARM_LIMITS.maxRetries)
      ) {
        diagnostics.push(
          diag(
            `Swarm "${swarm.name}" member "${member.name}" retries must be an integer between ${SWARM_LIMITS.minRetries} and ${SWARM_LIMITS.maxRetries}`,
            member.retriesRange ?? member.range,
          ),
        )
      }

      const memberChannels = member.channels ?? []
      const seenMemberChannels = new Set<string>()

      if (member.canWake !== undefined) {
        const seenCanWake = new Set<string>()

        for (let wi = 0; wi < member.canWake.length; wi++) {
          const target = member.canWake[wi]!
          const targetRange = member.canWakeRanges?.[wi] ?? member.canWakeRange ?? member.range

          if (seenCanWake.has(target)) {
            diagnostics.push(
              diag(
                `Swarm "${swarm.name}" member "${member.name}" can_wake lists duplicate member "${target}"`,
                targetRange,
              ),
            )

            continue
          }

          seenCanWake.add(target)

          if (target === member.name) {
            diagnostics.push(
              diag(
                `Swarm "${swarm.name}" member "${member.name}" can_wake cannot reference itself`,
                targetRange,
              ),
            )
          } else if (!memberNames.has(target)) {
            diagnostics.push(
              diag(
                `Swarm "${swarm.name}" member "${member.name}" can_wake references unknown member "${target}"`,
                targetRange,
              ),
            )
          }
        }
      }

      for (let ci = 0; ci < memberChannels.length; ci++) {
        const ch = memberChannels[ci]!
        const chRange = member.channelsRanges?.[ci] ?? member.range

        if (!ch.trim()) {
          diagnostics.push(
            diag(
              `Swarm "${swarm.name}" member "${member.name}" channel filter cannot be empty`,
              chRange,
            ),
          )

          continue
        }

        if (seenMemberChannels.has(ch)) {
          continue
        }

        seenMemberChannels.add(ch)

        if (declaredChannels.length > 0 && !channelMatchesDeclared(declaredChannels, ch)) {
          diagnostics.push(
            diag(
              `Swarm "${swarm.name}" member "${member.name}" subscribes to undeclared channel "${ch}" (declared channels: ${declaredChannels.join(', ')})`,
              chRange,
            ),
          )
        } else if (resolveSwarmChannelMode(swarm, ch) === 'log') {
          diagnostics.push(
            diag(
              `Swarm "${swarm.name}" member "${member.name}" cannot subscribe to log channel "${ch}" (log channels never wake members)`,
              chRange,
            ),
          )
        }

        if (resolveSwarmChannelMode(swarm, ch) !== 'knowledge') {
          const subs = channelSubscribers.get(ch) ?? []
          subs.push({ name: member.name, range: chRange })
          channelSubscribers.set(ch, subs)
        }
      }
    }

    // Chatter-loop lint warning: 2+ members subscribed to the exact same channel filter.
    for (const [channelFilter, subscribers] of channelSubscribers) {
      if (subscribers.length >= 2) {
        const memberList = subscribers.map((s) => s.name).join(', ')
        const firstRange = subscribers[0]!.range

        diagnostics.push(
          diag(
            `Swarm "${swarm.name}": multiple members (${memberList}) subscribe to the same channel filter "${channelFilter}". Scope channel ownership clearly or use @mention-only members to avoid chatter loops.`,
            firstRange,
            'warning',
          ),
        )
      }
    }
  }

  return diagnostics
}

function validateSwarmNodeList(
  nodes: readonly NodeDecl[],
  swarms: Map<string, SwarmDecl>,
  out: Diagnostic[],
): void {
  for (const node of nodes) {
    if (node.type === 'swarm') {
      const swarmCv = node.configFields.swarm
      const channelCv = node.configFields.channel
      const actionCv = node.configFields.action
      const forCv = node.configFields.for
      const textCv = node.configFields.text

      let targetSwarm: SwarmDecl | undefined

      if (swarmCv) {
        if (swarmCv.kind !== 'string' || !swarmCv.value.trim()) {
          out.push(
            diag(`Swarm node "${node.name}" "swarm" must be a swarm block name`, swarmCv.range),
          )
        } else {
          targetSwarm = swarms.get(swarmCv.value.trim())

          if (!targetSwarm) {
            out.push(
              diag(
                `Swarm node "${node.name}" references unknown swarm "${swarmCv.value.trim()}"`,
                swarmCv.range,
              ),
            )
          }
        }
      }

      if (channelCv) {
        if (channelCv.kind !== 'string' || !channelCv.value.trim()) {
          out.push(
            diag(
              `Swarm node "${node.name}" "channel" must be a non-empty channel name`,
              channelCv.range,
            ),
          )
        } else {
          const ch = channelCv.value.trim()

          const targetDeclared = targetSwarm ? declaredSwarmChannelNames(targetSwarm) : []

          if (ch.endsWith('/')) {
            out.push(
              diag(
                `Swarm node "${node.name}" channel "${ch}" must target a concrete channel and cannot end with "/"`,
                channelCv.range,
              ),
            )
          } else if (targetDeclared.length > 0 && !channelMatchesDeclared(targetDeclared, ch)) {
            out.push(
              diag(
                `Swarm node "${node.name}" targets undeclared channel "${ch}" on swarm "${targetSwarm!.name}" (declared channels: ${targetDeclared.join(', ')})`,
                channelCv.range,
              ),
            )
          }
        }
      }

      let action: 'post' | 'create_task' = 'post'

      if (actionCv) {
        if (
          actionCv.kind === 'string' &&
          (actionCv.value === 'post' || actionCv.value === 'create_task')
        ) {
          action = actionCv.value
        } else {
          out.push(
            diag(
              `Swarm node "${node.name}" "action" must be "post" or "create_task"`,
              actionCv.range,
            ),
          )
        }
      }

      if (
        action === 'create_task' &&
        targetSwarm &&
        channelCv?.kind === 'string' &&
        channelCv.value.trim()
      ) {
        const mode = resolveSwarmChannelMode(targetSwarm, channelCv.value.trim())

        if (mode !== 'threads') {
          out.push(
            diag(
              `Swarm node "${node.name}" cannot create tasks in "${channelCv.value.trim()}" (${mode} channel; tasks require a threads channel)`,
              actionCv?.range ?? channelCv.range,
            ),
          )
        }
      }

      if (forCv) {
        if (forCv.kind !== 'string' || !forCv.value.trim()) {
          out.push(diag(`Swarm node "${node.name}" "for" must be a member name`, forCv.range))
        } else {
          if (action !== 'create_task') {
            out.push(
              diag(
                `Swarm node "${node.name}" "for" is only valid when action is "create_task"`,
                forCv.range,
              ),
            )
          }

          if (targetSwarm && !targetSwarm.members.some((m) => m.name === forCv.value.trim())) {
            out.push(
              diag(
                `Swarm node "${node.name}" "for" references unknown member "${forCv.value.trim()}" on swarm "${targetSwarm.name}"`,
                forCv.range,
              ),
            )
          }
        }
      }

      if (textCv) {
        const textOk =
          textCv.kind === 'string' ||
          textCv.kind === 'ts_file_ref' ||
          (textCv.kind === 'ts_block' && textCv.code.trim() !== '')

        if (!textOk) {
          out.push(
            diag(
              `Swarm node "${node.name}" "text" must be a string, non-empty @ts block, or @ts file ref`,
              textCv.range,
            ),
          )
        }
      }
    }

    if (node.subgraph?.nodes?.length) {
      validateSwarmNodeList(node.subgraph.nodes, swarms, out)
    }
  }
}

export function validateSwarmNodes(
  ast: SwirlsFile,
  options?: { workspace?: WorkspaceResourceIndex },
): Diagnostic[] {
  const out: Diagnostic[] = []
  const swarms = swarmBlockMap(ast, options?.workspace)

  for (const workflow of ast.workflows ?? []) {
    validateSwarmNodeList(workflow.nodes, swarms, out)
  }

  return out
}
