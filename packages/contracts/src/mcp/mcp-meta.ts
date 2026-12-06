import type {
  NetScriptMcpIcon,
  NetScriptMcpMeta,
  NetScriptMcpToolAnnotations,
} from '../domain/procedure-meta.ts';

export type { NetScriptMcpIcon, NetScriptMcpMeta, NetScriptMcpToolAnnotations };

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

function cloneMcpMeta(incoming: NetScriptMcpMeta): NetScriptMcpMeta {
  const normalized: {
    enabled: boolean;
    name?: string;
    title?: string;
    description?: string;
    annotations?: NetScriptMcpToolAnnotations;
    icons?: readonly NetScriptMcpIcon[];
    _meta?: Readonly<Record<string, unknown>>;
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
  if (incoming._meta !== undefined) normalized._meta = { ...incoming._meta };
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
