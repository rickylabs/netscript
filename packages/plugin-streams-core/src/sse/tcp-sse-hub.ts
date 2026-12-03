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
  sendHttpEmptyResponse,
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
const CLOSE_FLUSH_TIMEOUT_MS = 250;
const DEFAULT_MAX_REPLAY_BYTES = 256 * 1024;

/** Structured fallback diagnostic payload emitted when `TcpConn` SSE falls back to `ReadableStream`. */
export interface TcpConnSseFallbackWarning {
  /** Severity level of the diagnostic notice. */
  readonly level: 'warn';
  /** Package/module scope that produced the fallback warning. */
  readonly scope: '@netscript/plugin-streams-core/tcp-sse';
  /** Machine-readable fallback reason code. */
  readonly reason: TcpConnSseFallbackReason;
  /** Safe active transport retained after fallback. */
  readonly transport: 'readable-stream';
  /** Human-readable diagnostic summary. */
  readonly message: string;
}

/** Authorization verdict returned by `TcpSseFanoutHubOptions.authorize`. */
export type TcpSseAuthDecision =
  | boolean
  | {
    readonly ok: true;
    /** Optional response headers produced during authentication (e.g. rotated tokens). */
    readonly responseHeaders?: HeadersInit;
    /** Optional Set-Cookie header values appended onto the HTTP/1.1 `200 OK` response head. */
    readonly setCookies?: readonly string[];
  }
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
  /** Optional barrier awaited before delivering SSE frames to subscribers (e.g. file-backed sliding TTL commits). */
  readonly onBeforeDeliver?: (req: TcpSseRequestInfo) => Promise<void> | void;
  /** Optional heartbeat interval in ms while subscribers exist (`0` disables timer). */
  readonly keepaliveIntervalMs?: number;
  /** Bounded replay byte budget per shared upstream pump before falling back to a dedicated pump (default `262144`). */
  readonly maxReplayBytes?: number;
  /** Additional static headers appended to SSE HTTP responses. */
  readonly extraHeaders?: Readonly<Record<string, string>>;
  /** Optional per-request response header resolver (e.g., origin-aware CORS headers). */
  readonly resolveHeaders?: (
    req: TcpSseRequestInfo,
  ) =>
    | Promise<Readonly<Record<string, string>> | undefined>
    | Readonly<Record<string, string>>
    | undefined;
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
  /** Optional structured warning sink invoked when fallback to `ReadableStream` triggers. */
  readonly onWarning?: (warning: TcpConnSseFallbackWarning) => void;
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
  readonly target: string;
  readonly conn: Deno.Conn;
  pump?: UpstreamPumpEntry;
  closed: boolean;
  writeChain: Promise<void>;
  enqueue(chunk: Uint8Array): Promise<boolean>;
  closeConn(): void;
}

interface UpstreamPumpEntry {
  readonly target: string;
  readonly reqInfo: TcpSseRequestInfo;
  readonly shared: boolean;
  readonly controller: AbortController;
  readonly subscribers: Set<InternalSubscriber>;
  readonly replayFrames: Uint8Array[];
  replayBytes: number;
  replayOverflow: boolean;
  task: Promise<void>;
}

function concatUint8(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.byteLength === 0) return b;
  if (b.byteLength === 0) return a;
  const out = new Uint8Array(a.byteLength + b.byteLength);
  out.set(a, 0);
  out.set(b, a.byteLength);
  return out;
}

interface SseFrameParserState {
  pendingLfAfterCr: boolean;
}

function extractCompleteSseFrames(
  buffer: Uint8Array,
  state: SseFrameParserState,
): { readonly frames: Uint8Array[]; readonly rest: Uint8Array } {
  if (buffer.byteLength === 0) {
    return { frames: [], rest: buffer };
  }

  const frames: Uint8Array[] = [];
  let start = 0;
  let i = 0;

  if (state.pendingLfAfterCr) {
    state.pendingLfAfterCr = false;
    if (buffer[0] === 10) {
      // Consume trailing LF of a CRLF blank line split across chunks.
      start = 1;
      i = 1;
    }
  }

  let lineHasBytes = false;
  let hasNonEmptyLine = false;
  while (i < buffer.byteLength) {
    const byte = buffer[i];
    if (byte === 13 || byte === 10) {
      if (byte === 13 && i + 1 === buffer.byteLength) {
        if (!lineHasBytes && hasNonEmptyLine) {
          frames.push(buffer.slice(start, i + 1));
          state.pendingLfAfterCr = true;
          start = i + 1;
          i += 1;
          lineHasBytes = false;
          hasNonEmptyLine = false;
          continue;
        }
        // Hold trailing CR from a content line (or leading empty line) until the next byte resolves CR vs CRLF.
        break;
      }

      const eolLen = byte === 13 && i + 1 < buffer.byteLength && buffer[i + 1] === 10 ? 2 : 1;
      const eolEnd = i + eolLen;
      if (!lineHasBytes && hasNonEmptyLine) {
        frames.push(buffer.slice(start, eolEnd));
        start = eolEnd;
        i = eolEnd;
        lineHasBytes = false;
        hasNonEmptyLine = false;
        continue;
      }

      lineHasBytes = false;
      i = eolEnd;
    } else {
      lineHasBytes = true;
      hasNonEmptyLine = true;
      i += 1;
    }
  }

  return {
    frames,
    rest: start === 0
      ? buffer
      : start < buffer.byteLength
      ? buffer.slice(start)
      : new Uint8Array(0),
  };
}

function buildCombinedHeaderEntries(
  staticHeaders: Readonly<Record<string, string>> | undefined,
  dynamicHeaders: Readonly<Record<string, string>> | undefined,
  authResponseHeaders?: HeadersInit,
  authSetCookies?: readonly string[],
): Array<readonly [string, string]> | undefined {
  if (!staticHeaders && !dynamicHeaders && !authResponseHeaders && !authSetCookies?.length) {
    return undefined;
  }
  const merged = new Headers(staticHeaders);
  if (dynamicHeaders) {
    for (const [k, v] of Object.entries(dynamicHeaders)) {
      merged.set(k, v);
    }
  }
  const extraSetCookies: string[] = [];
  if (authResponseHeaders) {
    const authHeaders = new Headers(authResponseHeaders);
    extraSetCookies.push(...authHeaders.getSetCookie());
    for (const [k, v] of authHeaders.entries()) {
      if (k.toLowerCase() === 'set-cookie') continue;
      merged.set(k, v);
    }
  }
  const entries: Array<readonly [string, string]> = [];
  for (const [k, v] of merged.entries()) {
    if (k.toLowerCase() === 'set-cookie') {
      extraSetCookies.push(v);
      continue;
    }
    entries.push([k, v]);
  }
  for (const cookie of extraSetCookies) {
    entries.push(['set-cookie', cookie]);
  }
  if (authSetCookies) {
    for (const cookie of authSetCookies) {
      entries.push(['set-cookie', cookie]);
    }
  }
  return entries;
}

function getHeaderIgnoreCase(
  headers: Readonly<Record<string, string>> | undefined,
  targetName: string,
): string | undefined {
  if (!headers) return undefined;
  const lower = targetName.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

async function flushFinalChunkAndCloseSubscribers(
  subscribers: readonly InternalSubscriber[],
  timeoutMs = CLOSE_FLUSH_TIMEOUT_MS,
): Promise<void> {
  await Promise.allSettled(
    subscribers.map(async (sub) => {
      let timerId: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          sub.enqueue(FINAL_CHUNK_BYTES).catch(() => false),
          new Promise<void>((resolve) => {
            timerId = setTimeout(resolve, timeoutMs);
          }),
        ]);
      } finally {
        if (timerId !== undefined) clearTimeout(timerId);
        sub.closeConn();
      }
    }),
  );
}

/**
 * Create and start a plain HTTP/1.1 `Deno.TcpConn` chunked SSE fan-out hub on loopback.
 */
export function createTcpSseFanoutHub(options: TcpSseFanoutHubOptions = {}): TcpSseFanoutHub {
  const hostname = options.hostname ?? '127.0.0.1';
  const listen = options.listen ?? ((opts: Deno.TcpListenOptions) => Deno.listen(opts));
  const listener = listen({ hostname, port: options.port ?? 0 });
  const netAddr = listener.addr as Deno.NetAddr;
  const staticResponseHeadBytes = buildSseResponseHead(options.extraHeaders);
  const maxReplayBytes = options.maxReplayBytes ?? DEFAULT_MAX_REPLAY_BYTES;

  const subscribersByTopic = new Map<string, Set<InternalSubscriber>>();
  const sharedPumpsByTarget = new Map<string, UpstreamPumpEntry>();
  const allUpstreamPumps = new Set<UpstreamPumpEntry>();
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
    const topicSet = subscribersByTopic.get(sub.topic);
    if (topicSet) {
      topicSet.delete(sub);
      if (topicSet.size === 0) {
        subscribersByTopic.delete(sub.topic);
      }
    }
    const pump = sub.pump;
    if (pump) {
      pump.subscribers.delete(sub);
      if (pump.subscribers.size === 0) {
        if (pump.shared && sharedPumpsByTarget.get(pump.target) === pump) {
          sharedPumpsByTarget.delete(pump.target);
        }
        pump.controller.abort();
      }
    }
    maybeClearKeepaliveTimer();
  };

  const publishChunkToSubscribers = async (
    subscribers: Iterable<InternalSubscriber> | undefined,
    chunk: Uint8Array,
  ): Promise<number> => {
    if (chunk.byteLength === 0 || !subscribers) return 0;
    const snapshot = [...subscribers];
    if (snapshot.length === 0) return 0;
    const results = await Promise.all(snapshot.map((sub) => sub.enqueue(chunk)));
    let delivered = 0;
    for (let i = 0; i < snapshot.length; i++) {
      if (results[i]) delivered++;
      else cleanupSubscriber(snapshot[i]);
    }
    return delivered;
  };

  const publishChunkToTopic = (topic: string, chunk: Uint8Array): Promise<number> =>
    publishChunkToSubscribers(subscribersByTopic.get(topic), chunk);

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

  const startUpstreamPump = (
    target: string,
    reqInfo: TcpSseRequestInfo,
    initialSubscriber: InternalSubscriber,
    shared: boolean,
  ): UpstreamPumpEntry => {
    const controller = new AbortController();
    const pump: UpstreamPumpEntry = {
      target,
      reqInfo,
      shared,
      controller,
      subscribers: new Set([initialSubscriber]),
      replayFrames: [],
      replayBytes: 0,
      replayOverflow: !shared || maxReplayBytes <= 0,
      task: Promise.resolve(),
    };
    initialSubscriber.pump = pump;
    if (shared) {
      sharedPumpsByTarget.set(target, pump);
    }
    allUpstreamPumps.add(pump);

    const base = options.upstreamBaseUrl!.replace(/\/$/, '');
    pump.task = (async () => {
      try {
        const res = await fetch(`${base}${target}`, { signal: controller.signal });
        if (!res.ok || !res.body) {
          await res.body?.cancel().catch(() => {});
          return;
        }
        const reader = res.body.getReader();
        const sseState: SseFrameParserState = { pendingLfAfterCr: false };
        let pendingBytes: Uint8Array = new Uint8Array(0);

        const broadcastFrame = async (frameBytes: Uint8Array): Promise<boolean> => {
          if (frameBytes.byteLength === 0) return true;
          if (options.onBeforeDeliver) {
            await options.onBeforeDeliver(pump.reqInfo);
          }
          if (controller.signal.aborted || closing) return false;
          const chunk = encodeHttp1SseChunk(frameBytes);
          if (pump.shared && !pump.replayOverflow) {
            if (pump.replayBytes + frameBytes.byteLength <= maxReplayBytes) {
              pump.replayFrames.push(chunk);
              pump.replayBytes += frameBytes.byteLength;
            } else {
              pump.replayOverflow = true;
              pump.replayFrames.length = 0;
            }
          }
          await publishChunkToSubscribers(pump.subscribers, chunk);
          return true;
        };

        try {
          while (!controller.signal.aborted && !closing) {
            const { done, value } = await reader.read();
            if (done || !value) break;
            if (value.byteLength === 0) continue;
            pendingBytes = concatUint8(pendingBytes, value);
            const { frames, rest } = extractCompleteSseFrames(pendingBytes, sseState);
            pendingBytes = rest;
            for (const frameBytes of frames) {
              if (!(await broadcastFrame(frameBytes))) break;
            }
          }
          if (!controller.signal.aborted && !closing && pendingBytes.byteLength > 0) {
            await broadcastFrame(pendingBytes);
          }
        } finally {
          await reader.cancel().catch(() => {});
          try {
            reader.releaseLock();
          } catch { /* already released */ }
        }
      } catch {
        // Expected on abort, upstream disconnect, or failed pre-delivery commit barrier.
      } finally {
        if (pump.shared && sharedPumpsByTarget.get(target) === pump) {
          sharedPumpsByTarget.delete(target);
        }
        allUpstreamPumps.delete(pump);
        if (!controller.signal.aborted && !closing) {
          const remaining = [...pump.subscribers];
          if (remaining.length > 0) {
            await flushFinalChunkAndCloseSubscribers(remaining);
          }
        }
      }
    })();

    return pump;
  };

  const attachSubscriberToUpstream = (
    target: string,
    reqInfo: TcpSseRequestInfo,
    subscriber: InternalSubscriber,
  ): void => {
    if (!options.upstreamBaseUrl || closing) return;
    const existing = sharedPumpsByTarget.get(target);
    if (!existing) {
      startUpstreamPump(target, reqInfo, subscriber, true);
      return;
    }
    if (!existing.replayOverflow) {
      for (const replayedChunk of existing.replayFrames) {
        void subscriber.enqueue(replayedChunk);
      }
      subscriber.pump = existing;
      existing.subscribers.add(subscriber);
      return;
    }
    startUpstreamPump(target, reqInfo, subscriber, false);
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
      const { method, path, rawPath, target, headers } = head.parsed;
      const reqInfo: TcpSseRequestInfo = {
        method,
        path,
        rawPath,
        target,
        header: (name: string) => headers.get(name) ?? undefined,
        headers: () => new Headers(headers),
        cookie: (name: string) => readCookieFromHeaders(headers, name),
      };

      const dynamicHeaders = options.resolveHeaders
        ? await options.resolveHeaders(reqInfo)
        : undefined;

      if (method === 'OPTIONS') {
        const preflightHeaders = new Headers();
        if (options.extraHeaders) {
          for (const [k, v] of Object.entries(options.extraHeaders)) preflightHeaders.set(k, v);
        }
        if (dynamicHeaders) {
          for (const [k, v] of Object.entries(dynamicHeaders)) preflightHeaders.set(k, v);
        }
        const acao = getHeaderIgnoreCase(dynamicHeaders, 'access-control-allow-origin');
        if (acao) {
          const requestedHeaders = headers.get('access-control-request-headers');
          preflightHeaders.set('access-control-allow-methods', 'GET, OPTIONS');
          preflightHeaders.set(
            'access-control-allow-headers',
            requestedHeaders?.trim() || 'Authorization, Content-Type, Last-Event-ID',
          );
          preflightHeaders.set('access-control-max-age', '600');
          if (!preflightHeaders.has('vary')) preflightHeaders.set('vary', 'Origin');
        }
        await sendHttpEmptyResponse(conn, 204, 'No Content', preflightHeaders.entries());
        return;
      }

      if (method !== 'GET') {
        await sendHttpErrorToConn(conn, 405, 'Method Not Allowed', dynamicHeaders);
        return;
      }

      let authResponseHeaders: HeadersInit | undefined;
      let authSetCookies: readonly string[] | undefined;
      if (options.authorize) {
        const decision = await options.authorize(reqInfo);
        const allowed = typeof decision === 'boolean' ? decision : decision.ok;
        if (!allowed) {
          const status = typeof decision === 'object' && !decision.ok
            ? (decision.status ?? 401)
            : 401;
          const msg = typeof decision === 'object' && !decision.ok
            ? (decision.message ?? 'Unauthorized')
            : 'Unauthorized';
          await sendHttpErrorToConn(conn, status, msg, dynamicHeaders);
          return;
        }
        if (typeof decision === 'object' && decision.ok) {
          authResponseHeaders = decision.responseHeaders;
          authSetCookies = decision.setCookies;
        }
      }
      if (closing) return;
      if (options.onBeforeDeliver) {
        await options.onBeforeDeliver(reqInfo);
      }
      if (closing) return;

      const combinedHeaders = buildCombinedHeaderEntries(
        options.extraHeaders,
        dynamicHeaders,
        authResponseHeaders,
        authSetCookies,
      );
      const responseHeadBytes = combinedHeaders
        ? buildSseResponseHead(combinedHeaders)
        : staticResponseHeadBytes;
      await writeAllToConn(conn, responseHeadBytes);

      const subscriber: InternalSubscriber = {
        topic: path,
        target,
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
      attachSubscriberToUpstream(target, reqInfo, subscriber);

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
      // Dropped or reset client socket, or failed pre-delivery renewal barrier.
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

  const formattedHost = netAddr.hostname.includes(':') && !netAddr.hostname.startsWith('[')
    ? `[${netAddr.hostname}]`
    : netAddr.hostname;

  return {
    addr: { hostname: netAddr.hostname, port: netAddr.port },
    url: `http://${formattedHost}:${netAddr.port}`,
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
      try {
        listener.close();
      } catch { /* already closed */ }
      if (keepaliveTimer !== undefined) {
        clearInterval(keepaliveTimer);
        keepaliveTimer = undefined;
      }
      const pumpsSnapshot = [...allUpstreamPumps];
      for (const pump of pumpsSnapshot) {
        pump.controller.abort();
      }
      sharedPumpsByTarget.clear();

      const activeSubs: InternalSubscriber[] = [];
      for (const set of subscribersByTopic.values()) {
        for (const sub of set) activeSubs.push(sub);
      }
      subscribersByTopic.clear();

      if (activeSubs.length > 0) {
        await flushFinalChunkAndCloseSubscribers(activeSubs);
      }

      for (const conn of activeConns) {
        try {
          conn.close();
        } catch { /* already closed */ }
      }
      activeConns.clear();

      await Promise.allSettled([
        acceptLoop,
        ...activeSocketTasks,
        ...pumpsSnapshot.map((pump) => pump.task),
      ]);
    },
  };
}

function emitStructuredFallbackWarning(
  warning: string,
  reason: TcpConnSseFallbackReason,
  onWarning?: (warning: TcpConnSseFallbackWarning) => void,
  onFallbackWarning?: (warning: string, reason: TcpConnSseFallbackReason) => void,
): void {
  onWarning?.({
    level: 'warn',
    scope: '@netscript/plugin-streams-core/tcp-sse',
    reason,
    transport: 'readable-stream',
    message: warning,
  });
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
        options.onWarning,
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
    emitStructuredFallbackWarning(
      warning,
      'bind_failed',
      options.onWarning,
      options.onFallbackWarning,
    );
    return { active: false, transport: 'readable-stream', reason: 'bind_failed', warning };
  }
}
