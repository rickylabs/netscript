/**
 * `@netscript/ai/a2ui/mcp` — Official A2UI MCP Catalog v1.0 (`McpApp`, `callMcpTool`,
 * spec-compliant pure-TS JMESPath `transformData`, `updateDataModel`, `split`, linear-time
 * `regexCapture`) and A2UI-over-MCP (`a2ui://`, `application/a2ui+json`) resource helpers.
 *
 * Zero runtime npm dependencies; browser- and server-safe.
 *
 * @module
 */

export {
  A2UI_MCP_CATALOG_ID,
  A2UI_MEDIA_TYPE,
  decodeMcpAppHtmlContent,
  MCP_CATALOG_COMPONENTS,
  MCP_CATALOG_DEFINITION,
  MCP_CATALOG_FUNCTIONS,
} from './domain/catalog.ts';
export { evaluateJmespath, isJmesTruthy } from './domain/jmespath-eval.ts';
export { JmespathError } from './domain/jmespath-lexer.ts';
export { safeRegexCapture, type SafeRegexWorkBudget } from './domain/safe-regex-capture.ts';
export {
  type A2uiEmbeddedToolResourceBlock,
  type A2uiMcpResourcePayload,
  createA2uiMcpResource,
  createA2uiToolResource,
  extractA2uiMcpResources,
  type ExtractA2uiMcpResourcesOptions,
  type ExtractedA2uiMcpResource,
} from './domain/resources.ts';
export {
  type CallMcpToolPayload,
  createMcpCatalogFunctionRuntime,
  type McpCatalogFunctionEvalContext,
  type McpCatalogFunctionRuntime,
  type McpCatalogFunctionRuntimeOptions,
  type McpCatalogToolCallResult,
} from './application/mcp-functions.ts';
