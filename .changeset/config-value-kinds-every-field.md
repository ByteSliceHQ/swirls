---
'@swirls/deploy': minor
---

Record `configValueKinds` for every config field written as `@ts` or `@sql`, on every node type. Before, only a fixed list of string fields got a kind, so a field like an http node's `headers: @ts { … }` reached the runtime as a literal code string. A field with no entry is now always the value as written, so plain literals are no longer listed, and the `EXECUTABLE_STRING_FIELDS` export is removed.
