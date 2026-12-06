---
'@swirls/deploy': minor
'vscode-swirls': minor
---

**Breaking:** an agent's `sandbox:`, on the agent or a profile, is now an error instead of a warning. Declare a computer block and set `computer:` on the agent. The error says where each field goes: `cpus`, `memoryMiB` and `diskGiB` to the computer's `resources`, `autoStopMinutes` to `idle`, `autoDeleteMinutes` to `keep`; `autoArchiveMinutes` is dropped, and `ephemeral` is the default (one machine per run). This is a breaking change: a workspace that still sets `sandbox:` no longer deploys.
