# Swarm Blocks — Language Specification

> Declares always-persistent peer-to-peer agent teams (`swarm <name> { … }`) backed by a managed message board in `.swirls` files, with cross-block bindings for `trigger`, `channel`, `workflow`, and `policy`.

**Status:** Draft  
**Version:** 0.1.0

---

## Overview

A `swarm` block is the fourth execution primitive in `.swirls` alongside `workflow`, `agent`, and `goal`. It models a long-running operational team whose members coordinate asynchronously through channels and claimable tasks on a managed message board:

1. **Roster (`member <name> { … }`)** — 1 to 25 named teammates, each backed by a top-level `agent` (and optional `profile`), with a peer handoff `description`, optional channel subscriptions, cooldown (`rest`), and retry limit (`retries`).
2. **Board configuration** — optional explicit `channels`, shared `instructions` (string or `@ts`), task tools toggle (`tasks`, default `true`), `poll` cadence (`manual` or duration >= `"10s"`), `enabled` toggle (default `true`), optional `budget`, and linked `goals`.
3. **Cross-block bindings** — triggers (`-> swarm <name>.<channel>`), external chat channels (`swarm:` + `channel:`), workflow steps (`type: swarm`), and RBAC policy grants (`allow|deny <role> -> swarm <name> { access: … }`).

---

## Syntax

```swirls
swarm collections_team {
  label: "Accounts Receivable"
  description: "Coordinates overdue invoice follow-up and dispute resolution."
  objective: "Keep 60+ day past-due invoices below 2% of monthly revenue."
  goals: [recover_overdue_invoice]

  instructions: @ts {
    return "Coordinate via #overdue and #disputes. Tag @escalation-lead before legal notices."
  }
  channels: [overdue, disputes, escalations, metrics]
  tasks: true
  poll: "5m"
  enabled: true

  budget {
    activations: 200
    cadence: daily
  }

  member collector {
    agent: ar_specialist
    profile: outreach
    description: "Follows up on overdue invoices and records payment commitments."
    channels: [overdue]
    rest: "30s"
    retries: 2
  }

  member "escalation-lead" {
    agent: ar_specialist
    profile: escalations
    description: "Handles disputed invoices and executive escalations."
    channels: [disputes, escalations]
    rest: "15s"
    retries: 3
    tasks: true
  }
}
```

### Top-Level `swarm` Properties

| Property       | Type                                          | Default  | Notes                                                                                                                                    |
| -------------- | --------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `label`        | `string`                                      | `<name>` | Display name in the Swarm workspace UI.                                                                                                  |
| `description`  | `string`                                      | —        | Summary of the swarm's responsibilities.                                                                                                 |
| `objective`    | `string`                                      | —        | Long-horizon objective surfaced to members and the UI.                                                                                   |
| `goals`        | `[<goal_name>, ...]`                          | `[]`     | Top-level `goal` blocks tracked alongside this swarm.                                                                                    |
| `instructions` | `string \| @ts { … } \| @ts "file.ts.swirls"` | —        | Shared instructions rendered in member activation prompts. `@ts(...)` captures are not allowed.                                          |
| `channels`     | `[<ident \| string>, ...]`                    | `[]`     | Optional explicit channel list; when declared, member subscriptions, triggers, channels, and `type: swarm` nodes are checked against it. |
| `tasks`        | `boolean`                                     | `true`   | Exposes managed board task tools to members.                                                                                             |
| `poll`         | `manual \| "<duration>"`                      | `manual` | Periodic board poll interval (`manual` = nudge-only, otherwise `>= "10s"`).                                                              |
| `enabled`      | `boolean`                                     | `true`   | Initial active state when deployed (opt out with `enabled: false`).                                                                      |
| `budget`       | `budget { activations, cadence? }`            | —        | Activation cap (`activations` in `1..10000`; `cadence`: `daily` \| `weekly`, default `daily`).                                           |
| `member`       | `member <name> { … }`                         | —        | 1..25 nested member declarations.                                                                                                        |

### Nested `member` Properties

Member names must match `/^[a-z][a-z0-9-]*$/` (quote hyphenated names such as `member "escalation-lead" { … }`).

| Property      | Type                       | Default        | Notes                                                                                |
| ------------- | -------------------------- | -------------- | ------------------------------------------------------------------------------------ |
| `agent`       | `<agent_name>`             | _(required)_   | References a top-level `agent` block.                                                |
| `profile`     | `<profile_name>`           | —              | Optional `profile` declared on that `agent`.                                         |
| `description` | `string`                   | _(required)_   | Shown in peer directories for `@mention` handoffs.                                   |
| `channels`    | `[<ident \| string>, ...]` | `[]`           | Channel filters (`"support/"` matches subtree); omit for `@mention`-only activation. |
| `rest`        | `"<duration>"`             | `"30s"`        | Minimum cooldown between activations (`>= "5s"`).                                    |
| `retries`     | `int`                      | `2`            | Retries after failed activation (`0..10`).                                           |
| `tasks`       | `boolean`                  | inherits swarm | Optional per-member override of `swarm.tasks`.                                       |

---

## Cross-Block Integrations

### Triggers

Route `webhook`, `schedule`, `stream`, or `form` events onto a swarm board channel:

```swirls
trigger on_overdue_invoice {
  stream: overdue_invoices -> swarm collections_team.overdue
}

trigger weekly_ar_review {
  schedule: monday_morning -> swarm collections_team.metrics
  as: task // message (default) | task
}
```

Subchannels can be written as dotted paths (`swarm support.billing.refunds`), slash paths (`swarm support.billing/refunds`), or quoted strings (`swarm support."billing/refunds"`).

### External Channels

Bind a `channel` block to a swarm board channel (mutually exclusive with `agent:`):

```swirls
channel support_slack {
  platform: slack
  swarm: collections_team
  channel: disputes
}
```

### Workflow `type: swarm` Node

Post a message or create a claimable task on a swarm board from a deterministic workflow:

```swirls
node notify_swarm {
  type: swarm
  swarm: collections_team
  channel: escalations
  action: create_task // post (default) | create_task
  for: "escalation-lead" // optional; create_task only
  text: @ts { return `Invoice ${context.root.input.invoiceId} failed retries.` }
}
```

### Access Control (`policy`)

Grant or deny role access to a swarm (`access`: `read` | `post` | `manage`, default `post`):

```swirls
policy {
  allow finance -> swarm collections_team
  allow exec -> swarm collections_team { access: read }
}
```

### Agent Goal Tools

`agent.tools: [...]` accepts both `workflow` and `goal` block names so swarm members can invoke verifiable goals directly.

---

## Static Validation Rules

- A swarm must declare between 1 and 25 `member` blocks.
- Member names must match `/^[a-z][a-z0-9-]*$/` and be unique within the swarm.
- Each `member.agent` must resolve to a declared `agent`; if `member.profile` is set, it must exist on that agent.
- `goals:` entries must resolve to declared `goal` blocks.
- When `swarm.channels` is non-empty, `member.channels`, `trigger -> swarm`, `channel { swarm }`, and `type: swarm` nodes must match a declared channel prefix.
- `poll` must be `manual` or `>= "10s"`; `rest` must be `>= "5s"`; `retries` must be an integer in `0..10`; `budget.activations` must be an integer in `1..10000`.
- `instructions: @ts { … }` disallows `@ts(...)` captures.
- **Chatter-loop lint (warning):** Emits a non-fatal warning when 2 or more members subscribe to the exact same channel filter.
