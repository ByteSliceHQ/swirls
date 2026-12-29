# Example `.swirls` files

## Basics

| File | What it shows |
|------|----------------|
| **minimal.swirls** | One form, one workflow (`root` code node), one trigger. Optional review on `root`. |
| **contact-form-workflow.swirls** | Form → normalize (`root`) → AI summarize → email confirmation. |
| **ai-tasks.swirls** | One AI node of every kind (`text`, `object`, `image`, `audio`, `video`, `embed`) in parallel from one entry, each with the `options` of its kind; a code node then reads every output. |
| **image-classify.swirls** | File upload (`swirls:file`) → AI vision (`kind: object`); `remix_image` returns generated image handles via engine blob promotion; `vision_lab` Surface app with chat agent, remix OpenUI page (`WorkflowLauncher` + `RunTimeline`). |

## Resources and triggers

| File | What it shows |
|------|----------------|
| **webhook-and-schedule.swirls** | `webhook` + `schedule` resources, one workflow, two triggers on the same workflow. |
| **secrets-declaration.swirls** | Top-level `secret { vars: [...] }`, node `secrets:`, `context.secrets`. |

## Schemas and TypeScript

| File | What it shows |
|------|----------------|
| **named-schema.swirls** | Top-level `schema name { }`, `schema: name` on form and nodes, `version:` |
| **standalone-ts-ref.swirls** + **normalize-email.ts.swirls** | `code: @ts "./normalize-email.ts.swirls"` — logic in a `.ts.swirls` file. |

## Routing and branching

| File | What it shows |
|------|----------------|
| **switch-routing.swirls** | `switch` + `cases` / `router`, labeled edges, AI + code branches. |

## Subworkflows

| File | What it shows |
|------|----------------|
| **subgraph.swirls** | `type: workflow` with `workflow: ` + `input: @ts`, child workflow in the same file. |

## Agents (tool-calling workflows)

| File | What it shows |
|------|----------------|
| **agent.swirls** | Top-level `agent { }` profiles with `secrets:`, nested `role { … }`, workflow-backed `tools: [ … ]`, and `type: agent` webhook demos sharing tool subgraphs.
| **workflow-execute-agent-tool.swirls** | E2E target for `swirls workflow execute`: parent workflow → `type: agent` node → agent calls a single workflow-backed tool that performs a basic code transformation (string reversal). |
| **computer-agent-write-poem.swirls** | E2E target for `swirls workflow execute`: parent workflow → `type: agent` node → agent uses `write_file` on its computer to save a poem as `poem_<unix>.txt` (topic from root input); successful runs persist to `store_poems` stream. |
| **chat-delegating.swirls** | Chat entry `agent` whose tool workflow wraps an `agent` node delegating to a second agent (multi-agent delegation). |

## Loops (`map` / `while`)

| File | What it shows |
|------|----------------|
| **loop-batch-pipeline.swirls** | `map` with inline multi-node `subgraph`, `merge`, then `while` with `condition` / `update` / `max_iterations`, `context.iteration`. |

## Reviews

| File | What it shows |
|------|----------------|
| **review-workflow.swirls** | Review `schema`, `context.reviews`, inline object-literal `input_schema` / `output_schema`. |
| **content_review.swirls** | AI screen, review with **`actions:`**, switch routing on `context.reviews.*.decision`, Resend branches. |
| **review-previews.swirls** | What a reviewer is shown: review `content: @ts { }` returning Markdown, a `mixed` envelope (image + video + HTML + a stored file), and an `email` envelope; a review on an `email` node with no `content`; an upstream node with `format: markdown`; a code node returning a `swirls.blob`. |

## Streams (persist + query)

| File | What it shows |
|------|----------------|
| **stream.swirls** | Top-level `stream { workflow: , condition:, prepare: }`, `type: stream` + `filter: @ts`, `context.output` for leaves. |
| **repos-egress-and-stream-queries.swirls** | `computer` with `repos:` (`self`, a change to a named repository), `egress:` with one host that may receive a secret, `idle:` and `keep:`; an agent with `computer:` and `disks:`, and one with `disks:` alone; a stream with `retention:`; stream nodes with `limit`, an `@ts` and a literal `filter`, `order`, `since`, and a `group_by` / `measure` summary; a `stream:` trigger with a filter. |
| **stream-switch.swirls** | Switch workflow + stream `condition` / `prepare` with optional `context.output` leaves. |

## Integrations

| File | What it shows |
|------|----------------|
| **connected-database.swirls** | A database you already run: `connection` with `provider: postgres`, `database` with `connection:`, and a `type: database` node that runs a `query` block. |
| **disk.swirls** | Top-level `disk { id, region, secrets: }`, `type: disk` with `disk:` + `command:` (Swirls Cloud: Archil `disk.exec`). |
| **vendor-keys.swirls** | Shared `PARALLEL_API_KEY`, `FIRECRAWL_API_KEY`, `RESEND_API_KEY` declarations for integration examples (one block name per key, project-wide). |
| **parallel-web-research.swirls** | `parallel` `operation: search` and `extract`. |
| **parallel-findall.swirls** | `operation: findall`, polling fields, `match_conditions`. |

`search-telem.swirls` demonstrates optional Telem web discovery with its own secret block; set `telem_research::TELEM_API_KEY` in project secrets.
