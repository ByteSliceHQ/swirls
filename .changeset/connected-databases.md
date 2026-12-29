---
'@swirls/deploy': minor
'vscode-swirls': minor
---

A `database` can be one the customer already runs. `connection: <name>` names the `connection` block that holds the account, the `@prisma` schema describes the tables that are there, and nothing in the file may change their structure: `migration` blocks, `unique` rules, `timeline` and `data` triggers are errors on a connected database. The deployment definition carries it as `databaseBlocks[].connectionRef`.

A `type: database` node can run a `query` block: `query: <name>`, with `params` for its `{{name}}` placeholders. Its output is the rows.

**Breaking:** the `postgres` block and the `type: postgres` node are removed, with `postgresBlocks` in the deployment definition. Declare a `connection` with `provider: postgres` and a `database` with `connection:` instead; read with a `query` block and write with a `database` node's `run`. Every definition's fingerprint changes once, because `postgresBlocks` was part of it.
