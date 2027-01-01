---
'@swirls/deploy': minor
'vscode-swirls': minor
---

An `agent` takes `thinking: off` or `thinking: on`, which says whether its model thinks before it writes. Turning it off can get to the first word of an answer sooner. Left out, the model does what it does by default, and the deployment is the same as before. Any other value is an error that points at it. The setting reaches the deployment definition as `thinking` on the agent block. A model that cannot stop thinking is not stopped by it.
