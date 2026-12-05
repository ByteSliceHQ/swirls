# Changelog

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
