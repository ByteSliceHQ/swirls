import type { DeploymentSourceFileContent } from '@swirls/definition/deployment-source-schemas'
import type { LanguageHost, SourceRange, SwirlsFile } from '@swirls/language'

import { lowerSwirlsMounts } from './mounts'
import type { DeploymentSkillFilesBundle } from './skills/types'
import { computeDeploymentSourceFingerprint } from './source-files'

/** Source files of one project: posix path relative to the project root, to text. */
export type SwirlsSources = ReadonlyMap<string, string> | Readonly<Record<string, string>>

export interface LowerOptions {
  /**
   * The runtime's provider catalog, `@openui` checker and harness catalog.
   * Without it those runtime-specific checks are skipped.
   */
  host?: LanguageHost
  /** Makes the id of every resource and node. Defaults to a UUIDv7. */
  newId?: () => string
}

/**
 * Which step reported a diagnostic: checking the inputs (`mount`: a path that
 * cannot be used), reading one file (`parse`, `validate`), combining the files
 * (`merge`: a name declared twice, versions that disagree), building the
 * definition (`lower`), or checking the built definition against its schema
 * (`definition`).
 */
export type LowerStage = 'mount' | 'parse' | 'validate' | 'merge' | 'lower' | 'definition'

export interface LowerDiagnostic {
  severity: 'error' | 'warning'
  stage: LowerStage
  message: string
  /** The source file, when the diagnostic belongs to one. */
  path?: string
  /** Where in `path`; lines and columns as the language reports them. */
  range?: SourceRange
  /** Other places the same problem is at: every other declaration of a duplicate name. */
  related?: { path: string; range?: SourceRange }[]
}

export interface LowerResult {
  /** True when a definition was built. Warnings do not make this false. */
  ok: boolean
  /**
   * The deployment definition as a JSON document, or null when `ok` is false.
   * It has passed `parseDeploymentDefinition`; call that for the typed value.
   */
  definition: Record<string, unknown> | null
  diagnostics: LowerDiagnostic[]
  /** Every `.swirls` file given, with its size and SHA-256, sorted by path. */
  sourceFiles: DeploymentSourceFileContent[]
  /** A stable hash of `sourceFiles`; the same sources always give the same value. */
  sourceFingerprint: string
  /** Files of each skill an agent uses, read from `.agents/skills/<name>/`. */
  skillFiles: DeploymentSkillFilesBundle[]
  /** The merged syntax tree the definition was built from, or null when `ok` is false. */
  ast: SwirlsFile | null
}

/** The id of the one mount `lowerSwirlsSources` lowers. */
const ONE_MOUNT = '.'

/**
 * Lower the source files of one project into a deployment definition.
 *
 * Nothing is read from disk or from the environment: the files given are the
 * whole project. A problem in the sources is returned as a diagnostic, not
 * thrown, so a caller can show every problem in every file at once.
 *
 * Besides `.swirls` files, pass the `.ts.swirls` files they reference and the
 * `.agents/skills/<name>/` files of any skill an agent uses.
 *
 * This is `lowerSwirlsMounts` over one mount.
 */
export function lowerSwirlsSources(files: SwirlsSources, options: LowerOptions = {}): LowerResult {
  const entries = files instanceof Map ? [...files] : Object.entries(files)
  const newId = options.newId

  const result = lowerSwirlsMounts(
    [
      {
        id: ONE_MOUNT,
        files: new Map(
          entries.map(([path, content]) => [path.replace(/\\/g, '/').replace(/^\/+/, ''), content]),
        ),
      },
    ],
    {
      host: options.host,
      newId: newId === undefined ? undefined : () => newId(),
    },
  )

  const sourceFiles = result.sourceFiles.map(({ mount: _mount, ...file }) => file)

  return {
    ok: result.ok,
    definition: result.definition,
    diagnostics: result.diagnostics.map((diagnostic) => ({
      severity: diagnostic.severity,
      stage: diagnostic.stage,
      message: diagnostic.message,
      ...(diagnostic.path !== undefined ? { path: diagnostic.path } : {}),
      ...(diagnostic.range !== undefined ? { range: diagnostic.range } : {}),
      ...(diagnostic.related !== undefined
        ? {
            related: diagnostic.related.map((site) => ({
              path: site.path,
              ...(site.range !== undefined ? { range: site.range } : {}),
            })),
          }
        : {}),
    })),
    sourceFiles,
    sourceFingerprint: computeDeploymentSourceFingerprint(sourceFiles),
    skillFiles: result.skillFiles
      .map(({ mount: _mount, ...bundle }) => bundle)
      .sort((a, b) => a.skillName.localeCompare(b.skillName)),
    ast: result.ast,
  }
}
