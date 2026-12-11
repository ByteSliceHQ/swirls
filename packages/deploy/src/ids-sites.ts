/**
 * Id sites: a stable string for each id the definition holds, so a host can
 * derive ids from what they are for instead of drawing them in call order.
 *
 * | What                         | Site                                              |
 * | ---------------------------- | ------------------------------------------------- |
 * | A named block of kind `k`    | `<k>:<name>`                                      |
 * | A workflow's node            | `workflow:<workflow>/node:<node>`                 |
 * | A workflow's edge            | `workflow:<workflow>/edge:<source>-><target>`     |
 * | A synthetic subgraph workflow| `workflow:<synthesized name>` (nodes, edges above)|
 * | A database's connection      | `database:<database>/connection:<connection>`     |
 * | A swarm's member             | `swarm:<swarm>/member:<member>`                   |
 *
 * A site that would repeat within one call gets `#2`, `#3`, … in call order.
 */
import { uuidv7 } from './ids'

/** Makes the id of one site, declared in `mount`. */
export type SiteIds = (site: string, mount: string) => string

/**
 * Wrap a host's `newId(site, mount)` so every site it receives is unique within
 * one call. Without one, ids are UUIDv7s drawn in call order and sites are
 * ignored.
 */
export function createSiteIds(newId?: (site: string, mount: string) => string): SiteIds {
  if (newId === undefined) {
    return () => uuidv7()
  }

  const used = new Map<string, number>()

  return (site, mount) => {
    const count = (used.get(site) ?? 0) + 1

    used.set(site, count)

    return newId(count === 1 ? site : `${site}#${count}`, mount)
  }
}

export function namedSite(kind: string, name: string): string {
  return `${kind}:${name}`
}

export function nodeSite(workflow: string, node: string): string {
  return `workflow:${workflow}/node:${node}`
}

export function edgeSite(workflow: string, source: string, target: string): string {
  return `workflow:${workflow}/edge:${source}->${target}`
}

export function connectionSite(database: string, connection: string): string {
  return `database:${database}/connection:${connection}`
}

export function swarmMemberSite(swarm: string, member: string): string {
  return `swarm:${swarm}/member:${member}`
}

/** The mount a declaration was marked with while merging, or `''`. */
export function sourceMountOf(decl: object | undefined): string {
  if (decl !== undefined && 'sourceMount' in decl && typeof decl.sourceMount === 'string') {
    return decl.sourceMount
  }

  return ''
}

/** The mount-relative file a declaration was marked with while merging. */
export function sourcePathOf(decl: object | undefined): string | undefined {
  if (decl !== undefined && 'sourcePath' in decl && typeof decl.sourcePath === 'string') {
    return decl.sourcePath
  }

  return undefined
}
