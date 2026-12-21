/** Configuration failures and bounded tool error codes returned by the MCP registrar. */
export const MCP_ERROR_CODES = {
  INVALID_ICON_URI: 'MCP_INVALID_ICON_URI',
  INVALID_META_JSON: 'MCP_INVALID_META_JSON',
  UNDECLARED_ACCESS_POLICY: 'MCP_UNDECLARED_ACCESS_POLICY',
  NON_PROCEDURE_FALLBACK: 'MCP_NON_PROCEDURE_FALLBACK',
  OVERLAY_UNMARKED_FORBIDDEN: 'MCP_OVERLAY_UNMARKED_FORBIDDEN',
  NON_CONTRACT_AUTHZ_UNSUPPORTED: 'MCP_NON_CONTRACT_AUTHZ_UNSUPPORTED',
  SCOPES_WITHOUT_AUTHZ: 'MCP_SCOPES_WITHOUT_AUTHZ',
  REQUIRES_AUTHN: 'MCP_REQUIRES_AUTHN',
  ALLOWED_HOSTS_REQUIRED: 'MCP_ALLOWED_HOSTS_REQUIRED',
  ROUTE_OVERLAP: 'MCP_ROUTE_OVERLAP',
  BATCH_UNSUPPORTED: 'MCP_BATCH_UNSUPPORTED',
  NON_HTTP_CONTEXT_REQUIRED: 'MCP_NON_HTTP_CONTEXT_REQUIRED',
  TOOL_RESULT_TOO_LARGE: 'TOOL_RESULT_TOO_LARGE',
  TOOL_PROGRESS_EVENT_TOO_LARGE: 'TOOL_PROGRESS_EVENT_TOO_LARGE',
  TOOL_PROGRESS_BYTES_EXCEEDED: 'TOOL_PROGRESS_BYTES_EXCEEDED',
  TOOL_PROGRESS_LIMIT_EXCEEDED: 'TOOL_PROGRESS_LIMIT_EXCEEDED',
  TOOL_BINARY_RESULT_DISABLED: 'TOOL_BINARY_RESULT_DISABLED',
  TOOL_BINARY_RESULT_TOO_LARGE: 'TOOL_BINARY_RESULT_TOO_LARGE',
  TOOL_EMPTY_STREAM_RESULT: 'TOOL_EMPTY_STREAM_RESULT',
} as const;
Object.freeze(MCP_ERROR_CODES);

/** Default transport, visibility and per-call output limits. Sizes count UTF-8 bytes. */
export const MCP_DEFAULTS = {
  path: '/api/mcp',
  transport: 'http',
  authMode: 'service-default',
  legacy: 'stateless',
  responseMode: 'auto',
  disableHostValidation: false,
  maxRequestBodySize: 1_048_576,
  maxResultBytes: 65_536,
  maxWireResultBytes: 163_840,
  maxProgressEventBytes: 16_384,
  maxExchangeProgressBytes: 262_144,
  maxProgressEvents: 256,
  allowBinaryResults: false,
  maxBinaryBytes: 262_144,
  maxTraversalDepth: 32,
  timeoutMs: 30_000,
  streamingTimeoutMs: 120_000,
  keepAliveMs: 30_000,
  allowDeprecated: false,
  allowAuthnResponseHeaders: false,
  teardownGraceMs: 5_000,
  filterToolsForPrincipal: false,
} as const;
Object.freeze(MCP_DEFAULTS);

/** Stable MCP configuration or output failure identifier. */
export type ServiceMcpErrorCode = (typeof MCP_ERROR_CODES)[keyof typeof MCP_ERROR_CODES];

/** A service cannot expose the requested tools with the declared settings. */
export class ServiceMcpConfigError extends Error {
  /** Stable identifier for the rejected configuration. */
  readonly code: ServiceMcpErrorCode;
  /** Additional public diagnostics, when available. */
  readonly details?: Readonly<Record<string, unknown>>;

  /** Associates a configuration diagnostic with its machine-readable code. */
  constructor(
    code: ServiceMcpErrorCode,
    message: string,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = 'ServiceMcpConfigError';
    this.code = code;
    this.details = details;
  }
}

/** Authenticate at the service boundary or at each procedure. */
export type ServiceMcpAuthMode = 'service-default' | 'per-procedure';

/** Public catalog entry with its canonical router path. */
export interface ServiceMcpToolInfo {
  /** Registered MCP name, including the configured prefix. */
  readonly name: string;
  /** Canonical path in the service router. */
  readonly procedurePath: readonly string[];
  /** Human-readable title. */
  readonly title?: string;
  /** Tool description advertised to clients. */
  readonly description?: string;
  /** Behavior hints inferred from the route and overridden by the contract. */
  readonly annotations?: Readonly<Record<string, boolean | string | undefined>>;
}

/** Visibility and per-call limits. A procedure may tighten limits with mcpMeta. */
export interface ServiceMcpOptions {
  /** Prepended literally to each advertised name. */
  readonly toolPrefix?: string;
  /** Permit deprecated procedures that explicitly opted into MCP. */
  readonly allowDeprecated?: boolean;
  /** Maximum UTF-8 bytes in the textual result. */
  readonly maxResultBytes?: number;
  /** Maximum UTF-8 bytes across the entire serialized MCP result. */
  readonly maxWireResultBytes?: number;
  /** Maximum UTF-8 bytes per progress message. */
  readonly maxProgressEventBytes?: number;
  /** Combined progress byte budget for one call. */
  readonly maxExchangeProgressBytes?: number;
  /** Limit on iterator yields, even if the caller did not request progress. */
  readonly maxProgressEvents?: number;
  /** Enable bounded binary tool responses. Defaults to false. */
  readonly allowBinaryResults?: boolean;
  /** Aggregate raw bytes across binary objects in a result. */
  readonly maxBinaryBytes?: number;
  /** Maximum nesting depth when checking output. */
  readonly maxTraversalDepth?: number;
  /** Milliseconds until cancellation of a unary call. */
  readonly timeoutMs?: number;
  /** Milliseconds allowed for a streaming response. */
  readonly streamingTimeoutMs?: number;
  /** Restrict catalog entries to the statically known principal. */
  readonly filterToolsForPrincipal?: boolean;
  /** Static snapshot used only for catalog visibility. It never grants execution authority. */
  readonly principal?: ServiceMcpFilterOptions['principal'];
}

/** Static catalog predicates. No authorizer or database calls run during filtering. */
export interface ServiceMcpFilterOptions {
  /** Include deprecated procedures that explicitly opt into MCP. */
  readonly allowDeprecated?: boolean;
  /** Hide tools without an access declaration unless a procedure fallback exists. */
  readonly strictContractAuth?: boolean;
  /** A procedure authorizer handles missing declarations. */
  readonly hasProcedureFallback?: boolean;
  /** Include only tools that explicitly allow anonymous calls. */
  readonly anonymousOnly?: boolean;
  /** Require a static match for every declared scope and role. */
  readonly filterToolsForPrincipal?: boolean;
  /** Read-only snapshot for catalog filtering. */
  readonly principal?: {
    readonly subject?: string;
    readonly scopes?: readonly string[];
    readonly roles?: readonly string[];
  };
  /** Called when an internal audience prevents exposure. */
  readonly onRejectedInternal?: (path: readonly string[]) => void;
}

/** A validated catalog that installs the same policy-wrapped procedures on each server. */
export interface ServiceMcpRegistrar {
  /** Catalog entries, including lazy branches after registration. */
  readonly tools: readonly ServiceMcpToolInfo[];
  /** Canonical paths that admit anonymous callers. */
  readonly mcpAnonymousPaths: ReadonlySet<string>;
  /** Register the catalog with an application-owned MCP server and supply per-call context. */
  register(
    server: unknown,
    options?: {
      readonly context?: (
        ctx: unknown,
      ) => Record<string, unknown> | Promise<Record<string, unknown>>;
    },
  ): Promise<{ readonly tools: Readonly<Record<string, ServiceMcpToolInfo>> }>;
}
