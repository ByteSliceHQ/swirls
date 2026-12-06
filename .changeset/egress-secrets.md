---
'@swirls/deploy': minor
'vscode-swirls': minor
---

A computer's `egress:` entry can name the secrets a host may receive: `{ host: "api.openai.com", secrets: [{ secret: model_keys.OPENAI_API_KEY, header: "authorization", format: bearer }] }`. The machine sees only a placeholder for such a secret, and the platform's gateway writes the real value into the header on requests to that host. A plain quoted host still means a host with no secret.

The validator refuses a secret that is not a declared `secret` block variable, the same secret twice on one host, and a header the connection or the gateway owns; it warns when a step on a computer uses a secret that no egress host may receive, since the machine will not receive it.

Lowered, `egress` is a list of `{ host, secrets: [{ block, variable, header, format }] }` (header in lower case, `format` `bearer` or `plain`, default `plain`). A stored definition whose entries are plain strings still reads, as hosts with no secrets.
