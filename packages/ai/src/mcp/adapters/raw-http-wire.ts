/**
 * Wire-level HTTP header construction and bounded JSON-RPC / SSE response parsing
 * for {@link createRawHttpMcpConnector}.
 *
 * @module
 */

import { AiError } from '../../contracts/errors.ts';
import type { McpConnectOptions, McpProtocolVersion } from '../../ports/mcp-transport.ts';
import { headersForAuth } from '../application/auth.ts';

const HEADER_CRLF_RE = /[\r\n]/;

/** Check whether a value is a non-null non-array object record. */
export function isWireRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reject CR/LF header-injection characters. */
export function assertSafeHeaderValue(name: string, value: string): string {
  if (HEADER_CRLF_RE.test(value)) {
    throw new AiError(`Invalid CR/LF characters in MCP HTTP header "${name}".`);
  }
  return value;
}

function deleteHeaderCaseInsensitive(headers: Record<string, string>, name: string): void {
  const lower = name.toLowerCase();
  for (const existing of Object.keys(headers)) {
    if (existing.toLowerCase() === lower) delete headers[existing];
  }
}

function setHeaderCaseInsensitive(
  headers: Record<string, string>,
  name: string,
  value: string,
): void {
  const safeName = assertSafeHeaderValue(name, name);
  const safeVal = assertSafeHeaderValue(safeName, value);
  deleteHeaderCaseInsensitive(headers, safeName);
  headers[safeName] = safeVal;
}

/**
 * Build case-insensitively deduplicated MCP HTTP request headers, replacing shared auth
 * credentials completely whenever per-call `context.auth` is supplied.
 */
export function buildRawMcpRequestHeaders(
  baseHeaders: Readonly<Record<string, string>>,
  sharedAuthHeaderNames: readonly string[],
  protocolVersion: McpProtocolVersion,
  sessionId: string | undefined,
  options?: McpConnectOptions,
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'MCP-Protocol-Version': protocolVersion,
  };
  for (const [k, v] of Object.entries(baseHeaders)) {
    setHeaderCaseInsensitive(headers, k, v);
  }
  if (protocolVersion === '2025-11-25' && sessionId) {
    setHeaderCaseInsensitive(headers, 'Mcp-Session-Id', sessionId);
  }

  const ctx = options?.context;
  if (ctx?.auth !== undefined) {
    // Delegated per-call auth replaces shared service credentials completely (confused-deputy guard).
    deleteHeaderCaseInsensitive(headers, 'Authorization');
    for (const authHeader of sharedAuthHeaderNames) {
      deleteHeaderCaseInsensitive(headers, authHeader);
    }
    for (const [k, v] of Object.entries(headersForAuth(ctx.auth))) {
      setHeaderCaseInsensitive(headers, k, v);
    }
  }
  if (ctx?.traceparent) {
    setHeaderCaseInsensitive(headers, 'traceparent', ctx.traceparent);
  }
  if (ctx?.principal?.id) {
    setHeaderCaseInsensitive(headers, 'X-NetScript-Principal-Id', ctx.principal.id);
  }
  return headers;
}

/** Read an HTTP response stream into UTF-8 text while enforcing a hard byte cap BEFORE parsing. */
export async function readBoundedResponseText(
  response: Response,
  maxBytes: number,
  serverId: string,
): Promise<string> {
  const declared = response.headers.get('content-length');
  if (declared !== null) {
    const parsedLen = Number(declared);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new AiError(
        `MCP server "${serverId}" response Content-Length (${parsedLen}) exceeds limit (${maxBytes} bytes).`,
      );
    }
  }
  if (!response.body) {
    const text = await response.text();
    const actual = new TextEncoder().encode(text).byteLength;
    if (actual > maxBytes) {
      throw new AiError(
        `MCP server "${serverId}" response body (${actual} bytes) exceeds limit (${maxBytes} bytes).`,
      );
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new AiError(
          `MCP server "${serverId}" response body exceeds limit (${maxBytes} bytes).`,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

function parseJsonOrThrow(raw: string, serverId: string, contextLabel: string): unknown {
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new AiError(
      `MCP server "${serverId}" returned malformed JSON in ${contextLabel}: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}

/** Parse a bounded HTTP JSON or SSE JSON-RPC 2.0 response, strictly matching `expectedId`. */
export async function parseRawJsonRpcResponse(
  response: Response,
  expectedId: number | undefined,
  maxResponseBytes: number,
  serverId: string,
): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? '';
  const body = await readBoundedResponseText(response, maxResponseBytes, serverId);
  if (contentType.includes('text/event-stream')) {
    for (const block of body.split(/\r?\n\r?\n/)) {
      const dataLines: string[] = [];
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).replace(/^ /, ''));
        }
      }
      const payload = dataLines.join('\n').trim();
      if (payload.length === 0) continue;
      const parsed = parseJsonOrThrow(payload, serverId, 'SSE event');
      if (
        isWireRecord(parsed) &&
        ('result' in parsed || 'error' in parsed) &&
        (expectedId === undefined || parsed.id === expectedId)
      ) {
        return parsed;
      }
    }
    throw new AiError(
      `MCP server "${serverId}" SSE stream ended without a JSON-RPC response matching id ${
        String(expectedId)
      }.`,
    );
  }
  if (body.trim().length === 0) {
    throw new AiError(`MCP server "${serverId}" returned an empty JSON-RPC response body.`);
  }
  const parsed = parseJsonOrThrow(body, serverId, 'HTTP response');
  if (
    !isWireRecord(parsed) ||
    (!('result' in parsed) && !('error' in parsed)) ||
    (expectedId !== undefined && parsed.id !== expectedId)
  ) {
    throw new AiError(
      `MCP server "${serverId}" returned JSON-RPC response with mismatched id (expected ${
        String(expectedId)
      }, received ${isWireRecord(parsed) ? String(parsed.id) : 'non-object'}).`,
    );
  }
  return parsed;
}
