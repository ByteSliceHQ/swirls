---
'@swirls/deploy': minor
'vscode-swirls': minor
---

Type what an app reads in .swirls: `queries: [...]` on `app` blocks names the `query` blocks the app may run, each on a database the app lists in `databases:`; `output:` on a `query` block gives the JSON Schema of one row, as `@json { … }` or the name of a `schema` block, and a query an app lists must have one so the app's SDK is typed; and `policy` takes query and stream grants (`allow|deny <role> -> query <name>`, `allow|deny <role> -> stream <name>`). They lower into the deployment definition as `apps[].queries`, `queryBlocks[].output` (with `params` as before) and grants `{ effect, role, query }` and `{ effect, role, stream }`. The editor completes an app's keys, a query's keys, grant targets and the names they take, hovers a listed query or stream with its row type, and navigates from `queries:` and query and stream grants to their blocks.
