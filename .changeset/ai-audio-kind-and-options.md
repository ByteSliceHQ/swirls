---
'@swirls/deploy': minor
---

Add the `audio` ai kind, and define the options each ai kind takes.

- An `ai` node may have `kind: audio`. The node synthesizes speech from its prompt, which is the text to speak, and outputs one file handle (`swirls.file`). Before, `kind: audio` was refused as an invalid ai kind. The kinds are now `text`, `object`, `image`, `audio`, `video` and `embed`.
- The diagnostic for an invalid ai kind lists the kinds from `aiKindSchema`, so it names `audio`.
- The options of each kind have a schema in the definition, beside `aiImageOptionsSchema`: `aiAudioOptionsSchema` (`voice`, `format`, `speed`, `instructions`), `aiVideoOptionsSchema` (`duration`, `resolution`, `aspectRatio`, `size`, `audio`, `seed`) and `aiEmbedOptionsSchema` (`dimensions`), with the types `AIImageOptions`, `AIAudioOptions`, `AIVideoOptions` and `AIEmbedOptions`. `text` and `object` take no options.
- `aiImageOptionsSchema` gains `resolution`, `quality`, `format` (`png`, `jpeg` or `webp`), `background` (`auto`, `transparent` or `opaque`) and `seed`. Its `n` is now an integer from 1 to 10, and the schema is strict: it refuses a key it does not list, as the three new schemas do.
- Lowering is unchanged: a node's `options` reach the definition as written, and `aiNodeConfigSchema` keeps them as an open record. This package does not export the option schemas.
- `audio` adds no credit tier. `AIModelTier` and `NODE_CREDIT_POLICIES` are unchanged.
