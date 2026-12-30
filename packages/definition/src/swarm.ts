import { z } from 'zod'

import { resourceNameSchema, type SwarmNodeAction, swarmNodeActionSchema } from './schemas'

export { swarmNodeActionSchema, type SwarmNodeAction }

const uuidLike = z.uuid()

export const SWARM_MEMBER_NAME_PATTERN = /^[a-z][a-z0-9-]*$/

export const SWARM_LIMITS = {
  minMembers: 1,
  maxMembers: 25,
  minPollMs: 10_000,
  minRestMs: 5_000,
  defaultRestMs: 30_000,
  minRetries: 0,
  maxRetries: 10,
  defaultRetries: 2,
  minBudgetActivations: 1,
  maxBudgetActivations: 10_000,
  minPeerHops: 1,
  maxThreadsPeerHops: 12,
  maxHumanOnlyPeerHops: 2,
  minWake: 0,
  maxWake: 5,
} as const

export const swarmChannelModeSchema = z.enum(['threads', 'knowledge', 'human_only', 'log'])
export type SwarmChannelMode = z.infer<typeof swarmChannelModeSchema>

export const swarmChannelWritersSchema = z.union([
  z.literal('any'),
  z.literal('human'),
  z.array(z.string().min(1)).min(1),
])
export type SwarmChannelWriters = z.infer<typeof swarmChannelWritersSchema>

export const deploymentDefinitionSwarmChannelSchema = z.object({
  name: z.string().min(1),
  mode: swarmChannelModeSchema.default('threads'),
  description: z.string().optional(),
  maxPeerHops: z.number().int().min(0).max(SWARM_LIMITS.maxThreadsPeerHops).optional(),
  maxWake: z.number().int().min(SWARM_LIMITS.minWake).max(SWARM_LIMITS.maxWake).optional(),
  writers: swarmChannelWritersSchema.optional(),
  wakeOnHumanWrite: z.boolean().optional(),
  archived: z.boolean().optional(),
})
export type DeploymentDefinitionSwarmChannel = z.infer<
  typeof deploymentDefinitionSwarmChannelSchema
>

export const swarmBudgetCadenceSchema = z.enum(['daily', 'weekly'])
export type SwarmBudgetCadence = z.infer<typeof swarmBudgetCadenceSchema>

export const swarmAccessLevelSchema = z.enum(['read', 'post', 'manage'])
export type SwarmAccessLevel = z.infer<typeof swarmAccessLevelSchema>

export const swarmTriggerActionSchema = z.enum(['message', 'task'])
export type SwarmTriggerAction = z.infer<typeof swarmTriggerActionSchema>

export const swarmInstructionsKindSchema = z.enum(['literal', 'ts'])
export type SwarmInstructionsKind = z.infer<typeof swarmInstructionsKindSchema>

export const deploymentDefinitionSwarmBudgetSchema = z.object({
  activations: z
    .number()
    .int()
    .min(SWARM_LIMITS.minBudgetActivations)
    .max(SWARM_LIMITS.maxBudgetActivations),
  cadence: swarmBudgetCadenceSchema.default('daily'),
})
export type DeploymentDefinitionSwarmBudget = z.infer<typeof deploymentDefinitionSwarmBudgetSchema>

export const deploymentDefinitionSwarmMemberSchema = z.object({
  id: uuidLike,
  name: z
    .string()
    .regex(
      SWARM_MEMBER_NAME_PATTERN,
      'Swarm member name must start with a lowercase letter and contain only lowercase letters, digits, and hyphens',
    ),
  agentId: uuidLike,
  agentName: z.string().min(1),
  profileName: z.string().min(1).optional(),
  description: z.string().min(1),
  channels: z.array(z.string().min(1)).default([]),
  canWake: z.array(z.string().min(1)).optional(),
  restMs: z.number().int().min(SWARM_LIMITS.minRestMs).default(SWARM_LIMITS.defaultRestMs),
  retries: z
    .number()
    .int()
    .min(SWARM_LIMITS.minRetries)
    .max(SWARM_LIMITS.maxRetries)
    .default(SWARM_LIMITS.defaultRetries),
  tasks: z.boolean().optional(),
})
export type DeploymentDefinitionSwarmMember = z.infer<typeof deploymentDefinitionSwarmMemberSchema>

export const deploymentDefinitionSwarmSchema = z
  .object({
    id: uuidLike,
    name: resourceNameSchema,
    label: z.string(),
    description: z.string().optional(),
    objective: z.string().optional(),
    goalNames: z.array(z.string().min(1)).default([]),
    instructionsCode: z.string().optional(),
    instructionsKind: swarmInstructionsKindSchema.optional(),
    channels: z.array(z.string().min(1)).default([]),
    channelConfigs: z.array(deploymentDefinitionSwarmChannelSchema).default([]),
    tasks: z.boolean().default(true),
    pollIntervalMs: z.number().int().min(SWARM_LIMITS.minPollMs).nullable().default(null),
    enabled: z.boolean().default(true),
    budget: deploymentDefinitionSwarmBudgetSchema.optional(),
    members: z
      .array(deploymentDefinitionSwarmMemberSchema)
      .min(SWARM_LIMITS.minMembers)
      .max(SWARM_LIMITS.maxMembers),
  })
  .superRefine((swarm, ctx) => {
    const seenMembers = new Set<string>()

    for (const [index, member] of swarm.members.entries()) {
      if (seenMembers.has(member.name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['members', index, 'name'],
          message: `Duplicate member name "${member.name}"`,
        })
      }

      seenMembers.add(member.name)
    }

    for (const [index, member] of swarm.members.entries()) {
      for (const [wakeIndex, target] of (member.canWake ?? []).entries()) {
        if (target === member.name) {
          ctx.addIssue({
            code: 'custom',
            path: ['members', index, 'canWake', wakeIndex],
            message: `Member "${member.name}" canWake cannot reference itself`,
          })
        } else if (!seenMembers.has(target)) {
          ctx.addIssue({
            code: 'custom',
            path: ['members', index, 'canWake', wakeIndex],
            message: `Member "${member.name}" canWake references unknown member "${target}"`,
          })
        }
      }
    }

    const seenChannels = new Set<string>()

    for (const [index, channel] of swarm.channelConfigs.entries()) {
      if (seenChannels.has(channel.name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['channelConfigs', index, 'name'],
          message: `Duplicate channel config "${channel.name}"`,
        })
      }

      seenChannels.add(channel.name)
    }

    if (swarm.instructionsCode !== undefined && swarm.instructionsKind === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['instructionsKind'],
        message: 'instructionsKind is required when instructionsCode is set',
      })
    }
  })

export type DeploymentDefinitionSwarm = z.infer<typeof deploymentDefinitionSwarmSchema>
