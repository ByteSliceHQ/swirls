---
'@swirls/deploy': minor
'vscode-swirls': minor
---

Add the persistent `swarm` primitive to the Swirls DSL (nested `member` and `budget` blocks, `trigger -> swarm`, `channel { swarm }`, workflow `type: swarm` nodes, `policy -> swarm`, and chatter-loop validation), allow `goal` blocks in `agent.tools` / `profile.tools`, lower swarms into `deploymentDefinitionSchema`, and add LSP navigation/completion/hover support.
