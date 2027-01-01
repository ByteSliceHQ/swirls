# @swirls/deploy

## 0.19.0

### Minor Changes

- 3f75a99: An `agent` takes `thinking: off` or `thinking: on`, which says whether its model thinks before it writes. Turning it off can get to the first word of an answer sooner. Left out, the model does what it does by default, and the deployment is the same as before. Any other value is an error that points at it. The setting reaches the deployment definition as `thinking` on the agent block. A model that cannot stop thinking is not stopped by it.

## 0.18.0

### Minor Changes

- bae880b: A `database` can be one the customer already runs. `connection: <name>` names the `connection` block that holds the account, the `@prisma` schema describes the tables that are there, and nothing in the file may change their structure: `migration` blocks, `unique` rules, `timeline` and `data` triggers are errors on a connected database. The deployment definition carries it as `databaseBlocks[].connectionRef`.

  A `type: database` node can run a `query` block: `query: <name>`, with `params` for its `{{name}}` placeholders. Its output is the rows.

  **Breaking:** the `postgres` block and the `type: postgres` node are removed, with `postgresBlocks` in the deployment definition. Declare a `connection` with `provider: postgres` and a `database` with `connection:` instead; read with a `query` block and write with a `database` node's `run`. Every definition's fingerprint changes once, because `postgresBlocks` was part of it.

## 0.17.0

### Minor Changes

- 1e293ff: `identity <name> { claims: [org_id, org_role] }` declares who signs in the customers of your apps and what is said about each of them. An `access: custom` app names one with `identity: <name>`, and a database grant's `where` can test one of its claims with `@claim.<name>`, for example `where Invoice: { companyId: @claim.org_id }`. The check catches an app that names an identity no block declares and a grant that tests a claim no identity lists, and warns about a role whose `match` does. The block holds no issuer: which provider answers to it is set where the files are deployed, per environment. `identity` is now a keyword, so a block or a node can no longer be named that.
- f50a2b3: Fields in `.swirls` are written in `snake_case`: `input_schema`, `output_schema`, `max_tokens`, `failure_policy`, `memory_mib` and the rest. The camelCase spellings are deprecated. They still work and lower to the same deployment definition, and each use is now a warning that names the field to write; the editor strikes it through. Error messages, completions and serialized source use the `snake_case` names. `scripts/snake-case-fields.ts` rewrites existing files.

## 0.16.0

### Minor Changes

- 3333931: Type what an app reads in .swirls: `queries: [...]` on `app` blocks names the `query` blocks the app may run, each on a database the app lists in `databases:`; `output:` on a `query` block gives the JSON Schema of one row, as `@json { … }` or the name of a `schema` block, and a query an app lists must have one so the app's SDK is typed; and `policy` takes query and stream grants (`allow|deny <role> -> query <name>`, `allow|deny <role> -> stream <name>`). They lower into the deployment definition as `apps[].queries`, `queryBlocks[].output` (with `params` as before) and grants `{ effect, role, query }` and `{ effect, role, stream }`. The editor completes an app's keys, a query's keys, grant targets and the names they take, hovers a listed query or stream with its row type, and navigates from `queries:` and query and stream grants to their blocks.

## 0.15.0

### Minor Changes

- 2cef777: Declare an app's backend in .swirls: `model <Name> { }` settings inside `database` blocks (title, search, timeline, `unique`, immutable, readonly, `lock`, append_only), checked against the block's @prisma schema; database and action grants in `policy` (`allow|deny <role> -> database <name> { read, write, where <Model>: { … } }`, `deny <role> -> database <name> { models }`, `allow|deny <role> -> action <name>`); roles without `match` as assigned roles; `data:` triggers on a model's rows being created, updated or deleted, with `when:`; and `actions: [...]` on `app` blocks. All of it lowers into the deployment definition. The JSON Schema to TypeScript converter moves into `@swirls/language` as `schemaToTypeScript`, and the editor hovers model settings and completes the new trigger keys.

## 0.14.0

### Minor Changes

- 219b416: Add typed nested `channel <name> { mode: ... }` blocks inside `.swirls` `swarm` declarations (`threads`, `knowledge`, `human_only`, `log` modes with `description`, `max_peer_hops`, `max_wake`, `writers`, and `wake_on_human_write`), static validation for channel physics constraints and log subscriptions, round-trip serialization, and lowering to `channelConfigs` on `deploymentDefinitionSwarmSchema` while keeping shorthand `channels: [...]` backward-compatible.

## 0.13.0

### Minor Changes

- a3ab98d: Add the persistent `swarm` primitive to the Swirls DSL (nested `member` and `budget` blocks, `trigger -> swarm`, `channel { swarm }`, workflow `type: swarm` nodes, `policy -> swarm`, and chatter-loop validation), allow `goal` blocks in `agent.tools` / `profile.tools`, lower swarms into `deploymentDefinitionSchema`, and add LSP navigation/completion/hover support.

## 0.12.0

### Minor Changes

- 9376a87: Add `swirls` as a model provider for `ai` nodes and agents: Swirls inference, which the platform serves and pays for. An agent with `provider: swirls` may leave out `model` for Swirls inference's default and needs no `secrets:` block, and an `ai` node on `swirls` is not told to declare a vendor key. An agent on any other provider that leaves out `model` is now told it can use `provider: swirls` instead.

## 0.11.0

### Minor Changes

- 1e565cc: Refactor the `app` block for Swirls v2 web applications (`repo`, `path`, `framework`, `access`, `privateDatabase`, `databases`, `workflows`, `agents`, `webhooks`, `streams`, `disks`, `secrets`, `migrate`, `healthPath`, `crons`), add `apps.<name>.url` and `apps.<name>.token` `@ts(...)` captures, update LSP go-to-definition/references/hover/completions/virtual-docs, and reject `type: database` nodes targeting an app's private database.

## 0.10.0

### Minor Changes

- d43e200: Add `@shape { ... }` concise schema syntax (with literal enum lowering, JSDoc field descriptions, `Record<string, T>`, index signatures, `Array<T>`, and `file` handle refs) and explicit `@ts(...)` capture lists (supporting `root`, upstream nodes, `iteration`, `reviews`, `secrets`, and `vars`) with polynomial-time control-flow availability validation, LSP virtual-document + union/record typing, and VS Code syntax highlighting.

## 0.9.0

### Minor Changes

- e5ab364: Add the `artifact` node type with `artifact("...")` schema references, `review.enabled` / `review.allowPartial` / `review.editable`, inline `while` loop `body { ... }` blocks, and `revisionNotes` loop feedback, while marking `sendsOnApproval` as deprecated.

## 0.8.0

### Minor Changes

- bb5ab4d: A `shell` node takes `timeoutSeconds`: a whole number of seconds from 1 to 3600 (`SHELL_NODE_TIMEOUT_SECONDS_MAX`) that its command may run before it is stopped and the step fails. The validator refuses any other value, the language server offers the key, and it lowers into the node's config as `timeoutSeconds`. Before, the key was dropped and the runtime's default always applied.

## 0.7.0

### Minor Changes

- 4ae61a8: A computer's `egress:` entry can name the secrets a host may receive: `{ host: "api.openai.com", secrets: [{ secret: model_keys.OPENAI_API_KEY, header: "authorization", format: bearer }] }`. The machine sees only a placeholder for such a secret, and the platform's gateway writes the real value into the header on requests to that host. A plain quoted host still means a host with no secret.

  The validator refuses a secret that is not a declared `secret` block variable, the same secret twice on one host, and a header the connection or the gateway owns; it warns when a step on a computer uses a secret that no egress host may receive, since the machine will not receive it.

  Lowered, `egress` is a list of `{ host, secrets: [{ block, variable, header, format }] }` (header in lower case, `format` `bearer` or `plain`, default `plain`). A stored definition whose entries are plain strings still reads, as hosts with no secrets.

- 58104a3: **Breaking:** an agent's `sandbox:`, on the agent or a profile, is now an error instead of a warning. Declare a computer block and set `computer:` on the agent. The error says where each field goes: `cpus`, `memoryMiB` and `diskGiB` to the computer's `resources`, `autoStopMinutes` to `idle`, `autoDeleteMinutes` to `keep`; `autoArchiveMinutes` is dropped, and `ephemeral` is the default (one machine per run). This is a breaking change: a workspace that still sets `sandbox:` no longer deploys.

## 0.6.0

### Minor Changes

- 7894ddd: Lower the language keys of the primitives plan: computers with repositories, egress and a lifetime; stream retention, stream queries and stream triggers. Several are breaking.

  - A computer block in the definition gains `repos` (each entry `{ repo, path?, ref?, access, title?, depth, submodules, lfs }`, with `repo` `{ kind: 'self' }` or `{ kind: 'named', name }` and `ref` `deployed`, `head`, a branch or a commit), `egress` (hosts, exact or `*.` and a domain; empty means none), `idleSeconds` and `keepSeconds`. None of them is part of `recipeHash`.
  - Breaking: `needsMountTooling` is gone from the computer block and from `compileComputerRecipe`, and so are `COMPUTER_MOUNT_PACKAGES`, `COMPUTER_MOUNT_KIT` and the `boundByAgent` input. A disk or an agent binding adds no packages; `recipePackages` takes `(software, harness?)`. The `recipeHash` of a computer with disks or bound by an agent changes.
  - A stream gains `retentionSeconds` from `retention:`.
  - Breaking: a `type: stream` node's `version` and `filter` are optional. `filter` is a filter object (`StreamFilter`) or `@ts` code, and the node gains `since`, `until` (`{ at }`, `{ agoSeconds }` or code), `order`, `limit`, `after`, `groupBy` (from `group_by:`; `{ period }` or `{ field }`) and `measure` (`{ op: 'count' }` or `{ op, field }`). Keys written as code are recorded in `configValueKinds`.
  - A trigger's `resourceType` may be `stream`, with the stream's id as `resourceId` and an optional `filter`. A filter on any other trigger is refused by the definition.
  - `@swirls/definition/stream-query` holds the filter model (`streamFilterSchema`, `streamFilterProblems`, `isStreamFilter`), the order, time bound, group and measure schemas, and the read and retention limits.
  - An agent's `disks` may be set together with `computer`. `sandbox` still lowers as before; the language warns that it is deprecated.
  - The language changes below reach the build: durations accept days (`"90d"`), each key of a trigger is read on its own (an unknown key no longer swallows the next, so `enabled:` after `filter:` now counts), a stream trigger that would feed itself is refused, and the new keys are validated.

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
