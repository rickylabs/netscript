/**
 * Browser-safe MCP tool opt-in metadata helpers for NetScript oRPC contracts.
 *
 * Provides fail-closed contract metadata (`mcpMeta` and `getMcpMeta`) and structural MCP metadata
 * types without importing any server, OpenAPI, or MCP runtime package.
 *
 * @example
 * ```ts
 * import { baseContract } from '@netscript/contracts';
 * import { getMcpMeta, mcpMeta } from '@netscript/contracts/mcp';
 *
 * export const getOrder = baseContract
 *   .route({ method: 'GET', path: '/orders/{id}' })
 *   .meta(mcpMeta({ enabled: true, name: 'orders_get' }));
 *
 * const meta = getMcpMeta(getOrder);
 * ```
 *
 * @module
 */

export {
  getMcpMeta,
  mcpMeta,
  type NetScriptMcpIcon,
  type NetScriptMcpMeta,
  type NetScriptMcpMetaPlugin,
  type NetScriptMcpProcedureCarrier,
  type NetScriptMcpToolAnnotations,
} from './mcp-meta.ts';
