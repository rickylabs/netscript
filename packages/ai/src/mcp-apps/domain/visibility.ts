/**
 * Tool-level vs resource-level MCP Apps metadata parsing, `StandardSchemaV1` validators,
 * visibility enforcement at discovery & invocation, and `io.modelcontextprotocol/ui`
 * capability negotiation checks.
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';
import {
  LEGACY_UI_RESOURCE_META_KEY,
  MCP_APP_RESOURCE_MIME_TYPE,
  MCP_APPS_EXTENSION_ID,
  McpUiError,
  type McpUiResourceCsp,
  type McpUiResourceMeta,
  type McpUiResourcePermissions,
  type McpUiToolMeta,
  type McpUiToolVisibility,
} from './types.ts';

const DEFAULT_TOOL_VISIBILITY: readonly McpUiToolVisibility[] = Object.freeze(['model', 'app']);
const PERMISSION_KEYS = ['camera', 'microphone', 'geolocation', 'clipboardWrite'] as const;
const CSP_KEYS = [
  'connectDomains',
  'resourceDomains',
  'frameDomains',
  'baseUriDomains',
] as const;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Normalize ergonomic boolean or canonical `{}` permission records into canonical wire format. */
export function normalizeMcpUiPermissions(raw: unknown): McpUiResourcePermissions {
  if (!isPlainRecord(raw)) return {};
  const out: Record<string, Readonly<Record<string, never>>> = {};
  for (const key of PERMISSION_KEYS) {
    if (!Object.hasOwn(raw, key)) continue;
    const val = raw[key];
    if (val === true || isPlainRecord(val)) {
      out[key] = Object.freeze({});
    }
  }
  return Object.freeze(out) as McpUiResourcePermissions;
}

function parseRawCspObject(raw: unknown): McpUiResourceCsp | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const out: Record<string, readonly string[]> = {};
  let hasAny = false;
  for (const key of CSP_KEYS) {
    if (!Object.hasOwn(raw, key)) continue;
    const val = raw[key];
    if (Array.isArray(val) && val.every((item) => typeof item === 'string')) {
      out[key] = Object.freeze([...val]);
      hasAny = true;
    } else if (val !== undefined) {
      throw new McpUiError(
        `Resource _meta.ui.csp.${key} must be an array of origin strings.`,
        'MCP_UI_INVALID_RESOURCE_META',
      );
    }
  }
  return hasAny ? (Object.freeze(out) as McpUiResourceCsp) : {};
}

/**
 * Parse and validate tool-level `_meta.ui` metadata (strictly separating tool metadata from
 * resource metadata; ignores tool-level `csp`/`permissions` and rejects invalid visibility values).
 */
export function parseMcpUiToolMeta(meta: unknown): McpUiToolMeta | undefined {
  if (!isPlainRecord(meta)) return undefined;
  const ui = Object.hasOwn(meta, 'ui') && isPlainRecord(meta.ui) ? meta.ui : undefined;
  const legacyUri = Object.hasOwn(meta, LEGACY_UI_RESOURCE_META_KEY) &&
      typeof meta[LEGACY_UI_RESOURCE_META_KEY] === 'string'
    ? meta[LEGACY_UI_RESOURCE_META_KEY]
    : undefined;
  if (!ui && legacyUri === undefined) return undefined;

  let resourceUri: string | undefined;
  if (ui && Object.hasOwn(ui, 'resourceUri') && ui.resourceUri !== undefined) {
    if (typeof ui.resourceUri !== 'string' || !ui.resourceUri.startsWith('ui://')) {
      throw new McpUiError(
        `Tool _meta.ui.resourceUri must use the "ui://" scheme (received "${
          String(ui.resourceUri)
        }").`,
        'MCP_UI_INVALID_TOOL_META',
      );
    }
    resourceUri = ui.resourceUri;
  } else if (legacyUri !== undefined) {
    if (!legacyUri.startsWith('ui://')) {
      throw new McpUiError(
        `Legacy _meta["ui/resourceUri"] must use the "ui://" scheme (received "${legacyUri}").`,
        'MCP_UI_INVALID_TOOL_META',
      );
    }
    resourceUri = legacyUri;
  }

  let visibility: readonly McpUiToolVisibility[] | undefined;
  if (ui && Object.hasOwn(ui, 'visibility') && ui.visibility !== undefined) {
    if (!Array.isArray(ui.visibility)) {
      throw new McpUiError(
        'Tool _meta.ui.visibility must be an array of "model" and/or "app".',
        'MCP_UI_INVALID_TOOL_META',
      );
    }
    const seen = new Set<McpUiToolVisibility>();
    for (const entry of ui.visibility) {
      if (entry !== 'model' && entry !== 'app') {
        throw new McpUiError(
          `Invalid tool _meta.ui.visibility entry "${String(entry)}"; expected "model" or "app".`,
          'MCP_UI_INVALID_TOOL_META',
        );
      }
      seen.add(entry);
    }
    visibility = Object.freeze([...seen]);
  }

  if (resourceUri === undefined && visibility === undefined) return undefined;
  return Object.freeze({
    ...(resourceUri !== undefined ? { resourceUri } : {}),
    ...(visibility !== undefined ? { visibility } : {}),
  });
}

/** Zero-dependency `StandardSchemaV1` validator for tool-level `_meta` containing `_meta.ui`. */
export const mcpUiToolMetaSchema: StandardSchemaV1<unknown, McpUiToolMeta> = {
  '~standard': {
    version: 1,
    vendor: 'netscript-ai-mcp-apps',
    validate(input: unknown) {
      try {
        const parsed = parseMcpUiToolMeta(input);
        return { value: parsed ?? Object.freeze({}) };
      } catch (err) {
        return {
          issues: [{ message: err instanceof Error ? err.message : 'Invalid tool _meta.ui.' }],
        };
      }
    },
  },
};

/** Resolve the `ui://` resource URI from tool `_meta`, preferring `_meta.ui.resourceUri` over legacy `_meta['ui/resourceUri']`. */
export function resolveToolUiResourceUri(meta: unknown): string | undefined {
  return parseMcpUiToolMeta(meta)?.resourceUri;
}

/** Resolve effective tool visibility from `_meta.ui.visibility`, defaulting to `['model', 'app']`. */
export function resolveToolVisibility(meta: unknown): readonly McpUiToolVisibility[] {
  const parsed = parseMcpUiToolMeta(meta);
  return parsed?.visibility ?? DEFAULT_TOOL_VISIBILITY;
}

/**
 * Filter discovered tools for model visibility (default `['model', 'app']`), hiding any tool
 * restricted to `['app']` or carrying malformed `_meta.ui` without aborting healthy servers.
 */
export function filterModelVisibleTools<
  TTool extends { readonly _meta?: Readonly<Record<string, unknown>> },
>(tools: readonly TTool[]): readonly TTool[] {
  return tools.filter((tool) => {
    try {
      return resolveToolVisibility(tool._meta).includes('model');
    } catch {
      return false;
    }
  });
}

/**
 * Enforce tool visibility at invocation time for `'model'` or `'app'` callers.
 *
 * Throws {@link McpUiError} (`MCP_UI_TOOL_VISIBILITY_DENIED`) when the caller is not permitted.
 */
export function assertToolCallableByCaller(
  tool: { readonly name: string; readonly _meta?: Readonly<Record<string, unknown>> },
  caller: McpUiToolVisibility,
): void {
  const allowed = resolveToolVisibility(tool._meta);
  if (!allowed.includes(caller)) {
    throw new McpUiError(
      `MCP tool "${tool.name}" is not callable by caller "${caller}" (visibility: [${
        allowed.join(', ')
      }]).`,
      'MCP_UI_TOOL_VISIBILITY_DENIED',
    );
  }
}

function invalidResourceMeta(message: string): never {
  throw new McpUiError(message, 'MCP_UI_INVALID_RESOURCE_META');
}

/** Parse and validate resource-level `_meta.ui` (`csp`, `permissions`, `prefersBorder`, `domain`). */
export function parseMcpUiResourceMeta(meta: unknown): McpUiResourceMeta | undefined {
  if (!isPlainRecord(meta)) return undefined;
  const ui = Object.hasOwn(meta, 'ui') && isPlainRecord(meta.ui) ? meta.ui : undefined;
  if (!ui) return undefined;

  const csp = Object.hasOwn(ui, 'csp') && ui.csp !== undefined
    ? parseRawCspObject(ui.csp)
    : undefined;
  let permissions: McpUiResourcePermissions | undefined;
  if (Object.hasOwn(ui, 'permissions') && ui.permissions !== undefined) {
    if (!isPlainRecord(ui.permissions)) {
      invalidResourceMeta('Resource _meta.ui.permissions must be an object.');
    }
    permissions = normalizeMcpUiPermissions(ui.permissions);
  }
  let prefersBorder: boolean | undefined;
  if (Object.hasOwn(ui, 'prefersBorder') && ui.prefersBorder !== undefined) {
    if (typeof ui.prefersBorder !== 'boolean') {
      invalidResourceMeta('Resource _meta.ui.prefersBorder must be a boolean.');
    }
    prefersBorder = ui.prefersBorder;
  }
  let domain: string | undefined;
  if (Object.hasOwn(ui, 'domain') && ui.domain !== undefined) {
    if (typeof ui.domain !== 'string' || ui.domain.trim().length === 0) {
      invalidResourceMeta('Resource _meta.ui.domain must be a non-empty string.');
    }
    domain = ui.domain.trim();
  }

  if (
    csp === undefined && permissions === undefined && prefersBorder === undefined &&
    domain === undefined
  ) {
    return undefined;
  }
  return Object.freeze({
    ...(csp !== undefined ? { csp } : {}),
    ...(permissions !== undefined ? { permissions } : {}),
    ...(prefersBorder !== undefined ? { prefersBorder } : {}),
    ...(domain !== undefined ? { domain } : {}),
  });
}

/** Zero-dependency `StandardSchemaV1` validator for resource-level `_meta` containing `_meta.ui`. */
export const mcpUiResourceMetaSchema: StandardSchemaV1<unknown, McpUiResourceMeta> = {
  '~standard': {
    version: 1,
    vendor: 'netscript-ai-mcp-apps',
    validate(input: unknown) {
      try {
        const parsed = parseMcpUiResourceMeta(input);
        return { value: parsed ?? Object.freeze({}) };
      } catch (err) {
        return {
          issues: [{
            message: err instanceof Error ? err.message : 'Invalid resource _meta.ui.',
          }],
        };
      }
    },
  },
};

/**
 * Resolve authoritative resource-level `_meta.ui` from `resources/read` content metadata,
 * falling back per field to `resources/list` entry metadata when absent.
 */
export function resolveResourceUiMeta(
  readMeta: unknown,
  listMeta?: unknown,
): McpUiResourceMeta | undefined {
  const fromRead = parseMcpUiResourceMeta(readMeta);
  const fromList = parseMcpUiResourceMeta(listMeta);
  return !fromRead && !fromList
    ? undefined
    : Object.freeze({ ...(fromList ?? {}), ...(fromRead ?? {}) });
}

/**
 * Check whether an MCP client or host capability block advertises MCP Apps
 * (`io.modelcontextprotocol/ui` with MIME type `text/html;profile=mcp-app`).
 *
 * Works across both MCP `2025-11-25` initialization capabilities and MCP `2026-07-28`
 * per-request capability envelopes; returns `false` cleanly for non-UI hosts (Tier 0 fallback).
 */
export function supportsMcpAppsUiExtension(capabilities: unknown): boolean {
  if (!isPlainRecord(capabilities)) return false;
  const extensions =
    Object.hasOwn(capabilities, 'extensions') && isPlainRecord(capabilities.extensions)
      ? capabilities.extensions
      : capabilities;
  if (!Object.hasOwn(extensions, MCP_APPS_EXTENSION_ID)) return false;
  const uiExt = extensions[MCP_APPS_EXTENSION_ID];
  if (!isPlainRecord(uiExt)) return false;
  if (!Object.hasOwn(uiExt, 'mimeTypes') || !Array.isArray(uiExt.mimeTypes)) return false;
  return uiExt.mimeTypes.includes(MCP_APP_RESOURCE_MIME_TYPE);
}
