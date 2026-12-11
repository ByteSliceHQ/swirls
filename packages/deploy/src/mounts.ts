/**
 * Several directories lowered as one program.
 *
 * Each mount is a directory of files with an id the host chooses. The mounts
 * share one namespace (a block in one may name a block in another), but each
 * keeps its own skills and its own `@ts` files and operation scripts: a file
 * can reach only files in its own mount.
 */
import { join } from 'pathe'

import type { DeploymentSourceFileContent } from '@swirls/definition/deployment-source-schemas'
import type { LanguageHost, SourceRange, SwirlsFile } from '@swirls/language'
import { parse, resolveTsRefFullPath, validate, validateTsFileRefs } from '@swirls/language'
import {
  buildWorkspaceResourceIndex,
  collectSwirlsFiles,
  type WorkspaceResourceIndex,
} from '@swirls/language/workspace'

import { buildDefinitionPayloadWithSites, type DeclSite, mergeMounts } from './bundle'
import { base64 } from './bytes'
import { canonicalizeForStableJson } from './canonical-json'
import { createSiteIds, sourcePathOf } from './ids-sites'
import type { LowerStage } from './lower'
import { buildDeploymentSourceManifestV2, type DeploymentSourceManifestV2 } from './manifest-v2'
import {
  confineTo,
  contentBytes,
  createMountFs,
  decodeUtf8,
  decodeUtf8Lenient,
  isWithin,
  MOUNTS_ROOT,
  type MountFileSystem,
  mountDirectory,
} from './mount-fs'
import { sha256Hex } from './sha256'
import { collectReferencedSkillBlocksFromAst } from './skills/collect-skill-files'
import { resolveSkillTree } from './skills/resolve-skill'
import type { DeploymentSkillFilesBundle } from './skills/types'
import { computeDeploymentSourceFingerprint } from './source-files'

/** The default skills root of a mount: `<root>/<skill>/SKILL.md`. */
export const MOUNT_SKILLS_ROOT = '.agents/skills'

/** A mount's files: posix path relative to the mount, to text or bytes. */
export type SwirlsMountFiles =
  | ReadonlyMap<string, string | Uint8Array>
  | Readonly<Record<string, string | Uint8Array>>

export interface SwirlsMount {
  /**
   * Chosen by the host, unique among the mounts of one call, at least one character.
   * It names the mount in every output and never appears in the definition.
   */
  readonly id: string
  /**
   * Every file of the mount the lowering may read: `.swirls` files, the `.ts.swirls`
   * files and operation scripts they reference, and the files under `skillsRoot`.
   * `.swirls`, `.ts.swirls` and operation scripts must be UTF-8 text; given as bytes
   * they are decoded strictly. Skill files are kept byte for byte.
   */
  readonly files: SwirlsMountFiles
  /** Mount-relative directory holding the mount's skills. Defaults to `MOUNT_SKILLS_ROOT`. */
  readonly skillsRoot?: string
}

export interface LowerMountsOptions {
  /** As `LowerOptions.host`. */
  readonly host?: LanguageHost
  /**
   * Makes the id of every resource, node, edge and connection. `site` names what the id
   * is for and is unique within one call; `mount` is the mount that declares it.
   * Defaults to a UUIDv7 that ignores both. Every id must be a UUID.
   */
  readonly newId?: (site: string, mount: string) => string
}

/** A place in one mount. */
export interface MountSite {
  readonly mount: string
  readonly path: string
  readonly range?: SourceRange
}

export interface MountDiagnostic {
  readonly severity: 'error' | 'warning'
  readonly stage: LowerStage
  readonly message: string
  /** The mount, when the diagnostic belongs to one. */
  readonly mount?: string
  /** Mount-relative. */
  readonly path?: string
  readonly range?: SourceRange
  /** Other places the same problem is at: every other declaration of a duplicate name. */
  readonly related?: readonly MountSite[]
}

export interface MountSourceFile extends DeploymentSourceFileContent {
  readonly mount: string
}

export interface MountSkillFiles extends DeploymentSkillFilesBundle {
  /** The mount whose skills root the files were read from: the mount that declares the skill block. */
  readonly mount: string
}

export interface MountFingerprint {
  readonly mount: string
  /** SHA-256 over the mount's `.swirls` and `.ts.swirls` files. */
  readonly sources: string
  /** SHA-256 over every file under the mount's skills root. */
  readonly skills: string
}

export interface LowerMountsResult {
  readonly ok: boolean
  /** As `LowerResult.definition`. Carries no mount id and no path. */
  readonly definition: Record<string, unknown> | null
  readonly diagnostics: MountDiagnostic[]
  /** Every `.swirls` and `.ts.swirls` file of every mount, sorted by mount id then path. */
  readonly sourceFiles: MountSourceFile[]
  /** Files of each skill an agent uses, by skill block, sorted by block name. */
  readonly skillFiles: MountSkillFiles[]
  /** Null when `ok` is false. */
  readonly manifest: DeploymentSourceManifestV2 | null
  /** SHA-256 over every mount's id, sources and skills. Filled when `ok` is false too. */
  readonly fingerprint: string
  /** Sorted by mount id. */
  readonly mounts: MountFingerprint[]
  readonly ast: SwirlsFile | null
}

const IGNORE_DIRS = new Set(['node_modules', '__fixtures__'])

interface PreparedMount {
  readonly id: string
  readonly dir: string
  readonly skillsRoot: string
  /** Usable files only, mount-relative path to content. */
  readonly files: Map<string, string | Uint8Array>
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Code-unit order: the same in every locale. */
function compareIds(a: string, b: string): number {
  if (a < b) {
    return -1
  }

  return a > b ? 1 : 0
}

/** Why a mount-relative path cannot be used, or null. */
function pathProblem(path: string): string | null {
  if (path.length === 0) {
    return 'is empty'
  }

  if (path.includes('\\')) {
    return 'holds a backslash; use "/"'
  }

  if (path.startsWith('/')) {
    return 'is absolute; give it relative to the mount'
  }

  const parts = path.split('/')

  if (parts.some((part) => part === '')) {
    return 'has an empty segment'
  }

  if (parts.some((part) => part === '.' || part === '..')) {
    return 'holds a "." or ".." segment'
  }

  return null
}

function isSourcePath(path: string): boolean {
  const parts = path.split('/')
  const name = parts.at(-1) ?? ''

  return name.endsWith('.swirls') && !parts.slice(0, -1).some((part) => IGNORE_DIRS.has(part))
}

function entriesOf(files: SwirlsMountFiles): Array<[string, unknown]> {
  return files instanceof Map ? [...files] : Object.entries(files)
}

/** A `@ts` file or operation script one `.swirls` file references, and where. */
function fileReferences(ast: SwirlsFile): Array<{ ref: string; range: SourceRange }> {
  const refs: Array<{ ref: string; range: SourceRange }> = []

  const visitNodes = (nodes: SwirlsFile['workflows'][number]['nodes']) => {
    for (const node of nodes) {
      for (const cv of Object.values(node.configFields)) {
        if (cv.kind === 'ts_file_ref') {
          refs.push({ ref: cv.path, range: cv.pathRange })
        }
      }

      if (node.subgraph?.nodes) {
        visitNodes(node.subgraph.nodes)
      }
    }
  }

  for (const stream of ast.streams ?? []) {
    for (const version of stream.versions ?? []) {
      for (const cv of [version.condition, version.prepare]) {
        if (cv?.kind === 'ts_file_ref') {
          refs.push({ ref: cv.path, range: cv.pathRange })
        }
      }
    }
  }

  for (const workflow of ast.workflows) {
    visitNodes(workflow.nodes)
  }

  for (const migration of ast.migrations ?? []) {
    if (migration.operation?.kind === 'ts_file_ref') {
      refs.push({ ref: migration.operation.path, range: migration.operation.pathRange })
    }
  }

  for (const operation of ast.operations ?? []) {
    if (operation.command?.path !== undefined) {
      refs.push({ ref: operation.command.path, range: operation.command.range })
    }
  }

  for (const swarm of ast.swarms ?? []) {
    if (swarm.instructions?.kind === 'ts_file_ref') {
      refs.push({ ref: swarm.instructions.path, range: swarm.instructions.pathRange })
    }
  }

  return refs.filter((entry) => entry.ref.trim() !== '')
}

function describeSite(site: DeclSite, from: string): string {
  return site.mount === from ? site.path : `${site.path} (in mount ${site.mount})`
}

function fingerprintOf(mounts: readonly MountFingerprint[]): string {
  const payload = {
    v: 1,
    mounts: mounts.map((mount) => ({
      id: mount.mount,
      sources: mount.sources,
      skills: mount.skills,
    })),
  }

  return sha256Hex(JSON.stringify(canonicalizeForStableJson(payload)))
}

function fingerprintMount(mount: PreparedMount): MountFingerprint {
  const hashed = (paths: string[]) =>
    computeDeploymentSourceFingerprint(
      paths.map((path) => ({
        path,
        sha256: sha256Hex(contentBytes(mount.files.get(path) ?? '')),
      })),
    )

  const paths = [...mount.files.keys()]

  return {
    mount: mount.id,
    sources: hashed(paths.filter(isSourcePath)),
    skills: hashed(paths.filter((path) => isWithin(mount.skillsRoot, path))),
  }
}

/**
 * Lower several directories into one deployment definition.
 *
 * The mounts are one program: a name is unique per kind across every mount,
 * and a block may reference a block of another mount by name. A file may read
 * only files of its own mount (`@ts` files, operation scripts), and each skill
 * is read from the skills root of the mount that declares its `skill` block.
 *
 * Nothing is read from disk or from the environment, and nothing is thrown for
 * a problem in the inputs: every problem is a diagnostic that names its mount.
 */
export function lowerSwirlsMounts(
  mounts: readonly SwirlsMount[],
  options: LowerMountsOptions = {},
): LowerMountsResult {
  const diagnostics: MountDiagnostic[] = []
  const prepared: PreparedMount[] = []
  const seenIds = new Set<string>()

  const error = (stage: LowerStage, message: string, at: Partial<MountSite> = {}) => {
    diagnostics.push({
      severity: 'error',
      stage,
      message,
      ...(at.mount !== undefined ? { mount: at.mount } : {}),
      ...(at.path !== undefined ? { path: at.path } : {}),
      ...(at.range !== undefined ? { range: at.range } : {}),
    })
  }

  // 1. Mounts.
  for (const [index, mount] of mounts.entries()) {
    const id: unknown = mount.id

    if (typeof id !== 'string' || id.length === 0) {
      error(
        'mount',
        `Mount ${index + 1} has no id: give each mount an id of at least one character`,
      )

      continue
    }

    if (seenIds.has(id)) {
      error('mount', `Mount id "${id}" is given more than once: each mount needs its own id`, {
        mount: id,
      })
    }

    seenIds.add(id)

    let skillsRoot = mount.skillsRoot ?? MOUNT_SKILLS_ROOT

    if (skillsRoot.endsWith('/')) {
      skillsRoot = skillsRoot.slice(0, -1)
    }

    const rootProblem = pathProblem(skillsRoot)

    if (rootProblem !== null) {
      error(
        'mount',
        `skillsRoot "${mount.skillsRoot ?? ''}" ${rootProblem}: it must be a relative directory under the mount`,
        { mount: id },
      )
    }

    const files = new Map<string, string | Uint8Array>()

    for (const [path, content] of entriesOf(mount.files ?? {})) {
      const problem = pathProblem(path)

      if (problem !== null) {
        error('mount', `File path "${path}" ${problem}`, { mount: id, path })
        continue
      }

      if (typeof content !== 'string' && !(content instanceof Uint8Array)) {
        error('mount', 'A file must be text or bytes', { mount: id, path })
        continue
      }

      files.set(path, content)
    }

    for (const path of files.keys()) {
      const parts = path.split('/')

      for (let end = 1; end < parts.length; end++) {
        const ancestor = parts.slice(0, end).join('/')

        if (files.has(ancestor)) {
          error('mount', `"${ancestor}" is a file and also a directory of "${path}"`, {
            mount: id,
            path: ancestor,
          })
        }
      }
    }

    prepared.push({ id, dir: mountDirectory(index), skillsRoot, files })
  }

  const fingerprints = prepared.map(fingerprintMount).sort((a, b) => compareIds(a.mount, b.mount))
  const fingerprint = fingerprintOf(fingerprints)

  const sourceFiles: MountSourceFile[] = [...prepared]
    .sort((a, b) => compareIds(a.id, b.id))
    .flatMap((mount) =>
      [...mount.files.keys()]
        .filter(isSourcePath)
        .sort((a, b) => a.localeCompare(b))
        .map((path) => {
          const content = mount.files.get(path) ?? ''
          const bytes = contentBytes(content)

          return {
            mount: mount.id,
            path,
            content: decodeUtf8Lenient(content),
            size: bytes.byteLength,
            sha256: sha256Hex(bytes),
          }
        }),
    )

  const failed = (): LowerMountsResult => ({
    ok: false,
    definition: null,
    diagnostics,
    sourceFiles,
    skillFiles: [],
    manifest: null,
    fingerprint,
    mounts: fingerprints,
    ast: null,
  })

  if (diagnostics.length > 0) {
    return failed()
  }

  // 2. One file system, every mount under its own internal directory (there with no file in it).
  const all = new Map<string, string | Uint8Array>()

  for (const mount of prepared) {
    for (const [path, content] of mount.files) {
      all.set(`${mount.dir}/${path}`, content)
    }
  }

  const fs: MountFileSystem = createMountFs(all, [
    MOUNTS_ROOT,
    ...prepared.map((mount) => mount.dir),
  ])

  let workspace: WorkspaceResourceIndex

  // 3. One workspace index over every mount, so names resolve across them.
  // 4. Each `.swirls` file parsed and checked, reading only its own mount.
  try {
    workspace = buildWorkspaceResourceIndex({ cwd: MOUNTS_ROOT, fileSystem: fs })

    for (const mount of prepared) {
      const confined = confineTo(fs, mount.dir)

      for (const path of collectSwirlsFiles({ cwd: mount.dir, fileSystem: confined })) {
        const fullPath = join(mount.dir, path)
        const text = decodeUtf8(mount.files.get(path) ?? '')

        if (text === null) {
          error('parse', `"${path}" is not UTF-8 text`, { mount: mount.id, path })
          continue
        }

        const parsed = parse(text)

        if (parsed.errors.length > 0) {
          for (const problem of parsed.errors) {
            error('parse', problem.message, { mount: mount.id, path, range: problem.range })
          }

          continue
        }

        const found = [
          ...validate(parsed.ast, { workspace, host: options.host }),
          ...validateTsFileRefs(parsed.ast, {
            swirlsFilePath: fullPath,
            // A reference outside the mount is reported below, not as "not found".
            existsSync: (target) => !isWithin(mount.dir, target) || confined.existsSync(target),
          }),
        ]

        for (const diagnostic of found) {
          diagnostics.push({
            severity: diagnostic.severity === 'warning' ? 'warning' : 'error',
            stage: 'validate',
            message: diagnostic.message,
            mount: mount.id,
            path,
            range: diagnostic.range,
          })
        }

        for (const { ref, range } of fileReferences(parsed.ast)) {
          if (!isWithin(mount.dir, resolveTsRefFullPath(fullPath, ref))) {
            error(
              'validate',
              `"${ref}" is outside this directory: a file may reference only files in its own mount`,
              { mount: mount.id, path, range },
            )
          }
        }
      }
    }
  } catch (thrown) {
    error('validate', messageOf(thrown))

    return failed()
  }

  if (diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    return failed()
  }

  // 5. Merge, collecting every duplicate at every site. Mounts merge in id order.
  let merged: SwirlsFile

  try {
    const result = mergeMounts(
      [...prepared]
        .sort((a, b) => compareIds(a.id, b.id))
        .map((mount) => ({ id: mount.id, dir: mount.dir, fileSystem: confineTo(fs, mount.dir) })),
      { host: options.host, workspace },
    )

    for (const failure of result.fileErrors) {
      error('merge', failure.error.message, { mount: failure.mount, path: failure.path })
    }

    for (const duplicate of result.duplicates) {
      for (const site of duplicate.sites) {
        const others = duplicate.sites.filter((other) => other !== site)

        diagnostics.push({
          severity: 'error',
          stage: 'merge',
          message: `Duplicate ${duplicate.kind} name "${duplicate.name}": also declared in ${others
            .map((other) => describeSite(other, site.mount))
            .join(', ')}.`,
          mount: site.mount,
          path: site.path,
          ...(site.range !== undefined ? { range: site.range } : {}),
          related: others.map((other) => ({
            mount: other.mount,
            path: other.path,
            ...(other.range !== undefined ? { range: other.range } : {}),
          })),
        })
      }
    }

    // 7. Every file that declares a version declares the same one.
    if (new Set(result.versions.map((entry) => entry.version)).size > 1) {
      for (const entry of result.versions) {
        const others = result.versions.filter((other) => other.version !== entry.version)
        const byVersion = new Map<number, string[]>()

        for (const other of others) {
          byVersion.set(other.version, [
            ...(byVersion.get(other.version) ?? []),
            describeSite(other, entry.mount),
          ])
        }

        const rest = [...byVersion]
          .map(
            ([version, paths]) =>
              `${paths.join(', ')} ${paths.length === 1 ? 'declares' : 'declare'} ${version}`,
          )
          .join('; ')

        diagnostics.push({
          severity: 'error',
          stage: 'merge',
          message: `declares version ${entry.version}, and ${rest}`,
          mount: entry.mount,
          path: entry.path,
          related: others.map((other) => ({ mount: other.mount, path: other.path })),
        })
      }
    }

    merged = result.merged
  } catch (thrown) {
    error('merge', messageOf(thrown))

    return failed()
  }

  if (diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    return failed()
  }

  // 8. The definition, every id from its site.
  let definition: Record<string, unknown>

  try {
    const built = buildDefinitionPayloadWithSites(merged, createSiteIds(options.newId))

    if (built.parseError) {
      for (const issue of built.parseError.issues) {
        const where = issue.path.map(String).join('.')

        error('definition', where === '' ? issue.message : `${where}: ${issue.message}`)
      }

      return failed()
    }

    definition = built.definition
  } catch (thrown) {
    error('lower', messageOf(thrown))

    return failed()
  }

  // 9. Skills, each read from the mount that declares its block.
  const skillFiles: MountSkillFiles[] = []

  try {
    const byId = new Map(prepared.map((mount) => [mount.id, mount]))
    const seenBlocks = new Set<string>()

    for (const block of collectReferencedSkillBlocksFromAst(merged)) {
      if (seenBlocks.has(block.name)) {
        continue
      }

      seenBlocks.add(block.name)

      const decl = merged.skill.find((skill) => skill.name === block.name)
      const mount = byId.get(block.sourceMount ?? '')
      const declPath = sourcePathOf(decl)

      const at: Partial<MountSite> = {
        ...(mount !== undefined ? { mount: mount.id } : {}),
        ...(declPath !== undefined ? { path: declPath } : {}),
        ...(decl?.range !== undefined ? { range: decl.range } : {}),
      }

      const skillName = block.skillName.trim()

      if (!skillName) {
        error('lower', `Skill block "${block.name}" requires a non-empty skill name`, at)
        continue
      }

      if (mount === undefined) {
        error('lower', `Skill block "${block.name}" has no mount`, at)
        continue
      }

      try {
        const files = resolveSkillTree(fs, mount.dir, skillName, mount.skillsRoot)

        skillFiles.push({
          mount: mount.id,
          blockName: block.name,
          skillName,
          files: files.map((file) => ({
            path: file.path,
            contentBase64: base64(file.bytes),
            size: file.bytes.byteLength,
          })),
        })
      } catch (thrown) {
        error('lower', messageOf(thrown), at)
      }
    }
  } catch (thrown) {
    error('lower', messageOf(thrown))
  }

  if (diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    return failed()
  }

  skillFiles.sort((a, b) => compareIds(a.blockName, b.blockName))

  // 10. Manifest v2.
  let manifest: DeploymentSourceManifestV2

  try {
    manifest = buildDeploymentSourceManifestV2({
      definition,
      ast: merged,
      mounts: fingerprints.map((mount) => ({
        id: mount.mount,
        sources: mount.sources,
        skills: mount.skills,
      })),
      files: sourceFiles.map((file) => ({
        mount: file.mount,
        path: file.path,
        size: file.size,
        sha256: file.sha256,
      })),
      fingerprint,
    })
  } catch (thrown) {
    error('lower', messageOf(thrown))

    return failed()
  }

  return {
    ok: true,
    definition,
    diagnostics,
    sourceFiles,
    skillFiles,
    manifest,
    fingerprint,
    mounts: fingerprints,
    ast: merged,
  }
}
