# @swirls/deploy

## 0.4.0

### Minor Changes

- 8d1c430: Record `configValueKinds` for every config field written as `@ts` or `@sql`, on every node type. Before, only a fixed list of string fields got a kind, so a field like an http node's `headers: @ts { … }` reached the runtime as a literal code string. A field with no entry is now always the value as written, so plain literals are no longer listed, and the `EXECUTABLE_STRING_FIELDS` export is removed.

## 0.3.0

### Minor Changes

- e7315ee: Add the `goal` DSL primitive (`input`, `output`, `by`, `invariant`, `ensure`, `optimize`, `budget`, and deployment `contractHash`) and refactor `trigger`, `playbook`, `policy`, `mock`, `workflow`, and `agent` to compose cleanly with goals.

## 0.2.0

### Minor Changes

- 143369e: Lower several directories as one program with `lowerSwirlsMounts`.

  - `lowerSwirlsMounts(mounts, options)` takes directories (mounts), each a map of path to text or bytes with an id the host chooses, and lowers them into one definition. A block may name a block of another mount; names stay unique per kind across all of them. Every diagnostic, source file and skill bundle names its mount.
  - Each mount keeps its own skills (`skillsRoot`, `.agents/skills` by default) and its own `@ts` files and operation scripts: a reference that leaves the mount is reported as outside this directory. A skill is read from the mount that declares its `skill` block.
  - Every duplicate name is reported at each declaration, with `related` listing the others.
  - Skill files may be binary: they are kept byte for byte.
  - A mount that holds no file contributes nothing; with no file in any mount the result is the definition's own refusal of an empty program.
  - Manifest v2 (`DeploymentSourceManifestV2`, `parseDeploymentSourceManifestV2`) places every named block kind, including computers, queries, operations, roles, mocks and playbooks, with its mount.
  - A fingerprint per mount covers its sources and every file under its skills root, and the result's `fingerprint` combines them.
  - `newId(site, mount)` receives a stable site for each id (`<kind>:<name>`, `workflow:<name>/node:<node>`, …), so a host can derive the same ids from the same sources.
  - `resolveSkillTree` takes an optional skills root.
  - `lowerSwirlsSources` is now the one-mount case of `lowerSwirlsMounts`.

  Breaking: a name declared twice now gives one diagnostic per declaration, each with a `path`, `range` and `related`, where it gave one diagnostic naming both files; files that declare different `version`s are refused; `LowerStage` gains `'mount'`.

## 0.1.0

### Minor Changes

- d8ded7b: Add `@swirls/deploy`, which lowers `.swirls` source files into a deployment definition.

  - `lowerSwirlsSources(files, options)` takes a project as a map of path to text and returns the definition, every diagnostic, the source files with their hashes and the skill files. It reads nothing from disk or the environment and does not throw on a problem in the sources.
  - The steps it runs are exported for a host that reads a directory: `mergeProjectSwirlsFiles`, `buildDeploymentDefinitionPayload`, `collectDeploymentSourceFiles`, `collectDeploymentSkillFiles` and the fingerprint functions.
  - Ids come from an injectable `newId`, a UUIDv7 by default.
