import {
  type DeploymentDefinitionSwarm,
  type DeploymentDefinitionSwarmBudget,
  type DeploymentDefinitionSwarmChannel,
  type DeploymentDefinitionSwarmMember,
  SWARM_LIMITS,
} from '@swirls/definition/swarm'
import { type ConfigValue, parseDurationSeconds, type SwarmDecl } from '@swirls/language'

function compileInstructions(
  cv: ConfigValue | undefined,
  swarmName: string,
): { instructionsCode: string; instructionsKind: 'literal' | 'ts' } | undefined {
  if (!cv) {
    return undefined
  }

  if (cv.kind === 'string') {
    return {
      instructionsCode: cv.value,
      instructionsKind: 'literal',
    }
  }

  if (cv.kind === 'ts_block') {
    const code = cv.code.trim()

    if (!code) {
      throw new Error(`Swarm "${swarmName}" instructions @ts block cannot be empty`)
    }

    return {
      instructionsCode: code,
      instructionsKind: 'ts',
    }
  }

  if (cv.kind === 'ts_file_ref') {
    throw new Error(
      `Swarm "${swarmName}" instructions references an un-inlined @ts file "${cv.path}"; inline ts file refs before bundling`,
    )
  }

  throw new Error(`Swarm "${swarmName}" instructions must be a string or @ts block`)
}

function resolveDurationMs(
  literal: string | undefined,
  parsedSeconds: number | undefined,
  context: string,
): number {
  const seconds = parsedSeconds ?? (literal !== undefined ? parseDurationSeconds(literal) : null)

  if (seconds === null) {
    throw new Error(`${context} has invalid duration "${literal ?? ''}"`)
  }

  return seconds * 1000
}

export function compileSwarmBlock(
  swarm: SwarmDecl,
  deps: {
    id: string
    memberId: (memberName: string) => string
    agentByName: Map<string, { id: string; profileNames: Set<string> }>
    goalNames: Set<string>
  },
): DeploymentDefinitionSwarm {
  for (const goalName of swarm.goals ?? []) {
    if (!deps.goalNames.has(goalName)) {
      throw new Error(`Swarm "${swarm.name}" references unknown goal "${goalName}"`)
    }
  }

  const instructions = compileInstructions(swarm.instructions, swarm.name)

  let pollIntervalMs: number | null = null

  if (swarm.poll !== undefined && swarm.poll !== 'manual') {
    pollIntervalMs = resolveDurationMs(swarm.poll, swarm.pollSeconds, `Swarm "${swarm.name}" poll`)

    if (pollIntervalMs < SWARM_LIMITS.minPollMs) {
      throw new Error(`Swarm "${swarm.name}" poll must be at least "10s"`)
    }
  }

  let budget: DeploymentDefinitionSwarmBudget | undefined

  if (swarm.budget) {
    if (swarm.budget.activations === undefined) {
      throw new Error(`Swarm "${swarm.name}" budget requires activations`)
    }

    budget = {
      activations: swarm.budget.activations,
      cadence: swarm.budget.cadence ?? 'daily',
    }
  }

  const members: DeploymentDefinitionSwarmMember[] = swarm.members.map((member) => {
    const agent = deps.agentByName.get(member.agent)

    if (!agent) {
      throw new Error(
        `Swarm "${swarm.name}" member "${member.name}" references unknown agent "${member.agent}"`,
      )
    }

    if (member.profile !== undefined && !agent.profileNames.has(member.profile)) {
      throw new Error(
        `Swarm "${swarm.name}" member "${member.name}" references unknown profile "${member.profile}" on agent "${member.agent}"`,
      )
    }

    const restMs =
      member.rest !== undefined
        ? resolveDurationMs(
            member.rest,
            member.restSeconds,
            `Swarm "${swarm.name}" member "${member.name}" rest`,
          )
        : SWARM_LIMITS.defaultRestMs

    if (restMs < SWARM_LIMITS.minRestMs) {
      throw new Error(`Swarm "${swarm.name}" member "${member.name}" rest must be at least "5s"`)
    }

    return {
      id: deps.memberId(member.name),
      name: member.name,
      agentId: agent.id,
      agentName: member.agent,
      ...(member.profile !== undefined ? { profileName: member.profile } : {}),
      description: member.description,
      channels: member.channels ?? [],
      ...(member.canWake !== undefined ? { canWake: member.canWake } : {}),
      restMs,
      retries: member.retries ?? SWARM_LIMITS.defaultRetries,
      ...(member.tasks !== undefined ? { tasks: member.tasks } : {}),
    }
  })

  const channels: string[] = []
  const channelConfigs: DeploymentDefinitionSwarmChannel[] = []
  const seenChannels = new Set<string>()

  for (const name of swarm.channels ?? []) {
    if (!seenChannels.has(name)) {
      seenChannels.add(name)
      channels.push(name)
      channelConfigs.push({ name, mode: 'threads' })
    }
  }

  for (const ch of swarm.channelDecls ?? []) {
    if (!seenChannels.has(ch.name)) {
      seenChannels.add(ch.name)
      channels.push(ch.name)

      channelConfigs.push({
        name: ch.name,
        mode: ch.mode,
        ...(ch.description !== undefined ? { description: ch.description } : {}),
        ...(ch.maxPeerHops !== undefined ? { maxPeerHops: ch.maxPeerHops } : {}),
        ...(ch.maxWake !== undefined ? { maxWake: ch.maxWake } : {}),
        ...(ch.writers !== undefined ? { writers: ch.writers } : {}),
        ...(ch.wakeOnHumanWrite !== undefined ? { wakeOnHumanWrite: ch.wakeOnHumanWrite } : {}),
        ...(ch.archived !== undefined ? { archived: ch.archived } : {}),
      })
    }
  }

  return {
    id: deps.id,
    name: swarm.name,
    label: swarm.label,
    ...(swarm.description !== undefined ? { description: swarm.description } : {}),
    ...(swarm.objective !== undefined ? { objective: swarm.objective } : {}),
    goalNames: swarm.goals ?? [],
    ...instructions,
    channels,
    channelConfigs,
    tasks: swarm.tasks ?? true,
    pollIntervalMs,
    enabled: swarm.enabled ?? true,
    ...(budget !== undefined ? { budget } : {}),
    members,
  }
}
