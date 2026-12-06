/**
 * Authentication requirements understood by NetScript procedure consumers.
 *
 * @example
 * ```ts
 * const requirement: NetScriptAuthenticationRequirement = 'required';
 * ```
 */
export type NetScriptAuthenticationRequirement = 'none' | 'optional' | 'required';

/**
 * Caller audience a procedure is restricted to.
 *
 * `'internal'` limits the procedure to service-to-service callers of the same installation, such as
 * workers, sagas, and triggers presenting the installation's internal service credential. A user
 * session never satisfies it. Absent means the procedure carries no audience restriction.
 *
 * @example
 * ```ts
 * const audience: NetScriptProcedureAudience = 'internal';
 * ```
 */
export type NetScriptProcedureAudience = 'internal';

/**
 * Behavioral hints advertised for an MCP tool projected from a contract procedure.
 *
 * Mirrors the MCP tool annotation shape structurally without depending on any server or MCP
 * runtime package.
 *
 * @example
 * ```ts
 * const annotations: NetScriptMcpToolAnnotations = {
 *   title: 'Fetch Order',
 *   readOnlyHint: true,
 *   destructiveHint: false,
 * };
 * ```
 */
export interface NetScriptMcpToolAnnotations {
  /** Human-readable display title for the tool. */
  readonly title?: string;
  /** Hint indicating the tool does not modify environment state. */
  readonly readOnlyHint?: boolean;
  /** Hint indicating the tool may perform destructive updates. */
  readonly destructiveHint?: boolean;
  /** Hint indicating repeated calls with identical arguments have no additional effect. */
  readonly idempotentHint?: boolean;
  /** Hint indicating the tool may interact with an open world of external entities. */
  readonly openWorldHint?: boolean;
}

/**
 * Optional MCP icon descriptor attached to a tool's public catalog metadata.
 *
 * Icon URLs must use `https:` or `data:image/*` schemes and must never contain secrets or
 * tenant-private values.
 *
 * @example
 * ```ts
 * const icon: NetScriptMcpIcon = {
 *   src: 'https://cdn.example.com/icons/orders.svg',
 *   mimeType: 'image/svg+xml',
 *   sizes: ['32x32'],
 * };
 * ```
 */
export interface NetScriptMcpIcon {
  /** Icon URI (`https:` or `data:image/*`). */
  readonly src: string;
  /** Optional MIME type of the icon resource. */
  readonly mimeType?: string;
  /** Optional list of icon dimension descriptors (for example `['32x32']`). */
  readonly sizes?: readonly string[];
}

/**
 * Caller audience authorized to discover or invoke an MCP tool (`'model'` or `'app'`).
 *
 * When omitted on tool metadata, visibility defaults to `['model', 'app']`.
 *
 * @example
 * ```ts
 * const audience: NetScriptMcpUiToolVisibility = 'app';
 * ```
 */
export type NetScriptMcpUiToolVisibility = 'model' | 'app';

/**
 * Tool-level MCP Apps UI metadata attached via `mcpMeta({ ui })`.
 *
 * Carries only `resourceUri` (`ui://...`) and `visibility` (`('model' | 'app')[]`). Security and
 * rendering fields (`csp`, `permissions`, `prefersBorder`, `domain`) belong exclusively on
 * resource descriptors (`defineMcpUiResource`), never on tool metadata.
 *
 * @example
 * ```ts
 * const ui: NetScriptMcpUiToolMeta = {
 *   resourceUri: 'ui://acme-whiteboard/editor',
 *   visibility: ['app'],
 * };
 * ```
 */
export interface NetScriptMcpUiToolMeta {
  /** Optional `ui://` resource URI associated with this tool. */
  readonly resourceUri?: string;
  /** Authorized callers (`['model']`, `['app']`, or `['model', 'app']`; defaults to `['model', 'app']`). */
  readonly visibility?: readonly NetScriptMcpUiToolVisibility[];
  /** Forbidden on tool metadata; declare CSP on `defineMcpUiResource` instead. */
  readonly csp?: never;
  /** Forbidden on tool metadata; declare permissions on `defineMcpUiResource` instead. */
  readonly permissions?: never;
  /** Forbidden on tool metadata; declare `prefersBorder` on `defineMcpUiResource` instead. */
  readonly prefersBorder?: never;
  /** Forbidden on tool metadata; declare `domain` on `defineMcpUiResource` instead. */
  readonly domain?: never;
}

/**
 * NetScript contract-level MCP tool exposure metadata.
 *
 * Tool exposure is fail-closed: a procedure is exposed over MCP only when it opts in with
 * `{ enabled: true }`. Repeated `.meta(mcpMeta(...))` calls replace this object wholesale.
 *
 * @example
 * ```ts
 * const mcp: NetScriptMcpMeta = {
 *   enabled: true,
 *   name: 'orders_get',
 *   maxResultBytes: 32_768,
 *   ui: { resourceUri: 'ui://orders/detail', visibility: ['model', 'app'] },
 * };
 * ```
 */
export interface NetScriptMcpMeta {
  /** Explicit fail-closed opt-in switch; `true` opts the procedure into MCP exposure. */
  readonly enabled: boolean;
  /** Optional MCP tool name override (defaults to operation ID or procedure path). */
  readonly name?: string;
  /** Optional human-readable tool display title. */
  readonly title?: string;
  /** Optional tool description shown to MCP clients. */
  readonly description?: string;
  /** Optional MCP behavioral hint annotations. */
  readonly annotations?: NetScriptMcpToolAnnotations;
  /** Optional public catalog icons for MCP clients. */
  readonly icons?: readonly NetScriptMcpIcon[];
  /** Optional JSON-serializable public catalog extension metadata. */
  readonly _meta?: Readonly<Record<string, unknown>>;
  /** Optional tool-level MCP Apps UI binding and caller visibility. */
  readonly ui?: NetScriptMcpUiToolMeta;
  /** Optional per-tool maximum JSON result size in bytes. */
  readonly maxResultBytes?: number;
  /** Optional per-tool maximum progress event count for streaming tools. */
  readonly maxProgressEvents?: number;
  /** Optional override permitting a deprecated procedure to be exposed over MCP. */
  readonly allowDeprecated?: boolean;
}

/**
 * NetScript-owned semantic metadata carried by a contract procedure.
 *
 * Fields are optional and readonly so future NetScript releases can add metadata without changing
 * existing routes. Consumers must treat absent fields as unspecified and must not depend on the
 * metadata representation used by the underlying contract library.
 *
 * @example
 * ```ts
 * const metadata: NetScriptProcedureMeta = {
 *   access: {
 *     authentication: 'required',
 *     authorization: { scopes: ['orders:read'], roles: ['operator'] },
 *   },
 *   policy: { cache: 'force-cache' },
 *   mcp: { enabled: true, name: 'orders_get' },
 * };
 *
 * const internalOnly: NetScriptProcedureMeta = { access: { audience: 'internal' } };
 * ```
 */
export interface NetScriptProcedureMeta {
  /** Access-control semantics applied before a procedure runs. */
  readonly access?: {
    /** Whether callers must provide authentication for the procedure. */
    readonly authentication?: NetScriptAuthenticationRequirement;
    /**
     * Caller audience the procedure is restricted to. `'internal'` implies required
     * authentication and is enforced on every projection that serves the procedure.
     */
    readonly audience?: NetScriptProcedureAudience;
    /** Authorization requirements declared by the procedure contract. */
    readonly authorization?: {
      /** Scopes required by the procedure. */
      readonly scopes?: readonly string[];
      /** Roles required by the procedure. */
      readonly roles?: readonly string[];
    };
  };
  /** Client transport policy declared by the procedure contract. */
  readonly policy?: {
    /** Advisory cache policy consumed by SDK transport resolution. */
    readonly cache?: 'no-store' | 'default' | 'force-cache';
  };
  /** Opt-in MCP tool exposure metadata declared by the procedure contract. */
  readonly mcp?: NetScriptMcpMeta;
}
