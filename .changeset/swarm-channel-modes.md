---
'@swirls/deploy': minor
'vscode-swirls': minor
---

Add typed nested `channel <name> { mode: ... }` blocks inside `.swirls` `swarm` declarations (`threads`, `knowledge`, `human_only`, `log` modes with `description`, `max_peer_hops`, `max_wake`, `writers`, and `wake_on_human_write`), static validation for channel physics constraints and log subscriptions, round-trip serialization, and lowering to `channelConfigs` on `deploymentDefinitionSwarmSchema` while keeping shorthand `channels: [...]` backward-compatible.
