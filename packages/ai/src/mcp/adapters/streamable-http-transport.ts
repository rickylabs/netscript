import type {
  McpAuthConfig,
  McpBackoffConfig,
  McpClientConnection,
  McpConnectionState,
  McpConnectOptions,
  McpConnectorConfig,
  McpProtocolVersion,
  McpReadResourceResult,
  McpResourceDescriptor,
  McpToolDescriptor,
  McpToolResult,
  McpTransportPort,
} from '../../ports/mcp-transport.ts';
import { headersForAuth } from '../application/auth.ts';
import { BaseMcpTransport } from './base-transport.ts';
import { createRawHttpMcpConnector } from './raw-http-connector.ts';
import { createTanstackHttpConnector } from './tanstack-connector.ts';

interface StreamableHttpConnectorConfig extends McpConnectorConfig {
  readonly serverId: string;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly fetch?: typeof fetch;
}

/** Configuration for {@linkcode StreamableHttpMcpTransport}. */
export interface StreamableHttpMcpTransportConfig {
  /** Stable id assigned to this MCP server connection. */
  readonly serverId: string;
  /** Streamable-HTTP endpoint URL. */
  readonly url: string;
  /** Injected auth config; defaults to `{ mode: "none" }`. */
  readonly auth?: McpAuthConfig;
  /** Additional static headers merged after auth headers. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Fetch implementation for tests or custom runtimes. */
  readonly fetch?: typeof fetch;
  /** Reconnect backoff policy. */
  readonly backoff?: McpBackoffConfig;
  /** Connector mode (`'raw'` preserves `_meta`, `structuredContent`, and per-call auth; `'tanstack'` default). */
  readonly mode?: 'tanstack' | 'raw';
  /** MCP protocol negotiation era for raw HTTP mode (`'2025-11-25'` or `'2026-07-28'`). */
  readonly protocolVersion?: McpProtocolVersion;
  /** Client capabilities advertised during init / per request in raw HTTP mode. */
  readonly clientCapabilities?: Readonly<Record<string, unknown>>;
  /** Optional low-level connector for tests. */
  readonly connector?: (
    config: McpConnectorConfig,
    options: { readonly signal: AbortSignal },
  ) => Promise<McpClientConnection>;
}

/**
 * Reconnectable Streamable-HTTP MCP transport.
 */
export class StreamableHttpMcpTransport implements McpTransportPort {
  readonly #delegate: BaseMcpTransport;

  /** Construct a Streamable-HTTP MCP transport from injected config. */
  constructor(config: StreamableHttpMcpTransportConfig) {
    const authHeaders = headersForAuth(config.auth);
    const connectorConfig = {
      serverId: config.serverId,
      url: config.url,
      headers: {
        ...authHeaders,
        ...(config.headers ?? {}),
      },
      authHeaderNames: Object.keys(authHeaders),
      fetch: config.fetch,
      ...(config.protocolVersion !== undefined ? { protocolVersion: config.protocolVersion } : {}),
      ...(config.clientCapabilities !== undefined
        ? { clientCapabilities: config.clientCapabilities }
        : {}),
    };
    const defaultConnector = config.mode === 'raw'
      ? createRawHttpMcpConnector({
        protocolVersion: config.protocolVersion,
        clientCapabilities: config.clientCapabilities,
      })
      : createTanstackHttpConnector();
    this.#delegate = new class extends BaseMcpTransport {}(
      config.serverId,
      connectorConfig,
      config.connector ?? defaultConnector,
      config.backoff,
    );
  }

  /** Stable id assigned to this MCP server connection. */
  get serverId(): string {
    return this.#delegate.serverId;
  }

  /** Current lifecycle state. */
  get state(): McpConnectionState {
    return this.#delegate.state;
  }

  /** Open the HTTP connection and return discovered tools. */
  connect(options?: McpConnectOptions): Promise<readonly McpToolDescriptor[]> {
    return this.#delegate.connect(options);
  }

  /** Reconnect the HTTP transport using the configured backoff policy. */
  reconnect(options?: McpConnectOptions): Promise<readonly McpToolDescriptor[]> {
    return this.#delegate.reconnect(options);
  }

  /** List currently discovered tools, connecting first when needed. */
  listTools(options?: McpConnectOptions): Promise<readonly McpToolDescriptor[]> {
    return this.#delegate.listTools(options);
  }

  /** Invoke a remote MCP tool through the HTTP connection. */
  callTool(
    name: string,
    args: Readonly<Record<string, unknown>>,
    options?: McpConnectOptions,
  ): Promise<McpToolResult> {
    return this.#delegate.callTool(name, args, options);
  }

  /** Read a resource through the Streamable-HTTP connection. */
  readResource(
    uri: string,
    options?: McpConnectOptions,
  ): Promise<McpReadResourceResult> {
    return this.#delegate.readResource(uri, options);
  }

  /** List resources advertised by the Streamable-HTTP MCP server. */
  listResources(options?: McpConnectOptions): Promise<readonly McpResourceDescriptor[]> {
    return this.#delegate.listResources(options);
  }

  /** Subscribe to lifecycle state changes. */
  onStateChange(
    handler: (state: McpConnectionState, previous: McpConnectionState) => void,
  ): () => void {
    return this.#delegate.onStateChange(handler);
  }

  /** Close the transport and abort in-flight work. */
  stop(options?: McpConnectOptions): Promise<void> {
    return this.#delegate.stop(options);
  }
}

export type { McpClientConnection, StreamableHttpConnectorConfig };
