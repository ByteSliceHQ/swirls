export type { DecisionDecl } from './decision'
export { decisionDeclarations, parseDecisionBlock, resolveDecisionDefinition } from './decision'

/**
 * @swirls/language — Parser, AST, and validator for the .swirls DSL.
 */

export type { ActionDecl, ActionEncoding, ActionHttpMethod } from './action/ast'
export { ACTION_ENCODINGS, ACTION_HTTP_METHODS } from './action/ast'
export {
  findActionDecl,
  resolveActionInputSchema,
  resolveActionOutputSchema,
} from './action/resolve'
export { validateActionBlocks } from './action/validator'
export { resolveAgentProvider } from './agent/provider'
export {
  agentContextToDeploymentPayload,
  agentSandboxToDeploymentPayload,
  agentSuggestionsToDeploymentPayload,
  agentWalletToDeploymentPayload,
} from './agent/validator'
export {
  APP_ACCESS_MODES,
  APP_FRAMEWORKS,
  APP_SHELL_PRESETS,
  hasAppSurfaceFields,
  hasAppWebFields,
  isAppAccess,
  isAppFramework,
  isAppShellPreset,
  isV2WebApp,
} from './app/ast'
export { APP_THEMES, isAppTheme } from './app/themes'
export { validateAppBlocks } from './app/validator'
export type {
  AgentContextDecl,
  AgentDecl,
  AgentProfileDecl,
  AgentSandboxDecl,
  AgentWalletDecl,
  AppAccess,
  AppBrand,
  AppBrandTokenEntry,
  AppBrandTokenMap,
  AppBrandTokens,
  AppCronDecl,
  AppDecl,
  AppFramework,
  AppNav,
  AppPage,
  AppSecretRef,
  AppShell,
  AppShellPreset,
  AuthDecl,
  AuthType,
  ChannelDecl,
  ChannelMode,
  ChannelPlatform,
  ClaimCondition,
  ComputerDecl,
  ComputerDurationDecl,
  ComputerEgressHost,
  ComputerEgressSecretDecl,
  ComputerHarnessDecl,
  ComputerRepoDecl,
  ComputerRepoValue,
  ConditionDecl,
  ConditionFieldDecl,
  ConditionScalar,
  ConditionScalarDecl,
  ConditionTestDecl,
  ConfigValue,
  ConnectionDecl,
  ConnectionProvider,
  ConnectorDecl,
  DatabaseDecl,
  DatabaseGrantFields,
  DatabaseGrantModelsDecl,
  DatabaseGrantWhereDecl,
  DatabaseLockDecl,
  DatabaseModelSettingsDecl,
  DatabaseUniqueRuleDecl,
  DataTriggerOp,
  DeprecatedField,
  Diagnostic,
  DiskDecl,
  EdgeDecl,
  FieldListDecl,
  FormDecl,
  FormVisibility,
  GoalBudgetDecl,
  GoalBuiltInOptimizeMetric,
  GoalCheckDecl,
  GoalDecl,
  GoalInvariantDecl,
  GoalOnViolation,
  GoalOptimizeDecl,
  GoalOptimizeDirection,
  JsonBlockInfo,
  JsonSchemaLiteral,
  McpAuthMode,
  McpDecl,
  MigrationDecl,
  IdentityClaimDecl,
  IdentityDecl,
  NetworkDatabaseExposureDecl,
  NetworkDecl,
  NetworkExposeDecl,
  NetworkNamedExposureRef,
  NodeDecl,
  OperationCommandDecl,
  OperationDecl,
  PolicyDecl,
  PolicyGrant,
  PostgresDecl,
  PostgresTableDecl,
  PrismaBlockInfo,
  QueryDecl,
  ReviewCodeField,
  ReviewConfigKind,
  ReviewConfigLiteral,
  RoleDecl,
  ScheduleDecl,
  SchemaDecl,
  SecretBlockType,
  SecretsDecl,
  SkillDecl,
  SourcePosition,
  SourceRange,
  SqlBlock,
  StreamDecl,
  StreamRetentionDecl,
  StreamVersionDecl,
  SwarmAccessLevel,
  SwarmBudgetCadence,
  SwarmBudgetDecl,
  SwarmChannelDecl,
  SwarmChannelMode,
  SwarmChannelWriters,
  SwarmDecl,
  SwarmInstructionsKind,
  SwarmMemberDecl,
  SwarmNodeAction,
  SwarmTriggerAction,
  SwirlsFile,
  TriggerDecl,
  TriggerType,
  TsBlock,
  TsCaptureBinding,
  ViewComputedColumnDecl,
  ViewDecl,
  ViewStreamRef,
  WebhookDecl,
  WorkflowDecl,
} from './ast'
export { isReviewCodeField, REVIEW_CODE_FIELDS } from './ast'
export { fieldNameInSource, toSnakeCaseFields } from './field-names'
export { channelResponsePolicyToDeploymentPayload } from './channel/validator'
export { SWIRLS_HARNESSES } from './computer/harness'
export { COMPUTER_REPO_KEYS } from './computer/parser'
export {
  classifyRepoRef,
  EGRESS_SECRET_FORMATS,
  egressHeaderProblem,
  egressHostProblem,
} from './computer/validator'
export { swirlsHost } from './hosts/swirls'
export { validateConnectorBlocks } from './connector/validator'
export { parseCondition } from './condition/parser'
export { CONDITION_MAX_TESTS, validateCondition } from './condition/validator'
export { validateDataTrigger } from './database/data-trigger'
export { parseDatabaseBlock, parseMigrationBlock } from './database/parser'
export {
  PRISMA_SCALAR_TYPES,
  type PrismaSchemaEnum,
  type PrismaSchemaEnumValue,
  type PrismaSchemaField,
  type PrismaSchemaInfo,
  type PrismaSchemaModel,
  type PrismaSchemaPosition,
  readPrismaSchema,
} from './database/prisma-schema'
export {
  RESERVED_DATABASE_MODEL_PREFIX,
  schemaDeclRange,
  validateDatabaseBlocks,
  validateMigrationBlocks,
} from './database/validator'
export { findDatabaseDecl, validateBackendGrants } from './rbac/validator'
export {
  DURATION_SYNTAX_HINT,
  DURATION_UNIT_SECONDS,
  type DurationUnit,
  parseDurationSeconds,
} from './duration'
export {
  lowerStreamGroupBy,
  lowerStreamMeasure,
  lowerStreamOrder,
  lowerStreamTimeBound,
  STREAM_NODE_KEYS,
  streamTimeBoundFromLiteral,
  validateStreamFilterValue,
} from './stream/query'
export { GOAL_BUILTIN_OPTIMIZE_METRICS } from './goal/ast'
export { parseGoalBlock } from './goal/parser'
export { validateGoalBlocks } from './goal/validator'
export { parseChannelRefToken, parseSwarmBlock } from './swarm/parser'
export {
  channelMatchesDeclared,
  swarmBlockMap,
  validateSwarmBlocks,
  validateSwarmNodes,
} from './swarm/validator'
export {
  configStringValue,
  connectionProviderForNode,
  mergeActionDecls,
  mergeConnectionDecls,
} from './integration/node-config'
export {
  AT_CLAIM,
  AT_ME,
  claimNameOf,
  type FencedBlockLang,
  Lexer,
  type Token,
  type TokenKind,
  tokenize,
} from './lexer'
export { isInteractiveMcpAuth, isStaticMcpAuth } from './mcp/ast'
export { validateAgentMcpRefs, validateMcpBlocks } from './mcp/validator'
export type { MockAiConfig, MockDecl, MockMode, MockReviewConfig } from './mock/ast'
export { validateMockBlocks } from './mock/validator'
export { validateIdentityBlocks } from './identity/validator'
export { validateNetworkBlocks } from './network/validator'
export { type ParseError, type ParseResult, parse } from './parser'
export type {
  AssertionSeverity,
  ExpectAssertion,
  ExpectDecl,
  ExpectStatus,
  JudgeDecl,
  PlaybookCaseDecl,
  PlaybookDecl,
  PlaybookEvalDecl,
} from './playbook/ast'
export { validatePlaybookBlocks } from './playbook/validator'
export { extractSqlParams, isReadOnlySqlHeuristic } from './query/sql-params'
export { validateQueryBlocks } from './query/validator'
export {
  EMBEDDED_EMPTY_SECRETS,
  EMBEDDED_OPEN_OBJECT,
  inlineNamedSchemaRefs,
  type NamedSchemaResolution,
  parseShape,
  resolveNamedSchemasFromDecls,
  schemaToTypeScript,
  ShapeSyntaxError,
  SWIRLS_FILE_HANDLE_TS,
  type ValidateSchemaFieldRefsOptions,
  validateSchemaFieldRefs,
  webhookSecretRefs,
} from './schema'
export { serialize } from './serializer'
export { validateAgentSkillRefs, validateSkillBlocks } from './skill/validator'
export {
  expandTsCaptures,
  parseTsCaptures,
  TsCaptureSyntaxError,
  tsCaptureExpression,
  tsCapturePrelude,
} from './ts-captures'
export { pathEndsWithTsSwirls, resolveTsRefFullPath } from './ts-ref-path'
export { type ValidateTsFileRefsOptions, validateTsFileRefs } from './validate-ts-file-refs'
export { RESERVED_WEBHOOK_HEADERS, type ValidateOptions, validate } from './validator'
export { validateViewExecutionCycles } from './view/validator'
export { getLeafNodes, getLineageNodeNames, getMustRunNodeNames, getRootNode } from './workflow'
export {
  isProviderKey,
  type HarnessCatalog,
  type HarnessEntry,
  type LanguageHost,
  type OpenUiBindings,
  type OpenUiExpose,
  type OpenUiSupport,
  type OpenUiValidationResult,
  PROVIDER_KEY_PATTERN,
  type ProviderCatalog,
} from './host'
export { createParseCache, type ParseCache, type ParseCacheOptions } from './parse-cache'
