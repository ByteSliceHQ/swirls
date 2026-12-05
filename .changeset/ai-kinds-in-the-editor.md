---
'vscode-swirls': patch
---

Know the `audio` ai kind, the options of each ai kind, and what each kind outputs.

- `kind: audio` on an `ai` node is accepted, and the completions that describe ai kinds list it.
- `provider` on an `ai` node is no longer reported as an unknown property.
- An option is reported as unknown when the node's kind does not take it. Image nodes take `n`, `size`, `aspectRatio`, `resolution`, `quality`, `format`, `background` and `seed`; audio nodes take `voice`, `format`, `speed` and `instructions`; video nodes take `duration`, `resolution`, `aspectRatio`, `size`, `audio` and `seed`; embed nodes take `dimensions`. Before, video and embed nodes took no options and image nodes took three.
- Inside `@ts { }` blocks, `context.nodes.<name>.output` of an `ai` node with no schema is typed by its kind: a string for `text`; a file handle for `image`, `audio` and `video`, or a list of file handles for an image node whose `options.n` is above 1; `number[]` or `number[][]` for `embed`, by whether its prompt returns a string or a list. Before, each was `unknown`.
- The `prompt` block of an embed node may return a string or a list of strings. Before, returning a list was reported as a type error.
