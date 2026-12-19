---
'@swirls/deploy': minor
'vscode-swirls': minor
---

Declare an app's backend in .swirls: `model <Name> { }` settings inside `database` blocks (title, search, timeline, `unique`, immutable, readonly, `lock`, append_only), checked against the block's @prisma schema; database and action grants in `policy` (`allow|deny <role> -> database <name> { read, write, where <Model>: { … } }`, `deny <role> -> database <name> { models }`, `allow|deny <role> -> action <name>`); roles without `match` as assigned roles; `data:` triggers on a model's rows being created, updated or deleted, with `when:`; and `actions: [...]` on `app` blocks. All of it lowers into the deployment definition. The JSON Schema to TypeScript converter moves into `@swirls/language` as `schemaToTypeScript`, and the editor hovers model settings and completes the new trigger keys.
