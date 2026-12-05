---
'@swirls/deploy': minor
---

Record which fields of a node's `review:` block were written as code, and add the `email` and `file` content kinds.

- A review's `title`, `description`, `content`, `approvedOutput` or `rejectedOutput` written as `@ts { … }` or `@sql { … }` now has an entry in the node's `configValueKinds`, under `review.<field>` (`review.content`, `review.title`, …). Before, a review field written as code lowered to a plain string with no entry, so a runtime could not tell it from a literal and showed the source text. A review field with no entry is the value as written. Entries for `config` fields are unchanged.
- `buildConfigValueKindsFromNodeDecl` takes the lowered `reviewConfig` and the parser's `reviewConfigKinds`; both are optional.
- The definition fingerprint of a workflow that reviews with code changes, because the kinds are part of it.
- The content envelope (`Content`) gains `{ kind: 'email', to, subject, from?, cc?, bcc?, replyTo?, text?, html? }` and `{ kind: 'file', file, alt? }`, where `file` is a `swirls.file` handle.
- A file blob, `{ kind: 'swirls.blob', mediaType, name }` with exactly one of `base64` or `text`, is defined beside the file handle: what a node returns to have bytes stored as a file.
