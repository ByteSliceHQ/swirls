---
'@swirls/deploy': minor
'vscode-swirls': minor
---

Refactor the `app` block for Swirls v2 web applications (`repo`, `path`, `framework`, `access`, `privateDatabase`, `databases`, `workflows`, `agents`, `webhooks`, `streams`, `disks`, `secrets`, `migrate`, `healthPath`, `crons`), add `apps.<name>.url` and `apps.<name>.token` `@ts(...)` captures, update LSP go-to-definition/references/hover/completions/virtual-docs, and reject `type: database` nodes targeting an app's private database.
