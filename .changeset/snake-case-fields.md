---
'@swirls/deploy': minor
'vscode-swirls': minor
---

Fields in `.swirls` are written in `snake_case`: `input_schema`, `output_schema`, `max_tokens`, `failure_policy`, `memory_mib` and the rest. The camelCase spellings are deprecated. They still work and lower to the same deployment definition, and each use is now a warning that names the field to write; the editor strikes it through. Error messages, completions and serialized source use the `snake_case` names. `scripts/snake-case-fields.ts` rewrites existing files.
