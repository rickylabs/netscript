/**
 * HTTP/1.1 wire framing, capability detection, and bounded header parsing for
 * opt-in `Deno.TcpConn` SSE transport.
 *
 * @module
 */

const HEADER_ENCODER = new TextEncoder();
const REQUEST_DECODER = new TextDecoder();
const MAX_HTTP_HEADER_BYTES = 16 * 1024;
const CR_LF_BYTES = new Uint8Array([13, 10]);

/** Reasons the plain HTTP/1.1 `Deno.TcpConn` SSE transport declines activation. */
export type TcpConnSseFallbackReason =
  | 'opt_in_disabled'
  | 'tls_active'
  | 'http2_active'
  | 'deno_listen_unavailable'
  | 'bind_failed';

/** Runtime inputs consulted before activating plain HTTP/1.1 `Deno.TcpConn` SSE. */
export interface TcpConnSseCapabilityInput {
  /** Must be `true` to opt in away from the HTTP/2-safe `ReadableStream` default. */
  readonly enabled?: boolean;
  /** Whether TLS termination (`cert`/`key`) is enabled on the listener. */
  readonly hasTls?: boolean;
  /** Negotiated or configured wire protocol (e.g. `'http/1.1'`, `'h2'`). */
  readonly protocol?: string;
  /** Optional `Deno.listen` implementation override for testing non-Deno fallbacks. */
  readonly listenFn?: unknown;
  /** Optional environment lookup used to inspect `NETSCRIPT_TLS_CERT_FILE` / `_KEY_FILE`. */
  readonly envGet?: (name: string) => string | undefined;
}

/** Result of {@link canUseTcpConnSseTransport}. */
export type TcpConnSseCapabilityDecision =
  | { readonly allowed: true }
  | {
    readonly allowed: false;
    readonly reason: TcpConnSseFallbackReason;
    readonly warning?: string;
  };

/** Inbound HTTP/1.1 connection metadata handed to optional `authorize` hooks. */
export interface TcpSseRequestInfo {
  /** HTTP request method (always `'GET'` when admitted). */
  readonly method: string;
  /** Request path without query string. */
  readonly path: string;
  /** Raw request target including query string (`path?query`). */
  readonly target: string;
  /** Lookup helper matching header names case-insensitively. */
  header(name: string): string | undefined;
  /** Snapshot of parsed HTTP headers as a standard `Headers` object. */
  headers(): Headers;
  /** Lookup helper extracting a named cookie from the `Cookie` header. */
  cookie(name: string): string | undefined;
}

/** SSE event fields serialized once per broadcast by {@link formatSseEventFrame}. */
export interface TcpSseBroadcastEvent {
  /** Optional SSE `event:` line. */
  readonly event?: string;
  /** Optional SSE `id:` line. */
  readonly id?: string;
  /** Optional SSE `retry:` directive in milliseconds. */
  readonly retry?: number;
  /** Event payload string (split cleanly across `data:` lines) or pre-encoded bytes. */
  readonly data: string | Uint8Array;
}

function defaultEnvGet(name: string): string | undefined {
  try {
    return Deno.env.get(name);
  } catch {
    return undefined;
  }
}

/**
 * Evaluate whether opt-in plain HTTP/1.1 `Deno.TcpConn` SSE transport can be activated safely.
 *
 * Fails closed (`allowed: false`) unless `enabled === true`, TLS is absent, HTTP/2 is not active,
 * and `Deno.listen` is available.
 */
export function canUseTcpConnSseTransport(
  input: TcpConnSseCapabilityInput = {},
): TcpConnSseCapabilityDecision {
  if (input.enabled !== true) {
    return { allowed: false, reason: 'opt_in_disabled' };
  }
  const envGet = input.envGet ?? defaultEnvGet;
  const tlsViaEnv = Boolean(envGet('NETSCRIPT_TLS_CERT_FILE') && envGet('NETSCRIPT_TLS_KEY_FILE'));
  if (input.hasTls === true || tlsViaEnv) {
    return {
      allowed: false,
      reason: 'tls_active',
      warning:
        'Plain HTTP/1.1 Deno.TcpConn SSE transport disabled because TLS is active; falling back to HTTP/2-safe ReadableStream SSE.',
    };
  }
  const proto = input.protocol?.trim().toLowerCase();
  if (proto && (proto === 'h2' || proto === 'h2c' || proto.includes('http/2'))) {
    return {
      allowed: false,
      reason: 'http2_active',
      warning:
        `Plain HTTP/1.1 Deno.TcpConn SSE transport disabled because protocol "${input.protocol}" uses HTTP/2; falling back to ReadableStream SSE.`,
    };
  }
  const listenCandidate = input.listenFn !== undefined
    ? input.listenFn
    : typeof Deno !== 'undefined' && typeof Deno.listen === 'function'
    ? Deno.listen
    : undefined;
  if (typeof listenCandidate !== 'function') {
    return {
      allowed: false,
      reason: 'deno_listen_unavailable',
      warning:
        'Plain HTTP/1.1 Deno.TcpConn SSE transport requires Deno.listen; falling back to ReadableStream SSE.',
    };
  }
  return { allowed: true };
}

/**
 * Encode one raw SSE byte frame into an immutable HTTP/1.1 `Transfer-Encoding: chunked` slice.
 */
export function encodeHttp1SseChunk(payload: Uint8Array): Uint8Array {
  if (payload.byteLength === 0) return new Uint8Array(0);
  const sizePrefix = HEADER_ENCODER.encode(`${payload.byteLength.toString(16)}\r\n`);
  const chunk = new Uint8Array(sizePrefix.byteLength + payload.byteLength + CR_LF_BYTES.byteLength);
  chunk.set(sizePrefix, 0);
  chunk.set(payload, sizePrefix.byteLength);
  chunk.set(CR_LF_BYTES, sizePrefix.byteLength + payload.byteLength);
  return chunk;
}

/**
 * Serialize a structured SSE event once into UTF-8 bytes terminated by `\n\n`.
 */
export function formatSseEventFrame(event: TcpSseBroadcastEvent): Uint8Array {
  let prefix = '';
  if (event.event !== undefined) prefix += `event: ${event.event.replaceAll(/[\r\n]/g, ' ')}\n`;
  if (event.id !== undefined) prefix += `id: ${event.id.replaceAll(/[\r\n]/g, '')}\n`;
  if (event.retry !== undefined && Number.isFinite(event.retry) && event.retry >= 0) {
    prefix += `retry: ${Math.floor(event.retry)}\n`;
  }
  if (typeof event.data === 'string') {
    const body = event.data.split(/\r?\n/).map((line) => `data: ${line}`).join('\n');
    return HEADER_ENCODER.encode(`${prefix}${body}\n\n`);
  }
  const prefixBytes = HEADER_ENCODER.encode(`${prefix}data: `);
  const suffixBytes = HEADER_ENCODER.encode('\n\n');
  const combined = new Uint8Array(
    prefixBytes.byteLength + event.data.byteLength + suffixBytes.byteLength,
  );
  combined.set(prefixBytes, 0);
  combined.set(event.data, prefixBytes.byteLength);
  combined.set(suffixBytes, prefixBytes.byteLength + event.data.byteLength);
  return combined;
}

export interface ParsedHttpHead {
  readonly method: string;
  readonly target: string;
  readonly path: string;
  readonly headers: Headers;
}

function parseHttpRequestHead(rawHead: string): ParsedHttpHead | null {
  const lines = rawHead.split('\r\n');
  if (lines.length === 0) return null;
  const requestLine = lines[0].trim();
  const firstSpace = requestLine.indexOf(' ');
  const secondSpace = firstSpace > 0 ? requestLine.indexOf(' ', firstSpace + 1) : -1;
  if (firstSpace <= 0 || secondSpace <= firstSpace) return null;
  const method = requestLine.slice(0, firstSpace).toUpperCase();
  const target = requestLine.slice(firstSpace + 1, secondSpace);
  if (!target.startsWith('/')) return null;
  const queryIdx = target.indexOf('?');
  const path = queryIdx >= 0 ? target.slice(0, queryIdx) : target;
  const headers = new Headers();
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (name) headers.append(name, value);
  }
  return { method, target, path, headers };
}

function findHeaderTerminator(buf: Uint8Array, length: number): number {
  for (let i = 0; i <= length - 4; i++) {
    if (buf[i] === 13 && buf[i + 1] === 10 && buf[i + 2] === 13 && buf[i + 3] === 10) {
      return i;
    }
  }
  return -1;
}

export async function readHttpHead(conn: Deno.Conn): Promise<
  | { readonly status: 'ok'; readonly parsed: ParsedHttpHead }
  | { readonly status: 'eof' | 'too_large' | 'bad_request' }
> {
  const buf = new Uint8Array(MAX_HTTP_HEADER_BYTES);
  let total = 0;
  while (total < MAX_HTTP_HEADER_BYTES) {
    let n: number | null;
    try {
      n = await conn.read(buf.subarray(total));
    } catch {
      return { status: 'eof' };
    }
    if (n === null) return { status: 'eof' };
    total += n;
    const termIdx = findHeaderTerminator(buf, total);
    if (termIdx >= 0) {
      const parsed = parseHttpRequestHead(REQUEST_DECODER.decode(buf.subarray(0, termIdx)));
      return parsed ? { status: 'ok', parsed } : { status: 'bad_request' };
    }
  }
  return { status: 'too_large' };
}

export async function writeAllToConn(conn: Deno.Conn, data: Uint8Array): Promise<void> {
  let offset = 0;
  while (offset < data.byteLength) {
    const written = await conn.write(data.subarray(offset));
    if (written <= 0) throw new Error('Zero bytes written to TcpConn');
    offset += written;
  }
}

export function readCookieFromHeaders(headers: Headers, cookieName: string): string | undefined {
  const raw = headers.get('cookie');
  if (!raw) return undefined;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    if (part.slice(0, eq).trim() === cookieName) {
      return part.slice(eq + 1).trim();
    }
  }
  return undefined;
}

function stripAsciiControlChars(value: string, disallowColon = false): string {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) continue;
    if (disallowColon && code === 0x3a) continue;
    out += value[i];
  }
  return out;
}

export function buildSseResponseHead(extraHeaders?: Readonly<Record<string, string>>): Uint8Array {
  const lines = [
    'HTTP/1.1 200 OK',
    'Content-Type: text/event-stream; charset=utf-8',
    'Cache-Control: no-cache, no-transform',
    'Connection: close',
    'Transfer-Encoding: chunked',
    'X-NetScript-Sse-Transport: tcpconn-http1',
  ];
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      const sanitizedKey = stripAsciiControlChars(k, true);
      const sanitizedVal = stripAsciiControlChars(v);
      if (sanitizedKey) lines.push(`${sanitizedKey}: ${sanitizedVal}`);
    }
  }
  lines.push('', '');
  return HEADER_ENCODER.encode(lines.join('\r\n'));
}

export async function sendHttpErrorToConn(
  conn: Deno.Conn,
  status: number,
  message: string,
): Promise<void> {
  const body = HEADER_ENCODER.encode(JSON.stringify({ error: message }));
  const safeReason = stripAsciiControlChars(message).trim() || 'Error';
  const head = HEADER_ENCODER.encode(
    `HTTP/1.1 ${status} ${safeReason}\r\nContent-Type: application/json\r\nContent-Length: ${body.byteLength}\r\nConnection: close\r\n\r\n`,
  );
  try {
    await writeAllToConn(conn, head);
    await writeAllToConn(conn, body);
  } catch { /* ignore socket close errors */ }
}
