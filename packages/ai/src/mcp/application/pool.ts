import { AiError } from '../../contracts/errors.ts';
import { McpUiError } from '../../mcp-apps/domain/types.ts';
import { assertToolCallableByCaller } from '../../mcp-apps/domain/visibility.ts';
import type {
  McpConnectionState,
  McpConnectOptions,
  McpReadResourceResult,
  McpResourceDescriptor,
  McpStateChangeHandler,
  McpToolDescriptor,
  McpToolResult,
  McpTransportPoolSnapshot,
  McpTransportPort,
} from '../../ports/mcp-transport.ts';
import { createMcpTransport, type McpTransportConfig } from './factory.ts';
import {
  attachExtractedMcpResources,
  type McpPooledToolResult,
  type McpUiResource,
} from './pool-resources.ts';

export type { McpPooledToolResult, McpUiResource };

/** Options accepted by {@linkcode createMcpTransportPool}. */
export interface McpTransportPoolConfig {
  /** Stable id assigned to this pool. */
  readonly serverId?: string;
  /** MCP servers keyed by each config's `serverId`. */
  readonly servers: readonly McpTransportConfig[];
  /** Separator between server id and remote tool name. Defaults to `__`. */
  readonly toolNameSeparator?: string;
}

/** Options accepted by {@linkcode createMcpTransportPoolFromTransports}. */
export interface McpTransportPoolOptions {
  /** Stable id assigned to this pool. */
  readonly serverId?: string;
  /** Caller-owned transports keyed by `transport.serverId`. */
  readonly transports: readonly McpTransportPort[];
  /** Separator between server id and remote tool name. Defaults to `__`. */
  readonly toolNameSeparator?: string;
}

interface ToolRoute {
  readonly transport: McpTransportPort;
  readonly remoteName: string;
  readonly descriptor?: McpToolDescriptor;
}

const DEFAULT_POOL_ID = 'mcp-pool';
const DEFAULT_SEPARATOR = '__';

/** Multi-server MCP transport pool keyed by server id. */
export class McpTransportPool implements McpTransportPort {
  /** Stable id assigned to this pool. */
  readonly serverId: string;
  readonly #transports = new Map<string, McpTransportPort>();
  readonly #serverHandles = new Map<string, McpTransportPort>();
  readonly #routes = new Map<string, ToolRoute>();
  readonly #lastErrors = new Map<string, string>();
  readonly #readyServerIds = new Set<string>();
  readonly #handlers = new Set<McpStateChangeHandler>();
  readonly #toolNameSeparator: string;
  #state: McpConnectionState = 'disconnected';

  /** Construct a pool over caller-owned transports. */
  constructor(options: McpTransportPoolOptions) {
    this.serverId = options.serverId ?? DEFAULT_POOL_ID;
    this.#toolNameSeparator = options.toolNameSeparator ?? DEFAULT_SEPARATOR;
    for (const transport of options.transports) {
      if (this.#transports.has(transport.serverId)) {
        throw new AiError(`Duplicate MCP server id "${transport.serverId}" in pool.`);
      }
      this.#transports.set(transport.serverId, transport);
      transport.onStateChange(() => this.#refreshState());
    }
  }

  /** Current aggregate lifecycle state for the pool. */
  get state(): McpConnectionState {
    return this.#state;
  }

  /** Stable server ids currently owned by the pool. */
  get serverIds(): readonly string[] {
    return [...this.#transports.keys()];
  }

  /** Read a pooled transport handle by server id (keeps pool route cache synced on discovery). */
  server(serverId: string): McpTransportPort | undefined {
    const existing = this.#serverHandles.get(serverId);
    if (existing !== undefined) return existing;
    const transport = this.#transports.get(serverId);
    if (transport === undefined) return undefined;
    const handle: McpTransportPort = {
      get serverId() {
        return transport.serverId;
      },
      get state() {
        return transport.state;
      },
      connect: async (options?: McpConnectOptions) => {
        const tools = await transport.connect(options);
        this.#recordServerTools(transport, tools);
        return tools;
      },
      reconnect: async (options?: McpConnectOptions) => {
        const tools = await transport.reconnect(options);
        this.#recordServerTools(transport, tools);
        return tools;
      },
      listTools: async (options?: McpConnectOptions) => {
        const tools = await transport.listTools(options);
        this.#recordServerTools(transport, tools);
        return tools;
      },
      callTool: (name, args, options) => transport.callTool(name, args, options),
      ...(transport.readResource
        ? { readResource: (uri, options) => transport.readResource!(uri, options) }
        : {}),
      ...(transport.listResources
        ? { listResources: (options) => transport.listResources!(options) }
        : {}),
      onStateChange: (handler) => transport.onStateChange(handler),
      stop: (options) => transport.stop(options),
    };
    this.#serverHandles.set(serverId, handle);
    return handle;
  }

  /** Read current per-server status and ready clients without network I/O. */
  get snapshot(): McpTransportPoolSnapshot {
    const statuses: Record<string, McpTransportPoolSnapshot['statuses'][string]> = {};
    const readyClients: Record<string, McpTransportPort> = {};
    for (const [serverId, transport] of this.#transports) {
      const lastError = this.#lastErrors.get(serverId);
      statuses[serverId] = {
        serverId,
        state: transport.state,
        ...(lastError === undefined ? {} : { lastError }),
      };
      if (this.#readyServerIds.has(serverId)) {
        readyClients[serverId] = transport;
      }
    }
    return { statuses, readyClients };
  }

  /** Open every pooled transport and return prefixed tool descriptors. */
  async connect(options: McpConnectOptions = {}): Promise<readonly McpToolDescriptor[]> {
    this.#transition('connecting');
    const tools = await this.#collectTools((transport) => transport.connect(options), options);
    this.#transition('connected');
    return tools;
  }

  /** Reconnect every pooled transport and return prefixed tool descriptors. */
  async reconnect(options: McpConnectOptions = {}): Promise<readonly McpToolDescriptor[]> {
    this.#transition('reconnecting');
    const tools = await this.#collectTools((transport) => transport.reconnect(options), options);
    this.#transition('connected');
    return tools;
  }

  /** List tools from all pooled transports without tearing down warm connections. */
  async listTools(options: McpConnectOptions = {}): Promise<readonly McpToolDescriptor[]> {
    const tools = await this.#collectTools((transport) => transport.listTools(options), options);
    this.#refreshState();
    return tools;
  }

  /** Call a prefixed pooled tool name, enforcing caller visibility and extracting UI/A2UI resources. */
  async callTool(
    name: string,
    args: Readonly<Record<string, unknown>>,
    options: McpConnectOptions = {},
  ): Promise<McpPooledToolResult> {
    let route = this.#routes.get(name) ?? this.#routeFromName(name);
    if (route === undefined) {
      throw new AiError(`MCP tool "${name}" is not registered in pool "${this.serverId}".`);
    }
    const caller = options.context?.caller ?? 'model';
    if (route.descriptor === undefined) {
      const discovered = await route.transport.listTools(options);
      this.#recordServerTools(route.transport, discovered);
      route = this.#routes.get(name);
    }
    if (route?.descriptor === undefined) {
      throw new McpUiError(
        `MCP tool "${name}" is not discovered; refusing "${caller}" call without verified visibility.`,
        'MCP_UI_TOOL_VISIBILITY_DENIED',
      );
    }
    assertToolCallableByCaller(route.descriptor, caller);
    const result = await route.transport.callTool(route.remoteName, args, options);
    return attachExtractedMcpResources(result, {
      serverId: route.transport.serverId,
      toolName: route.remoteName,
      toolCallId: result.toolCallId,
      toolMeta: route.descriptor?._meta,
    });
  }

  /**
   * Read a resource from a specific pooled MCP server (`readResource(serverId, uri, options?)`),
   * forwarding per-call delegated `McpInvocationContext` (`auth`, `principal`, `traceparent`).
   */
  readResource(
    serverId: string,
    uri: string,
    options?: McpConnectOptions,
  ): Promise<McpReadResourceResult>;
  /** Single-transport compatibility overload (`readResource(uri, options?)` when pool has 1 server). */
  readResource(
    uri: string,
    options?: McpConnectOptions,
  ): Promise<McpReadResourceResult>;
  async readResource(
    serverIdOrUri: string,
    uriOrOptions?: string | McpConnectOptions,
    maybeOptions?: McpConnectOptions,
  ): Promise<McpReadResourceResult> {
    if (typeof uriOrOptions === 'string') {
      const transport = this.#transports.get(serverIdOrUri);
      if (transport === undefined) {
        throw new AiError(
          `MCP server "${serverIdOrUri}" is not registered in pool "${this.serverId}".`,
        );
      }
      if (!transport.readResource) {
        throw new AiError(
          `MCP server "${serverIdOrUri}" does not support readResource().`,
        );
      }
      return await transport.readResource(uriOrOptions, maybeOptions);
    }
    if (this.#transports.size !== 1) {
      throw new AiError(
        `Specify serverId when calling readResource(serverId, uri, options) on multi-server pool "${this.serverId}".`,
      );
    }
    const sole = this.#transports.values().next().value!;
    if (!sole.readResource) {
      throw new AiError(`MCP server "${sole.serverId}" does not support readResource().`);
    }
    return await sole.readResource(serverIdOrUri, uriOrOptions);
  }

  /** List resources from a specific pooled MCP server (or all servers when omitted). */
  async listResources(
    serverIdOrOptions?: string | McpConnectOptions,
    maybeOptions?: McpConnectOptions,
  ): Promise<readonly McpResourceDescriptor[]> {
    if (typeof serverIdOrOptions === 'string') {
      const transport = this.#transports.get(serverIdOrOptions);
      if (transport === undefined) {
        throw new AiError(
          `MCP server "${serverIdOrOptions}" is not registered in pool "${this.serverId}".`,
        );
      }
      return transport.listResources ? await transport.listResources(maybeOptions) : [];
    }
    const out: McpResourceDescriptor[] = [];
    for (const transport of this.#transports.values()) {
      if (transport.listResources) {
        out.push(...(await transport.listResources(serverIdOrOptions)));
      }
    }
    return out;
  }

  /** Subscribe to aggregate pool lifecycle state changes. */
  onStateChange(handler: McpStateChangeHandler): () => void {
    this.#handlers.add(handler);
    return () => this.#handlers.delete(handler);
  }

  /** Stop every pooled transport and clear discovered tool routes. */
  async stop(options: McpConnectOptions = {}): Promise<void> {
    await Promise.allSettled([...this.#transports.values()].map((transport) =>
      settleWithSignal(
        transport.stop(options),
        options.signal,
        () => Promise.resolve(),
      )
    ));
    this.#routes.clear();
    this.#transition('closed');
  }

  async #collectTools(
    list: (transport: McpTransportPort) => Promise<readonly McpToolDescriptor[]>,
    options: McpConnectOptions,
  ): Promise<readonly McpToolDescriptor[]> {
    const allTools: McpToolDescriptor[] = [];
    const transports = [...this.#transports.values()];
    const results = await Promise.allSettled(transports.map((transport) =>
      settleWithSignal(
        list(transport),
        options.signal,
        () =>
          transport.stop().catch((error: unknown) => {
            this.#lastErrors.set(transport.serverId, errorMessage(error));
          }),
      )
    ));
    this.#routes.clear();
    for (const [index, result] of results.entries()) {
      const transport = transports[index];
      if (transport === undefined) {
        continue;
      }
      if (result.status === 'rejected') {
        this.#readyServerIds.delete(transport.serverId);
        this.#lastErrors.set(transport.serverId, errorMessage(result.reason));
        continue;
      }
      this.#recordServerTools(transport, result.value, allTools);
    }
    return allTools;
  }

  #recordServerTools(
    transport: McpTransportPort,
    tools: readonly McpToolDescriptor[],
    collectInto?: McpToolDescriptor[],
  ): void {
    for (const [key, existing] of this.#routes) {
      if (existing.transport.serverId === transport.serverId) {
        this.#routes.delete(key);
      }
    }
    this.#readyServerIds.add(transport.serverId);
    this.#lastErrors.delete(transport.serverId);
    for (const tool of tools) {
      const prefixed = this.#prefixTool(transport.serverId, tool);
      if (this.#routes.has(prefixed.name)) {
        throw new AiError(`Duplicate MCP tool name "${prefixed.name}" in pool.`);
      }
      this.#routes.set(prefixed.name, {
        transport,
        remoteName: prefixed.remoteName,
        descriptor: prefixed,
      });
      collectInto?.push(prefixed);
    }
  }

  #prefixTool(serverId: string, tool: McpToolDescriptor): McpToolDescriptor {
    const remoteName = tool.remoteName || tool.name;
    return {
      ...tool,
      name: `${serverId}${this.#toolNameSeparator}${remoteName}`,
      serverId,
      remoteName,
    };
  }

  #routeFromName(name: string): ToolRoute | undefined {
    const separatorAt = name.indexOf(this.#toolNameSeparator);
    if (separatorAt <= 0) {
      return undefined;
    }
    const serverId = name.slice(0, separatorAt);
    const remoteName = name.slice(separatorAt + this.#toolNameSeparator.length);
    const transport = this.#transports.get(serverId);
    return transport === undefined ? undefined : { transport, remoteName };
  }

  #refreshState(): void {
    const states = [...this.#transports.values()].map((transport) => transport.state);
    if (states.length === 0 || states.every((state) => state === 'closed')) {
      this.#transition('closed');
      return;
    }
    if (states.some((state) => state === 'reconnecting')) {
      this.#transition('reconnecting');
      return;
    }
    if (states.some((state) => state === 'connecting')) {
      this.#transition('connecting');
      return;
    }
    if (states.every((state) => state === 'connected')) {
      this.#transition('connected');
      return;
    }
    this.#transition('disconnected');
  }

  #transition(next: McpConnectionState): void {
    const previous = this.#state;
    if (previous === next) {
      return;
    }
    this.#state = next;
    for (const handler of this.#handlers) {
      handler(next, previous);
    }
  }
}

function settleWithSignal<T>(
  operation: Promise<T>,
  signal: AbortSignal | undefined,
  onLateSuccess: () => Promise<void>,
): Promise<T> {
  if (signal === undefined) {
    return operation;
  }
  if (signal.aborted) {
    operation.then(onLateSuccess, () => {});
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = (): void => {
      settled = true;
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    operation.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        if (settled) {
          onLateSuccess();
          return;
        }
        settled = true;
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        if (!settled) {
          settled = true;
          reject(error);
        }
      },
    );
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Create a multi-server MCP pool from serializable transport configs. */
export function createMcpTransportPool(config: McpTransportPoolConfig): McpTransportPool {
  return new McpTransportPool({
    serverId: config.serverId,
    transports: config.servers.map((server) => createMcpTransport(server)),
    toolNameSeparator: config.toolNameSeparator,
  });
}

/** Create a multi-server MCP pool over caller-owned transport instances. */
export function createMcpTransportPoolFromTransports(
  options: McpTransportPoolOptions,
): McpTransportPool {
  return new McpTransportPool(options);
}

/** Extract data-only `ui://` resources from an MCP tool result. */
export function extractMcpUiResources(result: McpToolResult): readonly McpUiResource[] {
  return attachExtractedMcpResources(result, { toolCallId: result.toolCallId }).uiResources;
}
