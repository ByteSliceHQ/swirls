/**
 * Recursively strip `range`, `innerRange`, `flowRange`, `inputSchemaBlock`,
 * `outputSchemaBlock`, `schemaBlock`, and `docComment` fields from an AST value,
 * and the `sourcePath` and `sourceMount` marks merging adds to each declaration.
 * These are editor/LSP-only metadata and not meaningful for deployment.
 */
export function stripEditorMetadata(value: unknown): unknown {
  if (value === null || value === undefined) {
    return value
  }

  if (Array.isArray(value)) {
    return value.map(stripEditorMetadata)
  }

  if (typeof value === 'object') {
    const stripped: Record<string, unknown> = {}

    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (
        key === 'range' ||
        key === 'innerRange' ||
        key === 'flowRange' ||
        key === 'inputSchemaBlock' ||
        key === 'outputSchemaBlock' ||
        key === 'schemaBlock' ||
        key === 'docComment' ||
        key === 'sourcePath' ||
        key === 'sourceMount' ||
        key === 'sourcePathRange' ||
        key === 'pathRange' ||
        key === 'databaseRange' ||
        key === 'nameRange' ||
        key === 'accentRange' ||
        key === 'logoRange' ||
        key === 'schemas' ||
        key === 'schemaRef' ||
        key === 'schemaRefRange' ||
        key === 'inputSchemaRef' ||
        key === 'inputSchemaRefRange' ||
        key === 'outputSchemaRef' ||
        key === 'outputSchemaRefRange' ||
        key === 'visibilityRange' ||
        key === 'achievesRange' ||
        key === 'goalNameRange' ||
        key === 'goalRange' ||
        key === 'byRange' ||
        key === 'queryRange' ||
        key === 'beforeRanges' ||
        key === 'onViolationRange' ||
        key === 'metricRange' ||
        key === 'costRange' ||
        key === 'tokensRange' ||
        key === 'durationRange' ||
        key === 'attemptsRange' ||
        key === 'repoRange' ||
        key === 'frameworkRange' ||
        key === 'accessRange' ||
        key === 'identityRange' ||
        key === 'privateDatabaseRange' ||
        key === 'databasesRanges' ||
        key === 'workflowsRanges' ||
        key === 'agentsRanges' ||
        key === 'webhooksRanges' ||
        key === 'streamsRanges' ||
        key === 'disksRanges' ||
        key === 'migrateRange' ||
        key === 'healthPathRange' ||
        key === 'cronsRange' ||
        key === 'scheduleRange' ||
        key === 'goalsRanges' ||
        key === 'channelsRanges' ||
        key === 'tasksRange' ||
        key === 'pollRange' ||
        key === 'enabledRange' ||
        key === 'activationsRange' ||
        key === 'cadenceRange' ||
        key === 'profileRange' ||
        key === 'thinkingRange' ||
        key === 'restRange' ||
        key === 'retriesRange' ||
        key === 'swarmRange' ||
        key === 'swarmNameRange' ||
        key === 'swarmChannelRange' ||
        key === 'swarmActionRange'
      ) {
        continue
      }

      stripped[key] = stripEditorMetadata(val)
    }

    return stripped
  }

  return value
}
