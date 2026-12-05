# @swirls/deploy

## 0.5.0

### Minor Changes

- e7a0b16: Add the `audio` ai kind, and define the options each ai kind takes.

  - An `ai` node may have `kind: audio`. The node synthesizes speech from its prompt, which is the text to speak, and outputs one file handle (`swirls.file`). Before, `kind: audio` was refused as an invalid ai kind. The kinds are now `text`, `object`, `image`, `audio`, `video` and `embed`.
  - The diagnostic for an invalid ai kind lists the kinds from `aiKindSchema`, so it names `audio`.
  - The options of each kind have a schema in the definition, beside `aiImageOptionsSchema`: `aiAudioOptionsSchema` (`voice`, `format`, `speed`, `instructions`), `aiVideoOptionsSchema` (`duration`, `resolution`, `aspectRatio`, `size`, `audio`, `seed`) and `aiEmbedOptionsSchema` (`dimensions`), with the types `AIImageOptions`, `AIAudioOptions`, `AIVideoOptions` and `AIEmbedOptions`. `text` and `object` take no options.
  - `aiImageOptionsSchema` gains `resolution`, `quality`, `format` (`png`, `jpeg` or `webp`), `background` (`auto`, `transparent` or `opaque`) and `seed`. Its `n` is now an integer from 1 to 10, and the schema is strict: it refuses a key it does not list, as the three new schemas do.
  - Lowering is unchanged: a node's `options` reach the definition as written, and `aiNodeConfigSchema` keeps them as an open record. This package does not export the option schemas.
  - `audio` adds no credit tier. `AIModelTier` and `NODE_CREDIT_POLICIES` are unchanged.

- e7a0b16: Record which fields of a node's `review:` block were written as code, and add the `email` and `file` content kinds.

  - A review's `title`, `description`, `content`, `approvedOutput` or `rejectedOutput` written as `@ts { … }` or `@sql { … }` now has an entry in the node's `configValueKinds`, under `review.<field>` (`review.content`, `review.title`, …). Before, a review field written as code lowered to a plain string with no entry, so a runtime could not tell it from a literal and showed the source text. A review field with no entry is the value as written. Entries for `config` fields are unchanged.
  - `buildConfigValueKindsFromNodeDecl` takes the lowered `reviewConfig` and the parser's `reviewConfigKinds`; both are optional.
  - The definition fingerprint of a workflow that reviews with code changes, because the kinds are part of it.
  - The content envelope (`Content`) gains `{ kind: 'email', to, subject, from?, cc?, bcc?, replyTo?, text?, html? }` and `{ kind: 'file', file, alt? }`, where `file` is a `swirls.file` handle.
  - A file blob, `{ kind: 'swirls.blob', mediaType, name }` with exactly one of `base64` or `text`, is defined beside the file handle: what a node returns to have bytes stored as a file.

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
