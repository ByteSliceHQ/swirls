import {
  extractSqlParams,
  type NodeDecl,
  type QueryDecl,
  schemaToTypeScript,
} from '@swirls/language'

import { aiOutputTypeString } from './ai-output-types'
import {
  DISK_COPY_FILE_OUTPUT_TS,
  DISK_EXEC_OUTPUT_TS,
  FIRECRAWL_OUTPUT_TS,
  PARALLEL_EXTRACT_OUTPUT_TS,
  PARALLEL_FINDALL_OUTPUT_TS,
  PARALLEL_SEARCH_OUTPUT_TS,
  RESEND_OUTPUT_TS,
  SEARCH_OUTPUT_TS,
} from './vendor-output-types'

/** The `query` block a `database` node runs, when it is in the same file. */
function queryOfNode(node: NodeDecl, queries: readonly QueryDecl[]): QueryDecl | undefined {
  const query = node.type === 'database' ? node.configFields.query : undefined
  return query?.kind === 'string' ? queries.find((q) => q.name === query.value) : undefined
}

function parallelOperation(node: NodeDecl): 'search' | 'extract' | 'findall' | undefined {
  const cv = node.configFields.operation

  if (!cv || cv.kind !== 'string') {
    return undefined
  }

  if (cv.value === 'search' || cv.value === 'extract' || cv.value === 'findall') {
    return cv.value
  }

  return undefined
}

/**
 * Infer a TypeScript output type for a node based on its type and config
 * when no explicit outputSchema is provided.
 */
export function inferOutputTypeForNode(
  node: NodeDecl | undefined,
  queries: readonly QueryDecl[],
): string | undefined {
  if (!node) {
    return undefined
  }

  if (node.type === 'ai') {
    return aiOutputTypeString(node)
  }

  if (node.type === 'parallel') {
    const op = parallelOperation(node)

    if (op === 'search') {
      return PARALLEL_SEARCH_OUTPUT_TS
    }

    if (op === 'extract') {
      return PARALLEL_EXTRACT_OUTPUT_TS
    }

    if (op === 'findall') {
      return PARALLEL_FINDALL_OUTPUT_TS
    }

    return undefined
  }

  if (node.type === 'scrape') {
    return FIRECRAWL_OUTPUT_TS
  }

  if (node.type === 'search') {
    return SEARCH_OUTPUT_TS
  }

  if (node.type === 'email') {
    return RESEND_OUTPUT_TS
  }

  if (node.type === 'disk') {
    const op = node.configFields.operation

    if (op?.kind === 'string' && op.value === 'copy_file') {
      return DISK_COPY_FILE_OUTPUT_TS
    }

    return DISK_EXEC_OUTPUT_TS
  }

  if (node.type === 'database' && node.configFields.query) {
    const row = queryOfNode(node, queries)?.output
    return row ? `(${schemaToTypeScript(row)})[]` : 'Record<string, unknown>[]'
  }

  return undefined
}

/**
 * What the `params` @ts block of a `database` node returns: a value for each
 * `{{name}}` in its query block. SQL gives them no types, so each is unknown.
 */
export function queryParamsReturnTypeString(
  node: NodeDecl,
  queries: readonly QueryDecl[],
): string | undefined {
  const sql = queryOfNode(node, queries)?.sql

  if (sql?.kind !== 'sql_block') {
    return undefined
  }

  const names = extractSqlParams(sql.code)
  return names.length > 0 ? `{ ${names.map((name) => `${name}: unknown`).join('; ')} }` : undefined
}
