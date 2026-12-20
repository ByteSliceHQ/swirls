/**
 * Named schema declaration resolution (top-level `schema` blocks → JSON Schema literals).
 */
export { type NamedSchemaResolution, resolveNamedSchemasFromDecls } from './named-schema-resolve'
export {
  inlineNamedSchemaRefs,
  type ValidateSchemaFieldRefsOptions,
  validateSchemaFieldRefs,
  webhookSecretRefs,
} from './schema-refs'
export { parseShape, ShapeSyntaxError } from './shape'
export { schemaToTypeScript } from './to-typescript'
export { EMBEDDED_EMPTY_SECRETS, EMBEDDED_OPEN_OBJECT, SWIRLS_FILE_HANDLE_TS } from './ts-literals'
