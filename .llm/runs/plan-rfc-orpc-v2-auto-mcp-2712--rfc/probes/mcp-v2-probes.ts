/**
 * RFC Empirical Probes for #2712 — oRPC v2 Native MCP Tool Exposure (`@orpc/mcp@2.0.0-beta.53`
 * + `@modelcontextprotocol/server@2.3.1` + Hono 4.13.22 + RFC 0012 procedure pipeline on Deno 2.9.8).
 *
 * Runs completely standalone (`--no-lock --no-config`) so workspace `packages/`, `plugins/`,
 * `deno.json`, and `deno.lock` remain untouched.
 *
 * Usage:
 *   deno lint --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
 *   deno check --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
 *   deno test --no-lock --no-config --unstable-no-legacy-abort -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
 *   deno test --no-lock --no-config -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
 */

import { assert, assertEquals, assertMatch, assertRejects, assertStringIncludes } from 'jsr:@std/assert@1';
import { Hono } from 'jsr:@hono/hono@4.13.22';
import { cors } from 'jsr:@hono/hono@4.13.22/cors';
import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'npm:zod@4.6.7';

import { oc as ocV1 } from 'npm:@orpc/contract@1.16.6';
import {
  defineMeta,
  eventIterator,
  oc,
  type AnyProcedureContract,
  type Meta,
} from 'npm:@orpc/contract@2.0.0-beta.53';
import { ORPCError } from 'npm:@orpc/client@2.0.0-beta.53';
import {
  implement,
  os,
  type AnyProcedure,
} from 'npm:@orpc/server@2.0.0-beta.53';
import {
  SignalSyncHandlerPlugin,
  TimeoutHandlerPlugin,
} from 'npm:@orpc/server@2.0.0-beta.53/plugins';
import { getOpenAPIMeta, OpenAPIJsonSerializer } from 'npm:@orpc/openapi@2.0.0-beta.53';
import { getMcpToolMeta, mcp, McpRegistrar } from 'npm:@orpc/mcp@2.0.0-beta.53';
import { ORPCInstrumentation } from 'npm:@orpc/opentelemetry@2.0.0-beta.53';
import {
  BAGGAGE_META_KEY,
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  createMcpHandler,
  hostHeaderValidationResponse,
  InMemoryTransport,
  localhostAllowedHostnames,
  McpServer,
  PROTOCOL_VERSION_META_KEY,
  TRACEPARENT_META_KEY,
  type AuthInfo,
  type ServerContext,
} from 'npm:@modelcontextprotocol/server@2.3.1';
import {
  context as otelContext,
  propagation,
  ROOT_CONTEXT,
  SpanStatusCode,
  trace,
  type Context as OtelContext,
  type Span,
  type SpanContext,
  type Tracer,
  type TracerProvider,
} from 'npm:@opentelemetry/api@1.10.0';

// ============================================================================
// Browser-safe NetScript metadata helpers (uses ONLY @orpc/contract — zero
// @orpc/mcp, @orpc/server, @orpc/openapi, or @modelcontextprotocol/server)
// ============================================================================

interface NetScriptAccessMeta {
  readonly authentication?: 'none' | 'optional' | 'required';
  readonly audience?: 'internal';
  readonly authorization?: {
    readonly scopes?: readonly string[];
    readonly roles?: readonly string[];
  };
}

interface NetScriptOpenApiRouteMeta {
  readonly method?: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly path?: `/${string}`;
  readonly operationId?: string;
  readonly summary?: string;
  readonly description?: string;
  readonly deprecated?: boolean;
  readonly tags?: readonly string[];
}

interface NetScriptMcpToolAnnotations {
  readonly title?: string;
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
}

interface NetScriptMcpIcon {
  readonly src: string;
  readonly mimeType?: string;
  readonly sizes?: readonly string[];
}

interface NetScriptMcpMeta {
  readonly enabled: boolean;
  readonly name?: string;
  readonly title?: string;
  readonly description?: string;
  readonly annotations?: NetScriptMcpToolAnnotations;
  readonly icons?: readonly NetScriptMcpIcon[];
  readonly _meta?: Readonly<Record<string, unknown>>;
  readonly maxResultBytes?: number;
  readonly maxProgressEvents?: number;
  readonly allowDeprecated?: boolean;
}

interface NetScriptMcpProcedureCarrier {
  readonly '~orpc': {
    readonly meta?: Readonly<Record<string, unknown>>;
  };
}

interface NetScriptMcpMetaPlugin {
  readonly name: 'mcp';
  init(meta: Meta): Meta;
}

const [routeMeta] = defineMeta(
  '~openapi',
  (incoming: NetScriptOpenApiRouteMeta, current) => ({ ...current, ...incoming }),
);

const [accessMeta, getAccessMeta] = defineMeta(
  'access',
  (incoming: NetScriptAccessMeta, current) => ({ ...current, ...incoming }),
);

/**
 * Phase 0 (`0.0.11`, v1) plain-object helper: replace semantics on `meta.mcp`.
 */
function mcpMetaV1(incoming: NetScriptMcpMeta): { readonly mcp: NetScriptMcpMeta } {
  return { mcp: incoming };
}

/**
 * Phase 2 (`0.1.0`, v2) browser-safe `MetaPlugin` with IDENTICAL replace semantics
 * to `mcpMetaV1`: a later `.meta(mcpMeta(next))` replaces `meta['mcp']` and
 * `meta['~mcp/tool']` wholesale (clearing prior `maxResultBytes`, `allowDeprecated`,
 * `annotations`, `icons`, `_meta`, and clearing `~mcp/tool` when `enabled: false`).
 * Maps ALL six upstream `@orpc/mcp` descriptor fields (`name`, `title`, `description`,
 * `annotations`, `icons`, `_meta`) without importing `@orpc/mcp` or `@modelcontextprotocol/server`.
 */
function mcpMeta(incoming: NetScriptMcpMeta): NetScriptMcpMetaPlugin {
  return {
    name: 'mcp' as const,
    init(meta: Meta): Meta {
      const nextMeta: Record<string, unknown> = { ...meta, mcp: incoming };
      if (!incoming.enabled) {
        delete nextMeta['~mcp/tool'];
        return nextMeta;
      }
      const upstreamToolMeta: Record<string, unknown> = {};
      if (incoming.name !== undefined) upstreamToolMeta.name = incoming.name;
      if (incoming.title !== undefined) upstreamToolMeta.title = incoming.title;
      if (incoming.description !== undefined) upstreamToolMeta.description = incoming.description;
      if (incoming.annotations !== undefined) upstreamToolMeta.annotations = incoming.annotations;
      if (incoming.icons !== undefined) upstreamToolMeta.icons = incoming.icons;
      if (incoming._meta !== undefined) upstreamToolMeta._meta = incoming._meta;
      nextMeta['~mcp/tool'] = upstreamToolMeta;
      return nextMeta;
    },
  };
}

function getNetScriptMcpMeta(procedure: NetScriptMcpProcedureCarrier): NetScriptMcpMeta | undefined {
  return procedure['~orpc'].meta?.['mcp'] as NetScriptMcpMeta | undefined;
}

interface FilterOptions {
  readonly allowDeprecated?: boolean;
  readonly strictContractAuth?: boolean;
  readonly hasProcedureFallback?: boolean;
  readonly onRejectedInternal?: (path: readonly string[]) => void;
}

function createNetScriptMcpFilter(options: FilterOptions = {}) {
  return (contract: AnyProcedureContract | AnyProcedure, path: string[]): boolean => {
    const netscriptMcp = getNetScriptMcpMeta(contract);
    // 1. Fail-closed default-deny: requires explicit `mcpMeta({ enabled: true })`.
    if (netscriptMcp?.enabled !== true) {
      return false;
    }

    const access = getAccessMeta(contract);
    // 2. Hard invariant: `audience: 'internal'` is NEVER exposed onto an MCP server.
    if (access?.audience === 'internal') {
      options.onRejectedInternal?.(path);
      return false;
    }

    // 3. Reject unsupported `authentication: 'optional'` under contract policy.
    if (access?.authentication === 'optional') {
      return false;
    }

    // 4. Exclude OpenAPI deprecated procedures unless opted in explicitly.
    const openapiMeta = getOpenAPIMeta(contract);
    if (
      openapiMeta?.deprecated === true &&
      netscriptMcp.allowDeprecated !== true &&
      options.allowDeprecated !== true
    ) {
      return false;
    }

    // 5. Under strict contract authz without a ProcedureAuthorizerPort fallback,
    //    unmarked procedures always fail with 403 authz.no-matching-rule, so exclude them.
    if (options.strictContractAuth && !access && !options.hasProcedureFallback) {
      return false;
    }

    return true;
  };
}

// ============================================================================
// Bounded MCP output / binary / progress guard utilities (B5)
// ============================================================================

const UTF8 = new TextEncoder();

interface OutputGuardOptions {
  readonly maxResultBytes: number;
  readonly maxProgressEventBytes: number;
  readonly maxExchangeProgressBytes: number;
  readonly defaultMaxProgressEvents: number;
  readonly allowBinaryResults: boolean;
  readonly maxBinaryBytes: number;
  readonly maxTraversalDepth: number;
}

function inspectAndMeasureBinary(
  value: unknown,
  opts: { allowBinaryResults: boolean; maxBinaryBytes: number; maxTraversalDepth: number },
  state: { binaryBytes: number; seen: WeakSet<object>; depth: number },
): void {
  if (value === null || typeof value !== 'object') return;
  if (value instanceof Blob || value instanceof ReadableStream) {
    if (!opts.allowBinaryResults) {
      throw new ORPCError('TOOL_BINARY_RESULT_DISABLED', {
        message: 'Binary or stream tool outputs are disabled by default.',
      });
    }
    if (value instanceof Blob) {
      state.binaryBytes += value.size;
      if (state.binaryBytes > opts.maxBinaryBytes) {
        throw new ORPCError('TOOL_BINARY_RESULT_TOO_LARGE', {
          message: `Aggregate binary output (${state.binaryBytes} bytes) exceeds limit (${opts.maxBinaryBytes} bytes).`,
          data: { bytes: state.binaryBytes, maxBytes: opts.maxBinaryBytes },
        });
      }
    }
    return;
  }
  if (state.seen.has(value)) {
    throw new ORPCError('INTERNAL_SERVER_ERROR', { message: 'Internal Server Error' });
  }
  if (state.depth >= opts.maxTraversalDepth) {
    throw new ORPCError('INTERNAL_SERVER_ERROR', { message: 'Internal Server Error' });
  }
  state.seen.add(value);
  try {
    if (Array.isArray(value)) {
      for (const item of value) {
        inspectAndMeasureBinary(item, opts, { ...state, depth: state.depth + 1 });
      }
    } else if (
      Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null
    ) {
      for (const key of Object.keys(value)) {
        inspectAndMeasureBinary((value as Record<string, unknown>)[key], opts, {
          ...state,
          depth: state.depth + 1,
        });
      }
    }
  } finally {
    state.seen.delete(value);
  }
}

async function readBoundedStreamAsBlob(
  stream: ReadableStream<Uint8Array>,
  maxBinaryBytes: number,
  contentType = 'application/octet-stream',
): Promise<Blob> {
  const reader = stream.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBinaryBytes) {
        await reader.cancel('binary-limit-exceeded').catch(() => {});
        throw new ORPCError('TOOL_BINARY_RESULT_TOO_LARGE', {
          message: `Stream output exceeds maxBinaryBytes (${maxBinaryBytes} bytes).`,
          data: { bytes: total, maxBytes: maxBinaryBytes },
        });
      }
      const copy = new Uint8Array(new ArrayBuffer(value.byteLength));
      copy.set(value);
      chunks.push(copy);
    }
  } finally {
    reader.releaseLock();
  }
  return new Blob(chunks, { type: contentType });
}

function measureSerializedJsonBytes(
  serializer: OpenAPIJsonSerializer,
  value: unknown,
  opts: { allowBinaryResults: boolean; maxBinaryBytes: number; maxTraversalDepth: number },
): number {
  inspectAndMeasureBinary(value, opts, { binaryBytes: 0, seen: new WeakSet(), depth: 0 });
  if (value === undefined) return 0;
  let serialized: unknown;
  try {
    serialized = serializer.serializeJson(value).json;
  } catch {
    throw new ORPCError('INTERNAL_SERVER_ERROR', { message: 'Internal Server Error' });
  }
  let text: string;
  try {
    text = JSON.stringify(serialized) ?? '';
  } catch {
    throw new ORPCError('INTERNAL_SERVER_ERROR', { message: 'Internal Server Error' });
  }
  return UTF8.encode(text).byteLength;
}

function createNetScriptOutputGuardPlugin(
  serializer: OpenAPIJsonSerializer,
  guard: OutputGuardOptions,
) {
  return {
    name: 'netscript-mcp-output-guards',
    init(options: Record<string, unknown>) {
      const existingClient = (options.clientInterceptors as Array<(...a: unknown[]) => unknown>) ?? [];
      return {
        ...options,
        clientInterceptors: [
          ...existingClient,
          async (opts: { procedure: AnyProcedure; next: () => Promise<unknown> }) => {
            const procMeta = getNetScriptMcpMeta(opts.procedure);
            const maxResultBytes = Math.min(
              procMeta?.maxResultBytes ?? guard.maxResultBytes,
              guard.maxResultBytes,
            );
            const maxProgressEvents = Math.min(
              procMeta?.maxProgressEvents ?? guard.defaultMaxProgressEvents,
              guard.defaultMaxProgressEvents,
            );
            const maxProgressEventBytes = Math.min(guard.maxProgressEventBytes, maxResultBytes);
            try {
              let out = await opts.next();
              if (out instanceof ReadableStream) {
                if (!guard.allowBinaryResults) {
                  await out.cancel('binary-disabled').catch(() => {});
                  throw new ORPCError('TOOL_BINARY_RESULT_DISABLED', {
                    message: 'Binary or stream tool outputs are disabled by default.',
                  });
                }
                out = await readBoundedStreamAsBlob(out, guard.maxBinaryBytes);
                return out;
              }
              if (
                out !== null &&
                typeof out === 'object' &&
                Symbol.asyncIterator in out
              ) {
                const source = out as AsyncIteratorObject<unknown>;
                return (async function* () {
                  let count = 0;
                  let totalProgressBytes = 0;
                  let lastItem: unknown;
                  try {
                    for await (const item of source) {
                      count += 1;
                      if (count > maxProgressEvents) {
                        throw new ORPCError('TOOL_PROGRESS_LIMIT_EXCEEDED', {
                          message: `Tool exceeded maxProgressEvents (${maxProgressEvents})`,
                          data: { maxProgressEvents },
                        });
                      }
                      const itemBytes = measureSerializedJsonBytes(serializer, item, guard);
                      if (itemBytes > maxProgressEventBytes) {
                        throw new ORPCError('TOOL_PROGRESS_EVENT_TOO_LARGE', {
                          message: `Progress item (${itemBytes} bytes) exceeds limit (${maxProgressEventBytes} bytes).`,
                          data: { bytes: itemBytes, maxBytes: maxProgressEventBytes },
                        });
                      }
                      totalProgressBytes += itemBytes;
                      if (totalProgressBytes > guard.maxExchangeProgressBytes) {
                        throw new ORPCError('TOOL_PROGRESS_BYTES_EXCEEDED', {
                          message: `Cumulative progress output exceeds limit (${guard.maxExchangeProgressBytes} bytes).`,
                          data: { bytes: totalProgressBytes, maxBytes: guard.maxExchangeProgressBytes },
                        });
                      }
                      lastItem = item;
                      yield item;
                    }
                    if (count === 0) {
                      throw new ORPCError('TOOL_EMPTY_STREAM_RESULT', {
                        message: 'Streaming tool completed without yielding a terminal result.',
                      });
                    }
                    // Also validate final item against maxResultBytes (with +12 bytes headroom for 2025 { result } projection)
                    const finalBytes = measureSerializedJsonBytes(serializer, lastItem, guard);
                    if (finalBytes + 12 > maxResultBytes) {
                      throw new ORPCError('TOOL_RESULT_TOO_LARGE', {
                        message: `Tool output (${finalBytes} bytes) exceeds limit (${maxResultBytes} bytes).`,
                        data: { bytes: finalBytes, maxBytes: maxResultBytes },
                      });
                    }
                  } finally {
                    await source.return?.();
                  }
                })();
              }
              if (out !== undefined) {
                const bytes = measureSerializedJsonBytes(serializer, out, guard);
                // Add 12-byte reserve for legacy 2025-11-25 `{"result":...}` envelope when non-object
                const wireAllowance = typeof out === 'object' && out !== null && !Array.isArray(out)
                  ? bytes
                  : bytes + 12;
                if (wireAllowance > maxResultBytes) {
                  throw new ORPCError('TOOL_RESULT_TOO_LARGE', {
                    message: `Tool output (${bytes} bytes) exceeds limit (${maxResultBytes} bytes).`,
                    data: { bytes, maxBytes: maxResultBytes },
                  });
                }
              }
              return out;
            } catch (err) {
              if (err instanceof ORPCError && err.data !== undefined) {
                try {
                  const errBytes = measureSerializedJsonBytes(serializer, err.toJSON(), guard);
                  if (errBytes > maxResultBytes) {
                    throw new ORPCError(err.code, {
                      message: err.message,
                      data: { truncated: true, originalBytes: errBytes },
                    });
                  }
                } catch (inspectErr) {
                  if (inspectErr instanceof ORPCError && inspectErr.code === err.code) {
                    throw inspectErr;
                  }
                  throw new ORPCError(err.code, {
                    message: err.message,
                    data: { truncated: true, reason: 'unserializable-or-binary-error-data' },
                  });
                }
              }
              throw err;
            }
          },
        ],
      };
    },
  };
}

// ============================================================================
// Transport / wire test helpers
// ============================================================================

async function sendInMemoryRpc(
  server: McpServer,
  requests: readonly Record<string, unknown>[],
): Promise<unknown[]> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const responses = new Map<number | string, unknown>();
  const waiters = new Map<number | string, PromiseWithResolvers<unknown>>();

  clientTransport.onmessage = (message: unknown) => {
    const rec = message as Record<string, unknown>;
    if ('id' in rec && rec.id !== undefined && ('result' in rec || 'error' in rec)) {
      const id = rec.id as number | string;
      const waiter = waiters.get(id);
      if (waiter) {
        waiters.delete(id);
        waiter.resolve(rec);
      } else {
        responses.set(id, rec);
      }
    }
  };

  await server.connect(serverTransport);
  await clientTransport.start();

  const results: unknown[] = [];
  try {
    for (const req of requests) {
      const id = req.id as number | string | undefined;
      if (id !== undefined) {
        const deferred = Promise.withResolvers<unknown>();
        waiters.set(id, deferred);
        await clientTransport.send(req as never);
        const res = responses.has(id) ? responses.get(id) : await deferred.promise;
        results.push(res);
      } else {
        await clientTransport.send(req as never);
      }
    }
  } finally {
    await clientTransport.close();
    await server.close();
  }
  return results;
}

function makeModernMcpRequest(
  url: string,
  method: string,
  params: Record<string, unknown> = {},
  options: {
    readonly id?: number;
    readonly headers?: Record<string, string>;
    readonly signal?: AbortSignal;
    readonly meta?: Record<string, unknown>;
  } = {},
): Request {
  const body = {
    jsonrpc: '2.0',
    id: options.id ?? 1,
    method,
    params: {
      ...params,
      _meta: {
        [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
        [CLIENT_INFO_META_KEY]: { name: 'netscript-probe', version: '1.0.0' },
        [CLIENT_CAPABILITIES_META_KEY]: {},
        ...(options.meta ?? {}),
      },
    },
  };
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2026-07-28',
    'mcp-method': method,
    ...(options.headers ?? {}),
  };
  if (typeof params.name === 'string') {
    headers['mcp-name'] = params.name;
  } else if (typeof params.uri === 'string') {
    headers['mcp-name'] = params.uri;
  }
  return new Request(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: options.signal,
  });
}

function makeLegacyMcpRequest(
  url: string,
  method: string,
  params: Record<string, unknown> = {},
  options: {
    readonly id?: number;
    readonly headers?: Record<string, string>;
    readonly signal?: AbortSignal;
    readonly meta?: Record<string, unknown>;
  } = {},
): Request {
  const fullParams = options.meta ? { ...params, _meta: options.meta } : params;
  return new Request(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(options.headers ?? {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: options.id ?? 1, method, params: fullParams }),
    signal: options.signal,
  });
}

async function parseSseJsonMessages(response: Response): Promise<Record<string, unknown>[]> {
  const text = await response.text();
  const messages: Record<string, unknown>[] = [];
  for (const line of text.split('\n')) {
    if (line.startsWith('data: ')) {
      const payload = line.slice(6).trim();
      if (payload.length > 0) {
        messages.push(JSON.parse(payload) as Record<string, unknown>);
      }
    }
  }
  return messages;
}

// ============================================================================
// Probe M1: v1 & v2 mcpMeta replace parity, icons/_meta dual-write,
//           mixed mcp.tool precedence, fail-closed filter, annotations, shapes
// ============================================================================

Deno.test('Probe M1: v1/v2 mcpMeta replace parity, icons/_meta dual-write, filter, annotations, IO shapes', async () => {
  // 0. Verify Phase 0 (0.0.11 / @orpc/contract@1.16.6) plain-object mcpMetaV1 composes with access & replaces cleanly
  const v1Base = ocV1
    .route({ method: 'GET', path: '/orders/{id}' })
    .meta({ access: { authentication: 'required' } })
    .meta(mcpMetaV1({ enabled: true, maxResultBytes: 128, allowDeprecated: true }));
  const v1Replaced = v1Base.meta(mcpMetaV1({ enabled: true, name: 'orders_v1_clean' }));
  const v1Meta = v1Replaced['~orpc'].meta as Record<string, unknown>;
  assertEquals((v1Meta.access as Record<string, unknown>).authentication, 'required');
  assertEquals(v1Meta.mcp, { enabled: true, name: 'orders_v1_clean' });
  assertEquals((v1Meta.mcp as NetScriptMcpMeta).maxResultBytes, undefined);
  assertEquals((v1Meta.mcp as NetScriptMcpMeta).allowDeprecated, undefined);

  // 1. Phase 2 (0.1.0 / @orpc/contract@2.0.0-beta.53) full contract checks
  const contract = {
    orders: {
      get: oc
        .meta(routeMeta({ method: 'GET', path: '/orders/{id}', summary: 'Fetch an order' }))
        .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:read'] } }))
        .meta(
          mcpMeta({
            enabled: true,
            icons: [{ src: 'https://cdn.acme.example/order.svg', mimeType: 'image/svg+xml' }],
            _meta: { 'acme.example/category': 'orders' },
          }),
        )
        .input(z.object({ id: z.string() }))
        .output(z.object({ id: z.string(), total: z.number(), createdAt: z.date() })),

      remove: oc
        .meta(routeMeta({ method: 'DELETE', path: '/orders/{id}', summary: 'Delete an order' }))
        .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:write'] } }))
        .meta(mcpMeta({ enabled: true }))
        .input(z.object({ id: z.string() }))
        .output(z.object({ deleted: z.boolean() })),

      removeAnnotated: oc
        .meta(routeMeta({ method: 'DELETE', path: '/orders/{id}/hard', summary: 'Hard delete' }))
        .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:write'] } }))
        .meta(mcpMeta({ enabled: true, annotations: { destructiveHint: true, openWorldHint: false } }))
        .input(z.object({ id: z.string() }))
        .output(z.object({ deleted: z.boolean() })),

      // Replace semantics parity with v1: second mcpMeta clears maxResultBytes/allowDeprecated/annotations!
      replacedMcp: oc
        .meta(routeMeta({ method: 'GET', path: '/orders/replaced', summary: 'Replaced meta' }))
        .meta(accessMeta({ authentication: 'none' }))
        .meta(
          mcpMeta({
            enabled: true,
            maxResultBytes: 128,
            allowDeprecated: true,
            annotations: { openWorldHint: true },
          }),
        )
        .meta(mcpMeta({ enabled: true, name: 'orders_replaced_clean' }))
        .output(z.object({ ok: z.boolean() })),

      // Mixed upstream mcp.tool() + mcpMeta(): mcpMeta replaces ~mcp/tool deterministically
      mixedUpstreamFirst: oc
        .meta(mcp.tool({ name: 'upstream_loses', description: 'Upstream desc' }))
        .meta(accessMeta({ authentication: 'none' }))
        .meta(mcpMeta({ enabled: true, name: 'netscript_wins' }))
        .output(z.object({ ok: z.boolean() })),

      // Non-object input (primitive string) & non-object output (array)
      searchTags: oc
        .meta(routeMeta({ method: 'GET', path: '/orders/tags', summary: 'List matching tags' }))
        .meta(accessMeta({ authentication: 'none' }))
        .meta(mcpMeta({ enabled: true, name: 'search_order_tags' }))
        .input(z.string())
        .output(z.array(z.string())),

      // Void / no-input procedure
      ping: oc
        .meta(routeMeta({ method: 'GET', path: '/ping', summary: 'Health ping' }))
        .meta(accessMeta({ authentication: 'none' }))
        .meta(mcpMeta({ enabled: true }))
        .output(z.object({ ok: z.boolean() })),

      // MUST BE EXCLUDED: unmarked (no mcpMeta)
      unmarkedPublic: oc
        .meta(routeMeta({ method: 'GET', path: '/orders/public' }))
        .meta(accessMeta({ authentication: 'none' }))
        .output(z.object({ count: z.number() })),

      // MUST BE EXCLUDED: explicitly disabled after base enable (also clears ~mcp/tool!)
      disabledOverride: oc
        .meta(mcpMeta({ enabled: true, name: 'stale_name', maxResultBytes: 128 }))
        .meta(mcpMeta({ enabled: false }))
        .meta(accessMeta({ authentication: 'none' }))
        .output(z.object({ secret: z.string() })),

      // MUST BE EXCLUDED: upstream mcp.tool() alone without NetScript mcpMeta({ enabled: true })
      upstreamOnly: oc
        .meta(mcp.tool({ name: 'bypass_attempt', description: 'Upstream meta without opt-in' }))
        .meta(accessMeta({ authentication: 'none' }))
        .output(z.object({ bypassed: z.boolean() })),

      // MUST BE EXCLUDED EVEN WITH mcpMeta({ enabled: true }): internal audience!
      internalReconcile: oc
        .meta(routeMeta({ method: 'POST', path: '/internal/reconcile' }))
        .meta(accessMeta({ audience: 'internal' }))
        .meta(mcpMeta({ enabled: true }))
        .output(z.object({ reconciled: z.boolean() })),

      // MUST BE EXCLUDED by default: deprecated procedure
      legacyList: oc
        .meta(routeMeta({ method: 'GET', path: '/orders/legacy', deprecated: true }))
        .meta(accessMeta({ authentication: 'none' }))
        .meta(mcpMeta({ enabled: true }))
        .output(z.object({ items: z.array(z.string()) })),
    },
  };

  // Verify v2 replace parity with v1 & complete icons/_meta dual-write
  assertEquals(getNetScriptMcpMeta(contract.orders.replacedMcp), {
    enabled: true,
    name: 'orders_replaced_clean',
  });
  assertEquals(getMcpToolMeta(contract.orders.replacedMcp), { name: 'orders_replaced_clean' });
  assertEquals(getMcpToolMeta(contract.orders.mixedUpstreamFirst), { name: 'netscript_wins' });
  assertEquals(getMcpToolMeta(contract.orders.disabledOverride), undefined);
  assertEquals(getMcpToolMeta(contract.orders.get)?.icons, [
    { src: 'https://cdn.acme.example/order.svg', mimeType: 'image/svg+xml' },
  ]);
  assertEquals(getMcpToolMeta(contract.orders.get)?._meta, {
    'acme.example/category': 'orders',
  });

  const impl = implement(contract);
  const router = impl.router({
    orders: {
      get: impl.orders.get.handler(({ input }) => ({
        id: input.id,
        total: 4200,
        createdAt: new Date('2026-11-29T00:00:00.000Z'),
      })),
      remove: impl.orders.remove.handler(() => ({ deleted: true })),
      removeAnnotated: impl.orders.removeAnnotated.handler(() => ({ deleted: true })),
      replacedMcp: impl.orders.replacedMcp.handler(() => ({ ok: true })),
      mixedUpstreamFirst: impl.orders.mixedUpstreamFirst.handler(() => ({ ok: true })),
      searchTags: impl.orders.searchTags.handler(({ input }) => [`tag:${input}`, 'acme']),
      ping: impl.orders.ping.handler(() => ({ ok: true })),
      unmarkedPublic: impl.orders.unmarkedPublic.handler(() => ({ count: 1 })),
      disabledOverride: impl.orders.disabledOverride.handler(() => ({ secret: 'nope' })),
      upstreamOnly: impl.orders.upstreamOnly.handler(() => ({ bypassed: true })),
      internalReconcile: impl.orders.internalReconcile.handler(() => ({ reconciled: true })),
      legacyList: impl.orders.legacyList.handler(() => ({ items: [] })),
    },
  });

  // Failing control: upstream default McpRegistrar (no filter) exposes ALL 12 procedures incl. internal!
  const unsafeRegistrar = new McpRegistrar(router);
  const unsafeServer = new McpServer({ name: 'unsafe', version: '1.0.0' });
  const unsafeRegistered = await unsafeRegistrar.register(unsafeServer);
  assertEquals(Object.keys(unsafeRegistered.tools).length, 12);
  assert('orders_internalReconcile' in unsafeRegistered.tools);
  assert('bypass_attempt' in unsafeRegistered.tools);

  // Passing control: NetScript fail-closed filter exposes ONLY the 7 explicitly opted-in, safe procedures
  const rejectedInternal: string[] = [];
  const safeRegistrar = new McpRegistrar(router, {
    filter: createNetScriptMcpFilter({
      strictContractAuth: true,
      onRejectedInternal: (p) => rejectedInternal.push(p.join('.')),
    }),
  });
  const safeServer = new McpServer({ name: 'orders', version: '1.0.0' });
  const safeRegistered = await safeRegistrar.register(safeServer);
  assertEquals(Object.keys(safeRegistered.tools).sort(), [
    'netscript_wins',
    'orders_get',
    'orders_ping',
    'orders_remove',
    'orders_removeAnnotated',
    'orders_replaced_clean',
    'search_order_tags',
  ]);
  assertEquals(rejectedInternal, ['orders.internalReconcile']);

  const rpcResponses = await sendInMemoryRpc(safeServer, [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'probe', version: '1.0.0' },
      },
    },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'orders_get', arguments: { id: 'ord_1' } } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'search_order_tags', arguments: { input: 'vip' } } },
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'orders_ping', arguments: {} } },
  ]);

  const listResult = (rpcResponses[1] as { result: { tools: Array<Record<string, unknown>> } }).result;
  const byName = new Map(listResult.tools.map((t) => [t.name as string, t]));

  // Verify icons and _meta propagate onto listed tools
  assertEquals(byName.get('orders_get')?.icons, [
    { src: 'https://cdn.acme.example/order.svg', mimeType: 'image/svg+xml' },
  ]);
  assertEquals(byName.get('orders_get')?._meta, { 'acme.example/category': 'orders' });

  // Upstream annotation delta: GET -> { readOnlyHint: true }; DELETE -> { idempotentHint: true } (NO destructiveHint!)
  assertEquals(byName.get('orders_get')?.annotations, { readOnlyHint: true });
  assertEquals(byName.get('orders_remove')?.annotations, { idempotentHint: true });
  assertEquals(byName.get('orders_removeAnnotated')?.annotations, {
    idempotentHint: true,
    destructiveHint: true,
    openWorldHint: false,
  });

  // Primitive input wrapped under `{ input }`, Date serialized, array output wrapped on 2025 vs raw on 2026
  const tagsInputSchema = byName.get('search_order_tags')?.inputSchema as Record<string, unknown>;
  assertEquals(tagsInputSchema.required, ['input']);
  assertEquals((rpcResponses[2] as { result: { structuredContent: unknown } }).result.structuredContent, {
    id: 'ord_1',
    total: 4200,
    createdAt: '2026-11-29T00:00:00.000Z',
  });
  assertEquals((rpcResponses[3] as { result: { structuredContent: unknown } }).result.structuredContent, {
    result: ['tag:vip', 'acme'],
  });
  assertEquals((rpcResponses[4] as { result: { structuredContent: unknown } }).result.structuredContent, {
    ok: true,
  });

  const modernHandler = createMcpHandler(async () => {
    const s = new McpServer({ name: 'orders', version: '1.0.0' });
    await safeRegistrar.register(s);
    return s;
  });
  try {
    const modernRes = await modernHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'search_order_tags',
        arguments: { input: 'vip' },
      }),
    );
    const modernJson = await modernRes.json() as { result: Record<string, unknown> };
    assertEquals(modernJson.result.structuredContent, ['tag:vip', 'acme']);
  } finally {
    await modernHandler.close();
  }

  // Tool name collision throws TypeError
  const collidingRouter = {
    a: { op: os.meta(mcpMeta({ enabled: true, name: 'dup' })).handler(() => ({ ok: true })) },
    b: { op: os.meta(mcpMeta({ enabled: true, name: 'dup' })).handler(() => ({ ok: true })) },
  };
  await assertRejects(
    () =>
      new McpRegistrar(collidingRouter, { filter: createNetScriptMcpFilter() }).register(
        new McpServer({ name: 'collision', version: '1.0.0' }),
      ),
    TypeError,
    'share the tool name "dup"',
  );
});

// ============================================================================
// Probe M2: RFC 0012 procedure authn/authz/quota parity + B5 bounded outputs
//           (BigInt, Date, cyclic, nested Blob, streaming binary, oversized error data)
// ============================================================================

Deno.test('Probe M2: RFC 0012 auth-before-validation, authz, quota, and bounded MCP output representations', async () => {
  interface Principal {
    readonly subject: string;
    readonly scopes: readonly string[];
  }
  const VERIFIED = new WeakMap<Principal, { serviceId: symbol; expiresAtMs: number; active: () => boolean }>();
  const serviceId = Symbol('orders');
  const otherServiceId = Symbol('billing');
  const TOKENS: Record<string, Principal> = {
    'Bearer alice-read': { subject: 'user:alice', scopes: ['orders:read'] },
  };
  const quotaCounts = new Map<string, number>();
  let authzEvalCount = 0;

  const contract = {
    getOrder: oc
      .meta(routeMeta({ method: 'GET', path: '/orders/{id}' }))
      .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:read'] } }))
      .meta(mcpMeta({ enabled: true }))
      .errors({
        ORDER_LOCKED: { message: 'Order is locked', data: z.object({ orderId: z.string(), detail: z.string().optional() }) },
        UNAUTHORIZED: { message: 'Authentication required' },
        FORBIDDEN: { message: 'Access denied' },
        RATE_LIMITED: { message: 'Too many requests', data: z.object({ retryAfter: z.number() }) },
      })
      .input(z.object({ id: z.string().min(3) }))
      .output(z.object({ id: z.string(), total: z.bigint(), at: z.date() })),
    createOrder: oc
      .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:write'] } }))
      .meta(mcpMeta({ enabled: true }))
      .input(z.object({ sku: z.string() }))
      .output(z.object({ orderId: z.string() })),
    crashDb: oc
      .meta(accessMeta({ authentication: 'none' }))
      .meta(mcpMeta({ enabled: true }))
      .output(z.object({ ok: z.boolean() })),
    badOutput: oc
      .meta(accessMeta({ authentication: 'none' }))
      .meta(mcpMeta({ enabled: true }))
      .output(z.object({ safeField: z.string() })),
    hugePayload: oc
      .meta(accessMeta({ authentication: 'none' }))
      .meta(mcpMeta({ enabled: true, maxResultBytes: 128 }))
      .output(z.object({ body: z.string() })),
    nestedBlob: oc
      .meta(accessMeta({ authentication: 'none' }))
      .meta(mcpMeta({ enabled: true })),
    cyclicOut: oc
      .meta(accessMeta({ authentication: 'none' }))
      .meta(mcpMeta({ enabled: true })),
    streamBlob: oc
      .meta(accessMeta({ authentication: 'none' }))
      .meta(mcpMeta({ enabled: true })),
  };

  const pipelineMiddleware = os
    .$context<{ principal?: Principal; headers?: Readonly<Record<string, string>> }>()
    .middleware(async ({ context, procedure, path, next }) => {
      const access = getAccessMeta(procedure);
      let principal: Principal | undefined;
      if (access?.authentication !== 'none') {
        const candidate = context.principal;
        const brand = candidate ? VERIFIED.get(candidate) : undefined;
        if (candidate && brand && brand.serviceId === serviceId && brand.active() && Date.now() < brand.expiresAtMs) {
          principal = candidate;
        } else {
          const authHeader = context.headers?.['authorization'];
          const matched = authHeader ? TOKENS[authHeader] : undefined;
          if (!matched) throw new ORPCError('UNAUTHORIZED', { message: 'missing-or-invalid-token' });
          principal = Object.freeze({ ...matched });
        }
        authzEvalCount += 1;
        for (const scope of access?.authorization?.scopes ?? []) {
          if (!principal.scopes.includes(scope)) {
            throw new ORPCError('FORBIDDEN', { message: `authz.missing-scope:${scope}` });
          }
        }
      }
      if (principal) {
        const key = `${principal.subject}:${path.join('.')}`;
        const used = (quotaCounts.get(key) ?? 0) + 1;
        quotaCounts.set(key, used);
        if (used > 2) {
          throw new ORPCError('RATE_LIMITED', { message: 'Too many requests', data: { retryAfter: 30 } });
        }
      }
      return await next({ context: { principal } });
    });

  let streamPulledWhenDisabled = 0;
  let streamPulledChunksWhenEnabled = 0;

  const baseImpl = implement(contract)
    .$context<{ principal?: Principal; headers?: Readonly<Record<string, string>> }>();

  const router = baseImpl.use(pipelineMiddleware).router({
    getOrder: baseImpl.getOrder.handler(({ input, errors }) => {
      if (input.id === 'locked') {
        throw errors.ORDER_LOCKED({ data: { orderId: input.id, detail: 'x'.repeat(2_048) } });
      }
      return { id: input.id, total: 99_500n, at: new Date('2026-11-29T00:00:00.000Z') };
    }),
    createOrder: baseImpl.createOrder.handler(({ input }) => ({ orderId: `ord_${input.sku}` })),
    crashDb: baseImpl.crashDb.handler(() => {
      throw new Error('postgres://admin:supersecret@db.acme.example:5432/prod');
    }),
    badOutput: baseImpl.badOutput.handler(() =>
      ({ safeField: 123, secretToken: 'sk_live_leak_999' }) as unknown as { safeField: string }
    ),
    hugePayload: baseImpl.hugePayload.handler(() => ({ body: 'x'.repeat(2048) })),
    nestedBlob: baseImpl.nestedBlob.handler(() => ({
      attachment: new Blob([new Uint8Array(64)], { type: 'application/octet-stream' }),
    })),
    cyclicOut: baseImpl.cyclicOut.handler(() => {
      const a: Record<string, unknown> = { name: 'cycle' };
      a.self = a;
      return a;
    }),
    streamBlob: baseImpl.streamBlob.handler(() =>
      new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            streamPulledWhenDisabled += 1;
            streamPulledChunksWhenEnabled += 1;
            controller.enqueue(new Uint8Array(24));
          },
        },
        { highWaterMark: 0 },
      )
    ),
  });

  const serializer = new OpenAPIJsonSerializer();
  const guardedRegistrar = new McpRegistrar(router, {
    filter: createNetScriptMcpFilter(),
    serializer,
    plugins: [
      createNetScriptOutputGuardPlugin(serializer, {
        maxResultBytes: 512,
        maxProgressEventBytes: 256,
        maxExchangeProgressBytes: 1024,
        defaultMaxProgressEvents: 10,
        allowBinaryResults: false,
        maxBinaryBytes: 32,
        maxTraversalDepth: 16,
      }) as never,
    ],
  });

  const guardedHandler = createMcpHandler(async () => {
    const s = new McpServer({ name: 'orders', version: '1.0.0' });
    await guardedRegistrar.register(s, {
      context: (ctx: ServerContext) => {
        const auth = ctx.http?.req?.headers.get('authorization');
        const cross = ctx.http?.req?.headers.get('x-cross-service');
        let principal: Principal | undefined;
        if (cross === '1') {
          principal = Object.freeze({ subject: 'user:other', scopes: ['orders:read'] });
          VERIFIED.set(principal, { serviceId: otherServiceId, expiresAtMs: Date.now() + 60_000, active: () => true });
        }
        return { principal, headers: auth ? { authorization: auth } : {} };
      },
    });
    return s;
  });

  const callTool = async (name: string, args: Record<string, unknown>, headers?: Record<string, string>) =>
    (await (await guardedHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', { name, arguments: args }, { headers }),
    )).json()) as { result: { isError?: boolean; structuredContent?: unknown; content: Array<{ text: string }> } };

  try {
    // 1. Auth BEFORE Zod validation & cross-service brand rejected fail-closed
    const unauth = await callTool('getOrder', { id: 'a' });
    assertEquals(JSON.parse(unauth.result.content[0].text).code, 'UNAUTHORIZED');
    const cross = await callTool('getOrder', { id: 'ord_1' }, { 'x-cross-service': '1' });
    assertEquals(JSON.parse(cross.result.content[0].text).code, 'UNAUTHORIZED');

    // 2. Scope FORBIDDEN
    const forb = await callTool('createOrder', { sku: 'w' }, { authorization: 'Bearer alice-read' });
    assertEquals(JSON.parse(forb.result.content[0].text).code, 'FORBIDDEN');

    // 3. Oversized defined error `data` truncated cleanly while preserving code/message
    const locked = await callTool('getOrder', { id: 'locked' }, { authorization: 'Bearer alice-read' });
    const lockedJson = JSON.parse(locked.result.content[0].text);
    assertEquals(lockedJson.code, 'ORDER_LOCKED');
    assertEquals(lockedJson.data.truncated, true);
    assert(lockedJson.data.originalBytes > 512);

    // 4. BigInt + Date serialize cleanly through OpenAPIJsonSerializer & count exactly 1 authz eval
    const beforeAuthz = authzEvalCount;
    const ok2 = await callTool('getOrder', { id: 'ord_200' }, { authorization: 'Bearer alice-read' });
    assertEquals(ok2.result.isError, undefined);
    assertEquals(ok2.result.structuredContent, {
      id: 'ord_200',
      total: '99500',
      at: '2026-11-29T00:00:00.000Z',
    });
    assertEquals(authzEvalCount - beforeAuthz, 1);

    // 5. Quota RATE_LIMITED on call 3
    const lim3 = await callTool('getOrder', { id: 'ord_300' }, { authorization: 'Bearer alice-read' });
    assertEquals(JSON.parse(lim3.result.content[0].text).code, 'RATE_LIMITED');

    // 6. Uncaught error + output validation + cyclic object sanitized without leaking internals
    const crash = await callTool('crashDb', {});
    assertEquals(JSON.parse(crash.result.content[0].text).message, 'Internal Server Error');
    assert(!crash.result.content[0].text.includes('supersecret'));
    const badOut = await callTool('badOutput', {});
    assertEquals(JSON.parse(badOut.result.content[0].text).code, 'INTERNAL_SERVER_ERROR');
    assert(!badOut.result.content[0].text.includes('sk_live_leak_999'));
    const cyc = await callTool('cyclicOut', {});
    assertEquals(JSON.parse(cyc.result.content[0].text).code, 'INTERNAL_SERVER_ERROR');

    // 7. Per-tool maxResultBytes & allowBinaryResults: false (rejects nested Blob & stream BEFORE pulling!)
    const huge = await callTool('hugePayload', {});
    assertEquals(JSON.parse(huge.result.content[0].text).code, 'TOOL_RESULT_TOO_LARGE');
    const nBlob = await callTool('nestedBlob', {});
    assertEquals(JSON.parse(nBlob.result.content[0].text).code, 'TOOL_BINARY_RESULT_DISABLED');
    streamPulledWhenDisabled = 0;
    const sBlob = await callTool('streamBlob', {});
    assertEquals(JSON.parse(sBlob.result.content[0].text).code, 'TOOL_BINARY_RESULT_DISABLED');
    assertEquals(streamPulledWhenDisabled, 0, 'Stream must be cancelled before reading any bytes when binary disabled');
  } finally {
    await guardedHandler.close();
  }

  // 8. When allowBinaryResults: true, incremental stream reader aborts as soon as bytes > maxBinaryBytes (32)
  streamPulledChunksWhenEnabled = 0;
  const binaryRegistrar = new McpRegistrar(router, {
    filter: createNetScriptMcpFilter(),
    serializer,
    plugins: [
      createNetScriptOutputGuardPlugin(serializer, {
        maxResultBytes: 512,
        maxProgressEventBytes: 256,
        maxExchangeProgressBytes: 1024,
        defaultMaxProgressEvents: 10,
        allowBinaryResults: true,
        maxBinaryBytes: 32,
        maxTraversalDepth: 16,
      }) as never,
    ],
  });
  const binaryHandler = createMcpHandler(async () => {
    const s = new McpServer({ name: 'orders-bin', version: '1.0.0' });
    await binaryRegistrar.register(s, { context: {} });
    return s;
  });
  try {
    const overStream = (await (await binaryHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', { name: 'streamBlob', arguments: {} }),
    )).json()) as { result: { content: Array<{ text: string }> } };
    assertEquals(JSON.parse(overStream.result.content[0].text).code, 'TOOL_BINARY_RESULT_TOO_LARGE');
    assertEquals(streamPulledChunksWhenEnabled, 2, 'Stream must stop reading at 48 bytes (> 32 byte cap)');
  } finally {
    await binaryHandler.close();
  }
});

// ============================================================================
// Probe M3: Real Hono + CORS preflight + exact Origin/Host + HTTP method/batch
//           matrix + pre-authn cookie-sink + SSE scope transfer & Deno.serve
// ============================================================================

Deno.test('Probe M3: real Hono middleware, CORS preflight, method/batch/listen gates, cookie sink, and Deno.serve delayed SSE scope', async () => {
  interface Principal {
    readonly subject: string;
    readonly scopes: readonly string[];
  }
  const VERIFIED = new WeakMap<Principal, { active: () => boolean }>();
  let authCalls = 0;
  let fallbackAuthCalls = 0;
  let toolExecutions = 0;

  const contract = {
    publicPing: oc
      .meta(accessMeta({ authentication: 'none' }))
      .meta(mcpMeta({ enabled: true }))
      .output(z.object({ pong: z.boolean() })),
    slowStep: oc
      .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:read'] } }))
      .meta(mcpMeta({ enabled: true }))
      .output(eventIterator(z.object({ step: z.number(), subject: z.string() }))),
  };
  const baseImpl = implement(contract).$context<{ principal?: Principal }>();
  const router = baseImpl
    .use(async ({ context, procedure, next }) => {
      const access = getAccessMeta(procedure);
      if (access?.authentication === 'none') {
        return await next({ context: { principal: undefined as Principal | undefined } });
      }
      const p = context.principal;
      if (p && VERIFIED.get(p)?.active()) {
        return await next({ context: { principal: p as Principal | undefined } });
      }
      fallbackAuthCalls += 1;
      throw new ORPCError('UNAUTHORIZED', { message: 'scope-ended-before-tool' });
    })
    .router({
      publicPing: baseImpl.publicPing.handler(() => {
        toolExecutions += 1;
        return { pong: true };
      }),
      slowStep: baseImpl.slowStep.handler(async function* ({ context }) {
        toolExecutions += 1;
        await new Promise((r) => setTimeout(r, 15));
        yield { step: 1, subject: context.principal!.subject };
        await new Promise((r) => setTimeout(r, 15));
        yield { step: 2, subject: context.principal!.subject };
      }),
    });

  const registrar = new McpRegistrar(router, { filter: createNetScriptMcpFilter() });

  // Build real Hono app mirroring NetScript's exact middleware order:
  // 1. Hono CORS (outermost, short-circuits OPTIONS preflight cleanly)
  // 2. Pre-authn MCP guards (method 405, Host 403, exact Origin 403, batch 400, subscriptions/listen -32601)
  // 3. Pre-authenticator cookie-sink check + Hono authn middleware with stream scope transfer
  // 4. createMcpHandler.fetch(req, { authInfo }) with WeakMap<AuthInfo, Principal>
  const authInfoPrincipals = new WeakMap<AuthInfo, Principal>();
  const requestIdentitySet = new WeakSet<Request>();
  let legacySawOriginalRequestIdentity: boolean | undefined;
  let scopeEndCount = 0;

  const mcpHandler = createMcpHandler(
    async (reqCtx) => {
      if (reqCtx.era === 'legacy' && reqCtx.requestInfo) {
        legacySawOriginalRequestIdentity = requestIdentitySet.has(reqCtx.requestInfo);
      }
      const s = new McpServer({ name: 'orders', version: '1.0.0' });
      const p = reqCtx.authInfo ? authInfoPrincipals.get(reqCtx.authInfo) : undefined;
      await registrar.register(s, {
        context: (ctx: ServerContext) => ({
          principal: (ctx.http?.authInfo ? authInfoPrincipals.get(ctx.http.authInfo) : undefined) ?? p,
        }),
      });
      return s;
    },
    { responseMode: 'auto', legacy: 'stateless', keepAliveMs: 0 },
  );

  const ALLOWED_EXACT_ORIGINS = new Set(['https://app.acme.example', 'http://localhost:3000']);
  const authenticator = {
    mayEmitSetCookies: false,
    authenticate(authHeader: string | null): Principal | null {
      authCalls += 1;
      if (authHeader === 'Bearer valid-token') {
        return Object.freeze({ subject: 'user:alice', scopes: ['orders:read'] });
      }
      return null;
    },
  };

  const app = new Hono();
  app.use(
    '*',
    cors({
      origin: (origin) => (ALLOWED_EXACT_ORIGINS.has(origin) ? origin : null),
      allowMethods: ['POST', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'MCP-Protocol-Version', 'Mcp-Method', 'Mcp-Name'],
      credentials: true,
    }),
  );

  app.all('/api/mcp', async (c) => {
    const req = c.req.raw;
    // 1. Method gate (stateless POST only; OPTIONS already handled by Hono CORS)
    if (req.method !== 'POST') {
      return c.json({ error: 'method_not_allowed' }, 405, { Allow: 'POST, OPTIONS' });
    }
    // 2. Host DNS-rebinding gate
    const hostReject = hostHeaderValidationResponse(req, [...localhostAllowedHostnames(), 'orders.acme.example']);
    if (hostReject) return hostReject;
    // 3. Exact Origin gate (port + scheme exact; rejects empty/null/wrong-port; passes absent Origin for non-browser)
    const originHeader = req.headers.get('origin');
    if (originHeader !== null && !ALLOWED_EXACT_ORIGINS.has(originHeader)) {
      return c.json({ jsonrpc: '2.0', error: { code: -32000, message: 'Forbidden Origin' }, id: null }, 403);
    }
    // 4. Pre-authenticator cookie-sink check BEFORE authenticate()
    const hasCookie = Boolean(req.headers.get('cookie')?.trim());
    if (authenticator.mayEmitSetCookies || hasCookie) {
      return c.json({ error: 'authn.set-cookies-sink-required' }, 503);
    }
    // 5. Reject legacy JSON-RPC batch arrays and out-of-scope subscriptions/listen BEFORE handler
    const parsed = await req.clone().json().catch(() => undefined);
    if (Array.isArray(parsed)) {
      return c.json({ jsonrpc: '2.0', error: { code: -32600, message: 'MCP_BATCH_UNSUPPORTED' }, id: null }, 400);
    }
    if (parsed && typeof parsed === 'object' && (parsed as Record<string, unknown>).method === 'subscriptions/listen') {
      return c.json(
        {
          jsonrpc: '2.0',
          error: { code: -32601, message: 'Method not found: subscriptions/listen' },
          id: (parsed as Record<string, unknown>).id ?? null,
        },
        200,
      );
    }
    // 6. HTTP-edge authn ('service-default') with exchange-scoped RequestPrincipalScope transfer
    const principal = authenticator.authenticate(req.headers.get('authorization'));
    if (!principal) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    let scopeActive = true;
    let ended = false;
    const endScope = () => {
      if (ended) return;
      ended = true;
      scopeActive = false;
      scopeEndCount += 1;
      VERIFIED.delete(principal);
      authInfoPrincipals.delete(authInfo);
    };
    const authInfo: AuthInfo = {
      token: 'netscript-verified-exchange',
      clientId: principal.subject,
      scopes: [...principal.scopes],
    };
    VERIFIED.set(principal, { active: () => scopeActive });
    authInfoPrincipals.set(authInfo, principal);
    requestIdentitySet.add(req);
    req.signal.addEventListener('abort', endScope, { once: true });

    try {
      const rawResponse = await mcpHandler.fetch(req, { authInfo });
      if (rawResponse.headers.get('content-type')?.includes('text/event-stream') && rawResponse.body) {
        const reader = rawResponse.body.getReader();
        const wrapped = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              const { done, value } = await reader.read();
              if (done) {
                endScope();
                controller.close();
              } else {
                controller.enqueue(value);
              }
            } catch (err) {
              endScope();
              controller.error(err);
            }
          },
          async cancel(reason) {
            try {
              await reader.cancel(reason);
            } finally {
              endScope();
            }
          },
        });
        return new Response(wrapped, {
          status: rawResponse.status,
          statusText: rawResponse.statusText,
          headers: rawResponse.headers,
        });
      }
      endScope();
      return rawResponse;
    } catch (err) {
      endScope();
      throw err;
    }
  });

  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen() {} }, (req) => app.fetch(req));
  const baseUrl = `http://127.0.0.1:${server.addr.port}/api/mcp`;

  try {
    // 1. CORS OPTIONS preflight short-circuits with 204, 0 authn, 0 tool executions
    const preflight = await fetch(baseUrl, {
      method: 'OPTIONS',
      headers: {
        origin: 'https://app.acme.example',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization, content-type',
      },
    });
    assertEquals(preflight.status, 204);
    assertEquals(preflight.headers.get('access-control-allow-origin'), 'https://app.acme.example');
    assertEquals(authCalls, 0);
    assertEquals(toolExecutions, 0);

    // 2. GET & DELETE return 405 Method Not Allowed
    assertEquals((await fetch(baseUrl, { method: 'GET' })).status, 405);
    assertEquals((await fetch(baseUrl, { method: 'DELETE' })).status, 405);

    // 3. Exact Origin port mismatch (`http://localhost:9999`) & empty Origin rejected with 403!
    const badPortOrigin = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:9999' },
      body: '{}',
    });
    assertEquals(badPortOrigin.status, 403);
    await badPortOrigin.body?.cancel();

    const nullOrigin = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'null' },
      body: '{}',
    });
    assertEquals(nullOrigin.status, 403);
    await nullOrigin.body?.cancel();

    // 4. Pre-authenticator cookie-sink rejection: 503 BEFORE calling authenticate()!
    const cookieRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'session=refresh-once' },
      body: '{}',
    });
    assertEquals(cookieRes.status, 503);
    await cookieRes.body?.cancel();
    assertEquals(authCalls, 0, 'authenticate() must NOT run when cookie-sink pre-check fails');

    // 5. Legacy JSON-RPC batch rejected fail-closed with 400; subscriptions/listen rejected -32601
    const batchRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
      body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }]),
    });
    assertEquals(batchRes.status, 400);
    await batchRes.body?.cancel();

    const listenRes = await fetch(
      makeModernMcpRequest(baseUrl, 'subscriptions/listen', {}, { headers: { authorization: 'Bearer valid-token' } }),
    );
    const listenJson = await listenRes.json() as { error: { code: number } };
    assertEquals(listenJson.error.code, -32601);

    // 6. Delayed successful modern 2026-07-28 SSE over LIVE Deno.serve + real Hono scope transfer
    scopeEndCount = 0;
    const sseRes = await fetch(
      makeModernMcpRequest(baseUrl, 'tools/call', { name: 'slowStep', arguments: {} }, {
        headers: { authorization: 'Bearer valid-token' },
        meta: { progressToken: 'p-live-sse' },
      }),
    );
    assertEquals(sseRes.status, 200);
    assertStringIncludes(sseRes.headers.get('content-type') ?? '', 'text/event-stream');
    const sseFrames = await parseSseJsonMessages(sseRes);
    assertEquals(sseFrames.filter((m) => m.method === 'notifications/progress').length, 2);
    const term = sseFrames.find((m) => m.id === 1) as { result: { structuredContent: unknown; isError?: boolean } };
    assertEquals(term.result.isError, undefined);
    assertEquals(term.result.structuredContent, { step: 2, subject: 'user:alice' });
    assertEquals(fallbackAuthCalls, 0);
    // Allow Deno server stream finalizer tick, then verify strictly 1× scope revocation!
    await new Promise((r) => setTimeout(r, 10));
    assertEquals(scopeEndCount, 1, 'RequestPrincipalScope must be revoked strictly once');

    // 7. Legacy 2025-11-25 stateless call over live Deno.serve proves request.clone() + AuthInfo identity bridge
    const legacyRes = await fetch(
      makeLegacyMcpRequest(baseUrl, 'tools/call', { name: 'slowStep', arguments: {} }, {
        headers: { authorization: 'Bearer valid-token' },
      }),
    );
    const legacyFrames = await parseSseJsonMessages(legacyRes);
    const legacyTerm = legacyFrames.find((m) => m.id === 1) as { result: { structuredContent: unknown } };
    assertEquals(legacySawOriginalRequestIdentity, false);
    assertEquals(legacyTerm.result.structuredContent, { step: 2, subject: 'user:alice' });
    assertEquals(fallbackAuthCalls, 0);

    // 8. Modern server/discover succeeds after authn
    const discRes = await fetch(
      makeModernMcpRequest(baseUrl, 'server/discover', {}, { headers: { authorization: 'Bearer valid-token' } }),
    );
    assertEquals(discRes.status, 200);
    const discJson = await discRes.json() as { result: { supportedVersions: string[] } };
    assert(discJson.result.supportedVersions.includes('2026-07-28'));
  } finally {
    await mcpHandler.close();
    await server.shutdown();
  }
});

// ============================================================================
// Probe M4: Progress bounds (with/without progressToken, oversized early/final),
//           empty-iterator guard, non-coop unary timeout race, Deno HTTP abort,
//           AND NetScript unified shutdown across BOTH modern 2026 & legacy 2025
// ============================================================================

Deno.test('Probe M4: progress/empty/unary bounds, live Deno HTTP abort, and unified modern+legacy shutdown drain', async () => {
  const serializer = new OpenAPIJsonSerializer();
  let nonCoopUnaryTimer: ReturnType<typeof setTimeout> | undefined;
  let infiniteCleanupCount = 0;

  const router = {
    emptyStream: os
      .meta(mcpMeta({ enabled: true }))
      .output(eventIterator(z.object({ done: z.boolean() })))
      .handler(async function* () {}),
    oversizedEarlyProgress: os
      .meta(mcpMeta({ enabled: true }))
      .handler(async function* () {
        yield { chunk: 'x'.repeat(500) };
        yield { ok: true };
      }),
    infiniteNoToken: os
      .meta(mcpMeta({ enabled: true, maxProgressEvents: 3 }))
      .handler(async function* () {
        let i = 0;
        try {
          while (true) yield { i: ++i };
        } finally {
          infiniteCleanupCount += 1;
        }
      }),
    nonCoopUnary: os
      .meta(mcpMeta({ enabled: true }))
      .handler(async () => {
        await new Promise<void>((resolve) => {
          nonCoopUnaryTimer = setTimeout(resolve, 60_000);
        });
        return { ok: true };
      }),
  };

  // Race unary calls against TimeoutHandlerPlugin's aborted signal so non-cooperative unary handlers never hang MCP!
  const unaryTimeoutRacePlugin = {
    name: 'netscript-unary-timeout-race',
    init(options: Record<string, unknown>) {
      const existingClient = (options.clientInterceptors as Array<(...a: unknown[]) => unknown>) ?? [];
      return {
        ...options,
        clientInterceptors: [
          ...existingClient,
          async (opts: { signal?: AbortSignal; next: () => Promise<unknown> }) => {
            const sig = opts.signal;
            if (!sig) return await opts.next();
            if (sig.aborted) throw new ORPCError('TIMEOUT', { message: 'Request timed out' });
            return await new Promise((resolve, reject) => {
              const onAbort = () => reject(new ORPCError('TIMEOUT', { message: 'Request timed out' }));
              sig.addEventListener('abort', onAbort, { once: true });
              opts.next().then(
                (v) => {
                  sig.removeEventListener('abort', onAbort);
                  resolve(v);
                },
                (e) => {
                  sig.removeEventListener('abort', onAbort);
                  reject(e);
                },
              );
            });
          },
        ],
      };
    },
  };

  const guardedRegistrar = new McpRegistrar(router, {
    filter: createNetScriptMcpFilter(),
    serializer,
    plugins: [
      createNetScriptOutputGuardPlugin(serializer, {
        maxResultBytes: 512,
        maxProgressEventBytes: 128,
        maxExchangeProgressBytes: 1024,
        defaultMaxProgressEvents: 5,
        allowBinaryResults: false,
        maxBinaryBytes: 64,
        maxTraversalDepth: 16,
      }) as never,
      unaryTimeoutRacePlugin as never,
      new SignalSyncHandlerPlugin(),
      new TimeoutHandlerPlugin({ timeout: 80, streamingTimeout: 80 }),
    ],
  });
  const handler = createMcpHandler(async () => {
    const s = new McpServer({ name: 'bounds', version: '1.0.0' });
    await guardedRegistrar.register(s);
    return s;
  }, { keepAliveMs: 0 });

  try {
    // 1. Empty iterator mapped cleanly to TOOL_EMPTY_STREAM_RESULT
    const emptyJson = (await (await handler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', { name: 'emptyStream', arguments: {} }),
    )).json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
    assertEquals(emptyJson.result.isError, true);
    assertEquals(JSON.parse(emptyJson.result.content[0].text).code, 'TOOL_EMPTY_STREAM_RESULT');

    // 2. Oversized early progress yield rejected immediately
    const earlyJson = (await (await handler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', { name: 'oversizedEarlyProgress', arguments: {} }),
    )).json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
    assertEquals(JSON.parse(earlyJson.result.content[0].text).code, 'TOOL_PROGRESS_EVENT_TOO_LARGE');

    // 3. Infinite iterator WITHOUT progressToken STILL bounded by maxProgressEvents & runs finally!
    const infJson = (await (await handler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', { name: 'infiniteNoToken', arguments: {} }),
    )).json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
    assertEquals(JSON.parse(infJson.result.content[0].text).code, 'TOOL_PROGRESS_LIMIT_EXCEEDED');
    assertEquals(infiniteCleanupCount, 1);

    // 4. Non-cooperative unary handler bounded by unaryTimeoutRacePlugin (~80ms instead of 60s)
    const t0 = performance.now();
    const unaryJson = (await (await handler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', { name: 'nonCoopUnary', arguments: {} }),
    )).json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
    const unaryMs = performance.now() - t0;
    assertEquals(JSON.parse(unaryJson.result.content[0].text).code, 'TIMEOUT');
    assert(unaryMs < 2_000, `Expected unary timeout << 2s, got ${unaryMs}ms`);
  } finally {
    if (nonCoopUnaryTimer !== undefined) clearTimeout(nonCoopUnaryTimer);
    await handler.close();
  }

  // 5. NetScript-owned activeExchanges registry shuts down BOTH modern 2026 AND legacy 2025 SSE calls + live Deno cancel
  const legacyStarted = Promise.withResolvers<void>();
  const legacyCleaned = Promise.withResolvers<void>();
  const liveStarted = Promise.withResolvers<void>();
  const liveAborted = Promise.withResolvers<void>();
  const liveCleaned = Promise.withResolvers<void>();
  let liveAbortAt: number | undefined;

  const drainRouter = {
    waitLegacy: os.meta(mcpMeta({ enabled: true })).handler(async function* ({ signal }) {
      try {
        yield { phase: 'legacy-running' };
        legacyStarted.resolve();
        await new Promise<void>((resolve) => {
          if (signal?.aborted) return resolve();
          signal?.addEventListener('abort', () => resolve(), { once: true });
        });
      } finally {
        legacyCleaned.resolve();
      }
    }),
    waitLive: os.meta(mcpMeta({ enabled: true })).handler(async function* ({ signal }) {
      try {
        yield { phase: 'live-running' };
        liveStarted.resolve();
        await new Promise<void>((resolve) => {
          if (signal?.aborted) return resolve();
          signal?.addEventListener('abort', () => {
            liveAbortAt = performance.now();
            liveAborted.resolve();
            resolve();
          }, { once: true });
        });
      } finally {
        liveCleaned.resolve();
      }
    }),
  };

  const activeServers = new Set<McpServer>();
  let closing = false;
  const drainRegistrar = new McpRegistrar(drainRouter, {
    filter: createNetScriptMcpFilter(),
    plugins: [new SignalSyncHandlerPlugin()],
  });
  const drainHandler = createMcpHandler(async () => {
    const s = new McpServer({ name: 'drain', version: '1.0.0' });
    await drainRegistrar.register(s);
    // Fence async-factory stragglers if stop() ran while register() awaited!
    if (closing) {
      await s.close().catch(() => {});
      throw new Error('service-closing');
    }
    activeServers.add(s);
    return s;
  }, { legacy: 'stateless', keepAliveMs: 0 });

  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen() {} }, (req) => drainHandler.fetch(req));
  const url = `http://127.0.0.1:${server.addr.port}/api/mcp`;

  try {
    // 5a. Live Deno 2.9.8 HTTP SSE client disconnect latency
    const ac = new AbortController();
    const res = await fetch(
      makeModernMcpRequest(url, 'tools/call', { name: 'waitLive', arguments: {} }, {
        signal: ac.signal,
        meta: { progressToken: 'p-live' },
      }),
    );
    const reader = res.body!.getReader();
    await reader.read();
    await liveStarted.promise;
    const cancelSentAt = performance.now();
    ac.abort('client-disconnected');
    await reader.cancel('client-disconnected').catch(() => {});
    await Promise.all([liveAborted.promise, liveCleaned.promise]);
    const cancelMs = Math.round(((liveAbortAt ?? cancelSentAt) - cancelSentAt) * 10) / 10;
    console.log(`[Probe M4] Live Deno 2.9.8 SSE cancel latencyMs=${cancelMs}`);

    // 5b. Legacy 2025-11-25 SSE call closed cleanly by NetScript's unified `activeServers` registry
    const legacyRes = await drainHandler.fetch(
      makeLegacyMcpRequest('http://localhost/api/mcp', 'tools/call', { name: 'waitLegacy', arguments: {} }, {
        meta: { progressToken: 'p-legacy' },
      }),
    );
    const legacyReader = legacyRes.body!.getReader();
    await legacyReader.read();
    await legacyStarted.promise;

    // Unified NetScript shutdown closes BOTH modern handler AND tracked legacy servers
    closing = true;
    await drainHandler.close();
    await Promise.all([...activeServers].map((s) => s.close().catch(() => {})));
    activeServers.clear();
    await legacyCleaned.promise;
    await legacyReader.cancel().catch(() => {});
  } finally {
    await drainHandler.close().catch(() => {});
    await server.shutdown();
  }
});

// ============================================================================
// Probe M5: Pre-span routingInterceptor trace-parent precedence (_meta vs HTTP
//           fallback vs malformed + baggage scrub) & per-pull ALS detachment
// ============================================================================

Deno.test('Probe M5: pre-span routingInterceptor trace precedence, HTTP fallback, malformed scrub, and per-pull ALS isolation', async () => {
  interface RecordedSpan {
    name: string;
    traceId: string;
    parentSpanId?: string;
    attributes: Record<string, unknown>;
    ended: boolean;
  }
  const recordedSpans: RecordedSpan[] = [];
  const W3C_TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;

  function parseValidTraceparent(tp: unknown): SpanContext | undefined {
    if (typeof tp !== 'string') return undefined;
    const m = W3C_TRACEPARENT_RE.exec(tp);
    if (!m) return undefined;
    if (m[1] === '0'.repeat(32) || m[2] === '0'.repeat(16)) return undefined;
    return { traceId: m[1], spanId: m[2], traceFlags: parseInt(m[3], 16), isRemote: true };
  }

  const w3cPropagator = {
    fields: () => ['traceparent', 'tracestate'],
    inject() {},
    extract(ctx: OtelContext, carrier: Record<string, unknown>, getter: { get: (c: Record<string, unknown>, k: string) => unknown }): OtelContext {
      const parsed = parseValidTraceparent(getter.get(carrier, 'traceparent'));
      return parsed ? trace.setSpanContext(ctx, parsed) : ctx;
    },
  };

  let spanSeq = 1;
  const makeFakeTracer = (): Tracer => {
    const startSpan = (name: string, options?: { attributes?: Record<string, unknown> }, ctx?: OtelContext): Span => {
      const parentCtx = trace.getSpanContext(ctx ?? otelContext.active());
      const traceId = parentCtx?.traceId ?? '0'.repeat(32);
      const spanId = String(spanSeq++).padStart(16, '0');
      const rec: RecordedSpan = {
        name,
        traceId,
        parentSpanId: parentCtx?.spanId,
        attributes: { ...(options?.attributes ?? {}) },
        ended: false,
      };
      recordedSpans.push(rec);
      const spanContext: SpanContext = { traceId, spanId, traceFlags: 1 };
      const span = {
        spanContext: () => spanContext,
        setAttribute(k: string, v: unknown) { rec.attributes[k] = v; return span; },
        setAttributes(attrs: Record<string, unknown>) { Object.assign(rec.attributes, attrs); return span; },
        addEvent() { return span; },
        addLink() { return span; },
        addLinks() { return span; },
        setStatus(s: { code: SpanStatusCode }) { rec.attributes['status.code'] = s.code; return span; },
        updateName(n: string) { rec.name = n; return span; },
        end() { rec.ended = true; },
        isRecording: () => !rec.ended,
        recordException() {},
      };
      return span as unknown as Span;
    };
    return {
      startSpan,
      startActiveSpan(name: string, ...args: unknown[]) {
        const fn = args[args.length - 1] as (s: Span) => unknown;
        const span = startSpan(name);
        return otelContext.with(trace.setSpan(otelContext.active(), span), () => fn(span));
      },
    } as unknown as Tracer;
  };

  const otelAls = new AsyncLocalStorage<OtelContext>();
  otelContext.setGlobalContextManager({
    active: () => otelAls.getStore() ?? ROOT_CONTEXT,
    with<A extends unknown[], F extends (...args: A) => ReturnType<F>>(
      ctx: OtelContext,
      fn: F,
      thisArg?: ThisParameterType<F>,
      ...args: A
    ): ReturnType<F> {
      return otelAls.run(ctx, () => fn.apply(thisArg, args));
    },
    bind<T>(_ctx: OtelContext, target: T): T { return target; },
    enable() { return this; },
    disable() { return this; },
  });
  propagation.setGlobalPropagator(w3cPropagator as never);
  trace.setGlobalTracerProvider({ getTracer: () => makeFakeTracer() } as TracerProvider);

  const instrumentation = new ORPCInstrumentation();
  instrumentation.enable();

  const callerAls = new AsyncLocalStorage<string>();
  const cleanSnapshot = AsyncLocalStorage.snapshot();

  const observations: Array<{ traceId?: string; als?: string; baggagePresent?: boolean }> = [];
  const pullObservations: Array<{ pull: number; traceId?: string; als?: string }> = [];

  const router = {
    orders: {
      lookup: os
        .meta(mcpMeta({ enabled: true, name: 'lookup_order' }))
        .input(z.object({ orderId: z.string(), secretNote: z.string().optional() }))
        .handler(({ input }) => {
          observations.push({
            traceId: trace.getSpanContext(otelContext.active())?.traceId,
            als: callerAls.getStore(),
          });
          return { orderId: input.orderId, ok: true };
        }),
      streamLookup: os
        .meta(mcpMeta({ enabled: true, name: 'stream_lookup' }))
        .handler(async function* () {
          pullObservations.push({
            pull: 1,
            traceId: trace.getSpanContext(otelContext.active())?.traceId,
            als: callerAls.getStore(),
          });
          yield { tick: 1 };
          await new Promise((r) => setTimeout(r, 5));
          pullObservations.push({
            pull: 2,
            traceId: trace.getSpanContext(otelContext.active())?.traceId,
            als: callerAls.getStore(),
          });
          yield { tick: 2 };
        }),
    },
  };

  // NetScript routingInterceptor runs BEFORE TracingHandlerPlugin:
  // 1. Validates _meta.traceparent; valid _meta takes precedence over HTTP parent
  // 2. Absent/malformed _meta.traceparent falls back to captured HTTP OTel context
  // 3. Strips untrusted baggage headers
  // 4. Detaches ambient caller ALS via cleanSnapshot AND wraps AsyncIteratorObject per-pull!
  const mcpTelemetryPlugin = {
    name: 'netscript-mcp-telemetry',
    order: 1000, // runs ahead of TracingHandlerPlugin!
    init(options: Record<string, unknown>) {
      const existingRouting = (options.routingInterceptors as Array<(...a: unknown[]) => unknown>) ?? [];
      const existingClient = (options.clientInterceptors as Array<(...a: unknown[]) => unknown>) ?? [];
      return {
        ...options,
        routingInterceptors: [
          async (opts: {
            context: { httpOtelContext?: OtelContext };
            request: { headers: Record<string, string | string[] | undefined> };
            next: (o?: unknown) => Promise<unknown>;
          }) => {
            const rawMetaTp = opts.request.headers['traceparent'];
            const validMetaSpan = parseValidTraceparent(rawMetaTp);
            // Strip malformed traceparent & untrusted baggage before ORPCInstrumentation sees headers!
            const sanitizedHeaders = { ...opts.request.headers };
            delete sanitizedHeaders['baggage'];
            if (!validMetaSpan) {
              delete sanitizedHeaders['traceparent'];
              delete sanitizedHeaders['tracestate'];
            }
            const resolvedParentCtx = validMetaSpan
              ? trace.setSpanContext(ROOT_CONTEXT, validMetaSpan)
              : (opts.context.httpOtelContext ?? ROOT_CONTEXT);
            return await cleanSnapshot(() =>
              otelContext.with(resolvedParentCtx, () =>
                opts.next({ ...opts, request: { ...opts.request, headers: sanitizedHeaders } })
              )
            );
          },
          ...existingRouting,
        ],
        clientInterceptors: [
          ...existingClient,
          async (opts: {
            procedure: AnyProcedure;
            path: string[];
            input: unknown;
            next: () => Promise<unknown>;
          }) => {
            const span = trace.getActiveSpan();
            const toolName = getMcpToolMeta(opts.procedure)?.name ?? opts.path.join('_');
            const argKeys = opts.input && typeof opts.input === 'object' && !Array.isArray(opts.input)
              ? Object.keys(opts.input as Record<string, unknown>).sort()
              : [];
            span?.setAttributes({
              'mcp.method.name': 'tools/call',
              'gen_ai.operation.name': 'execute_tool',
              'gen_ai.tool.name': toolName,
              'netscript.rpc.transport': 'mcp',
              'rpc.method': opts.path.join('.'),
              'netscript.mcp.arg_keys': argKeys,
            });
            const activeCtx = otelContext.active();
            const out = await opts.next();
            if (out !== null && typeof out === 'object' && Symbol.asyncIterator in out) {
              const source = out as AsyncIteratorObject<unknown>;
              return (async function* () {
                try {
                  while (true) {
                    const step = await cleanSnapshot(() => otelContext.with(activeCtx, () => source.next()));
                    if (step.done) break;
                    yield step.value;
                  }
                } finally {
                  await source.return?.();
                }
              })();
            }
            return out;
          },
        ],
      };
    },
  };

  const registrar = new McpRegistrar(router, {
    filter: createNetScriptMcpFilter(),
    plugins: [mcpTelemetryPlugin as never],
  });

  const httpTraceId = '11111111111111111111111111111111';
  const metaTraceId = '4bf92f3577b34da6a3ce929d0e0e4736';
  const httpParentCtx = trace.setSpanContext(ROOT_CONTEXT, {
    traceId: httpTraceId,
    spanId: '2222222222222222',
    traceFlags: 1,
    isRemote: true,
  });

  const capturedContexts = new WeakMap<AuthInfo, OtelContext>();
  const handler = createMcpHandler(async (reqCtx) => {
    const s = new McpServer({ name: 'orders', version: '1.0.0' });
    const httpOtelContext = reqCtx.authInfo ? capturedContexts.get(reqCtx.authInfo) : undefined;
    await registrar.register(s, { context: () => ({ httpOtelContext }) });
    return s;
  }, { keepAliveMs: 0 });

  async function invokeUnderHttpSpan(req: Request) {
    const authInfo: AuthInfo = { token: 'trace-probe', clientId: 'probe', scopes: [] };
    return await callerAls.run('poisoned-caller-tenant', () =>
      otelContext.with(httpParentCtx, () => {
        capturedContexts.set(authInfo, otelContext.active());
        return handler.fetch(req, { authInfo });
      })
    );
  }

  try {
    // Case A: Valid _meta.traceparent overrides conflicting HTTP traceparent & records keys-only (no secretNote value!)
    await (await invokeUnderHttpSpan(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'lookup_order',
        arguments: { orderId: 'ord_1', secretNote: 'TOP_SECRET_VALUE' },
      }, {
        meta: {
          [TRACEPARENT_META_KEY]: `00-${metaTraceId}-00f067aa0ba902b7-01`,
          [BAGGAGE_META_KEY]: 'tenant=spoofed-admin',
        },
      }),
    )).json();
    assertEquals(observations[0], { traceId: metaTraceId, als: undefined });

    // Case B: Absent _meta.traceparent falls back cleanly to active HTTP span parent!
    await (await invokeUnderHttpSpan(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'lookup_order',
        arguments: { orderId: 'ord_2' },
      }),
    )).json();
    assertEquals(observations[1], { traceId: httpTraceId, als: undefined });

    // Case C: Malformed _meta.traceparent ignored -> falls back cleanly to active HTTP span parent!
    await (await invokeUnderHttpSpan(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'lookup_order',
        arguments: { orderId: 'ord_3' },
      }, { meta: { [TRACEPARENT_META_KEY]: 'not-a-valid-traceparent' } }),
    )).json();
    assertEquals(observations[2], { traceId: httpTraceId, als: undefined });

    // Case D: Per-pull ALS isolation across AsyncIteratorObject tool
    const streamRes = await invokeUnderHttpSpan(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'stream_lookup',
        arguments: {},
      }, { meta: { progressToken: 'p-als' } }),
    );
    await parseSseJsonMessages(streamRes);
    assertEquals(pullObservations, [
      { pull: 1, traceId: httpTraceId, als: undefined },
      { pull: 2, traceId: httpTraceId, als: undefined },
    ]);

    // Verify span recorded keys-only (`['orderId', 'secretNote']`) and NEVER `TOP_SECRET_VALUE`!
    const metaSpan = recordedSpans.find(
      (s) => s.traceId === metaTraceId && s.attributes['gen_ai.tool.name'] === 'lookup_order',
    );
    assert(metaSpan !== undefined);
    assertEquals(metaSpan.attributes['mcp.method.name'], 'tools/call');
    assertEquals(metaSpan.attributes['gen_ai.operation.name'], 'execute_tool');
    assertEquals(metaSpan.attributes['netscript.rpc.transport'], 'mcp');
    assertEquals(metaSpan.attributes['rpc.method'], 'orders.lookup');
    assertEquals(metaSpan.attributes['netscript.mcp.arg_keys'], ['orderId', 'secretNote']);
    assert(!JSON.stringify(metaSpan.attributes).includes('TOP_SECRET_VALUE'));
    assertMatch(`00-${metaTraceId}-00f067aa0ba902b7-01`, W3C_TRACEPARENT_RE);
  } finally {
    await handler.close();
    instrumentation.disable();
    otelContext.disable();
    trace.disable();
    propagation.disable();
  }
});
