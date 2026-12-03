/**
 * Model Context Protocol (MCP) transport port.
 *
 * The port owns NetScript's MCP lifecycle vocabulary: transport selection,
 * injected auth, connection state, tool discovery, invocation, and shutdown.
 * Concrete adapters may wrap `@tanstack/ai-mcp`, but no upstream SDK type leaks
 * through this public seam.
 *
 * @module
 */

import { AiNotConfiguredError } from '../contracts/errors.ts';

/** Supported MCP auth modes. */
export const MCP_AUTH_MODES = ['none', 'api-token', 'oauth'] as const;

/** Credentials mode for an MCP connection. */
export type McpAuthMode = 'none' | 'api-token' | 'oauth';

/** Supported MCP connection states. */
export const MCP_CONNECTION_STATES = [
  'disconnected',
  'connecting',
  'connected',
  'reconnecting',
  'closed',
] as const;

/** Lifecycle state for an MCP transport. */
export type McpConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'closed';

/** Supported MCP transport kinds. */
export const MCP_TRANSPORT_KINDS = ['stdio', 'streamable-http'] as const;

/** Transport selector used by {@linkcode createMcpTransport}. */
export type McpTransportKind = 'stdio' | 'streamable-http';

/** Authentication config supplied by the application composition root. */
export type McpAuthConfig =
  | { readonly mode: 'none' }
  | {
    readonly mode: 'api-token';
    readonly token: string;
    readonly headerName?: string;
    readonly scheme?: string;
  }
  | {
    readonly mode: 'oauth';
    readonly accessToken: string;
    readonly tokenType?: string;
  };

/** Backoff settings for reconnectable transports. */
export interface McpBackoffConfig {
  /** Initial retry delay in milliseconds. */
  readonly initialDelayMs?: number;
  /** Maximum retry delay in milliseconds. */
  readonly maxDelayMs?: number;
  /** Multiplicative factor applied after each failed reconnect. */
  readonly factor?: number;
  /** Maximum reconnect attempts before surfacing failure. */
  readonly maxAttempts?: number;
}

/** Caller principal descriptor threaded through per-call MCP invocation context. */
export interface McpInvocationPrincipal {
  /** Stable unique subject identifier. */
  readonly id: string;
  /** Optional roles assigned to the caller. */
  readonly roles?: readonly string[];
  /** Optional permission scopes assigned to the caller. */
  readonly scopes?: readonly string[];
}

/** Per-call delegated authentication, principal, trace, and capability context. */
export interface McpInvocationContext {
  /** Per-call auth override applied to this request without mutating transport state. */
  readonly auth?: McpAuthConfig;
  /** Authenticated caller principal for delegated auditing and access control. */
  readonly principal?: McpInvocationPrincipal;
  /** W3C Trace Context `traceparent` header propagated to the upstream MCP server. */
  readonly traceparent?: string;
  /** Invoking audience checked against `_meta.ui.visibility` (`'model'` or `'app'`). */
  readonly caller?: 'model' | 'app';
  /** Per-request client capabilities (MCP `2026-07-28` stateless negotiation). */
  readonly clientCapabilities?: Readonly<Record<string, unknown>>;
}

/** Supported MCP protocol negotiation eras. */
export type McpProtocolVersion = '2025-11-25' | '2026-07-28';

/** Options passed to MCP connect, discovery, tool-call, and resource-read operations. */
export interface McpConnectOptions {
  /** Cancellation signal threaded through connection setup, retries, and RPC calls. */
  readonly signal?: AbortSignal;
  /** Per-call delegated auth, principal, trace, caller, and capability context. */
  readonly context?: McpInvocationContext;
  /** Optional MCP protocol era selector (`'2025-11-25'` session init or `'2026-07-28'` per-request). */
  readonly protocolVersion?: McpProtocolVersion;
  /** Optional client capabilities advertised during connection initialization. */
  readonly clientCapabilities?: Readonly<Record<string, unknown>>;
}

/** JSON Schema object describing MCP tool arguments. */
export interface McpToolParameters {
  /** Always `object`; MCP tool arguments are keyed records. */
  readonly type: 'object';
  /** Schema for each named argument. */
  readonly properties?: Readonly<Record<string, { readonly [key: string]: unknown }>>;
  /** Names of required arguments. */
  readonly required?: readonly string[];
  /** Additional JSON Schema keywords. */
  readonly [key: string]: unknown;
}

/** A tool discovered on an MCP server, tagged with its owning server id. */
export interface McpToolDescriptor {
  /** Unique tool name exposed to the model. */
  readonly name: string;
  /** Optional human-readable tool title. */
  readonly title?: string;
  /** Human-/model-readable description of what the tool does. */
  readonly description?: string;
  /** JSON-Schema input contract for the tool arguments. */
  readonly parameters: McpToolParameters;
  /** Optional JSON-Schema output contract advertised by the MCP server. */
  readonly outputSchema?: Readonly<Record<string, unknown>>;
  /** Id of the MCP server exposing this tool. */
  readonly serverId: string;
  /** Original tool name on the MCP server before any local prefixing. */
  readonly remoteName: string;
  /** Raw MCP tool `_meta` preserved verbatim (including `_meta.ui` and legacy `'ui/resourceUri'`). */
  readonly _meta?: Readonly<Record<string, unknown>>;
}

/** The outcome of executing an MCP tool call. */
export interface McpToolResult {
  /** Id of the tool call this result answers. */
  readonly toolCallId: string;
  /** Result payload serialized for the AI tool loop. */
  readonly content: string;
  /** Raw MCP content blocks preserved alongside `content` when available. */
  readonly contentBlocks?: readonly Readonly<Record<string, unknown>>[];
  /** Typed structured content returned by the MCP server when present. */
  readonly structuredContent?: Readonly<Record<string, unknown>>;
  /** Raw result-level `_meta` preserved verbatim (including UI resource overrides). */
  readonly _meta?: Readonly<Record<string, unknown>>;
  /** Whether the MCP tool signaled `isError: true`. */
  readonly isError?: boolean;
  /** Terminal state, when tracked. */
  readonly state?: 'complete' | 'error';
  /** Error message when the tool failed. */
  readonly error?: string;
}

/** Resource entry returned by `resources/list` (fallback metadata source for `_meta.ui`). */
export interface McpResourceDescriptor {
  /** Stable resource URI (`ui://...`, `a2ui://...`, etc.). */
  readonly uri: string;
  /** Optional short resource name. */
  readonly name?: string;
  /** Optional human-readable resource title. */
  readonly title?: string;
  /** Optional description. */
  readonly description?: string;
  /** Optional advertised MIME type. */
  readonly mimeType?: string;
  /** Raw resource-level `_meta` (including `_meta.ui.{csp,permissions,prefersBorder,domain}`). */
  readonly _meta?: Readonly<Record<string, unknown>>;
}

/** One resource payload returned by an MCP server. */
export interface McpResourceContent {
  /** Stable resource URI. */
  readonly uri: string;
  /** MIME type advertised for the payload, when present. */
  readonly mimeType?: string;
  /** Inline text payload, when present. */
  readonly text?: string;
  /** Inline base64 payload, when present. */
  readonly blob?: string;
  /** Authoritative resource-level `_meta` (including `_meta.ui.{csp,permissions,prefersBorder,domain}`). */
  readonly _meta?: Readonly<Record<string, unknown>>;
  /** Additional protocol fields retained without leaking an SDK type. */
  readonly [key: string]: unknown;
}

/** Result of reading one MCP resource URI. */
export interface McpReadResourceResult {
  /** Resource payloads returned for the requested URI. */
  readonly contents: readonly McpResourceContent[];
}

/** Handler invoked whenever an MCP transport changes state. */
export type McpStateChangeHandler = (
  state: McpConnectionState,
  previous: McpConnectionState,
) => void;

/** Last observed lifecycle status for one server in an MCP transport pool. */
export interface McpServerStatus {
  /** Stable id assigned to the MCP server connection. */
  readonly serverId: string;
  /** Last synchronously observed lifecycle state. */
  readonly state: McpConnectionState;
  /** Message from the last failed pool operation, when degraded. */
  readonly lastError?: string;
}

/** Immediate, I/O-free view of pooled MCP server health and ready clients. */
export interface McpTransportPoolSnapshot {
  /** Per-server lifecycle status keyed by server id. */
  readonly statuses: Readonly<Record<string, McpServerStatus>>;
  /** Ready transport clients keyed by server id. */
  readonly readyClients: Readonly<Record<string, McpTransportPort>>;
}

/** Result of opening a low-level MCP client connection. */
export interface McpClientConnection {
  /** List tools advertised by the connected server. */
  listTools(options?: McpConnectOptions): Promise<readonly McpToolDescriptor[]>;
  /** Invoke a named remote tool with arguments. */
  callTool(
    name: string,
    args: Readonly<Record<string, unknown>>,
    options?: McpConnectOptions,
  ): Promise<McpToolResult>;
  /** Read a resource exposed by the connected server. */
  readResource(uri: string, options?: McpConnectOptions): Promise<McpReadResourceResult>;
  /** Optionally list resources exposed by the connected server (for `_meta.ui` fallback). */
  listResources?(options?: McpConnectOptions): Promise<readonly McpResourceDescriptor[]>;
  /** Close the client connection and release resources. */
  close(options?: McpConnectOptions): Promise<void>;
}

/** Serializable config handed to a low-level MCP connector. */
export interface McpConnectorConfig {
  /** Stable id assigned to the MCP server connection. */
  readonly serverId: string;
  /** Injected fetch implementation for HTTP transports. */
  readonly fetch?: typeof fetch;
  /** Additional connector-specific values. */
  readonly [key: string]: unknown;
}

/** Low-level connector used by adapters to open an MCP client. */
export type McpClientConnector = (
  config: McpConnectorConfig,
  options: { readonly signal: AbortSignal },
) => Promise<McpClientConnection>;

/** Registry shape required by {@linkcode registerMcpTools}. */
export interface McpToolRegistry {
  /** Register a tool descriptor and optional handler. */
  register(
    tool: McpToolDescriptor,
    handler?: (
      call: {
        readonly id: string;
        readonly name: string;
        readonly arguments: string;
        readonly state?: string;
      },
    ) => unknown,
  ): void;
  /** Remove a registered tool by name, if present. */
  unregister(name: string): void;
}

/**
 * The MCP transport capability seam.
 */
export interface McpTransportPort {
  /** Stable id assigned to the MCP server connection. */
  readonly serverId: string;
  /** Current lifecycle state. */
  readonly state: McpConnectionState;
  /** Open the connection and return the currently discovered tool descriptors. */
  connect(options?: McpConnectOptions): Promise<readonly McpToolDescriptor[]>;
  /** Reconnect after a transport drop, applying the transport's backoff policy. */
  reconnect(options?: McpConnectOptions): Promise<readonly McpToolDescriptor[]>;
  /** List the currently discovered tools, connecting first when needed. */
  listTools(options?: McpConnectOptions): Promise<readonly McpToolDescriptor[]>;
  /** Invoke a remote MCP tool. */
  callTool(
    name: string,
    args: Readonly<Record<string, unknown>>,
    options?: McpConnectOptions,
  ): Promise<McpToolResult>;
  /** Read a resource when the concrete transport exposes that capability. */
  readResource?(
    uri: string,
    options?: McpConnectOptions,
  ): Promise<McpReadResourceResult>;
  /** List resources when the concrete transport exposes that capability. */
  listResources?(
    options?: McpConnectOptions,
  ): Promise<readonly McpResourceDescriptor[]>;
  /** Subscribe to state changes; returns an unsubscribe function. */
  onStateChange(
    handler: (state: McpConnectionState, previous: McpConnectionState) => void,
  ): () => void;
  /** Close the transport and abort in-flight connect/reconnect work. */
  stop(options?: McpConnectOptions): Promise<void>;
}

/**
 * Create the default throwing MCP transport. Every operation rejects with
 * {@linkcode AiNotConfiguredError}.
 */
export function createUnconfiguredMcpTransport(): McpTransportPort {
  const reject = (): Promise<never> =>
    Promise.reject(
      new AiNotConfiguredError('mcp', 'Inject an McpTransportPort via createAiRuntime.'),
    );
  return {
    serverId: 'unconfigured',
    state: 'closed',
    connect: reject,
    reconnect: reject,
    listTools: reject,
    callTool: reject,
    onStateChange(): () => void {
      return () => {};
    },
    stop(): Promise<void> {
      return Promise.resolve();
    },
  };
}
