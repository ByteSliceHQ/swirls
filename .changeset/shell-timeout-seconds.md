---
'@swirls/deploy': minor
'vscode-swirls': minor
---

A `shell` node takes `timeoutSeconds`: a whole number of seconds from 1 to 3600 (`SHELL_NODE_TIMEOUT_SECONDS_MAX`) that its command may run before it is stopped and the step fails. The validator refuses any other value, the language server offers the key, and it lowers into the node's config as `timeoutSeconds`. Before, the key was dropped and the runtime's default always applied.
