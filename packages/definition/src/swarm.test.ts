import { describe, expect, test } from 'bun:test'

import { parseDeploymentDefinition } from './deployment-definition'

const AGENT_ID = '11111111-1111-4111-8111-111111111111'
const GOAL_ID = '22222222-2222-4222-8222-222222222222'
const SWARM_ID = '33333333-3333-4333-8333-333333333333'
const MEMBER_ID = '44444444-4444-4444-8444-444444444444'
const WEBHOOK_ID = '55555555-5555-4555-8555-555555555555'
const TRIGGER_ID = '66666666-6666-4666-8666-666666666666'
const CHANNEL_ID = '77777777-7777-4777-8777-777777777777'
const WORKFLOW_ID = '88888888-8888-4888-8888-888888888888'
const NODE_ID = '99999999-9999-4999-8999-999999999999'
const CONTRACT_HASH = 'a'.repeat(64)

function baseSwarmDefinition() {
  return {
    agentBlocks: [
      {
        id: AGENT_ID,
        name: 'ar_specialist',
        provider: 'openrouter' as const,
        model: 'anthropic/claude-sonnet-4.6',
        tools: ['recover_invoice'],
        roles: [{ name: 'outreach' }],
      },
    ],
    goals: [
      {
        id: GOAL_ID,
        name: 'recover_invoice',
        label: 'Recover invoice',
        executorKind: 'agent' as const,
        executorName: 'ar_specialist',
        executorId: AGENT_ID,
        ensure: [{ name: 'done', checkCode: 'return true' }],
        contractHash: CONTRACT_HASH,
      },
    ],
    swarms: [
      {
        id: SWARM_ID,
        name: 'collections_team',
        label: 'Collections Team',
        goalNames: ['recover_invoice'],
        channels: ['overdue', 'escalations'],
        members: [
          {
            id: MEMBER_ID,
            name: 'collector',
            agentId: AGENT_ID,
            agentName: 'ar_specialist',
            profileName: 'outreach',
            description: 'Follows up on overdue invoices',
            channels: ['overdue'],
          },
        ],
      },
    ],
    webhooks: [
      {
        id: WEBHOOK_ID,
        name: 'stripe_hook',
        label: 'Stripe hook',
      },
    ],
    triggers: [
      {
        id: TRIGGER_ID,
        name: 'on_overdue',
        resourceType: 'webhook' as const,
        resourceId: WEBHOOK_ID,
        swarmId: SWARM_ID,
        swarmName: 'collections_team',
        swarmChannel: 'overdue',
        swarmAction: 'task' as const,
      },
    ],
    channelBlocks: [
      {
        id: CHANNEL_ID,
        name: 'ar_slack',
        label: 'AR Slack',
        platform: 'slack' as const,
        swarm: 'collections_team',
        swarmChannel: 'overdue',
      },
    ],
    workflows: [
      {
        id: WORKFLOW_ID,
        name: 'notify_team',
        label: 'Notify team',
        nodes: [
          {
            id: NODE_ID,
            name: 'root',
            type: 'swarm',
            label: 'Notify',
            isRoot: true,
            config: {
              type: 'swarm' as const,
              swarm: 'collections_team',
              channel: 'escalations',
              action: 'create_task' as 'post' | 'create_task',
              for: 'collector',
              text: 'Follow up ASAP',
            },
          },
        ],
        edges: [],
      },
    ],
    policies: [
      {
        grants: [
          {
            effect: 'allow' as const,
            role: 'finance',
            swarm: 'collections_team',
          },
        ],
      },
    ],
  }
}

describe('deploymentDefinitionSwarmSchema', () => {
  test('parses valid swarm definition and applies confirmed defaults', () => {
    const parsed = parseDeploymentDefinition(baseSwarmDefinition())
    expect(parsed.success).toBe(true)

    if (!parsed.success) {
      return
    }

    const swarm = parsed.data.swarms[0]!
    expect(swarm.enabled).toBe(true)
    expect(swarm.tasks).toBe(true)
    expect(swarm.pollIntervalMs).toBeNull()
    expect(swarm.members[0]?.restMs).toBe(30_000)
    expect(swarm.members[0]?.retries).toBe(2)

    const grant = parsed.data.policies?.[0]?.grants[0]
    expect(grant && 'swarm' in grant ? grant.access : undefined).toBe('post')
  })

  test('defaults swarms to empty array when omitted', () => {
    const parsed = parseDeploymentDefinition({
      webhooks: [{ id: WEBHOOK_ID, name: 'hook', label: 'Hook' }],
    })

    expect(parsed.success).toBe(true)

    if (parsed.success) {
      expect(parsed.data.swarms).toEqual([])
    }
  })

  test('rejects invalid member agent, profile, goal, and duplicate member names', () => {
    const bad = baseSwarmDefinition()
    bad.swarms[0]!.goalNames = ['unknown_goal']

    bad.swarms[0]!.members.push({
      id: '44444444-4444-4444-8444-444444444445',
      name: 'collector',
      agentId: AGENT_ID,
      agentName: 'ar_specialist',
      profileName: 'missing_profile',
      description: 'Dup',
      channels: [],
    })

    const parsed = parseDeploymentDefinition(bad)
    expect(parsed.success).toBe(false)

    if (!parsed.success) {
      const msgs = parsed.error.issues.map((i) => i.message)
      expect(msgs.some((m) => m.includes('Duplicate member name'))).toBe(true)
      expect(msgs.some((m) => m.includes('unknown goal'))).toBe(true)
      expect(msgs.some((m) => m.includes('unknown profile'))).toBe(true)
    }
  })

  test('enforces cross-block constraints on triggers, channels, workflow swarm nodes, and policies', () => {
    const badTrigger = baseSwarmDefinition()

    badTrigger.triggers[0] = {
      ...badTrigger.triggers[0]!,
      workflowId: WORKFLOW_ID,
    } as (typeof badTrigger.triggers)[number]

    expect(parseDeploymentDefinition(badTrigger).success).toBe(false)

    const badChannel = baseSwarmDefinition()

    badChannel.channelBlocks[0] = {
      ...badChannel.channelBlocks[0]!,
      agent: 'ar_specialist',
    } as (typeof badChannel.channelBlocks)[number]

    expect(parseDeploymentDefinition(badChannel).success).toBe(false)

    const badNodeFor = baseSwarmDefinition()

    badNodeFor.workflows[0]!.nodes[0]!.config = {
      type: 'swarm',
      swarm: 'collections_team',
      channel: 'escalations',
      action: 'post',
      for: 'collector',
      text: 'hi',
    }

    expect(parseDeploymentDefinition(badNodeFor).success).toBe(false)

    const badPolicy = baseSwarmDefinition()

    badPolicy.policies[0]!.grants[0] = {
      effect: 'allow',
      role: 'finance',
      swarm: 'nonexistent',
    }

    expect(parseDeploymentDefinition(badPolicy).success).toBe(false)
  })
})
