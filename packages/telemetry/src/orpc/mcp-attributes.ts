/**
 * OpenTelemetry GenAI, MCP, and NetScript semantic attribute names for MCP tool execution spans.
 *
 * Enforces keys-only argument telemetry (`netscript.mcp.arg_keys`) and omits raw tool argument and
 * result payloads so sensitive values are not attached to spans by default.
 *
 * @example
 * ```ts
 * import { MCP_ATTRS } from '@netscript/telemetry/mcp';
 *
 * const attributes = {
 *   [MCP_ATTRS.METHOD_NAME]: 'tools/call',
 *   [MCP_ATTRS.GEN_AI_OPERATION_NAME]: 'execute_tool',
 *   [MCP_ATTRS.GEN_AI_TOOL_NAME]: 'orders_get',
 *   [MCP_ATTRS.RPC_METHOD]: 'orders.get',
 *   [MCP_ATTRS.RPC_TRANSPORT]: 'mcp',
 *   [MCP_ATTRS.ARG_KEYS]: ['id'],
 * };
 * ```
 */
export const MCP_ATTRS = {
  /** MCP JSON-RPC method name (for example `'tools/call'`). */
  METHOD_NAME: 'mcp.method.name',
  /** Negotiated MCP protocol version (for example `'2026-07-28'`). */
  PROTOCOL_VERSION: 'mcp.protocol.version',
  /** Opaque MCP session identifier, when a transport session is active. */
  SESSION_ID: 'mcp.session.id',
  /** OpenTelemetry GenAI operation name (for example `'execute_tool'`). */
  GEN_AI_OPERATION_NAME: 'gen_ai.operation.name',
  /** OpenTelemetry GenAI tool name exposed to the caller. */
  GEN_AI_TOOL_NAME: 'gen_ai.tool.name',
  /** Canonical dot-joined oRPC procedure path backing the MCP tool. */
  RPC_METHOD: 'rpc.method',
  /** NetScript RPC transport identifier (`'mcp'`). */
  RPC_TRANSPORT: 'netscript.rpc.transport',
  /** Sorted top-level argument key names (keys only, never values). */
  ARG_KEYS: 'netscript.mcp.arg_keys',
} as const;

/**
 * Literal union of all supported MCP telemetry semantic attribute keys.
 *
 * @example
 * ```ts
 * import { MCP_ATTRS, type McpAttrKey } from '@netscript/telemetry/mcp';
 *
 * const key: McpAttrKey = MCP_ATTRS.GEN_AI_TOOL_NAME;
 * ```
 */
export type McpAttrKey = (typeof MCP_ATTRS)[keyof typeof MCP_ATTRS];
