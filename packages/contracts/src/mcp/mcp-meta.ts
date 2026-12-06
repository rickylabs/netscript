import type {
  NetScriptMcpIcon,
  NetScriptMcpMeta,
  NetScriptMcpToolAnnotations,
  NetScriptMcpUiToolMeta,
  NetScriptMcpUiToolVisibility,
} from '../domain/procedure-meta.ts';
import { assertValidResourceUri } from './ui-resources.ts';

export type {
  NetScriptMcpIcon,
  NetScriptMcpMeta,
  NetScriptMcpToolAnnotations,
  NetScriptMcpUiToolMeta,
  NetScriptMcpUiToolVisibility,
};

const DEFAULT_TOOL_VISIBILITY: readonly NetScriptMcpUiToolVisibility[] = Object.freeze([
  'model',
  'app',
]);

const FORBIDDEN_TOOL_UI_KEYS = ['csp', 'permissions', 'prefersBorder', 'domain'] as const;

/**
 * Structural carrier matching any contract or procedure leaf that exposes `'~orpc'.meta`.
 *
 * @example
 * ```ts
 * const carrier: NetScriptMcpProcedureCarrier = {
 *   '~orpc': { meta: { mcp: { enabled: true } } },
 * };
 * ```
 */
export interface NetScriptMcpProcedureCarrier {
  /** Internal oRPC metadata container carrying optional procedure metadata. */
  readonly '~orpc': {
    /** Procedure metadata object, when declared. */
    readonly meta?: object;
  };
}

/**
 * Structural metadata plugin shape for applying MCP metadata with replace semantics.
 *
 * Mirrors the contract metadata plugin interface without importing any server or MCP runtime
 * package.
 *
 * @example
 * ```ts
 * const plugin: NetScriptMcpMetaPlugin = {
 *   name: 'mcp',
 *   init(meta) {
 *     return { ...meta, mcp: { enabled: false } };
 *   },
 * };
 * ```
 */
export interface NetScriptMcpMetaPlugin {
  /** Stable plugin identifier. */
  readonly name: 'mcp';
  /** Returns a new metadata record with the `mcp` entry replaced wholesale. */
  init(meta: Readonly<Record<string, unknown>>): Record<string, unknown>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNetScriptMcpMeta(value: unknown): value is NetScriptMcpMeta {
  return isRecord(value) && typeof value['enabled'] === 'boolean';
}

function normalizeToolUiMeta(
  raw: NetScriptMcpUiToolMeta,
): {
  readonly resourceUri?: `ui://${string}`;
  readonly visibility: readonly NetScriptMcpUiToolVisibility[];
} {
  if (!isRecord(raw)) {
    throw new TypeError('mcpMeta ui configuration must be a plain object.');
  }
  const rawRecord: Readonly<Record<string, unknown>> = raw;
  for (const forbiddenKey of FORBIDDEN_TOOL_UI_KEYS) {
    if (Object.hasOwn(rawRecord, forbiddenKey) && rawRecord[forbiddenKey] !== undefined) {
      throw new TypeError(
        `Tool ui metadata cannot declare "${forbiddenKey}"; place resource security and rendering fields on defineMcpUiResource(...) instead.`,
      );
    }
  }

  let resourceUri: `ui://${string}` | undefined;
  if (raw.resourceUri !== undefined) {
    resourceUri = assertValidResourceUri(raw.resourceUri, 'ui://', 'Tool ui.resourceUri');
  }

  let visibility: readonly NetScriptMcpUiToolVisibility[] = DEFAULT_TOOL_VISIBILITY;
  if (raw.visibility !== undefined) {
    if (!Array.isArray(raw.visibility)) {
      throw new TypeError('Tool ui.visibility must be an array of "model" and/or "app".');
    }
    const seen = new Set<NetScriptMcpUiToolVisibility>();
    for (const entry of raw.visibility) {
      if (entry !== 'model' && entry !== 'app') {
        throw new TypeError(
          `Invalid tool ui.visibility entry ${JSON.stringify(entry)}; expected "model" or "app".`,
        );
      }
      seen.add(entry);
    }
    visibility = Object.freeze([...seen]);
  }

  return Object.freeze({
    ...(resourceUri !== undefined ? { resourceUri } : {}),
    visibility,
  });
}

/**
 * Lowers a procedure's {@linkcode NetScriptMcpMeta} into a wire-ready MCP tool `_meta` record.
 *
 * When `meta.ui` is present, it is validated and lowered into `_meta.ui` with `visibility`
 * defaulting to `['model', 'app']` and merged over any sibling keys from `meta._meta`. The single
 * lowered `_meta` shape is shared across both standalone MCP registration and automatic contract
 * projection.
 *
 * @param meta Procedure MCP metadata to lower.
 * @returns Lowered wire-ready `_meta` object, or `undefined` when neither `_meta` nor `ui` is set.
 * @example
 * ```ts
 * import { lowerMcpToolMeta } from '@netscript/contracts/mcp';
 *
 * const lowered = lowerMcpToolMeta({
 *   enabled: true,
 *   ui: { resourceUri: 'ui://acme-whiteboard/editor' },
 * });
 * // { ui: { resourceUri: 'ui://acme-whiteboard/editor', visibility: ['model', 'app'] } }
 * ```
 */
export function lowerMcpToolMeta(
  meta: NetScriptMcpMeta,
): Readonly<Record<string, unknown>> | undefined {
  if (meta.ui === undefined) {
    return meta._meta !== undefined ? { ...meta._meta } : undefined;
  }
  const loweredUi = normalizeToolUiMeta(meta.ui);
  return {
    ...(meta._meta !== undefined ? { ...meta._meta } : {}),
    ui: loweredUi,
  };
}

function cloneMcpMeta(incoming: NetScriptMcpMeta): NetScriptMcpMeta {
  const normalized: {
    enabled: boolean;
    name?: string;
    title?: string;
    description?: string;
    annotations?: NetScriptMcpToolAnnotations;
    icons?: readonly NetScriptMcpIcon[];
    _meta?: Readonly<Record<string, unknown>>;
    ui?: NetScriptMcpUiToolMeta;
    maxResultBytes?: number;
    maxProgressEvents?: number;
    allowDeprecated?: boolean;
  } = {
    enabled: incoming.enabled,
  };

  if (incoming.name !== undefined) normalized.name = incoming.name;
  if (incoming.title !== undefined) normalized.title = incoming.title;
  if (incoming.description !== undefined) normalized.description = incoming.description;
  if (incoming.annotations !== undefined) {
    normalized.annotations = { ...incoming.annotations };
  }
  if (incoming.icons !== undefined) {
    normalized.icons = incoming.icons.map((icon) => {
      const cloned: {
        src: string;
        mimeType?: string;
        sizes?: readonly string[];
      } = { src: icon.src };
      if (icon.mimeType !== undefined) cloned.mimeType = icon.mimeType;
      if (icon.sizes !== undefined) cloned.sizes = [...icon.sizes];
      return cloned;
    });
  }
  if (incoming.ui !== undefined) {
    const normalizedUi = normalizeToolUiMeta(incoming.ui);
    normalized.ui = normalizedUi;
    normalized._meta = {
      ...(incoming._meta !== undefined ? { ...incoming._meta } : {}),
      ui: normalizedUi,
    };
  } else if (incoming._meta !== undefined) {
    normalized._meta = { ...incoming._meta };
  }
  if (incoming.maxResultBytes !== undefined) {
    normalized.maxResultBytes = incoming.maxResultBytes;
  }
  if (incoming.maxProgressEvents !== undefined) {
    normalized.maxProgressEvents = incoming.maxProgressEvents;
  }
  if (incoming.allowDeprecated !== undefined) {
    normalized.allowDeprecated = incoming.allowDeprecated;
  }

  return normalized;
}

/**
 * Creates fail-closed MCP tool exposure metadata for use with contract `.meta(...)`.
 *
 * Uses wholesale replace semantics: calling `.meta(mcpMeta(next))` after an earlier
 * `.meta(mcpMeta(prev))` replaces the entire `mcp` entry, clearing any omitted limits,
 * annotations, icons, or extension metadata while preserving sibling procedure metadata such as
 * `access` and `policy`.
 *
 * @param incoming MCP tool exposure configuration for the procedure.
 * @returns A plain metadata object `{ mcp }` ready to pass to `.meta(...)`.
 * @example
 * ```ts
 * import { baseContract } from '@netscript/contracts';
 * import { mcpMeta } from '@netscript/contracts/mcp';
 *
 * const route = baseContract
 *   .route({ method: 'GET', path: '/orders/{id}' })
 *   .meta(mcpMeta({ enabled: true, name: 'orders_get', maxResultBytes: 32_768 }));
 * ```
 */
export function mcpMeta(incoming: NetScriptMcpMeta): { readonly mcp: NetScriptMcpMeta } {
  return { mcp: cloneMcpMeta(incoming) };
}

/**
 * Reads {@linkcode NetScriptMcpMeta} from a contract or procedure carrier.
 *
 * Returns `undefined` when the carrier declares no `mcp` metadata or when the stored `mcp` entry
 * does not carry a boolean `enabled` flag.
 *
 * @param procedure Contract or procedure carrier exposing `'~orpc'.meta`.
 * @returns The procedure's MCP metadata, or `undefined`.
 * @example
 * ```ts
 * import { baseContract } from '@netscript/contracts';
 * import { getMcpMeta, mcpMeta } from '@netscript/contracts/mcp';
 *
 * const route = baseContract.meta(mcpMeta({ enabled: true }));
 * const meta = getMcpMeta(route);
 * ```
 */
export function getMcpMeta(
  procedure: NetScriptMcpProcedureCarrier,
): NetScriptMcpMeta | undefined {
  const meta = procedure['~orpc'].meta;
  if (!isRecord(meta)) return undefined;
  const raw = meta['mcp'];
  return isNetScriptMcpMeta(raw) ? raw : undefined;
}
