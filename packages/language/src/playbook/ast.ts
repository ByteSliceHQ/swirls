/**
 * AST for top-level `playbook` blocks (hosted test suites and benchmarks).
 */

import type { ConfigValue, JsonBlockInfo, SourceRange } from '../ast'

export type AssertionSeverity = 'soft' | 'gate'

export type ExpectStatus = 'completed' | 'failed' | 'waiting'

export type ExpectAssertion =
  | {
      kind: 'status'
      status: ExpectStatus
      severity?: AssertionSeverity
      label?: string
      range: SourceRange
    }
  | {
      kind: 'output'
      value?: JsonBlockInfo
      literal?: Record<string, unknown>
      severity?: AssertionSeverity
      label?: string
      range: SourceRange
    }
  | {
      kind: 'nodeOutput'
      node: string
      value?: JsonBlockInfo
      literal?: Record<string, unknown>
      severity?: AssertionSeverity
      label?: string
      range: SourceRange
    }
  | {
      kind: 'nodeStatus'
      node: string
      status: ExpectStatus
      severity?: AssertionSeverity
      label?: string
      range: SourceRange
    }
  | {
      kind: 'includes'
      value: string
      on?: string
      severity?: AssertionSeverity
      label?: string
      range: SourceRange
    }
  | {
      kind: 'matches'
      value: string
      on?: string
      severity?: AssertionSeverity
      label?: string
      range: SourceRange
    }
  | {
      kind: 'equals'
      value?: JsonBlockInfo
      literal?: unknown
      severity?: AssertionSeverity
      label?: string
      range: SourceRange
    }
  | {
      kind: 'similar'
      to: string
      min: number
      severity?: AssertionSeverity
      label?: string
      range: SourceRange
    }
  | {
      kind: 'events'
      events: string[]
      severity?: AssertionSeverity
      label?: string
      range: SourceRange
    }
  | {
      kind: 'called'
      names: string[]
      severity?: AssertionSeverity
      label?: string
      range: SourceRange
    }
  | {
      kind: 'notCalled'
      names: string[]
      severity?: AssertionSeverity
      label?: string
      range: SourceRange
    }
  | {
      kind: 'order'
      names: string[]
      severity?: AssertionSeverity
      label?: string
      range: SourceRange
    }
  | {
      kind: 'path'
      names: string[]
      severity?: AssertionSeverity
      label?: string
      range: SourceRange
    }
  | {
      kind: 'budget'
      duration?: string
      durationSeconds?: number
      tokens?: number
      cost?: number
      severity?: AssertionSeverity
      label?: string
      range: SourceRange
    }

export interface ExpectDecl {
  assertions: ExpectAssertion[]
  range: SourceRange
}

export interface JudgeDecl {
  rubric?: string
  criteria?: string
  minScore?: number
  severity?: AssertionSeverity
  label?: string
  model?: string
  /** Deterministic @ts scorer (or @ts file ref) over execution outputs. */
  ts?: ConfigValue
  range: SourceRange
}

/**
 * One scenario inside a `playbook` block (authored as `case <name> { … }`;
 * `eval <name> { … }` is accepted as a parser alias). Targets either a
 * `workflow:` or a `goal:` (with optional `by:` executor override for
 * benchmarking competing strategies against the same goal).
 */
export interface PlaybookCaseDecl {
  name: string
  workflow?: string
  workflowRange?: SourceRange
  goal?: string
  goalRange?: SourceRange
  /** Optional executor override (`workflow` or `agent`) when targeting a `goal:`. */
  by?: string
  byRange?: SourceRange
  input?: JsonBlockInfo
  inputLiteral?: Record<string, unknown>
  dataset?: JsonBlockInfo
  timeout?: string
  timeoutSeconds?: number
  retries?: number
  tags?: string[]
  skip?: string
  judge?: JudgeDecl
  expect?: ExpectDecl
  range: SourceRange
}

/** Alias retained for compatibility; `case` and `eval` share one unified shape. */
export type PlaybookEvalDecl = PlaybookCaseDecl

/** Top-level `playbook <name> { … }` suite. */
export interface PlaybookDecl {
  name: string
  label?: string
  description?: string
  docComment?: string
  /** Reference to a `mock` block name. */
  mocks?: string
  mocksRange?: SourceRange
  tags?: string[]
  cases: PlaybookCaseDecl[]
  range: SourceRange
}
