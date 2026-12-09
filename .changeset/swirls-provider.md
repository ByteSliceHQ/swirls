---
'@swirls/deploy': minor
'vscode-swirls': minor
---

Add `swirls` as a model provider for `ai` nodes and agents: Swirls inference, which the platform serves and pays for. An agent with `provider: swirls` may leave out `model` for Swirls inference's default and needs no `secrets:` block, and an `ai` node on `swirls` is not told to declare a vendor key. An agent on any other provider that leaves out `model` is now told it can use `provider: swirls` instead.
