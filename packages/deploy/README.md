# @swirls/deploy

Lowers `.swirls` source files into a deployment definition: the JSON document a runtime stores and runs, described by `@swirls/definition`.

```ts
import { lowerSwirlsSources, swirlsHost } from '@swirls/deploy'

const result = lowerSwirlsSources(
  {
    'intake.swirls': source,
    'flows/normalize.swirls': other,
    'flows/lower-case.ts.swirls': code,
  },
  { host: swirlsHost },
)

if (!result.ok) {
  for (const d of result.diagnostics) {
    console.error(`${d.path ?? ''}:${d.range?.start.line ?? 0}: ${d.message}`)
  }
} else {
  store(result.definition, result.sourceFiles, result.skillFiles)
}
```

`lowerSwirlsSources` reads nothing from disk or from the environment. The files passed in are the whole project, keyed by posix path relative to the project root. A problem in the sources comes back as a diagnostic and is not thrown, so every problem in every file is reported at once.

## `lowerSwirlsSources(files, options?)`

| Argument        | Type                                              | Meaning                                                                                                                            |
| --------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `files`         | `Map<string, string>` or `Record<string, string>` | Path to text. Include `.swirls` files, the `.ts.swirls` files they reference, and `.agents/skills/<name>/` files of skills in use. |
| `options.host`  | `LanguageHost`                                    | The runtime's provider catalog, `@openui` checker and harness catalog. Without it those checks are skipped.                        |
| `options.newId` | `() => string`                                    | Makes the id of every resource and node. Defaults to a UUIDv7. Pass a counter for reproducible output.                             |

It returns a `LowerResult`:

| Field               | Meaning                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------- |
| `ok`                | True when a definition was built. Warnings do not make it false.                                        |
| `definition`        | The definition as a JSON document, or `null`. It has passed `parseDeploymentDefinition`.                |
| `diagnostics`       | `{ severity, stage, message, path?, range?, related? }` for every error and warning.                    |
| `sourceFiles`       | Each `.swirls` file with its size and SHA-256, sorted by path.                                          |
| `sourceFingerprint` | A stable hash of `sourceFiles`.                                                                         |
| `skillFiles`        | The files of each skill an agent uses, base64 encoded.                                                  |
| `ast`               | The merged syntax tree, or `null`. `buildDeploymentSourceManifest` takes it to map resources to source. |

A diagnostic's `stage` says which step reported it: `mount` for an input that cannot be used (an unusable path), `parse` and `validate` for one file, `merge` for combining files (a name declared twice, at each declaration with `related` naming the others, or files declaring different `version`s), `lower` for building the definition, and `definition` for the built document failing its schema.

`lowerSwirlsSources` is `lowerSwirlsMounts` over one mount, with the outputs in this shape.

## Fields written as code

In the definition, a node field written as `@ts { … }` or `@sql { … }` is a string like any literal: the body of the block. The node's `configValueKinds` records which fields were code, so a runtime evaluates by the kind and never by a list of fields it expects to be code. A field with no entry is the value as written.

| Field                                                                                   | Key in `configValueKinds`             |
| --------------------------------------------------------------------------------------- | ------------------------------------- |
| A field of `config` (`code`, `url`, `headers`, `to`, …)                                 | The field's name: `code`, `url`, …    |
| `title`, `description`, `content`, `approvedOutput`, `rejectedOutput` of `reviewConfig` | `review.<field>`: `review.content`, … |

```swirls
node gate {
  type: code
  code: @ts { return {} }
  review: {
    title: "Approve the draft"
    content: @ts { return { kind: "markdown", markdown: context.nodes.draft.output.body } }
  }
}
```

lowers to a node with `reviewConfig.title` and `reviewConfig.content` both strings and `configValueKinds: { code: 'ts', 'review.content': 'ts' }`. The title is a literal, so it has no entry. `content` written as code may return a string or a content envelope (`Content` in `@swirls/definition/schemas`); what is done with it is the runtime's part.

## AI nodes

An `ai` node lowers to a node whose `config` is `{ type: 'ai', kind, provider?, model?, prompt?, temperature?, maxTokens?, options? }`. `kind` fixes what the node outputs when it runs:

| `kind`   | The node outputs                                                                                                                             |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `text`   | A string.                                                                                                                                    |
| `object` | JSON matching the node's schema.                                                                                                             |
| `image`  | A stored file, as a file handle. A list of file handles when `options.n` is above 1.                                                         |
| `audio`  | Speech synthesized from the prompt, which is the text to speak. One file handle.                                                             |
| `video`  | One file handle.                                                                                                                             |
| `embed`  | One vector (`number[]`) when `prompt` returns a string. A list of vectors (`number[][]`), in order, when `prompt` returns a list of strings. |

A file handle is `{ kind: 'swirls.file', id, mediaType, name, size, sha256? }`.

`options` holds the options specific to the kind, as written. Every option is optional. `text` and `object` take none. A key not listed for a kind is unknown for that kind.

| `kind`  | Options                                                                                                                                                                                                                                                                                                                          |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `image` | `n` (integer, 1 to 10), `size` (string: `"1024x1024"`, or a tier such as `"2K"`), `aspectRatio` (string: `"16:9"`), `resolution` (string: `"1K"`, `"2K"`), `quality` (string: `"low"`, `"medium"`, `"high"`), `format` (`"png"`, `"jpeg"` or `"webp"`), `background` (`"auto"`, `"transparent"` or `"opaque"`), `seed` (integer) |
| `audio` | `voice` (string; voices are specific to the model, and most models require one), `format` (`"mp3"` or `"wav"`; the default is `mp3`), `speed` (number), `instructions` (string: tone, pacing, emotion)                                                                                                                           |
| `video` | `duration` (integer, in seconds), `resolution` (string: `"720p"`), `aspectRatio` (string), `size` (string: `"WIDTHxHEIGHT"`), `audio` (boolean: generate a sound track), `seed` (integer)                                                                                                                                        |
| `embed` | `dimensions` (integer)                                                                                                                                                                                                                                                                                                           |

```swirls
node speak {
  type: ai
  label: "Speak"
  kind: audio
  model: "hexgrad/kokoro-82m"
  prompt: @ts { return context.nodes.draft.output }
  options: { voice: "af_heart" }
}
```

lowers to `config: { type: 'ai', kind: 'audio', model: 'hexgrad/kokoro-82m', prompt: ' return context.nodes.draft.output ', options: { voice: 'af_heart' } }` and `configValueKinds: { prompt: 'ts' }`.

Lowering refuses a `kind` that is not one of the six. It does not check `options`: an unknown option reaches the definition as written. The schemas of the options (`aiImageOptionsSchema`, `aiAudioOptionsSchema`, `aiVideoOptionsSchema`, `aiEmbedOptionsSchema`) are in `@swirls/definition/schemas`. This package does not export them.

## Computers and streams

A computer lowers to its recipe (`compileComputerRecipe`) plus `lowerComputerRuntime`: `repos` with the language's defaults applied (`access: 'read'`, `depth: 'shallow'`, `submodules` and `lfs` false; `path` and `ref` only when written), `egress` as `{ host, secrets }` entries (`lowerComputerEgress`; a plain host has no secrets, a header is lower-cased and `format` defaults to `plain`), and `idle:` and `keep:` as `idleSeconds` and `keepSeconds`. `lowerComputerRepo` lowers one entry. A disk adds no packages to the recipe, and there is no `needsMountTooling`: the machine mounts its disks itself.

A stream's `retention:` lowers to `retentionSeconds`. A `type: stream` node lowers literal keys to their typed forms and leaves code as code, recorded in `configValueKinds`:

```swirls
node charges_per_day {
  type: stream
  label: "Charges per day"
  stream: guest_charges
  since: "90d"
  group_by: day
  measure: { charges: count, cents: { sum: amount_cents } }
}
```

lowers to `config: { type: 'stream', stream: 'guest_charges', since: { agoSeconds: 7776000 }, groupBy: { period: 'day' }, measure: { charges: { op: 'count' }, cents: { op: 'sum', field: 'amount_cents' } } }`. A date such as `"2026-01-31"` lowers to `{ at: '2026-01-31T00:00:00Z' }`.

A stream trigger, `stream:guest_charges -> notify_owner`, lowers to `resourceType: 'stream'` with the stream's id as `resourceId`, and its `filter:` to the filter object or the code of its `@ts` block.

## Several directories as one program

`lowerSwirlsMounts(mounts, options?)` lowers several directories, called mounts, into one definition. Each mount is `{ id, files, skillsRoot? }`:

| Field        | Meaning                                                                                                                                                                                                        |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`         | Chosen by the host, unique among the mounts of one call, at least one character. Any string works: it is never used as a path. It names the mount in every output and never appears in the definition.         |
| `files`      | `Map` or record of mount-relative posix path to text or bytes (`Uint8Array`). `.swirls` and `.ts.swirls` files and operation scripts must be UTF-8; skill files are kept byte for byte, so they may be binary. |
| `skillsRoot` | The mount-relative directory holding the mount's skills, `<skillsRoot>/<skill>/SKILL.md`. Defaults to `.agents/skills` (`MOUNT_SKILLS_ROOT`).                                                                  |

```ts
import { lowerSwirlsMounts, swirlsHost } from '@swirls/deploy'

const result = lowerSwirlsMounts(
  [
    { id: 'intake', files: { 'intake.swirls': intake } },
    { id: 'flows', files: { 'greet.swirls': greet, '.agents/skills/kit/SKILL.md': kit } },
  ],
  { host: swirlsHost },
)

for (const d of result.diagnostics) {
  console.error(`${d.mount ?? ''}:${d.path ?? ''}:${d.range?.start.line ?? 0}: ${d.message}`)
}
```

What holds across mounts:

- **One namespace.** A block may name a block of another mount by its bare name. A name is unique per kind across every mount (a form and a workflow may share one).
- **Confinement.** A file may read only files of its own mount: a `@ts "…"` reference or an operation's `@sh "…"` / `@ps "…"` script that resolves outside the mount is a `validate` error at the referencing file, `"<ref>" is outside this directory`.
- **Every duplicate, at every site.** A name declared more than once gives one `merge` error per declaration, at its mount, path and range, with `related` listing every other declaration.
- **Version.** Every file that declares `version:` must declare the same value; otherwise each such file gets a `merge` error.
- **Skills.** A skill is read from the skills root of the mount that declares its `skill` block, which need not be the mount of the agent that uses it. Two mounts may hold the same skill directory name under different `skill` blocks.
- **Inputs.** An empty or repeated mount id, a file path that is absolute, empty or holds `.`, `..` or a backslash, and a `skillsRoot` outside the mount are `mount` errors. Nothing in the inputs makes the call throw.

It returns a `LowerMountsResult`: `ok`, `definition` and `ast` as for `lowerSwirlsSources`; `diagnostics`, each with `mount` when it belongs to one and with mount-relative `path`s; `sourceFiles` (each with `mount`, sorted by mount id then path); `skillFiles` (each bundle with the `mount` it was read from, sorted by block name); `manifest` (version 2, below); `mounts` (each mount's `sources` and `skills` fingerprint, sorted by id) and `fingerprint`.

### Ids by site

`options.newId(site, mount)` makes every id. `site` says what the id is for and is unique within one call; `mount` is the mount that declares it. Without it every id is a UUIDv7 drawn in call order. A host that derives ids from the site (a UUIDv8 of a hash of the site and something of its own, say) gets identical ids for identical sources, and the ids of one mount stay the same when another mount changes. Every id must be a UUID. The sites are a stable contract:

| What                          | Site                                          |
| ----------------------------- | --------------------------------------------- |
| A named block of kind `k`     | `<k>:<name>`, `k` as in the manifest's `kind` |
| A workflow's node             | `workflow:<workflow>/node:<node>`             |
| A workflow's edge             | `workflow:<workflow>/edge:<source>-><target>` |
| A synthetic subgraph workflow | `workflow:<its synthesized name>`             |
| A database's connection       | `database:<database>/connection:<connection>` |

A site that would repeat within one call (two edges between one pair of nodes, say) gets `#2`, `#3`, … in call order. The mount of a synthetic workflow is its parent's.

### Manifest v2

`manifest` places every named block: `{ version: 2, mounts, files, resources, nodes, fingerprint }`, where every file, resource and node carries its `mount`. Resources cover every named kind, including `computer`, `query`, `operation`, `role`, `mock` and `playbook`; a role has no `id`. Policies have no name and are not listed, and neither are the nodes of synthetic subgraph workflows. `deploymentSourceManifestV2Schema` and `parseDeploymentSourceManifestV2` check one. Version 1 (`buildDeploymentSourceManifest`) is unchanged.

### Fingerprints

A mount's `sources` is the SHA-256 of its `.swirls` and `.ts.swirls` files (path and SHA-256 of each, sorted by path: the formula of `computeDeploymentSourceFingerprint`). Its `skills` is the same over every file under its skills root, whether or not an agent uses it. `fingerprint` hashes every mount's id, `sources` and `skills`, sorted by id: it does not change with the order mounts are given in, and it does change when a file moves from one mount to another.

## The steps, for a host that reads a directory

`lowerSwirlsSources` is these steps over an in-memory file system. They are exported for a caller that wants to read a real directory or stop between them. The first two throw on a problem in the sources.

```ts
import fs from 'node:fs'
import {
  buildDeploymentDefinitionPayload,
  collectDeploymentSkillFiles,
  collectDeploymentSourceFiles,
  collectReferencedSkillBlocksFromAst,
  computeDeploymentSourceFingerprint,
  createNodeDeployBundleFs,
  mergeProjectSwirlsFiles,
} from '@swirls/deploy'

const files = createNodeDeployBundleFs(fs)
const merged = mergeProjectSwirlsFiles(files, dir, { host })
const { definition, parseError } = buildDeploymentDefinitionPayload(merged, { newId })
const sourceFiles = collectDeploymentSourceFiles(files, dir)
const skillFiles = collectDeploymentSkillFiles(
  files,
  dir,
  collectReferencedSkillBlocksFromAst(merged),
)
const name = computeDeploymentSourceFingerprint(sourceFiles).slice(0, 12)
```

Also exported: `createMemoryRepoFs` (a file system over a path-to-text map), `computeDeploymentDefinitionFingerprint` (a hash of a definition that ignores ids and ordering), `computeDefinitionHash`, `buildDeploymentSourceManifest`, `compileComputerRecipe`, `compileOperationBlock`, `resolveSkillTree` and `classifySkillBundle`.

## What is not here

Storing a deployment is the runtime's job. This package does not upload skill files or sources anywhere, and it does not build computer images: `compileComputerRecipe` only works out the recipe and its hash.

## Tests

`bun test` runs the unit tests and a golden test that lowers every recipe in the repository's [`cookbook`](../../cookbook) and compares the result with the output recorded under `src/__golden__/cookbook`.

## Build

`bun run build` writes `dist/index.js` and `dist/index.d.ts`. `@swirls/language` and `@swirls/definition` are compiled in, so the package depends only on `zod`, `ajv` and `pathe`. It imports `node:crypto` and `node:fs`, so it runs on Node 20 or later, Bun, and Workers with Node compatibility turned on.
