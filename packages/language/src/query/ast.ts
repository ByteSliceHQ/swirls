import type { ConfigValue, JsonBlockInfo, JsonSchemaLiteral, SourceRange } from '../ast'

/** Top-level `query` block: read-only SQL against a managed database. */
export interface QueryDecl {
  /** Set by deploy bundle / tooling; not produced by the parser. */
  id?: string
  name: string
  label: string
  description?: string
  docComment?: string
  enabled?: boolean
  /** Managed database block this query runs against. */
  database: string
  databaseRange?: SourceRange
  /** @sql block body executed at query time. */
  sql?: ConfigValue
  /** `output:` JSON Schema of one result row (an object schema). */
  output?: JsonSchemaLiteral
  /** Set when output was written as an @json { } block (for LSP). */
  outputBlock?: JsonBlockInfo
  /** `output: schema_name` reference to a top-level `schema` block. */
  outputRef?: string
  outputRefRange?: SourceRange
  range: SourceRange
}
