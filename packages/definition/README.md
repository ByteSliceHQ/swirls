# @swirls/definition

The deployment definition: the versioned schema a `.swirls` project compiles to
and a runtime consumes. It is the contract between the language and any runtime
that executes it.

The package is Zod schemas and the types inferred from them, with no runtime
dependency other than `zod`.

| Import                                   | Holds                                                                                                 |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `@swirls/definition`                     | The deployment definition schema                                                                      |
| `@swirls/definition/schemas`             | Node types, resource names, output formats, review config, the content envelope, ai kinds and options |
| `@swirls/definition/decision`            | Decision questions and responses                                                                      |
| `@swirls/definition/device`              | Device selectors                                                                                      |
| `@swirls/definition/file-values`         | File values: handles, blobs and retention                                                             |
| `@swirls/definition/connection-mode`     | Managed and self-managed connections                                                                  |
| `@swirls/definition/managed-database`    | Managed database shapes                                                                               |
| `@swirls/definition/app-*`               | App audience, avatar, brand tokens and themes                                                         |
| `@swirls/definition/secrets/vendor-keys` | Vendor keys a runtime can manage                                                                      |

## Review config

`reviewConfigSchema` is a node's `review:` block: `enabled`, `title`, `description`, `content`, `approvedOutput`, `rejectedOutput`, `schema` and `actions`. The five text fields are strings whether they were written as a literal or as `@ts { … }` / `@sql { … }`. Which of them are code is recorded beside the node's config, in `configValueKinds`, under `review.<field>` (`review.content`, `review.title`, …). A field with no entry is the value as written.

`content` is what the reviewer is shown. A literal is Markdown. Code is evaluated when the run reaches the review, and may return a string (Markdown) or a content envelope.

## Content envelope

`Content` (`contentSchema`, `isContentEnvelope`) is how a value is shown to a person. `kind` says how to draw it:

| `kind`     | Fields                                                                | Shown as                               |
| ---------- | --------------------------------------------------------------------- | -------------------------------------- |
| `text`     | `text`, `data?`                                                       | Plain text                             |
| `markdown` | `markdown`, `data?`                                                   | Rendered Markdown                      |
| `html`     | `html`, `data?`                                                       | HTML                                   |
| `image`    | `url`, `mime?`, `alt?`, `data?`                                       | An image                               |
| `video`    | `url`, `mime?`, `poster?`, `data?`                                    | A video                                |
| `audio`    | `url`, `mime?`, `data?`                                               | Audio                                  |
| `email`    | `to`, `subject`, `from?`, `cc?`, `bcc?`, `replyTo?`, `text?`, `html?` | A message: its headers, then its body  |
| `file`     | `file` (a file handle), `alt?`                                        | What its `mediaType` is, or a download |
| `json`     | `value`                                                               | JSON                                   |
| `mixed`    | `parts` (a list of envelopes)                                         | Each part, in order                    |

`emailContentSchema` and `fileContentSchema` are the `email` and `file` kinds on their own, with the types `EmailContent` and `FileContent`. A node's `format:` (`outputFormatSchema`) says which kind its output is shown as.

## File values

A file in workflow state is a file handle, never its bytes: `{ kind: 'swirls.file', id, mediaType, name, size, sha256? }` (`fileHandleSchema`, `isFileHandle`, `FILE_HANDLE_KIND`).

A node that makes a file returns a file blob, and the runtime stores the bytes and puts the handle where the blob was: `{ kind: 'swirls.blob', mediaType, name }` with exactly one of `base64` (binary content) or `text` (content that is already a string) (`fileBlobSchema`, `isFileBlob`, `FILE_BLOB_KIND`). Both schemas are strict: a handle or a blob with any other field is refused.

## AI nodes

`aiNodeConfigSchema` is the config of an `ai` node: `kind`, `provider`, `model`, `prompt`, `temperature`, `maxTokens` and `options`. `kind` (`aiKindSchema`, `AIKind`) fixes what the node outputs:

| `kind`   | The node outputs                                                                                                                             |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `text`   | A string.                                                                                                                                    |
| `object` | JSON matching the node's schema.                                                                                                             |
| `image`  | A stored file, as a file handle. A list of file handles when `options.n` is above 1.                                                         |
| `audio`  | Speech synthesized from the prompt, which is the text to speak. One file handle.                                                             |
| `video`  | One file handle.                                                                                                                             |
| `embed`  | One vector (`number[]`) when `prompt` returns a string. A list of vectors (`number[][]`), in order, when `prompt` returns a list of strings. |

A file handle is the `swirls.file` value described under [File values](#file-values).

`options` holds the options specific to the kind. Every option is optional. `text` and `object` take none. A key not listed for a kind is unknown for that kind.

| `kind`  | Schema and type                          | Options                                                                                                                                                                                                                                                                                                                          |
| ------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `image` | `aiImageOptionsSchema`, `AIImageOptions` | `n` (integer, 1 to 10), `size` (string: `"1024x1024"`, or a tier such as `"2K"`), `aspectRatio` (string: `"16:9"`), `resolution` (string: `"1K"`, `"2K"`), `quality` (string: `"low"`, `"medium"`, `"high"`), `format` (`"png"`, `"jpeg"` or `"webp"`), `background` (`"auto"`, `"transparent"` or `"opaque"`), `seed` (integer) |
| `audio` | `aiAudioOptionsSchema`, `AIAudioOptions` | `voice` (string; voices are specific to the model, and most models require one), `format` (`"mp3"` or `"wav"`; the default is `mp3`), `speed` (number), `instructions` (string: tone, pacing, emotion)                                                                                                                           |
| `video` | `aiVideoOptionsSchema`, `AIVideoOptions` | `duration` (integer, in seconds), `resolution` (string: `"720p"`), `aspectRatio` (string), `size` (string: `"WIDTHxHEIGHT"`), `audio` (boolean: generate a sound track), `seed` (integer)                                                                                                                                        |
| `embed` | `aiEmbedOptionsSchema`, `AIEmbedOptions` | `dimensions` (integer)                                                                                                                                                                                                                                                                                                           |

The four option schemas are strict: each refuses a key it does not list. `aiNodeConfigSchema` does not apply them. It keeps `options` as an open record, so a definition is not refused for a node's options.

`audio` adds no tier to `AIModelTier` and no entry to `NODE_CREDIT_POLICIES`. An audio node is priced at the `mid` tier.
