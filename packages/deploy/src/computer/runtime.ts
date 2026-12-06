/**
 * The parts of a `computer` block that shape a machine at run time but not
 * its software: the repositories it checks out, the hosts it may reach, and
 * how long it lives. None of them is part of the recipe hash, so changing one
 * never rebuilds the computer's software.
 */

import type {
  DeploymentDefinitionComputerBlock,
  DeploymentDefinitionComputerEgress,
  DeploymentDefinitionComputerRepo,
  DeploymentDefinitionComputerRepoRef,
} from '@swirls/definition/deployment-definition'
import {
  classifyRepoRef,
  type ComputerDecl,
  type ComputerEgressHost,
  type ComputerRepoDecl,
} from '@swirls/language'

function lowerRepoRef(
  ref: ComputerRepoDecl['ref'],
): DeploymentDefinitionComputerRepoRef | undefined {
  if (!ref) {
    return undefined
  }

  const { text, bare } = ref.value

  if (bare && text === 'deployed') {
    return { kind: 'deployed' }
  }

  if (bare && text === 'head') {
    return { kind: 'head' }
  }

  return classifyRepoRef(text) === 'commit'
    ? { kind: 'commit', sha: text }
    : { kind: 'branch', name: text }
}

/** One `repos:` entry with the language's defaults applied. */
export function lowerComputerRepo(entry: ComputerRepoDecl): DeploymentDefinitionComputerRepo {
  const ref = lowerRepoRef(entry.ref)

  return {
    repo:
      entry.repo.value.kind === 'self'
        ? { kind: 'self' }
        : { kind: 'named', name: entry.repo.value.name },
    ...(entry.path ? { path: entry.path.value } : {}),
    ...(ref ? { ref } : {}),
    access: entry.access?.value === 'change' ? 'change' : 'read',
    ...(entry.title ? { title: entry.title.value } : {}),
    depth: entry.depth?.value === 'full' ? 'full' : 'shallow',
    submodules: entry.submodules?.value ?? false,
    lfs: entry.lfs?.value ?? false,
  }
}

/**
 * One egress entry as the runtime reads it: the host, and each secret requests
 * to it may carry with the header it goes in (lower case) and its format
 * (`plain` when not written).
 */
export function lowerComputerEgress(entry: ComputerEgressHost): DeploymentDefinitionComputerEgress {
  return {
    host: entry.host,
    secrets: (entry.secrets ?? []).map((secret) => ({
      block: secret.block,
      variable: secret.variable,
      header: (secret.header ?? '').toLowerCase(),
      format: secret.format === 'bearer' ? 'bearer' : 'plain',
    })),
  }
}

/** The run-time fields of a computer block in the deployment definition. */
export function lowerComputerRuntime(
  computer: ComputerDecl,
): Pick<DeploymentDefinitionComputerBlock, 'repos' | 'egress' | 'idleSeconds' | 'keepSeconds'> {
  const idleSeconds = computer.idle?.seconds ?? undefined
  const keepSeconds = computer.keep?.seconds ?? undefined

  return {
    repos: (computer.repos ?? []).map(lowerComputerRepo),
    egress: (computer.egress ?? []).map(lowerComputerEgress),
    ...(idleSeconds !== undefined ? { idleSeconds } : {}),
    ...(keepSeconds !== undefined ? { keepSeconds } : {}),
  }
}
