/**
 * @module @netscript/ai/mcp
 *
 * MCP transport adapters for `@netscript/ai`: stdio, reconnectable
 * Streamable-HTTP, injected auth modes, lifecycle state, multi-server pooling,
 * `ui://` resource extraction, and tool-registry registration.
 *
 * @example Create a Streamable-HTTP MCP transport
 * ```ts
 * import { createMcpTransportPool, registerMcpTools } from "@netscript/ai/mcp";
 * import { createToolRegistry } from "@netscript/ai/tools";
 *
 * const pool = createMcpTransportPool({
 *   servers: [{
 *     kind: "streamable-http",
 *     serverId: "search",
 *     url: "https://mcp.example.com",
 *     auth: { mode: "api-token", token: "injected-at-runtime", scheme: "Bearer" },
 *   }],
 * });
 *
 * const registry = createToolRegistry();
 * await registerMcpTools(registry, pool);
 * ```
 */

export { createMcpTransport, type McpTransportConfig } from './src/mcp/application/factory.ts';
export {
  createMcpTransportPool,
  createMcpTransportPoolFromTransports,
  extractMcpUiResources,
  type McpPooledToolResult,
  McpTransportPool,
  type McpTransportPoolConfig,
  type McpTransportPoolOptions,
  type McpUiResource,
} from './src/mcp/application/pool.ts';
export {
  type McpToolRegistration,
  registerMcpTools,
} from './src/mcp/application/register-tools.ts';
export {
  createRawHttpMcpConnector,
  type RawHttpMcpConnectorOptions,
} from './src/mcp/adapters/raw-http-connector.ts';
export {
  StdioMcpTransport,
  type StdioMcpTransportConfig,
} from './src/mcp/adapters/stdio-transport.ts';
export {
  StreamableHttpMcpTransport,
  type StreamableHttpMcpTransportConfig,
} from './src/mcp/adapters/streamable-http-transport.ts';
export {
  MCP_AUTH_MODES,
  MCP_CONNECTION_STATES,
  MCP_TRANSPORT_KINDS,
  type McpAuthConfig,
  type McpAuthMode,
  type McpBackoffConfig,
  type McpClientConnection,
  type McpClientConnector,
  type McpConnectionState,
  type McpConnectOptions,
  type McpConnectorConfig,
  type McpInvocationContext,
  type McpInvocationPrincipal,
  type McpProtocolVersion,
  type McpReadResourceResult,
  type McpResourceContent,
  type McpResourceDescriptor,
  type McpServerStatus,
  type McpStateChangeHandler,
  type McpToolDescriptor,
  type McpToolParameters,
  type McpToolRegistry,
  type McpToolResult,
  type McpTransportPoolSnapshot,
  type McpTransportPort,
} from './src/ports/mcp-transport.ts';
export type { ExtractedA2uiMcpResource } from './src/a2ui/mcp/domain/resources.ts';
export { A2UI_PROTOCOL_VERSION } from './src/a2ui/domain/types.ts';
export type {
  A2uiAccessibilityAttributes,
  A2uiAction,
  A2uiCheckRule,
  A2uiComponentNode,
  A2uiDataBinding,
  A2uiDynamicBoolean,
  A2uiDynamicNumber,
  A2uiDynamicString,
  A2uiDynamicStringList,
  A2uiDynamicValue,
  A2uiEventAction,
  A2uiExtensions,
  A2uiFunctionAction,
  A2uiFunctionCall,
  A2uiFunctionError,
  A2uiFunctionResponse,
  A2uiTemplateChildList,
} from './src/a2ui/domain/types.ts';
export type {
  AgentFunctionResponseMessage,
  AgentToRendererMessage,
  CallRendererFunctionMessage,
  CreateSurfaceMessage,
  DeleteSurfaceMessage,
  UpdateComponentsMessage,
  UpdateDataModelMessage,
} from './src/a2ui/domain/messages.ts';
export type {
  McpUiResourceCsp,
  McpUiResourceMeta,
  McpUiResourcePermissions,
} from './src/mcp-apps/domain/types.ts';
