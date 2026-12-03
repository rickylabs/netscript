/**
 * `@netscript/ai/mcp-apps` — zero-dependency, browser- and server-safe MCP Apps
 * (`io.modelcontextprotocol/ui`, `2026-01-26`) protocol types, 76-key styling contract,
 * tool/resource metadata separation, visibility enforcement, separate outer-proxy vs
 * opaque-guest CSP builders, and bounded pre-serialization bridge payload guards.
 *
 * @module
 */

export {
  LEGACY_UI_RESOURCE_META_KEY,
  MCP_APP_RESOURCE_MIME_TYPE,
  MCP_APPS_EXTENSION_ID,
  MCP_APPS_PROTOCOL_VERSION,
  MCP_UI_DOWNLOAD_FILE_METHOD,
  MCP_UI_HOST_CONTEXT_CHANGED_METHOD,
  MCP_UI_INITIALIZE_METHOD,
  MCP_UI_INITIALIZED_METHOD,
  MCP_UI_MESSAGE_METHOD,
  MCP_UI_OPEN_LINK_METHOD,
  MCP_UI_REQUEST_DISPLAY_MODE_METHOD,
  MCP_UI_REQUEST_TEARDOWN_METHOD,
  MCP_UI_RESOURCE_TEARDOWN_METHOD,
  MCP_UI_SANDBOX_PROXY_READY_METHOD,
  MCP_UI_SANDBOX_RESOURCE_READY_METHOD,
  MCP_UI_SIZE_CHANGED_METHOD,
  MCP_UI_STYLE_VARIABLE_KEYS,
  MCP_UI_TOOL_CANCELLED_METHOD,
  MCP_UI_TOOL_INPUT_METHOD,
  MCP_UI_TOOL_INPUT_PARTIAL_METHOD,
  MCP_UI_TOOL_RESULT_METHOD,
  MCP_UI_UPDATE_MODEL_CONTEXT_METHOD,
  type McpUiClientCapabilities,
  type McpUiDisplayMode,
  McpUiError,
  type McpUiHostContext,
  type McpUiHostCss,
  type McpUiHostStyles,
  type McpUiResourceCsp,
  type McpUiResourceMeta,
  type McpUiResourcePermissions,
  type McpUiResourcePermissionsInput,
  type McpUiStyles,
  type McpUiStyleVariableKey,
  type McpUiTheme,
  type McpUiToolMeta,
  type McpUiToolVisibility,
} from './domain/types.ts';
export {
  assertToolCallableByCaller,
  filterModelVisibleTools,
  mcpUiResourceMetaSchema,
  mcpUiToolMetaSchema,
  normalizeMcpUiPermissions,
  parseMcpUiResourceMeta,
  parseMcpUiToolMeta,
  resolveResourceUiMeta,
  resolveToolUiResourceUri,
  resolveToolVisibility,
  supportsMcpAppsUiExtension,
} from './domain/visibility.ts';
export {
  buildDirectResourceCspHeader,
  type BuildDirectResourceCspHeaderOptions,
  buildGuestCspDirectives,
  buildGuestCspMeta,
  buildPermissionsAllowAttribute,
  buildProxyCspHeader,
  type BuildProxyCspHeaderOptions,
  sanitizeMcpUiCsp,
  type SanitizeMcpUiCspOptions,
} from './domain/csp.ts';
export {
  type BridgePayloadBudgetOptions,
  parseBridgePayloadJson,
  validateBridgePayload,
} from './domain/bridge.ts';
export {
  isSandboxControlMethod,
  mcpUiBridgeMessageSchema,
  type ValidatedMcpUiBridgeError,
  type ValidatedMcpUiBridgeMessage,
  validateMcpUiBridgeMessage,
} from './domain/bridge-messages.ts';
export {
  type ClampedWidgetDimensions,
  clampWidgetDimensions,
  createDimensionThrottle,
  type WidgetDimensionBounds,
  type WidgetDimensionThrottle,
} from './domain/dimensions.ts';
