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

`form`, `webhook`, `schedule`, `workflow` (`graph` is a legacy alias), `stream`, `view`, `trigger`, `secret`, `auth`, `postgres`, `database`, `migration`, `disk`, `computer`, `operation`, `skill`, `agent`, `decision`, `mcp`, `network`, `channel`, `connection`, `connector`, `action`, `app`, `schema`, `role`, `policy`, `mock`, `playbook`, `query`.

The files under [`examples/`](examples) cover each of them and are parsed and validated by the test suite.

## Parsing behaviour worth knowing

- **The parser always returns an AST.** On an error it reports it, skips to the next top-level block and carries on, so one broken block does not hide the rest of the file. Tools can keep working on the blocks that parsed.
- **Nothing is dropped silently.** An unrecognised character, an unknown or repeated key in a block, a wrongly typed value and an unclosed brace are all reported with a range.
- **Validate only a clean parse.** `validate` assumes the file parsed without errors; on a recovered AST it would report references to blocks that failed to parse.

## Review fields

A node's `review:` block is parsed into `NodeDecl.reviewConfig`, a plain object. Its `title`, `description`, `content`, `approvedOutput` and `rejectedOutput` may each be a quoted string or an `@ts { … }` / `@sql { … }` block:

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

An `ai` node has a `kind`, which fixes what the node outputs. `provider`, `model`, `prompt`, `temperature` and `maxTokens` are written beside `kind`. Options specific to the kind are written in `options`:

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

| `kind`  | Options                                                                                                                                                                                                                                                                                                                          |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `image` | `n` (integer, 1 to 10), `size` (string: `"1024x1024"`, or a tier such as `"2K"`), `aspectRatio` (string: `"16:9"`), `resolution` (string: `"1K"`, `"2K"`), `quality` (string: `"low"`, `"medium"`, `"high"`), `format` (`"png"`, `"jpeg"` or `"webp"`), `background` (`"auto"`, `"transparent"` or `"opaque"`), `seed` (integer) |
| `audio` | `voice` (string; voices are specific to the model, and most models require one), `format` (`"mp3"` or `"wav"`; the default is `mp3`), `speed` (number), `instructions` (string: tone, pacing, emotion)                                                                                                                           |
| `video` | `duration` (integer, in seconds), `resolution` (string: `"720p"`), `aspectRatio` (string), `size` (string: `"WIDTHxHEIGHT"`), `audio` (boolean: generate a sound track), `seed` (integer)                                                                                                                                        |
| `embed` | `dimensions` (integer)                                                                                                                                                                                                                                                                                                           |

The kinds are `aiKindSchema` in `@swirls/definition/schemas`, and the option schemas are beside it. The validator reports a `kind` or a `provider` that is not on its list, and names the list. It does not check `options`; the language server reports an option the kind does not take. [`examples/ai-tasks.swirls`](examples/ai-tasks.swirls) has one node of every kind.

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
