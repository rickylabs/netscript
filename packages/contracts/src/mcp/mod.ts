/**
 * Browser-safe MCP tool opt-in metadata helpers and UI resource descriptors for NetScript oRPC
 * contracts.
 *
 * Provides fail-closed contract metadata (`mcpMeta`, `getMcpMeta`, `lowerMcpToolMeta`), MCP Apps
 * `ui://` resource descriptors (`defineMcpUiResource`), A2UI-over-MCP `a2ui://` resource
 * descriptors (`defineA2uiResource`), and structural MCP metadata types without importing any
 * server, OpenAPI, or MCP runtime package.
 *
 * @example
 * ```ts
 * import { baseContract } from '@netscript/contracts';
 * import { defineMcpUiResource, getMcpMeta, mcpMeta } from '@netscript/contracts/mcp';
 *
 * export const editorResource = defineMcpUiResource({
 *   uri: 'ui://acme-whiteboard/editor',
 *   title: 'Interactive Diagram Editor',
 *   csp: { connectDomains: ['https://assets.example.com'] },
 *   permissions: { clipboardWrite: true },
 * });
 *
 * export const getOrder = baseContract
 *   .route({ method: 'GET', path: '/orders/{id}' })
 *   .meta(mcpMeta({ enabled: true, name: 'orders_get', ui: { resourceUri: editorResource.uri } }));
 *
 * const meta = getMcpMeta(getOrder);
 * ```
 *
 * @module
 */

export {
  getMcpMeta,
  lowerMcpToolMeta,
  mcpMeta,
  type NetScriptMcpIcon,
  type NetScriptMcpMeta,
  type NetScriptMcpMetaPlugin,
  type NetScriptMcpProcedureCarrier,
  type NetScriptMcpToolAnnotations,
  type NetScriptMcpUiToolMeta,
  type NetScriptMcpUiToolVisibility,
} from './mcp-meta.ts';
export {
  defineA2uiResource,
  defineMcpUiResource,
  type NetScriptA2uiResourceDescriptor,
  type NetScriptA2uiResourceInput,
  type NetScriptMcpUiResourceCsp,
  type NetScriptMcpUiResourceDescriptor,
  type NetScriptMcpUiResourceInput,
  type NetScriptMcpUiResourceMeta,
  type NetScriptMcpUiResourcePermissions,
} from './ui-resources.ts';
