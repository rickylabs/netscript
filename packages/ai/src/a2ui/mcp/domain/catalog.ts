/**
 * Official A2UI MCP Catalog v1.0 (`https://a2ui.org/specification/v1_0/catalogs/mcp/catalog.json`)
 * component (`McpApp`) and 5 standard data-function schemas.
 *
 * Zero runtime npm dependencies. Every `McpApp` property is modeled as an untrusted declarative
 * request intersected against host-owned policy grants at render time.
 *
 * @module
 */

import type {
  A2uiCatalogDefinition,
  A2uiComponentSchema,
  A2uiFunctionSchema,
} from '../../domain/types.ts';

/** Normative A2UI MCP Catalog v1.0 URI. */
export const A2UI_MCP_CATALOG_ID =
  'https://a2ui.org/specification/v1_0/catalogs/mcp/catalog.json' as const;

/** Canonical MIME type for A2UI-over-MCP resources (`application/a2ui+json`). */
export const A2UI_MEDIA_TYPE = 'application/a2ui+json' as const;

const DYN_STR = { allowBinding: true, type: 'string' } as const;
const LITERAL_ONLY = { allowBinding: false } as const;

/** Official A2UI MCP Catalog v1.0 component definitions (`McpApp`). */
export const MCP_CATALOG_COMPONENTS: Readonly<Record<string, A2uiComponentSchema>> = {
  McpApp: {
    name: 'McpApp',
    description:
      'Sandboxed MCP App embedded in an A2UI surface via double-iframe isolation; declarative capability fields are untrusted requests intersected against host-owned grants.',
    requiredProps: ['htmlContent'],
    properties: {
      htmlContent: DYN_STR,
      title: DYN_STR,
      allowedTools: LITERAL_ONLY,
      allowedFunctions: LITERAL_ONLY,
      data: LITERAL_ONLY,
      csp: LITERAL_ONLY,
      permissions: LITERAL_ONLY,
    },
  },
};

/** Official A2UI MCP Catalog v1.0 closed set of 5 standard functions. */
export const MCP_CATALOG_FUNCTIONS: Readonly<Record<string, A2uiFunctionSchema>> = {
  callMcpTool: {
    name: 'callMcpTool',
    description:
      'Invoke an MCP tool by name and optionally write the result payload to targetDataPath with latest-call-wins semantics.',
    returnType: 'any',
    requiredArgs: ['name'],
    argOrder: ['name', 'arguments', 'targetDataPath'],
    allowedCallers: 'rendererOnly',
  },
  transformData: {
    name: 'transformData',
    description: 'Evaluate a standard JMESPath expression against input data.',
    returnType: 'any',
    requiredArgs: ['jmespath', 'data'],
    argOrder: ['jmespath', 'data'],
    allowedCallers: 'both',
  },
  updateDataModel: {
    name: 'updateDataModel',
    description:
      'Write a key-value map of absolute or relative pointers to the surface data model.',
    returnType: 'any',
    requiredArgs: ['updates'],
    argOrder: ['updates'],
    allowedCallers: 'rendererOnly',
  },
  split: {
    name: 'split',
    description:
      'Split a string (or array of strings) by a literal separator (empty separator splits into Unicode code points).',
    returnType: 'any',
    requiredArgs: ['value', 'separator'],
    argOrder: ['value', 'separator'],
    allowedCallers: 'both',
  },
  regexCapture: {
    name: 'regexCapture',
    description:
      'Extract capture groups from the first safe A2UI regex match (or null when unmatched; unmatched optional groups return "").',
    returnType: 'any',
    requiredArgs: ['value', 'pattern'],
    argOrder: ['value', 'pattern'],
    allowedCallers: 'both',
  },
};

/** Official A2UI MCP Catalog v1.0 {@link A2uiCatalogDefinition}. */
export const MCP_CATALOG_DEFINITION: A2uiCatalogDefinition = {
  catalogId: A2UI_MCP_CATALOG_ID,
  title: 'A2UI MCP Catalog v1.0',
  instructions:
    'Use McpApp to embed sandboxed MCP Apps widgets; declarative capability fields (allowedTools, allowedFunctions, data, csp, permissions) are capability requests intersected with host policy. Use callMcpTool, transformData (JMESPath), updateDataModel, split, and regexCapture for MCP tool orchestration and inert data reshaping.',
  components: MCP_CATALOG_COMPONENTS,
  functions: MCP_CATALOG_FUNCTIONS,
};

/** Decode an `McpApp.htmlContent` string, honoring the `url_encoded:` prefix per A2UI MCP Catalog v1.0. */
export function decodeMcpAppHtmlContent(raw: string): string {
  if (raw.startsWith('url_encoded:')) {
    return decodeURIComponent(raw.slice('url_encoded:'.length));
  }
  return raw;
}
