# @swirls/language

Lexer, parser, AST, validator and serializer for the `.swirls` language. This is the reference implementation: the language server, the CLI and any runtime read `.swirls` files through it.

```ts
import { parse, validate } from '@swirls/language'

const { ast, errors } = parse(source)
const diagnostics = errors.length > 0 ? [] : validate(ast)
```

## What is in the package

| Piece       | Entry point                  | What it does                                                                                                                                                                             |
| ----------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lexer       | `tokenize`, `Lexer`          | Source text to tokens with line, column and offset. Embedded blocks (`@ts { }`, `@json { }`, `@sql { }`, `@prisma { }`, `@openui { }`) are one token each, with the range of their body. |
| Parser      | `parse`                      | Tokens to a `SwirlsFile` AST plus a list of `ParseError`. Hand-written recursive descent.                                                                                                |
| Validator   | `validate`                   | Semantic checks on an AST: names, references, graph shape, per-block rules. Returns `Diagnostic[]` with `error` or `warning` severity.                                                   |
| Serializer  | `serialize`                  | An AST back to source.                                                                                                                                                                   |
| Workspace   | `@swirls/language/workspace` | Find the `.swirls` files of a project and index their resources, so references resolve across files.                                                                                     |
| Parse cache | `createParseCache`           | A content-keyed LRU around `parse`, for callers that parse the same text repeatedly (an editor, a watcher).                                                                              |

Every AST node carries a `range`, which is what editor features and diagnostics are built on.

## Top-level blocks

`form`, `webhook`, `schedule`, `workflow` (`graph` is a legacy alias), `stream`, `view`, `trigger`, `secret`, `auth`, `database`, `migration`, `disk`, `computer`, `operation`, `skill`, `agent`, `decision`, `mcp`, `network`, `identity`, `channel`, `connection`, `connector`, `action`, `app`, `schema`, `role`, `policy`, `mock`, `playbook`, `query`.

The files under [`examples/`](examples) cover each of them and are parsed and validated by the test suite.

## Field names

Every field of every block is written in `snake_case`: `input_schema`, `max_tokens`, `failure_policy`, `memory_mib`. Keys whose names are yours are never renamed: headers, parameters, secrets, columns, the properties of a JSON Schema.

The camelCase spellings that some fields used to have (`inputSchema`, `maxTokens`) are **deprecated**. They still parse to the same AST, and `validate` returns a warning for each, with `deprecated: true` and the name to write instead. Writing both spellings of one field in a block is a duplicate field. To rewrite files in place:

```sh
bun run scripts/snake-case-fields.ts <file or directory>...
```

`toSnakeCaseFields(source)` does the same to a string, and `serialize` always writes `snake_case`. The AST and the deployment definition keep camelCase names: only the source changed. `fieldNameInSource` gives the name to show an author for an AST name. The names, and where each one applies, are in [`src/field-names.ts`](src/field-names.ts).

## Parsing behaviour worth knowing

- **The parser always returns an AST.** On an error it reports it, skips to the next top-level block and carries on, so one broken block does not hide the rest of the file. Tools can keep working on the blocks that parsed.
- **Nothing is dropped silently.** An unrecognised character, an unknown or repeated key in a block, a wrongly typed value and an unclosed brace are all reported with a range.
- **Validate only a clean parse.** `validate` assumes the file parsed without errors; on a recovered AST it would report references to blocks that failed to parse.

## Review fields

A node's `review:` block is parsed into `NodeDecl.reviewConfig`, a plain object. Its `title`, `description`, `content`, `approved_output` and `rejected_output` may each be a quoted string or an `@ts { … }` / `@sql { … }` block:

```swirls
review: {
  title: "Approve the draft"
  content: @ts {
    return { kind: "markdown", markdown: context.nodes.draft.output.body }
  }
}
```

Either way the field holds a string in `reviewConfig`: the literal, or the body of the block. `NodeDecl.reviewConfigKinds` records which fields were code, by field name (`{ content: 'ts' }` above). A field with no entry is the value as written, and the property is absent when no field is code. `REVIEW_CODE_FIELDS` lists the five fields.

`content` written as code may return a string, shown as Markdown, or a content envelope (`Content` in `@swirls/definition/schemas`). The validator checks the review's shape, not what its code returns. `serialize` writes a field back as `@ts { … }` or `@sql { … }` when its kind says so, and as a quoted string otherwise.

## AI nodes

An `ai` node has a `kind`, which fixes what the node outputs. `provider`, `model`, `prompt`, `temperature` and `max_tokens` are written beside `kind`. Options specific to the kind are written in `options`:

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

| `kind`   | The node outputs                                                                                                                             |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `text`   | A string.                                                                                                                                    |
| `object` | JSON matching the node's schema.                                                                                                             |
| `image`  | A stored file, as a file handle. A list of file handles when `options.n` is above 1.                                                         |
| `audio`  | Speech synthesized from the prompt, which is the text to speak. One file handle.                                                             |
| `video`  | One file handle.                                                                                                                             |
| `embed`  | One vector (`number[]`) when `prompt` returns a string. A list of vectors (`number[][]`), in order, when `prompt` returns a list of strings. |

A file handle is the `swirls.file` value of `@swirls/definition/file-values`.

Every option is optional. `text` and `object` take none. A key not listed for a kind is unknown for that kind.

| `kind`  | Options                                                                                                                                                                                                                                                                                                                           |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `image` | `n` (integer, 1 to 10), `size` (string: `"1024x1024"`, or a tier such as `"2K"`), `aspect_ratio` (string: `"16:9"`), `resolution` (string: `"1K"`, `"2K"`), `quality` (string: `"low"`, `"medium"`, `"high"`), `format` (`"png"`, `"jpeg"` or `"webp"`), `background` (`"auto"`, `"transparent"` or `"opaque"`), `seed` (integer) |
| `audio` | `voice` (string; voices are specific to the model, and most models require one), `format` (`"mp3"` or `"wav"`; the default is `mp3`), `speed` (number), `instructions` (string: tone, pacing, emotion)                                                                                                                            |
| `video` | `duration` (integer, in seconds), `resolution` (string: `"720p"`), `aspect_ratio` (string), `size` (string: `"WIDTHxHEIGHT"`), `audio` (boolean: generate a sound track), `seed` (integer)                                                                                                                                        |
| `embed` | `dimensions` (integer)                                                                                                                                                                                                                                                                                                            |

The kinds are `aiKindSchema` in `@swirls/definition/schemas`, and the option schemas are beside it. The validator reports a `kind` or a `provider` that is not on its list, and names the list. It does not check `options`; the language server reports an option the kind does not take. [`examples/ai-tasks.swirls`](examples/ai-tasks.swirls) has one node of every kind.

## Computers

A `computer` block describes a machine that `shell` steps and agents run on. Beside `label`, `description`, `software`, `disks`, `resources` and `harness`, it takes four keys that shape the machine at run time and not its software, so none of them rebuilds the computer:

```swirls
computer site_desk {
  label: "Website desk"
  resources: { cpus: 1, memory_mib: 2048 }
  repos: [
    self,
    { repo: "granby-site", access: change, title: "Seasonal rate update" }
  ]
  egress: [
    "registry.npmjs.org",
    "*.githubusercontent.com",
    { host: "api.openai.com", secrets: [{ secret: model_keys.OPENAI_API_KEY, header: "authorization", format: bearer }] }
  ]
  idle: "15m"
  keep: "7d"
}
```

| Key      | Value                                                                                                                   | Absent                      |
| -------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `repos`  | Working copies each step starts with, fresh for every run. Entries are described below.                                 | No working copies           |
| `egress` | Hosts the machine may reach: exact lowercase names, or `"*."` and a domain, each a quoted string or `{ host, secrets }` | The machine reaches no host |
| `idle`   | A quoted duration: how long a machine may sit with no step running before it stops                                      | The runtime's default       |
| `keep`   | A quoted duration: keep one machine for the business and delete it after this long unused                               | One machine per run         |

A `repos:` entry is `self` (the repository this file is in), a quoted repository name, or an object:

| Key          | Values                                                                                       | Default                                                           |
| ------------ | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `repo`       | A quoted repository name, or `self`. Required                                                |                                                                   |
| `path`       | A relative path in the machine's working folder                                              | `repos/<name>`                                                    |
| `ref`        | `deployed`, `head`, a quoted branch, or a quoted full commit id                              | `deployed` for a repository the deployment pins, `head` otherwise |
| `access`     | `read` or `change`. With `change`, what a step changes becomes a change for a person to ship | `read`                                                            |
| `title`      | The title of that change. Only with `access: change`                                         |                                                                   |
| `depth`      | `shallow` or `full`                                                                          | `shallow`                                                         |
| `submodules` | `true` or `false`                                                                            | `false`                                                           |
| `lfs`        | `true` or `false`                                                                            | `false`                                                           |

The validator checks what it can without knowing the business's repositories: a path that is absolute, holds `..` or characters other than letters, digits, `.`, `_`, `-` and `/`; a repository or a path listed twice, and working copies that nest; a `ref` that is neither `deployed`, `head`, a branch name git accepts nor a 40- or 64-character commit id (a quoted `"head"` gets a warning, since it names a branch); an `access` or `depth` it does not know; a `title` without `access: change`. Whether a named repository exists, and whether this file may attach it, is the host's to decide. `egress` refuses a URL, a port, a path, an IP address, upper case, `*` alone and a `*` anywhere but the first label, and warns when a wildcard already covers a host. Durations are written as for every other duration key (`"30m"`, `"12h"`, `"7d"`); `keep` shorter than `idle` gets a warning.

### Shell steps

A `shell` node runs one command on a computer's machine:

```swirls
node rebuild {
  type: shell
  computer: site_desk
  command: "npm ci && npm run build"
  timeout_seconds: 600
}
```

| Key               | Value                                                                                       | Absent                |
| ----------------- | ------------------------------------------------------------------------------------------- | --------------------- |
| `computer`        | The name of a `computer` block. Required                                                    |                       |
| `command`         | A quoted string, or `@ts` returning one. Required                                           |                       |
| `timeout_seconds` | A whole number of seconds from 1 to 3600: how long the command may run before it is stopped | The runtime's default |

The validator refuses a `timeout_seconds` that is not a whole number in that range (`SHELL_NODE_TIMEOUT_SECONDS_MAX` in `@swirls/definition/schemas`). A runtime may hold a step to less than it asks. A command has no input. A command that runs past its limit, or exits with a code other than 0, fails the step; the node's `failure_policy` decides what happens next, as for any failed step.

### Secrets on a computer

A secret on a computer never reaches the machine. A step that runs on it gets a placeholder in the variable's place, and only for a secret that an `egress` entry lists: requests to that host carry the placeholder, and the platform's gateway puts the real value in the named header on the way out. A secret a step uses that no host lists is not passed to the machine at all, and the validator warns: `Secret "github.GH_HOST" is not allowed for any egress host of computer "pr_bot", so the machine will not receive it`.

| Key      | Value                                                                            | Default |
| -------- | -------------------------------------------------------------------------------- | ------- |
| `secret` | `block.VARIABLE`: a variable of a declared `secret` block. Required              |         |
| `header` | The quoted request header the value goes in, such as `"authorization"`. Required |         |
| `format` | `bearer` writes `Bearer <value>`; `plain` writes the value alone                 | `plain` |

The validator refuses a block or variable that is not declared, the same secret twice on one host, a header that is not a header name, a header the connection owns (`host`, `content-length`, `transfer-encoding`, `connection`, `upgrade`, `te`, `trailer`, `keep-alive`, `proxy-authorization`, `proxy-connection`) or one starting `archil-` or `x-swirls-`, which the gateway keeps; and it warns on an entry whose `secrets` list is empty.

### Agents and thinking

`thinking:` on an `agent` says whether its model thinks before it writes: `off` or `on`. Anything else is an error. Left out, the model does what it does by default.

`off` can get to the first word of an answer sooner. It is a request to the model: one that cannot stop thinking, or whose provider has no such setting, answers as it always does.

```swirls
agent advisor {
  provider: anthropic
  model: "claude-sonnet-5"
  secrets: ai
  thinking: off
}
```

### Agents and computers

| The agent writes         | It gets                                                                                                    |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| neither                  | No machine. It uses workflows as tools                                                                     |
| `disks:` alone           | File tools over those disks, with no machine                                                               |
| `computer:`              | One machine for its run, with shell and file tools, and the computer's disks and repositories              |
| `computer:` and `disks:` | The same machine, with the agent's disks mounted beside the computer's own (a disk on both gets a warning) |
| `sandbox:`               | An error: use `computer:`                                                                                  |

`sandbox:`, on an agent or a profile, is an error that says where each field goes: `cpus`, `memory_mib` and `disk_gib` to the computer's `resources`, `auto_stop_minutes` to `idle`, `auto_delete_minutes` to `keep`; `auto_archive_minutes` and `ephemeral` are dropped.

## Streams

A `stream` block may set `retention:`, a quoted duration of at most 400 days (`"90d"`); without it the runtime keeps records for 90 days. [`src/stream/SPEC.md`](src/stream/SPEC.md) is the full specification.

A `type: stream` node needs only `stream:`. `version` defaults to the stream's current version, and these keys narrow and shape the read:

| Key                   | Value                                                                                                                                                                |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `filter`              | A filter object, or an `@ts` block that returns one. Without it, every record                                                                                        |
| `since`, `until`      | An ISO 8601 time (`"2026-01-31T09:00:00Z"`), a date (`"2026-01-31"`), or a duration back from now (`"90d"`), or `@ts`                                                |
| `order`               | `newest` (the default), `oldest`, or `{ field: <path>, direction: asc \| desc }`                                                                                     |
| `limit`               | 1 to 10,000; the runtime's default is 1,000                                                                                                                          |
| `after`               | A cursor from an earlier read's `next`, or `@ts` returning one                                                                                                       |
| `group_by`, `measure` | A summary instead of records: `group_by` is `hour`, `day`, `week`, `month` or a field; `measure` names columns of `count` or `{ sum \| min \| max \| avg: <field> }` |

A filter maps field paths to conditions and combines filters with `and`, `or` and `not`. A path is names joined by dots; one with a dot is quoted:

```swirls
filter: {
  "guest.email": { exists: true },
  status: { in: ["paid", "held"] },
  or: [{ amount_cents: { gte: 10000 } }, { vip: { eq: true } }],
  not: { note: { contains: "test" } }
}
```

The operators are `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in` (a list), `contains` and `exists` (a boolean). Keys at one level must all hold. The node's output is `{ records, next, total, through }`, or `{ rows, through }` for a summary; the language server types it from the stream's schema.

A trigger can start from a stream: `stream:<name> -> <workflow>` runs the workflow for each new record, and an optional `filter:` in the same model picks which. A trigger that runs the workflow whose runs the stream records is refused, since each run would trigger the next. Each key in a trigger is read on its own, so an unknown key is reported and the key after it still counts.

## The runtime's part: `LanguageHost`

Some rules belong to the runtime that will run the file, not to the language: which integration providers exist, how the body of an `@openui { }` block is checked, and which coding harnesses a `computer` may declare. Pass them in:

```ts
validate(ast, {
  workspace, // optional: index from @swirls/language/workspace
  host: {
    providers: { has: (key) => catalog.has(key) },
    openui: { extractBindings, validate },
    harnesses: {
      types: [{ name: 'coding' }],
      providers: [{ name: 'codex', package: 'codex' }],
    },
  },
})
```

With no `host` those checks are skipped: a provider or harness name only has to be well formed. The parser never consults the host, so any file parses the same everywhere.

`swirlsHost` (also at `@swirls/language/hosts/swirls`) is the harness catalog of the hosted Swirls runtime; the language server uses it. It does not include an integration provider catalog or an `@openui` checker.

Vocabulary that the deployment definition fixes (AI providers, search providers, channel platforms) is not host policy. The language reads those lists from `@swirls/definition`, so there is one copy.

## Serializer limits

`serialize` output parses to the same AST, keeps embedded code byte for byte, and is stable when run again. It is not a formatter. The AST does not hold `//` comments or the order blocks were written in, so comments are lost and blocks come out grouped by kind.

## Development

```bash
bun test
```

```bash
bun run typecheck
```

Depends on [`@swirls/definition`](../definition) for the shared schemas (resource names, node types, review config).
