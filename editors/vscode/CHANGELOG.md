# Changelog

## 0.16.0

### Minor Changes

- 3f75a99: An `agent` takes `thinking: off` or `thinking: on`, which says whether its model thinks before it writes. Turning it off can get to the first word of an answer sooner. Left out, the model does what it does by default, and the deployment is the same as before. Any other value is an error that points at it. The setting reaches the deployment definition as `thinking` on the agent block. A model that cannot stop thinking is not stopped by it.

## 0.15.0

### Minor Changes

- bae880b: A `database` can be one the customer already runs. `connection: <name>` names the `connection` block that holds the account, the `@prisma` schema describes the tables that are there, and nothing in the file may change their structure: `migration` blocks, `unique` rules, `timeline` and `data` triggers are errors on a connected database. The deployment definition carries it as `databaseBlocks[].connectionRef`.

  A `type: database` node can run a `query` block: `query: <name>`, with `params` for its `{{name}}` placeholders. Its output is the rows.

  **Breaking:** the `postgres` block and the `type: postgres` node are removed, with `postgresBlocks` in the deployment definition. Declare a `connection` with `provider: postgres` and a `database` with `connection:` instead; read with a `query` block and write with a `database` node's `run`. Every definition's fingerprint changes once, because `postgresBlocks` was part of it.

## 0.14.0

### Minor Changes

- 1e293ff: `identity <name> { claims: [org_id, org_role] }` declares who signs in the customers of your apps and what is said about each of them. An `access: custom` app names one with `identity: <name>`, and a database grant's `where` can test one of its claims with `@claim.<name>`, for example `where Invoice: { companyId: @claim.org_id }`. The check catches an app that names an identity no block declares and a grant that tests a claim no identity lists, and warns about a role whose `match` does. The block holds no issuer: which provider answers to it is set where the files are deployed, per environment. `identity` is now a keyword, so a block or a node can no longer be named that.
- f50a2b3: Fields in `.swirls` are written in `snake_case`: `input_schema`, `output_schema`, `max_tokens`, `failure_policy`, `memory_mib` and the rest. The camelCase spellings are deprecated. They still work and lower to the same deployment definition, and each use is now a warning that names the field to write; the editor strikes it through. Error messages, completions and serialized source use the `snake_case` names. `scripts/snake-case-fields.ts` rewrites existing files.

## 0.13.0

### Minor Changes

- 3333931: Type what an app reads in .swirls: `queries: [...]` on `app` blocks names the `query` blocks the app may run, each on a database the app lists in `databases:`; `output:` on a `query` block gives the JSON Schema of one row, as `@json { … }` or the name of a `schema` block, and a query an app lists must have one so the app's SDK is typed; and `policy` takes query and stream grants (`allow|deny <role> -> query <name>`, `allow|deny <role> -> stream <name>`). They lower into the deployment definition as `apps[].queries`, `queryBlocks[].output` (with `params` as before) and grants `{ effect, role, query }` and `{ effect, role, stream }`. The editor completes an app's keys, a query's keys, grant targets and the names they take, hovers a listed query or stream with its row type, and navigates from `queries:` and query and stream grants to their blocks.

## 0.12.0

### Minor Changes

- 2cef777: Declare an app's backend in .swirls: `model <Name> { }` settings inside `database` blocks (title, search, timeline, `unique`, immutable, readonly, `lock`, append_only), checked against the block's @prisma schema; database and action grants in `policy` (`allow|deny <role> -> database <name> { read, write, where <Model>: { … } }`, `deny <role> -> database <name> { models }`, `allow|deny <role> -> action <name>`); roles without `match` as assigned roles; `data:` triggers on a model's rows being created, updated or deleted, with `when:`; and `actions: [...]` on `app` blocks. All of it lowers into the deployment definition. The JSON Schema to TypeScript converter moves into `@swirls/language` as `schemaToTypeScript`, and the editor hovers model settings and completes the new trigger keys.

## 0.11.0

### Minor Changes

- 219b416: Add typed nested `channel <name> { mode: ... }` blocks inside `.swirls` `swarm` declarations (`threads`, `knowledge`, `human_only`, `log` modes with `description`, `max_peer_hops`, `max_wake`, `writers`, and `wake_on_human_write`), static validation for channel physics constraints and log subscriptions, round-trip serialization, and lowering to `channelConfigs` on `deploymentDefinitionSwarmSchema` while keeping shorthand `channels: [...]` backward-compatible.

## 0.10.0

### Minor Changes

- a3ab98d: Add the persistent `swarm` primitive to the Swirls DSL (nested `member` and `budget` blocks, `trigger -> swarm`, `channel { swarm }`, workflow `type: swarm` nodes, `policy -> swarm`, and chatter-loop validation), allow `goal` blocks in `agent.tools` / `profile.tools`, lower swarms into `deploymentDefinitionSchema`, and add LSP navigation/completion/hover support.

## 0.9.0

### Minor Changes

- 9376a87: Add `swirls` as a model provider for `ai` nodes and agents: Swirls inference, which the platform serves and pays for. An agent with `provider: swirls` may leave out `model` for Swirls inference's default and needs no `secrets:` block, and an `ai` node on `swirls` is not told to declare a vendor key. An agent on any other provider that leaves out `model` is now told it can use `provider: swirls` instead.

## 0.8.0

### Minor Changes

- 1e565cc: Refactor the `app` block for Swirls v2 web applications (`repo`, `path`, `framework`, `access`, `privateDatabase`, `databases`, `workflows`, `agents`, `webhooks`, `streams`, `disks`, `secrets`, `migrate`, `healthPath`, `crons`), add `apps.<name>.url` and `apps.<name>.token` `@ts(...)` captures, update LSP go-to-definition/references/hover/completions/virtual-docs, and reject `type: database` nodes targeting an app's private database.

## 0.7.0

### Minor Changes

- d43e200: Add `@shape { ... }` concise schema syntax (with literal enum lowering, JSDoc field descriptions, `Record<string, T>`, index signatures, `Array<T>`, and `file` handle refs) and explicit `@ts(...)` capture lists (supporting `root`, upstream nodes, `iteration`, `reviews`, `secrets`, and `vars`) with polynomial-time control-flow availability validation, LSP virtual-document + union/record typing, and VS Code syntax highlighting.

## 0.6.0

### Minor Changes

- e5ab364: Add the `artifact` node type with `artifact("...")` schema references, `review.enabled` / `review.allowPartial` / `review.editable`, inline `while` loop `body { ... }` blocks, and `revisionNotes` loop feedback, while marking `sendsOnApproval` as deprecated.

## 0.5.0

### Minor Changes

- bb5ab4d: A `shell` node takes `timeoutSeconds`: a whole number of seconds from 1 to 3600 (`SHELL_NODE_TIMEOUT_SECONDS_MAX`) that its command may run before it is stopped and the step fails. The validator refuses any other value, the language server offers the key, and it lowers into the node's config as `timeoutSeconds`. Before, the key was dropped and the runtime's default always applied.

## 0.4.0

### Minor Changes

- 4ae61a8: A computer's `egress:` entry can name the secrets a host may receive: `{ host: "api.openai.com", secrets: [{ secret: model_keys.OPENAI_API_KEY, header: "authorization", format: bearer }] }`. The machine sees only a placeholder for such a secret, and the platform's gateway writes the real value into the header on requests to that host. A plain quoted host still means a host with no secret.

  The validator refuses a secret that is not a declared `secret` block variable, the same secret twice on one host, and a header the connection or the gateway owns; it warns when a step on a computer uses a secret that no egress host may receive, since the machine will not receive it.

  Lowered, `egress` is a list of `{ host, secrets: [{ block, variable, header, format }] }` (header in lower case, `format` `bearer` or `plain`, default `plain`). A stored definition whose entries are plain strings still reads, as hosts with no secrets.

- 58104a3: **Breaking:** an agent's `sandbox:`, on the agent or a profile, is now an error instead of a warning. Declare a computer block and set `computer:` on the agent. The error says where each field goes: `cpus`, `memoryMiB` and `diskGiB` to the computer's `resources`, `autoStopMinutes` to `idle`, `autoDeleteMinutes` to `keep`; `autoArchiveMinutes` is dropped, and `ephemeral` is the default (one machine per run). This is a breaking change: a workspace that still sets `sandbox:` no longer deploys.

## 0.3.0

### Minor Changes

- 7894ddd: Know the computer, stream and trigger keys of the primitives plan, and warn on an agent's `sandbox`.

  - `computer` takes `repos:`, `egress:`, `idle:` and `keep:`, each completed and hovered. A repository path, ref, access, depth or title that cannot work, a host that is a URL, a port or an address, and a malformed duration are reported where they are written.
  - `sandbox:` on an agent or a profile is reported as deprecated, with where each of its fields goes on a computer. An agent may list `disks:` together with `computer:`.
  - `stream` takes `retention:`, at most 400 days. A `type: stream` node needs only `stream:`; `filter` (a filter object or `@ts`), `since`, `until`, `order`, `limit`, `after`, `group_by` and `measure` are completed and checked, and `context.nodes.<name>.output` of a stream node is typed as `{ records, next, total, through }`, or `{ rows, through }` for a summary. Before, it was a list of records.
  - A trigger takes `stream:<name> -> <workflow>` with an optional `filter:`, and highlights it. An unknown key in a trigger is reported and no longer hides the key after it. A trigger that would run the workflow its own stream records is refused.
  - Durations accept days, such as `"7d"`.

## 0.2.1

### Patch Changes

- e7a0b16: Know the `audio` ai kind, the options of each ai kind, and what each kind outputs.

  - `kind: audio` on an `ai` node is accepted, and the completions that describe ai kinds list it.
  - `provider` on an `ai` node is no longer reported as an unknown property.
  - An option is reported as unknown when the node's kind does not take it. Image nodes take `n`, `size`, `aspectRatio`, `resolution`, `quality`, `format`, `background` and `seed`; audio nodes take `voice`, `format`, `speed` and `instructions`; video nodes take `duration`, `resolution`, `aspectRatio`, `size`, `audio` and `seed`; embed nodes take `dimensions`. Before, video and embed nodes took no options and image nodes took three.
  - Inside `@ts { }` blocks, `context.nodes.<name>.output` of an `ai` node with no schema is typed by its kind: a string for `text`; a file handle for `image`, `audio` and `video`, or a list of file handles for an image node whose `options.n` is above 1; `number[]` or `number[][]` for `embed`, by whether its prompt returns a string or a list. Before, each was `unknown`.
  - The `prompt` block of an embed node may return a string or a list of strings. Before, returning a list was reported as a type error.

- e7a0b16: Say what a review's `content` may be, and know the new content kinds.

  - Hover on `review` explains that `content` written as `@ts { }` may return a string, shown as Markdown, or a content envelope, and lists the kinds.
  - The `Content` type inside `@ts { }` blocks has the `email` and `file` kinds.

## 0.2.0

### Minor Changes

- e7315ee: Add the `goal` DSL primitive (`input`, `output`, `by`, `invariant`, `ensure`, `optimize`, `budget`, and deployment `contractHash`) and refactor `trigger`, `playbook`, `policy`, `mock`, `workflow`, and `agent` to compose cleanly with goals.

## 0.1.0

### Minor Changes

- ff0a987: The extension is now built from the open-source Swirls repository.

  - Diagnostics, hover and navigation are faster on large files and large workspaces.
  - Navigation, hover and TypeScript features keep working when another block in the file has a syntax error.
  - A `.ts.swirls` file is type-checked against the `.swirls` file that references it even when that file is not open.
  - Unknown, repeated and wrongly typed keys in a block are reported, and so are unrecognised characters and unclosed braces.
  - TypeScript syntax errors inside `@ts { }` blocks are reported, and diagnostics in single-line `@ts { }` blocks point at the right column.
  - The extension is smaller: the language server bundle went from 17 MB to 5 MB.
  - The unused `swirls.lsp.enableTypeScriptIntellisense` setting is removed.

## [0.0.1] - Initial release

- Syntax highlighting for `.swirls` files
- Language Server: diagnostics, validation, hover, and navigation
- TypeScript intellisense in `@ts { }` blocks
- JSON validation in `@json { }` blocks
- Language configuration (comments, brackets, indentation)
