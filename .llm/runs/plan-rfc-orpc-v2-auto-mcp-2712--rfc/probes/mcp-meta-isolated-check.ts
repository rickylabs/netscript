/**
 * Standalone browser-lib (`esnext` + `dom`, zero `deno.ns` / `node:*`) and
 * `isolatedDeclarations: true` probe for `@netscript/contracts/mcp` public exports
 * across BOTH oRPC v1 (`@orpc/contract@1.16.6`) and oRPC v2 (`@orpc/contract@2.0.0-beta.54`).
 */

import { oc as ocV1 } from 'npm:@orpc/contract@1.16.6';
import { oc as ocV2 } from 'npm:@orpc/contract@2.0.0-beta.54';

/** MCP tool behavior annotations mirrored structurally (zero vendor types). */
export interface NetScriptMcpToolAnnotations {
  readonly title?: string;
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
}

/** Optional MCP icon metadata (structural mirror; zero vendor types). */
export interface NetScriptMcpIcon {
  readonly src: string;
  readonly mimeType?: string;
  readonly sizes?: readonly string[];
}

/** NetScript contract-level MCP tool exposure metadata. */
export interface NetScriptMcpMeta {
  readonly enabled: boolean;
  readonly name?: string;
  readonly title?: string;
  readonly description?: string;
  readonly annotations?: NetScriptMcpToolAnnotations;
  readonly icons?: readonly NetScriptMcpIcon[];
  readonly _meta?: Readonly<Record<string, unknown>>;
  readonly maxResultBytes?: number;
  readonly maxProgressEvents?: number;
  readonly allowDeprecated?: boolean;
}

/** Structural carrier matching any oRPC v1 or v2 contract/procedure leaf. */
export interface NetScriptMcpProcedureCarrier {
  readonly '~orpc': {
    readonly meta?: Readonly<Record<string, unknown>>;
  };
}

/** Structural mirror of `@orpc/contract@2.x` `MetaPlugin` (zero vendor imports). */
export interface NetScriptMcpMetaPlugin {
  readonly name: 'mcp';
  init(meta: Readonly<Record<string, unknown>>): Record<string, unknown>;
}

/** Phase 0 (`0.0.11`) plain-object contract helper (replace semantics). */
export function mcpMetaV1(incoming: NetScriptMcpMeta): { readonly mcp: NetScriptMcpMeta } {
  return { mcp: incoming };
}

/** Phase 2 (`0.1.0`) dual-write MetaPlugin helper (identical replace semantics). */
export function mcpMetaV2(incoming: NetScriptMcpMeta): NetScriptMcpMetaPlugin {
  return {
    name: 'mcp' as const,
    init(meta: Readonly<Record<string, unknown>>): Record<string, unknown> {
      const next: Record<string, unknown> = { ...meta, mcp: incoming };
      if (!incoming.enabled) {
        delete next['~mcp/tool'];
        return next;
      }
      const tool: Record<string, unknown> = {};
      if (incoming.name !== undefined) tool.name = incoming.name;
      if (incoming.title !== undefined) tool.title = incoming.title;
      if (incoming.description !== undefined) tool.description = incoming.description;
      if (incoming.annotations !== undefined) tool.annotations = incoming.annotations;
      if (incoming.icons !== undefined) tool.icons = incoming.icons;
      if (incoming._meta !== undefined) tool._meta = incoming._meta;
      next['~mcp/tool'] = tool;
      return next;
    },
  };
}

/** Extracts `NetScriptMcpMeta` from any v1 or v2 contract/procedure leaf. */
export function getMcpMeta(procedure: NetScriptMcpProcedureCarrier): NetScriptMcpMeta | undefined {
  return procedure['~orpc'].meta?.['mcp'] as NetScriptMcpMeta | undefined;
}

// Consumer composition check on v1 (`1.16.6`) and v2 (`2.0.0-beta.54`) under browser lib + isolatedDeclarations
const _v1Consumer = ocV1
  .route({ method: 'GET', path: '/orders/{id}' })
  .meta({ access: { authentication: 'required' } })
  .meta(mcpMetaV1({ enabled: true, name: 'orders_get' }));
const _v1Read: NetScriptMcpMeta | undefined = getMcpMeta(_v1Consumer);

const _v2Consumer = ocV2
  .meta(mcpMetaV2({ enabled: true, name: 'orders_get', icons: [{ src: 'https://cdn.acme.example/i.svg' }] }));
const _v2Read: NetScriptMcpMeta | undefined = getMcpMeta(_v2Consumer);
void _v1Read;
void _v2Read;
