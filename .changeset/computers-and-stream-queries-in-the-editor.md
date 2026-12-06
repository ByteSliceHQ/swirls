---
'vscode-swirls': minor
---

Know the computer, stream and trigger keys of the primitives plan, and warn on an agent's `sandbox`.

- `computer` takes `repos:`, `egress:`, `idle:` and `keep:`, each completed and hovered. A repository path, ref, access, depth or title that cannot work, a host that is a URL, a port or an address, and a malformed duration are reported where they are written.
- `sandbox:` on an agent or a profile is reported as deprecated, with where each of its fields goes on a computer. An agent may list `disks:` together with `computer:`.
- `stream` takes `retention:`, at most 400 days. A `type: stream` node needs only `stream:`; `filter` (a filter object or `@ts`), `since`, `until`, `order`, `limit`, `after`, `group_by` and `measure` are completed and checked, and `context.nodes.<name>.output` of a stream node is typed as `{ records, next, total, through }`, or `{ rows, through }` for a summary. Before, it was a list of records.
- A trigger takes `stream:<name> -> <workflow>` with an optional `filter:`, and highlights it. An unknown key in a trigger is reported and no longer hides the key after it. A trigger that would run the workflow its own stream records is refused.
- Durations accept days, such as `"7d"`.
