/**
 * Hardened two-origin `postMessage` transport for `@modelcontextprotocol/ext-apps` `AppBridge`.
 *
 * Unlike the upstream SDK's default `PostMessageTransport` (which posts with `"*"` target origin
 * and does not check `event.origin`), this transport enforces:
 * - Strict `event.origin === sandboxOrigin && event.source === outerIframeWindow` on EVERY inbound frame.
 * - Explicit `targetOrigin = sandboxOrigin` on EVERY outbound `postMessage` (never `"*"`).
 * - Pre-serialization {@link validateBridgePayload} + {@link validateMcpUiBridgeMessage}.
 * - Reserved `ui/notifications/sandbox-*` boundary (only `sandbox-proxy-ready` allowed inbound;
 *   guest-forged `sandbox-resource-ready` is dropped and reported).
 * - Bounded concurrent outstanding guest JSON-RPC requests (`maxOutstandingRequests`, default `32`).
 *
 * @module
 */

import {
  isSandboxControlMethod,
  MCP_UI_SANDBOX_PROXY_READY_METHOD,
  MCP_UI_SANDBOX_RESOURCE_READY_METHOD,
  validateBridgePayload,
  validateMcpUiBridgeMessage,
} from '@netscript/ai/mcp-apps';
import { MCP_APP_DEFAULT_MAX_OUTSTANDING_REQUESTS } from '../domain/types.ts';

/** JSON-RPC 2.0 request frame transmitted across the MCP Apps bridge. */
export interface McpAppBridgeJsonRpcRequest {
  /** JSON-RPC protocol literal. */
  readonly jsonrpc: '2.0';
  /** Correlation identifier. */
  readonly id: string | number;
  /** RPC method name. */
  readonly method: string;
  /** Optional parameter map. */
  readonly params?: Record<string, unknown>;
}

/** JSON-RPC 2.0 notification frame transmitted across the MCP Apps bridge. */
export interface McpAppBridgeJsonRpcNotification {
  /** JSON-RPC protocol literal. */
  readonly jsonrpc: '2.0';
  /** RPC method name. */
  readonly method: string;
  /** Optional parameter map. */
  readonly params?: Record<string, unknown>;
}

/** JSON-RPC 2.0 success response frame transmitted across the MCP Apps bridge. */
export interface McpAppBridgeJsonRpcResultResponse {
  /** JSON-RPC protocol literal. */
  readonly jsonrpc: '2.0';
  /** Correlation identifier matching the originating request. */
  readonly id: string | number;
  /** Result payload object. */
  readonly result: Record<string, unknown>;
}

/** JSON-RPC 2.0 error response frame transmitted across the MCP Apps bridge. */
export interface McpAppBridgeJsonRpcErrorResponse {
  /** JSON-RPC protocol literal. */
  readonly jsonrpc: '2.0';
  /** Optional correlation identifier matching the originating request. */
  readonly id?: string | number;
  /** Structured JSON-RPC error object. */
  readonly error: {
    /** Numeric JSON-RPC error code. */
    readonly code: number;
    /** Human-readable error message. */
    readonly message: string;
    /** Optional structured error data. */
    readonly data?: unknown;
  };
}

/** Union of all JSON-RPC 2.0 frames accepted by {@link OriginCheckedPostMessageTransport}. */
export type McpAppBridgeJsonRpcMessage =
  | McpAppBridgeJsonRpcRequest
  | McpAppBridgeJsonRpcNotification
  | McpAppBridgeJsonRpcResultResponse
  | McpAppBridgeJsonRpcErrorResponse;

/** Structural `Window`-like message target used for browser iframes and deterministic tests. */
export interface PostMessageWindowTarget {
  /** Post a structured-clone payload to an explicit target origin. */
  postMessage(message: unknown, targetOrigin: string): void;
}

/** Structural host `Window`-like event source used to attach/remove `message` listeners. */
export interface HostMessageEventTarget {
  /** Register a `message` listener. */
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  /** Unregister a `message` listener. */
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

/** Diagnostic emitted whenever the transport drops or rejects an invalid/hostile frame. */
export interface TransportRejectionEvent {
  /** Machine-readable rejection code. */
  readonly code:
    | 'ORIGIN_MISMATCH'
    | 'SOURCE_MISMATCH'
    | 'INVALID_PAYLOAD'
    | 'INVALID_BRIDGE_MESSAGE'
    | 'RESERVED_SANDBOX_METHOD'
    | 'DUPLICATE_REQUEST_ID'
    | 'MAX_OUTSTANDING_REQUESTS';
  /** Human-readable explanation. */
  readonly message: string;
}

/** Options configuring {@link OriginCheckedPostMessageTransport}. */
export interface OriginCheckedTransportOptions {
  /** Exact expected origin of the outer sandbox proxy iframe (never `"*"`). */
  readonly sandboxOrigin: string;
  /** `contentWindow` of the outer sandbox proxy iframe. */
  readonly targetWindow: PostMessageWindowTarget;
  /** Host window receiving `message` events (defaults to `globalThis.window` when available). */
  readonly hostWindow?: HostMessageEventTarget;
  /** Maximum concurrent in-flight inbound JSON-RPC requests (default `32`). */
  readonly maxOutstandingRequests?: number;
  /** Optional observer notified whenever a frame is rejected before reaching `AppBridge`. */
  readonly onRejectedMessage?: (rejection: TransportRejectionEvent) => void;
}

function isJsonRpcRequestRecord(
  value: Readonly<Record<string, unknown>>,
): value is Readonly<Record<string, unknown>> & {
  readonly id: string | number;
  readonly method: string;
} {
  return (
    (typeof value.id === 'string' || typeof value.id === 'number') &&
    typeof value.method === 'string'
  );
}

function formatRequestIdKey(id: string | number): string {
  return `${typeof id}:${String(id)}`;
}

function isJsonRpcResponseMessage(
  message: McpAppBridgeJsonRpcMessage,
): message is McpAppBridgeJsonRpcResultResponse | McpAppBridgeJsonRpcErrorResponse {
  return !('method' in message) && ('result' in message || 'error' in message);
}

function toBridgeJsonRpcMessage(
  record: Readonly<Record<string, unknown>>,
): McpAppBridgeJsonRpcMessage | undefined {
  if (record.jsonrpc !== '2.0') return undefined;
  if (typeof record.method === 'string') {
    if (typeof record.id === 'string' || typeof record.id === 'number') {
      const req: McpAppBridgeJsonRpcMessage = {
        jsonrpc: '2.0',
        id: record.id,
        method: record.method,
        ...(typeof record.params === 'object' && record.params !== null &&
            !Array.isArray(record.params)
          ? { params: record.params as Record<string, unknown> }
          : {}),
      };
      return req;
    }
    const notif: McpAppBridgeJsonRpcMessage = {
      jsonrpc: '2.0',
      method: record.method,
      ...(typeof record.params === 'object' && record.params !== null &&
          !Array.isArray(record.params)
        ? { params: record.params as Record<string, unknown> }
        : {}),
    };
    return notif;
  }
  if (typeof record.id === 'string' || typeof record.id === 'number') {
    if (
      typeof record.error === 'object' &&
      record.error !== null &&
      !Array.isArray(record.error)
    ) {
      const errObj = record.error as Record<string, unknown>;
      if (typeof errObj.code === 'number' && typeof errObj.message === 'string') {
        return {
          jsonrpc: '2.0',
          id: record.id,
          error: {
            code: errObj.code,
            message: errObj.message,
            ...(errObj.data !== undefined ? { data: errObj.data } : {}),
          },
        };
      }
      return undefined;
    }
    if (
      typeof record.result === 'object' &&
      record.result !== null &&
      !Array.isArray(record.result)
    ) {
      return {
        jsonrpc: '2.0',
        id: record.id,
        result: record.result as Record<string, unknown>,
      };
    }
  }
  return undefined;
}

/**
 * Hardened `Transport` compatible with `@modelcontextprotocol/ext-apps/app-bridge` `AppBridge`.
 */
export class OriginCheckedPostMessageTransport {
  readonly #sandboxOrigin: string;
  readonly #targetWindow: PostMessageWindowTarget;
  readonly #hostWindow: HostMessageEventTarget | undefined;
  readonly #maxOutstandingRequests: number;
  readonly #onRejectedMessage?: (rejection: TransportRejectionEvent) => void;
  readonly #inFlightRequestIds = new Set<string>();
  #listener: ((event: MessageEvent) => void) | undefined;
  #started = false;
  #closed = false;

  /** Callback set by `AppBridge` to receive validated inbound JSON-RPC messages. */
  onmessage?: <T extends McpAppBridgeJsonRpcMessage>(message: T) => void;
  /** Callback set by `AppBridge` to receive transport errors. */
  onerror?: (error: Error) => void;
  /** Callback set by `AppBridge` when the transport closes. */
  onclose?: () => void;
  /** Optional MCP session identifier property expected by MCP SDK `Transport`. */
  sessionId?: string;
  /** Optional protocol version callback expected by MCP SDK `Transport`. */
  setProtocolVersion?: (version: string) => void;

  /**
   * Create a new {@link OriginCheckedPostMessageTransport}.
   *
   * @param options Strict `sandboxOrigin`, iframe `targetWindow`, and request budget.
   */
  constructor(options: OriginCheckedTransportOptions) {
    if (
      typeof options.sandboxOrigin !== 'string' ||
      options.sandboxOrigin.trim().length === 0 ||
      options.sandboxOrigin === '*' ||
      options.sandboxOrigin === 'null'
    ) {
      throw new RangeError(
        `OriginCheckedPostMessageTransport requires a concrete sandboxOrigin; got "${
          String(options.sandboxOrigin)
        }".`,
      );
    }
    this.#sandboxOrigin = options.sandboxOrigin;
    this.#targetWindow = options.targetWindow;
    this.#hostWindow = options.hostWindow ??
      (typeof globalThis.addEventListener === 'function' ? globalThis : undefined);
    this.#maxOutstandingRequests = options.maxOutstandingRequests !== undefined &&
        Number.isFinite(options.maxOutstandingRequests) &&
        options.maxOutstandingRequests >= 1
      ? Math.floor(options.maxOutstandingRequests)
      : MCP_APP_DEFAULT_MAX_OUTSTANDING_REQUESTS;
    this.#onRejectedMessage = options.onRejectedMessage;
  }

  /** Number of currently tracked in-flight inbound guest requests. */
  get outstandingRequestCount(): number {
    return this.#inFlightRequestIds.size;
  }

  /** Begin listening for origin- and source-verified `message` events from the outer proxy iframe. */
  start(): Promise<void> {
    if (this.#started || this.#closed) return Promise.resolve();
    this.#started = true;
    if (!this.#hostWindow) return Promise.resolve();

    this.#listener = (event: MessageEvent): void => {
      this.#handleMessageEvent(event);
    };
    this.#hostWindow.addEventListener('message', this.#listener);
    return Promise.resolve();
  }

  /**
   * Validate and send a JSON-RPC message strictly to `this.#sandboxOrigin` (never `"*"`).
   */
  send(message: McpAppBridgeJsonRpcMessage): Promise<void> {
    if (this.#closed) return Promise.resolve();

    // Enforce outbound sandbox boundary: host never sends sandbox-proxy-ready downward.
    if ('method' in message && message.method === MCP_UI_SANDBOX_PROXY_READY_METHOD) {
      this.#reject(
        'RESERVED_SANDBOX_METHOD',
        `Host may not send reserved method "${MCP_UI_SANDBOX_PROXY_READY_METHOD}".`,
      );
      return Promise.resolve();
    }

    // Release tracked inbound request budget when the host sends its JSON-RPC response.
    if (isJsonRpcResponseMessage(message) && message.id !== undefined) {
      this.#inFlightRequestIds.delete(formatRequestIdKey(message.id));
    }

    this.#targetWindow.postMessage(message, this.#sandboxOrigin);
    return Promise.resolve();
  }

  /** Remove the host `message` listener, clear in-flight tracking, and notify `onclose`. */
  close(): Promise<void> {
    if (this.#closed) return Promise.resolve();
    this.#closed = true;
    if (this.#hostWindow && this.#listener) {
      this.#hostWindow.removeEventListener('message', this.#listener);
      this.#listener = undefined;
    }
    this.#inFlightRequestIds.clear();
    this.onclose?.();
    return Promise.resolve();
  }

  #reject(code: TransportRejectionEvent['code'], message: string): void {
    this.#onRejectedMessage?.({ code, message });
    this.onerror?.(new Error(`[${code}] ${message}`));
  }

  #handleMessageEvent(event: MessageEvent): void {
    if (this.#closed) return;

    // 1. Strict hop-by-hop source & origin verification BEFORE reading event.data.
    if (event.source !== this.#targetWindow) {
      this.#reject('SOURCE_MISMATCH', 'Dropped postMessage from unexpected event.source.');
      return;
    }
    if (event.origin !== this.#sandboxOrigin) {
      this.#reject(
        'ORIGIN_MISMATCH',
        `Dropped postMessage from origin "${event.origin}"; expected "${this.#sandboxOrigin}".`,
      );
      return;
    }

    // 2. Pre-serialization structural payload validation (cycle, depth, node, UTF-8 byte, proto guards).
    let validatedRaw: unknown;
    try {
      validatedRaw = validateBridgePayload(event.data);
    } catch (error) {
      this.#reject(
        'INVALID_PAYLOAD',
        error instanceof Error ? error.message : 'Bridge payload failed structural validation.',
      );
      return;
    }

    if (typeof validatedRaw !== 'object' || validatedRaw === null || Array.isArray(validatedRaw)) {
      this.#reject('INVALID_BRIDGE_MESSAGE', 'Bridge message must be a JSON-RPC 2.0 object.');
      return;
    }

    const record = validatedRaw as Readonly<Record<string, unknown>>;

    // 3. Enforce reserved `ui/notifications/sandbox-*` boundary inbound.
    if (typeof record.method === 'string' && isSandboxControlMethod(record.method)) {
      if (record.method !== MCP_UI_SANDBOX_PROXY_READY_METHOD) {
        this.#reject(
          'RESERVED_SANDBOX_METHOD',
          `Rejected inbound reserved sandbox method "${record.method}" (expected only "${MCP_UI_SANDBOX_PROXY_READY_METHOD}" inbound, never "${MCP_UI_SANDBOX_RESOURCE_READY_METHOD}").`,
        );
        return;
      }
    }

    // 4. Per-method JSON-RPC schema validation via @netscript/ai/mcp-apps.
    try {
      validateMcpUiBridgeMessage(record);
    } catch (error) {
      this.#reject(
        'INVALID_BRIDGE_MESSAGE',
        error instanceof Error ? error.message : 'Bridge message failed schema validation.',
      );
      return;
    }

    const rpcMessage = toBridgeJsonRpcMessage(record);
    if (!rpcMessage) {
      this.#reject('INVALID_BRIDGE_MESSAGE', 'Unable to normalize validated JSON-RPC 2.0 frame.');
      return;
    }

    // 5. Enforce unique in-flight request IDs (keyed by type + value) and bounded concurrency.
    if (isJsonRpcRequestRecord(record)) {
      const requestKey = formatRequestIdKey(record.id);
      if (this.#inFlightRequestIds.has(requestKey)) {
        this.#reject(
          'DUPLICATE_REQUEST_ID',
          `Rejected duplicate in-flight JSON-RPC request id (${requestKey}).`,
        );
        this.#targetWindow.postMessage(
          {
            jsonrpc: '2.0',
            id: record.id,
            error: {
              code: -32600,
              message: 'Duplicate in-flight JSON-RPC request id.',
            },
          },
          this.#sandboxOrigin,
        );
        return;
      }
      if (this.#inFlightRequestIds.size >= this.#maxOutstandingRequests) {
        this.#reject(
          'MAX_OUTSTANDING_REQUESTS',
          `Guest exceeded maximum concurrent outstanding requests (${this.#maxOutstandingRequests}).`,
        );
        this.#targetWindow.postMessage(
          {
            jsonrpc: '2.0',
            id: record.id,
            error: {
              code: -32000,
              message: `Too many outstanding requests (limit: ${this.#maxOutstandingRequests}).`,
            },
          },
          this.#sandboxOrigin,
        );
        return;
      }
      this.#inFlightRequestIds.add(requestKey);
    }

    this.onmessage?.(rpcMessage);
  }
}
