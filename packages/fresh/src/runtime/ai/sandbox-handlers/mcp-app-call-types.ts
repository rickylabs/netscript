/**
 * Public contracts, body parsers, and OpenTelemetry span helpers for `createMcpAppCallHandler`.
 *
 * @module
 */

import { getParentContextFromHeaders, hasActiveSpan } from '@netscript/telemetry/context';
import { getActiveContext, getTracer } from '@netscript/telemetry/tracer';
import type { McpAppGrantStore, McpAppInvocationGrant } from './mcp-app-grants.ts';
import type {
  SandboxAuthorizeHook,
  SandboxCsrfOptions,
  SandboxPrincipal,
} from './security-guards.ts';

const DEFAULT_TOOL_NAME_SEPARATOR = '__';
const MCP_APP_TRACER = '@netscript/fresh/ai/mcp-app';
const SPAN_KIND_CLIENT: McpAppCallSpanKind = 2;
const SPAN_STATUS_OK = 1;
const SPAN_STATUS_ERROR = 2;

/** Span context propagated into MCP App call spans. */
export interface McpAppCallTraceContext {
  /** Read a value from the context. */
  getValue(key: symbol): unknown;
  /** Return a context with the value set. */
  setValue(key: symbol, value: unknown): McpAppCallTraceContext;
  /** Return a context with the value removed. */
  deleteValue(key: symbol): McpAppCallTraceContext;
}

/** Attribute value accepted by MCP App call spans. */
export type McpAppCallAttributeValue =
  | string
  | number
  | boolean
  | string[]
  | number[]
  | boolean[];

/** Span kind value accepted by MCP App call spans. */
export type McpAppCallSpanKind = 0 | 1 | 2 | 3 | 4;

/** Attribute bag attached to MCP App call spans. */
export type McpAppCallAttributes = Readonly<Record<string, McpAppCallAttributeValue | undefined>>;

/** Span options used when starting an MCP App call span. */
export interface McpAppCallSpanOptions {
  /** Span kind; client spans use `2`, matching OpenTelemetry's CLIENT value. */
  readonly kind?: McpAppCallSpanKind;
  /** Initial span attributes. */
  readonly attributes?: McpAppCallAttributes;
}

/** Minimal span contract used by the MCP App call handler. */
export interface McpAppCallSpan {
  /** Set a single span attribute. */
  setAttribute(key: string, value: McpAppCallAttributeValue): this;
  /** Set several span attributes. */
  setAttributes(attributes: McpAppCallAttributes): this;
  /** Set the terminal span status. */
  setStatus(status: { readonly code: number; readonly message?: string }): this;
  /** Record an exception on the span. */
  recordException(exception: Error | string): void;
  /** End the span. */
  end(): void;
}

/** Minimal tracer contract used by the MCP App call handler. */
export interface McpAppCallTracer {
  /** Start a span with optional parent context. */
  startSpan(
    name: string,
    options?: McpAppCallSpanOptions,
    context?: McpAppCallTraceContext,
  ): McpAppCallSpan;
}

/** Tool descriptor shape read from the source MCP server before a widget call. */
export interface McpAppCallToolDescriptor {
  /** Tool name exposed by the transport or pool. */
  readonly name: string;
  /** Server-native tool name before any local prefixing. */
  readonly remoteName: string;
  /** Id of the MCP server exposing this tool. */
  readonly serverId: string;
  /** Optional raw MCP tool `_meta` (used to enforce `_meta.ui.visibility` includes `'app'`). */
  readonly _meta?: Readonly<Record<string, unknown>>;
}

/** Result shape returned from a pooled or delegated MCP tool call. */
export interface McpAppCallToolResult {
  /** Id of the tool call this result answers. */
  readonly toolCallId: string;
  /** Serialized result payload. */
  readonly content: string;
  /** Terminal state, when tracked. */
  readonly state?: 'complete' | 'error';
  /** Error message when the tool failed. */
  readonly error?: string;
  /** `ui://` resources extracted by the MCP transport, when present. */
  readonly uiResources?: readonly unknown[];
}

/** Result shape returned from an MCP `resources/read` call. */
export interface McpAppCallResourceResult {
  /** Resource content entries returned by the MCP server. */
  readonly contents: readonly Readonly<{
    readonly uri: string;
    readonly mimeType?: string;
    readonly text?: string;
    readonly blob?: string;
    readonly _meta?: Readonly<Record<string, unknown>>;
  }>[];
}

/** Warm source-server client read from the shared MCP pool. */
export interface McpAppCallServerClient {
  /** List tools exposed by this source MCP server. */
  listTools(
    options?: { readonly signal?: AbortSignal },
  ): Promise<readonly McpAppCallToolDescriptor[]>;
  /** Optional resource reader for `resources/read`. */
  readResource?(
    uri: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<McpAppCallResourceResult>;
}

/** Per-user delegated MCP server client returned by `resolveClient(ctx)`. */
export interface McpAppCallDelegatedClient {
  /** List tools exposed by the delegated source MCP server. */
  listTools(
    options?: { readonly signal?: AbortSignal },
  ): Promise<readonly McpAppCallToolDescriptor[]>;
  /** Call a tool on the delegated source MCP server. */
  callTool(
    name: string,
    args: Readonly<Record<string, unknown>>,
    options?: { readonly signal?: AbortSignal },
  ): Promise<McpAppCallToolResult>;
  /** Read a `ui://` resource from the delegated source MCP server. */
  readResource?(
    uri: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<McpAppCallResourceResult>;
}

/** Shared keep-alive MCP pool consumed by {@linkcode createMcpAppCallHandler}. */
export interface McpAppCallClientPool {
  /** Read a warm pooled client by MCP server id. */
  server(serverId: string): McpAppCallServerClient | undefined;
  /** Call a server-prefixed MCP tool through the shared pool. */
  callTool(
    name: string,
    args: Readonly<Record<string, unknown>>,
    options?: { readonly signal?: AbortSignal },
  ): Promise<McpAppCallToolResult>;
  /** Optional pool-level resource read helper. */
  readResource?(
    serverId: string,
    uri: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<McpAppCallResourceResult>;
}

/** Context passed to {@link McpAppCallHandlerOptions.resolveClient}. */
export interface McpAppResolveClientContext {
  /** Incoming HTTP request. */
  readonly request: Request;
  /** Incoming request abort signal. */
  readonly signal: AbortSignal;
  /** Authenticated principal (when `authorize` is configured). */
  readonly principal?: SandboxPrincipal;
  /** Verified server-held grant (when grants are configured). */
  readonly grant?: McpAppInvocationGrant;
  /** Authoritative MCP server identifier. */
  readonly serverId: string;
  /** Operation being executed (`tools/call` or `resources/read`). */
  readonly operation: 'tools/call' | 'resources/read';
}

/** Options for {@link createMcpAppCallHandler}. */
export interface McpAppCallHandlerOptions {
  /**
   * Mandatory request authentication hook. Omitting `authorize` throws at startup unless
   * `allowUnauthenticatedDevMode: true` is explicitly passed for local development.
   */
  readonly authorize?: SandboxAuthorizeHook;
  /** Explicit local-dev opt-out from startup `authorize` enforcement (defaults to `false`). */
  readonly allowUnauthenticatedDevMode?: boolean;
  /** CSRF verification policy applied to incoming POST requests. */
  readonly csrf?: SandboxCsrfOptions;
  /** Maximum accepted raw JSON body size in bytes before `JSON.parse` (default `65_536`). */
  readonly maxBodyBytes?: number;
  /**
   * Server-held App Invocation Grant store. When configured, requests MUST carry a valid,
   * unexpired grant owned by the authenticated principal; `serverId`, `resourceUri`, and
   * `allowedTools` are taken exclusively from the grant.
   */
  readonly grants?: McpAppGrantStore;
  /**
   * Alternative stateless grant verifier (for example HMAC-signed grants via
   * `verifyMcpAppGrantToken`).
   */
  readonly verifyGrant?: (
    token: string,
    request: Request,
  ) => McpAppInvocationGrant | null | undefined | Promise<McpAppInvocationGrant | null | undefined>;
  /** Header carrying the grant ID/token (defaults to `"x-netscript-mcp-grant"`). */
  readonly grantHeaderName?: string;
  /** Clock override for deterministic grant expiration checks. */
  readonly now?: () => number;
  /**
   * Per-user delegated MCP client resolver used for BOTH `resources/read` and `tools/call`.
   *
   * When configured, a `null`/`undefined` return or thrown error ALWAYS fails closed with `403`
   * and NEVER falls back to `clients`.
   */
  readonly resolveClient?: (
    context: McpAppResolveClientContext,
  ) =>
    | McpAppCallDelegatedClient
    | null
    | undefined
    | Promise<McpAppCallDelegatedClient | null | undefined>;
  /** Shared keep-alive MCP transport pool (used only when `resolveClient` is not configured). */
  readonly clients?: McpAppCallClientPool;
  /** Query parameter carrying the server id when grants are unconfigured (defaults to `"serverId"`). */
  readonly serverIdQueryParam?: string;
  /** Tracer override for tests; defaults to the Fresh AI MCP-App tracer. */
  readonly tracer?: McpAppCallTracer;
}

/** Normalized `tools/call` or `resources/read` request payload. */
export type ParsedMcpAppCallBody =
  | {
    readonly operation: 'tools/call';
    readonly threadId?: string;
    readonly serverId?: string;
    readonly resourceUri?: string;
    readonly grantToken?: string;
    readonly toolName: string;
    readonly args: Readonly<Record<string, unknown>>;
    readonly messageId?: string;
  }
  | {
    readonly operation: 'resources/read';
    readonly threadId?: string;
    readonly serverId?: string;
    readonly resourceUri: string;
    readonly grantToken?: string;
    readonly messageId?: string;
  };

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stringField(record: Readonly<Record<string, unknown>>, name: string): string | undefined {
  const value = record[name];
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function objectField(
  record: Readonly<Record<string, unknown>>,
  name: string,
): Readonly<Record<string, unknown>> | undefined {
  const value = record[name];
  if (value === undefined) return undefined;
  return isRecord(value) ? value : undefined;
}

function normalizeArgs(value: unknown): Readonly<Record<string, unknown>> | undefined {
  if (value === undefined) return {};
  return isRecord(value) ? value : undefined;
}

/** Parse a validated JSON object into a normalized `tools/call` or `resources/read` descriptor. */
export function parseMcpAppBody(value: unknown): ParsedMcpAppCallBody | null {
  if (!isRecord(value)) return null;
  const grantToken = stringField(value, 'grantToken') ?? stringField(value, 'grantId');

  if (value.method === 'resources/read') {
    const params = objectField(value, 'params');
    if (params === undefined) return null;
    const uri = stringField(params, 'uri');
    if (uri === undefined || !uri.startsWith('ui://')) return null;
    return {
      operation: 'resources/read',
      threadId: stringField(value, 'threadId'),
      serverId: stringField(value, 'serverId'),
      resourceUri: uri,
      grantToken,
      messageId: stringField(value, 'messageId'),
    };
  }

  if (value.method === 'tools/call') {
    const params = objectField(value, 'params');
    if (params === undefined) return null;
    const toolName = stringField(params, 'name');
    const args = normalizeArgs(params.arguments);
    if (toolName === undefined || args === undefined) return null;
    return {
      operation: 'tools/call',
      threadId: stringField(value, 'threadId'),
      serverId: stringField(value, 'serverId'),
      resourceUri: stringField(value, 'resourceUri'),
      grantToken,
      toolName,
      args,
      messageId: stringField(value, 'messageId'),
    };
  }

  const toolName = stringField(value, 'toolName');
  const args = normalizeArgs(value.args);
  if (toolName === undefined || args === undefined) return null;
  return {
    operation: 'tools/call',
    threadId: stringField(value, 'threadId'),
    serverId: stringField(value, 'serverId'),
    resourceUri: stringField(value, 'resourceUri'),
    grantToken,
    toolName,
    args,
    messageId: stringField(value, 'messageId'),
  };
}

/** Read a non-empty query parameter value from a request URL. */
export function requestServerId(request: Request, queryParam: string): string | null {
  const value = new URL(request.url).searchParams.get(queryParam);
  return value && value.trim().length > 0 ? value : null;
}

/** Resolve the parent OpenTelemetry trace context from active span or incoming W3C headers. */
export function parentFromRequest(
  request: Request,
): ReturnType<typeof getParentContextFromHeaders> {
  const active = getActiveContext();
  if (hasActiveSpan(active)) return active;
  return getParentContextFromHeaders(Object.fromEntries(request.headers));
}

/** Locate an exposed MCP tool descriptor matching either remote or server-prefixed name. */
export function findExposedTool(
  tools: readonly McpAppCallToolDescriptor[],
  serverId: string,
  toolName: string,
): McpAppCallToolDescriptor | undefined {
  return tools.find((tool) =>
    tool.remoteName === toolName ||
    tool.name === toolName ||
    tool.name === `${serverId}${DEFAULT_TOOL_NAME_SEPARATOR}${toolName}`
  );
}

/** Format a server-prefixed tool name for pooled MCP execution. */
export function prefixedToolName(serverId: string, toolName: string): string {
  return `${serverId}${DEFAULT_TOOL_NAME_SEPARATOR}${toolName}`;
}

/** Construct the default Fresh AI MCP-App tracer wrapper. */
export function freshAiMcpTracer(): McpAppCallTracer {
  const tracer = getTracer(MCP_APP_TRACER);
  return {
    startSpan(name, options, context) {
      return tracer.startSpan(name, options, context);
    },
  };
}

/** Execute `run` inside a CLIENT span with standard OK/ERROR terminal status handling. */
export async function withMcpAppSpan<T>(
  tracer: McpAppCallTracer,
  spanName: string,
  parentContext: McpAppCallTraceContext,
  run: (span: McpAppCallSpan) => Promise<T>,
): Promise<T> {
  const span = tracer.startSpan(spanName, { kind: SPAN_KIND_CLIENT }, parentContext);
  try {
    const result = await run(span);
    span.setStatus({ code: SPAN_STATUS_OK });
    return result;
  } catch (error: unknown) {
    const exception = error instanceof Error ? error : new Error(String(error));
    span.setStatus({ code: SPAN_STATUS_ERROR, message: exception.message });
    span.recordException(exception);
    throw error;
  } finally {
    span.end();
  }
}

/** Check whether an authenticated principal satisfies a grant's principal/tenant/session bindings. */
export function principalMatchesGrant(
  grant: McpAppInvocationGrant,
  principal: SandboxPrincipal | undefined,
): boolean {
  if (!principal) return false;
  if (grant.principalId !== principal.principalId) return false;
  if (grant.tenantId !== undefined && grant.tenantId !== principal.tenantId) return false;
  if (grant.sessionId !== undefined && grant.sessionId !== principal.sessionId) return false;
  return true;
}

/** Check whether a `ui://` URI is authorized by an invocation grant. */
export function isResourcePermittedByGrant(grant: McpAppInvocationGrant, uri: string): boolean {
  if (grant.resourceUri === uri) return true;
  return Array.isArray(grant.allowedResources) && grant.allowedResources.includes(uri);
}
