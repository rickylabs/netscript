/**
 * Opt-in plain HTTP/1.1 `Deno.TcpConn` chunked SSE fan-out hub runtime.
 *
 * @module
 */

import {
  buildSseResponseHead,
  canUseTcpConnSseTransport,
  encodeHttp1SseChunk,
  formatSseEventFrame,
  readCookieFromHeaders,
  readHttpHead,
  sendHttpErrorToConn,
  type TcpConnSseCapabilityDecision,
  type TcpConnSseCapabilityInput,
  type TcpConnSseFallbackReason,
  type TcpSseBroadcastEvent,
  type TcpSseRequestInfo,
  writeAllToConn,
} from './tcp-sse-http1.ts';

export {
  canUseTcpConnSseTransport,
  encodeHttp1SseChunk,
  formatSseEventFrame,
  type TcpConnSseCapabilityDecision,
  type TcpConnSseCapabilityInput,
  type TcpConnSseFallbackReason,
  type TcpSseBroadcastEvent,
  type TcpSseRequestInfo,
};

const TEXT_ENCODER = new TextEncoder();
const FINAL_CHUNK_BYTES = TEXT_ENCODER.encode('0\r\n\r\n');
const KEEPALIVE_FRAME_BYTES = TEXT_ENCODER.encode(': keepalive\n\n');

/** Authorization verdict returned by `TcpSseFanoutHubOptions.authorize`. */
export type TcpSseAuthDecision =
  | boolean
  | { readonly ok: true }
  | { readonly ok: false; readonly status?: number; readonly message?: string };

/** Configuration options for {@link createTcpSseFanoutHub}. */
export interface TcpSseFanoutHubOptions {
  /** Loopback bind hostname. Defaults to `'127.0.0.1'`. */
  readonly hostname?: string;
  /** Listener port (`0` selects an ephemeral loopback port). Defaults to `0`. */
  readonly port?: number;
  /** Optional upstream HTTP base URL (`http://127.0.0.1:<port>`) for shared topic relay. */
  readonly upstreamBaseUrl?: string;
  /** Optional authorization hook evaluated before writing HTTP `200 OK`. */
  readonly authorize?: (req: TcpSseRequestInfo) => Promise<TcpSseAuthDecision> | TcpSseAuthDecision;
  /** Optional heartbeat interval in ms while subscribers exist (`0` disables timer). */
  readonly keepaliveIntervalMs?: number;
  /** Additional CORS or diagnostic headers appended to SSE HTTP responses. */
  readonly extraHeaders?: Readonly<Record<string, string>>;
  /** Optional custom `Deno.listen` function (primarily for tests). */
  readonly listen?: (options: Deno.TcpListenOptions) => Deno.Listener;
}

/** Active `Deno.TcpConn` chunked SSE fan-out hub handle. */
export interface TcpSseFanoutHub {
  /** Bound loopback host and port. */
  readonly addr: { readonly hostname: string; readonly port: number };
  /** Convenience loopback HTTP URL (`http://<hostname>:<port>`). */
  readonly url: string;
  /** Broadcast raw pre-formatted SSE frame bytes to every subscriber on `topic`. */
  publishRaw(topic: string, rawSseBytes: Uint8Array): Promise<number>;
  /** Format an SSE event once and fan out one shared HTTP/1.1 chunk to all topic subscribers. */
  broadcastEvent(topic: string, event: TcpSseBroadcastEvent): Promise<number>;
  /** Number of active open subscriber sockets (filtered by topic when provided). */
  subscriberCount(topic?: string): number;
  /** Gracefully stop accepting, close all sockets/timers/upstream pumps, and await drain. */
  close(): Promise<void>;
}

/** Extended options for {@link startTcpSseHubOrFallback}. */
export interface StartTcpSseHubOptions extends TcpSseFanoutHubOptions, TcpConnSseCapabilityInput {
  /** Optional hook invoked when fallback to `ReadableStream` triggers. */
  readonly onFallbackWarning?: (warning: string, reason: TcpConnSseFallbackReason) => void;
}

/** Outcome returned by {@link startTcpSseHubOrFallback}. */
export type TcpSseHubStartResult =
  | {
    readonly active: true;
    readonly transport: 'tcpconn-http1';
    readonly hub: TcpSseFanoutHub;
  }
  | {
    readonly active: false;
    readonly transport: 'readable-stream';
    readonly reason: TcpConnSseFallbackReason;
    readonly warning?: string;
  };

interface InternalSubscriber {
  readonly topic: string;
  readonly conn: Deno.Conn;
  closed: boolean;
  writeChain: Promise<void>;
  enqueue(chunk: Uint8Array): Promise<boolean>;
  closeConn(): void;
}

/**
 * Create and start a plain HTTP/1.1 `Deno.TcpConn` chunked SSE fan-out hub on loopback.
 */
export function createTcpSseFanoutHub(options: TcpSseFanoutHubOptions = {}): TcpSseFanoutHub {
  const hostname = options.hostname ?? '127.0.0.1';
  const listen = options.listen ?? ((opts: Deno.TcpListenOptions) => Deno.listen(opts));
  const listener = listen({ hostname, port: options.port ?? 0 });
  const netAddr = listener.addr as Deno.NetAddr;
  const responseHeadBytes = buildSseResponseHead(options.extraHeaders);

  const subscribersByTopic = new Map<string, Set<InternalSubscriber>>();
  const upstreamControllers = new Map<string, AbortController>();
  const upstreamTasks = new Map<string, Promise<void>>();
  const activeConns = new Set<Deno.Conn>();
  const activeSocketTasks = new Set<Promise<void>>();
  let closing = false;
  let keepaliveTimer: ReturnType<typeof setInterval> | undefined;

  const maybeClearKeepaliveTimer = (): void => {
    if (keepaliveTimer !== undefined && subscribersByTopic.size === 0) {
      clearInterval(keepaliveTimer);
      keepaliveTimer = undefined;
    }
  };

  const cleanupSubscriber = (sub: InternalSubscriber): void => {
    sub.closeConn();
    const set = subscribersByTopic.get(sub.topic);
    if (!set) return;
    set.delete(sub);
    if (set.size === 0) {
      subscribersByTopic.delete(sub.topic);
      upstreamControllers.get(sub.topic)?.abort();
      upstreamControllers.delete(sub.topic);
    }
    maybeClearKeepaliveTimer();
  };

  const publishChunkToTopic = async (topic: string, chunk: Uint8Array): Promise<number> => {
    if (chunk.byteLength === 0) return 0;
    const set = subscribersByTopic.get(topic);
    if (!set || set.size === 0) return 0;
    const snapshot = [...set];
    const results = await Promise.all(snapshot.map((sub) => sub.enqueue(chunk)));
    let delivered = 0;
    for (let i = 0; i < snapshot.length; i++) {
      if (results[i]) delivered++;
      else cleanupSubscriber(snapshot[i]);
    }
    return delivered;
  };

  const ensureKeepaliveTimer = (): void => {
    const intervalMs = options.keepaliveIntervalMs ?? 0;
    if (intervalMs <= 0 || keepaliveTimer !== undefined || closing) return;
    keepaliveTimer = setInterval(() => {
      const chunk = encodeHttp1SseChunk(KEEPALIVE_FRAME_BYTES);
      for (const subs of subscribersByTopic.values()) {
        for (const sub of subs) void sub.enqueue(chunk);
      }
    }, intervalMs);
  };

  const ensureUpstreamPump = (topic: string, target: string): void => {
    if (!options.upstreamBaseUrl || upstreamTasks.has(topic) || closing) return;
    const controller = new AbortController();
    upstreamControllers.set(topic, controller);
    const base = options.upstreamBaseUrl.replace(/\/$/, '');
    const task = (async () => {
      try {
        const res = await fetch(`${base}${target}`, { signal: controller.signal });
        if (!res.ok || !res.body) {
          await res.body?.cancel().catch(() => {});
          return;
        }
        const reader = res.body.getReader();
        try {
          while (!controller.signal.aborted && !closing) {
            const { done, value } = await reader.read();
            if (done || !value) break;
            if (value.byteLength > 0) {
              await publishChunkToTopic(topic, encodeHttp1SseChunk(value));
            }
          }
        } finally {
          await reader.cancel().catch(() => {});
          try {
            reader.releaseLock();
          } catch { /* already released */ }
        }
      } catch {
        // Expected on abort or upstream disconnect.
      } finally {
        upstreamControllers.delete(topic);
        upstreamTasks.delete(topic);
      }
    })();
    upstreamTasks.set(topic, task);
  };

  const handleConnection = async (conn: Deno.Conn): Promise<void> => {
    activeConns.add(conn);
    let sub: InternalSubscriber | undefined;
    try {
      const head = await readHttpHead(conn);
      if (head.status === 'too_large') {
        await sendHttpErrorToConn(conn, 431, 'Request Header Fields Too Large');
        return;
      }
      if (head.status !== 'ok') {
        if (head.status === 'bad_request') await sendHttpErrorToConn(conn, 400, 'Bad Request');
        return;
      }
      const { method, path, target, headers } = head.parsed;
      if (method !== 'GET') {
        await sendHttpErrorToConn(conn, 405, 'Method Not Allowed');
        return;
      }
      if (options.authorize) {
        const decision = await options.authorize({
          method,
          path,
          target,
          header: (name: string) => headers.get(name) ?? undefined,
          headers: () => new Headers(headers),
          cookie: (name: string) => readCookieFromHeaders(headers, name),
        });
        const allowed = typeof decision === 'boolean' ? decision : decision.ok;
        if (!allowed) {
          const status = typeof decision === 'object' && !decision.ok
            ? (decision.status ?? 401)
            : 401;
          const msg = typeof decision === 'object' && !decision.ok
            ? (decision.message ?? 'Unauthorized')
            : 'Unauthorized';
          await sendHttpErrorToConn(conn, status, msg);
          return;
        }
      }
      if (closing) return;
      await writeAllToConn(conn, responseHeadBytes);

      const subscriber: InternalSubscriber = {
        topic: path,
        conn,
        closed: false,
        writeChain: Promise.resolve(),
        enqueue(chunk: Uint8Array): Promise<boolean> {
          if (this.closed) return Promise.resolve(false);
          const nextWrite = this.writeChain.then(async () => {
            if (this.closed) return false;
            try {
              await writeAllToConn(conn, chunk);
              return true;
            } catch {
              this.closeConn();
              return false;
            }
          });
          this.writeChain = nextWrite.then(() => undefined, () => undefined);
          return nextWrite;
        },
        closeConn(): void {
          if (this.closed) return;
          this.closed = true;
          try {
            conn.close();
          } catch { /* already closed */ }
        },
      };
      sub = subscriber;

      let topicSet = subscribersByTopic.get(path);
      if (!topicSet) {
        topicSet = new Set();
        subscribersByTopic.set(path, topicSet);
      }
      topicSet.add(subscriber);
      ensureKeepaliveTimer();
      ensureUpstreamPump(path, target);

      const eofProbe = new Uint8Array(64);
      while (!subscriber.closed && !closing) {
        let n: number | null;
        try {
          n = await conn.read(eofProbe);
        } catch {
          break;
        }
        if (n === null) break;
      }
    } catch {
      // Dropped or reset client socket.
    } finally {
      activeConns.delete(conn);
      if (sub) cleanupSubscriber(sub);
      else {
        try {
          conn.close();
        } catch { /* already closed */ }
      }
    }
  };

  const acceptLoop = (async () => {
    while (!closing) {
      let conn: Deno.Conn;
      try {
        conn = await listener.accept();
      } catch {
        break;
      }
      const task = handleConnection(conn);
      activeSocketTasks.add(task);
      void task.finally(() => activeSocketTasks.delete(task));
    }
  })();

  return {
    addr: { hostname: netAddr.hostname, port: netAddr.port },
    url: `http://${netAddr.hostname}:${netAddr.port}`,
    publishRaw: (topic: string, rawSseBytes: Uint8Array) =>
      publishChunkToTopic(topic, encodeHttp1SseChunk(rawSseBytes)),
    broadcastEvent: (topic: string, event: TcpSseBroadcastEvent) =>
      publishChunkToTopic(topic, encodeHttp1SseChunk(formatSseEventFrame(event))),
    subscriberCount(topic?: string): number {
      if (topic !== undefined) return subscribersByTopic.get(topic)?.size ?? 0;
      let total = 0;
      for (const set of subscribersByTopic.values()) total += set.size;
      return total;
    },
    async close(): Promise<void> {
      if (closing) return;
      closing = true;
      if (keepaliveTimer !== undefined) {
        clearInterval(keepaliveTimer);
        keepaliveTimer = undefined;
      }
      for (const controller of upstreamControllers.values()) controller.abort();
      upstreamControllers.clear();

      for (const set of subscribersByTopic.values()) {
        for (const sub of set) {
          await sub.enqueue(FINAL_CHUNK_BYTES).catch(() => false);
          sub.closeConn();
        }
      }
      subscribersByTopic.clear();

      for (const conn of activeConns) {
        try {
          conn.close();
        } catch { /* already closed */ }
      }
      activeConns.clear();
      try {
        listener.close();
      } catch { /* already closed */ }

      await Promise.allSettled([acceptLoop, ...activeSocketTasks, ...upstreamTasks.values()]);
    },
  };
}

function emitStructuredFallbackWarning(
  warning: string,
  reason: TcpConnSseFallbackReason,
  onFallbackWarning?: (warning: string, reason: TcpConnSseFallbackReason) => void,
): void {
  console.warn(
    JSON.stringify({
      level: 'warn',
      scope: '@netscript/plugin-streams-core/sse',
      reason,
      transport: 'readable-stream',
      message: warning,
    }),
  );
  onFallbackWarning?.(warning, reason);
}

/**
 * Start the plain HTTP/1.1 `Deno.TcpConn` SSE fan-out hub only when explicitly opted in and
 * runtime protocol/TLS guards succeed; otherwise fails closed back to `'readable-stream'`
 * with a structured diagnostic warning.
 */
export function startTcpSseHubOrFallback(
  options: StartTcpSseHubOptions,
): TcpSseHubStartResult {
  const capability = canUseTcpConnSseTransport(options);
  if (!capability.allowed) {
    if (capability.warning) {
      emitStructuredFallbackWarning(
        capability.warning,
        capability.reason,
        options.onFallbackWarning,
      );
    }
    return {
      active: false,
      transport: 'readable-stream',
      reason: capability.reason,
      warning: capability.warning,
    };
  }

  try {
    const hub = createTcpSseFanoutHub(options);
    return { active: true, transport: 'tcpconn-http1', hub };
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    const warning =
      `Failed to bind plain HTTP/1.1 Deno.TcpConn SSE loopback listener (${detail}); falling back to ReadableStream SSE.`;
    emitStructuredFallbackWarning(warning, 'bind_failed', options.onFallbackWarning);
    return { active: false, transport: 'readable-stream', reason: 'bind_failed', warning };
  }
}
