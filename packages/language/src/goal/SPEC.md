# Goal Blocks — Language Specification

> Declares verifiable operational goals (`goal <name> { … }`) in `.swirls` files, decoupling _what must be achieved_ (`ensure`, `invariant`, `optimize`, `budget`) from _how it is executed_ (`workflow` or `agent`).

**Status:** Draft  
**Version:** 0.1.0

---

## Overview

A `goal` block is the declarative operational contract of a Swirls system. It defines:

1. **Contract surface** (`input`, `output`, `invariant`, `ensure`, `budget`) — hashed into `contractHash` at deploy time so runtimes and `deploy_protect` detect any relaxation of success criteria.
2. **Active execution strategy** (`by: <workflow_or_agent>`) — runs directly without wrapper workflows, and can be swapped without changing `trigger`, `policy`, or `playbook` bindings.
3. **Continuous optimization axes** (`optimize`) — built-in (`cost`, `duration`, `interventions`, `tokens`) or custom `@ts` scorers recorded on every run for analytics and RLVR trajectories.

## Syntax

```swirls
goal generate_quote {
  label: "Generate customer quote"
  objective: "Produce a commercially viable quote satisfying the customer's requirements."

  input: quote_request
  output: quote_result
  by: quoting_agent

  invariant {
    minimum_margin {
      before: [send_quote]
      on_violation: block
      check: @ts {
        const ok = context.args.margin >= 0.15
        return { pass: ok, reason: ok ? undefined : `margin ${context.args.margin} < 0.15` }
      }
    }
  }

  ensure {
    quote_persisted {
      query: quote_by_request_id
      check: @ts {
        return { pass: context.rows.length === 1 }
      }
    }
  }

  optimize {
    minimize: cost
    minimize: duration
    minimize: interventions
    maximize: gross_profit @ts { return context.output.grossProfit }
  }

  budget {
    cost: 0.50
    tokens: 50000
    duration: "10m"
    attempts: 3
  }
}
```
