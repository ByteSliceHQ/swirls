---
'@swirls/deploy': minor
---

Lower the language keys of the primitives plan: computers with repositories, egress and a lifetime; stream retention, stream queries and stream triggers. Several are breaking.

- A computer block in the definition gains `repos` (each entry `{ repo, path?, ref?, access, title?, depth, submodules, lfs }`, with `repo` `{ kind: 'self' }` or `{ kind: 'named', name }` and `ref` `deployed`, `head`, a branch or a commit), `egress` (hosts, exact or `*.` and a domain; empty means none), `idleSeconds` and `keepSeconds`. None of them is part of `recipeHash`.
- Breaking: `needsMountTooling` is gone from the computer block and from `compileComputerRecipe`, and so are `COMPUTER_MOUNT_PACKAGES`, `COMPUTER_MOUNT_KIT` and the `boundByAgent` input. A disk or an agent binding adds no packages; `recipePackages` takes `(software, harness?)`. The `recipeHash` of a computer with disks or bound by an agent changes.
- A stream gains `retentionSeconds` from `retention:`.
- Breaking: a `type: stream` node's `version` and `filter` are optional. `filter` is a filter object (`StreamFilter`) or `@ts` code, and the node gains `since`, `until` (`{ at }`, `{ agoSeconds }` or code), `order`, `limit`, `after`, `groupBy` (from `group_by:`; `{ period }` or `{ field }`) and `measure` (`{ op: 'count' }` or `{ op, field }`). Keys written as code are recorded in `configValueKinds`.
- A trigger's `resourceType` may be `stream`, with the stream's id as `resourceId` and an optional `filter`. A filter on any other trigger is refused by the definition.
- `@swirls/definition/stream-query` holds the filter model (`streamFilterSchema`, `streamFilterProblems`, `isStreamFilter`), the order, time bound, group and measure schemas, and the read and retention limits.
- An agent's `disks` may be set together with `computer`. `sandbox` still lowers as before; the language warns that it is deprecated.
- The language changes below reach the build: durations accept days (`"90d"`), each key of a trigger is read on its own (an unknown key no longer swallows the next, so `enabled:` after `filter:` now counts), a stream trigger that would feed itself is refused, and the new keys are validated.
