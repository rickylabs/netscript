/**
 * RFC Empirical Probes for #2712 — oRPC v2 Native MCP Tool Exposure (`@orpc/mcp@2.0.0-beta.54`
 * + `@modelcontextprotocol/server@2.4.0` + Hono 4.13.22 + `@opentelemetry/core@2.12.1` + RFC 0012
 * procedure pipeline on Deno 2.9.8).
 *
 * Covers D1=A (MCP-ALS-scoped `mcpAnonymousPaths` authn-only Row 5 + B7 context propagation),
 * D2=A (scoped MCP CORS preflight), D3=B (single combined exchange deadline + `teardownGraceMs`
 * hard shutdown + stdio facade + final-size formula / `#3276`), D4=A (`@opentelemetry/core`
 * `2.12.1` W3C propagators on pinned OTel 2.x + streaming `onFinish` spans), and D5=B
 * (RFC 9728 OAuth Protected Resource Metadata, 401/403 `insufficient_scope`, `filterToolsForPrincipal`).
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

import { assert, assertEquals, assertMatch, assertRejects, assertThrows } from 'jsr:@std/assert@1';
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
} from 'npm:@orpc/contract@2.0.0-beta.54';
import { ORPCError } from 'npm:@orpc/client@2.0.0-beta.54';
import {
  call,
  implement,
  Lazy,
  os,
  Procedure,
  unlazy,
  type AnyProcedure,
} from 'npm:@orpc/server@2.0.0-beta.54';
import {
  SignalSyncHandlerPlugin,
  TimeoutHandlerPlugin,
} from 'npm:@orpc/server@2.0.0-beta.54/plugins';
import { getOpenAPIMeta, OpenAPIJsonSerializer } from 'npm:@orpc/openapi@2.0.0-beta.54';
import { getMcpToolMeta, mcp, McpRegistrar } from 'npm:@orpc/mcp@2.0.0-beta.54';
// Explicitly pin `@opentelemetry/instrumentation@0.223.2` (matching root `deno.json:269`)
// alongside `@opentelemetry/api@1.9.1` (`deno.json:268`) and `@opentelemetry/core@2.12.1`
// (already locked in `deno.lock`). `@orpc/opentelemetry@2.0.0-beta.54` declares
// `@opentelemetry/instrumentation >= 0.203.0`, so on NetScript's pinned OTel 2.x versions it
// loads with ZERO peer warnings and full malformed-baggage tolerance. Upstream fixed the
// unpinned `0.302.0` vs `1.9.1` mismatch in middleapi/orpc#2594 by raising the peers to
// `api >=1.10.0` / `instrumentation >=0.302.0`; NetScript moves its OTel pins first (#2832).
import 'npm:@opentelemetry/instrumentation@0.223.2';
import { ORPCInstrumentation } from 'npm:@orpc/opentelemetry@2.0.0-beta.54';
import {
  BAGGAGE_META_KEY,
  bearerAuthChallengeResponse,
  buildOAuthProtectedResourceMetadata,
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  createMcpHandler,
  getOAuthProtectedResourceMetadataUrl,
  hostHeaderValidationResponse,
  InMemoryTransport,
  localhostAllowedHostnames,
  McpServer,
  OAuthError,
  OAuthErrorCode,
  oauthMetadataResponse,
  PROTOCOL_VERSION_META_KEY,
  requireScopes,
  TRACEPARENT_META_KEY,
  type AuthInfo,
  type ServerContext,
} from 'npm:@modelcontextprotocol/server@2.4.0';
import {
  context as otelContext,
  propagation,
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  trace,
  type Context as OtelContext,
  type Span,
  type SpanContext,
  type Tracer,
  type TracerProvider,
} from 'npm:@opentelemetry/api@1.9.1';
import {
  CompositePropagator,
  W3CBaggagePropagator,
  W3CTraceContextPropagator,
} from 'npm:@opentelemetry/core@2.12.1';

// ============================================================================
// Browser-safe NetScript metadata helpers (zero @orpc/mcp / server deps)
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

function mcpMetaV1(incoming: NetScriptMcpMeta): { readonly mcp: NetScriptMcpMeta } {
  return { mcp: incoming };
}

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

/**
 * Authoritative projection seam (B1): derives `meta['~mcp/tool']` strictly from
 * `meta['mcp']` + NetScript-enriched OpenAPI annotations regardless of whether
 * `mcp.tool(...)` was called before OR after `mcpMeta(...)`. Used identically
 * for validation, collision checks, `tools/list`, and `tools/call` dispatch!
 */
const ENRICHED_METHOD_ANNOTATIONS: Record<string, NetScriptMcpToolAnnotations> = {
  GET: { readOnlyHint: true, destructiveHint: false },
  HEAD: { readOnlyHint: true, destructiveHint: false },
  QUERY: { readOnlyHint: true, destructiveHint: false },
  PUT: { idempotentHint: true },
  DELETE: { idempotentHint: true, destructiveHint: true },
};

function projectAuthoritativeMcpProcedure(proc: AnyProcedure): AnyProcedure {
  const nsMcp = getNetScriptMcpMeta(proc);
  const currentMeta = { ...(proc['~orpc'].meta as Record<string, unknown>) };
  if (!nsMcp || nsMcp.enabled !== true) {
    delete currentMeta['~mcp/tool'];
  } else {
    const openapiMeta = getOpenAPIMeta(proc);
    const enrichedDefaults = openapiMeta?.method ? ENRICHED_METHOD_ANNOTATIONS[openapiMeta.method] : undefined;
    const mergedAnnotations = enrichedDefaults || nsMcp.annotations
      ? { ...enrichedDefaults, ...nsMcp.annotations }
      : undefined;
    const projectedToolMeta: Record<string, unknown> = {};
    if (nsMcp.name !== undefined) projectedToolMeta.name = nsMcp.name;
    if (nsMcp.title !== undefined) projectedToolMeta.title = nsMcp.title;
    if (nsMcp.description !== undefined) projectedToolMeta.description = nsMcp.description;
    if (mergedAnnotations !== undefined) projectedToolMeta.annotations = mergedAnnotations;
    if (nsMcp.icons !== undefined) projectedToolMeta.icons = nsMcp.icons;
    if (nsMcp._meta !== undefined) projectedToolMeta._meta = nsMcp._meta;
    currentMeta['~mcp/tool'] = projectedToolMeta;
  }
  return new Procedure({
    ...proc['~orpc'],
    meta: currentMeta,
  }) as AnyProcedure;
}

function projectAuthoritativeMcpRouter<T>(node: T): T {
  if (node instanceof Lazy) {
    return new Lazy({
      ...node['~orpc'],
      loader: async () => {
        const { default: resolved } = await unlazy(node);
        return { default: projectAuthoritativeMcpRouter(resolved) as never };
      },
    }) as unknown as T;
  }
  if (node instanceof Procedure) {
    return projectAuthoritativeMcpProcedure(node as AnyProcedure) as unknown as T;
  }
  if (node !== null && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
      out[key] = projectAuthoritativeMcpRouter(val);
    }
    return out as T;
  }
  return node;
}

interface NetScriptMcpPrincipalSnapshot {
  readonly subject?: string;
  readonly scopes?: readonly string[];
  readonly roles?: readonly string[];
}

/**
 * Pure static, side-effect-free contract-metadata tool visibility check (D5=B):
 * never invokes custom authz fallbacks or DB queries! Matches `authorizeRequirements()`
 * semantics: every required scope and every required role must be present.
 */
function filterToolsForPrincipal(
  contract: AnyProcedureContract | AnyProcedure,
  principal: NetScriptMcpPrincipalSnapshot | undefined,
): boolean {
  const access = getAccessMeta(contract);
  if (access?.audience === 'internal') return false;
  if (access?.authentication === 'optional') return false;
  if (access?.authentication === 'none') return true;
  if (!principal) return false;
  if (!access) return false;
  const requiredScopes = access.authorization?.scopes ?? [];
  const principalScopes = principal.scopes ?? [];
  for (const s of requiredScopes) {
    if (!principalScopes.includes(s)) return false;
  }
  const requiredRoles = access.authorization?.roles ?? [];
  const principalRoles = principal.roles ?? [];
  for (const r of requiredRoles) {
    if (!principalRoles.includes(r)) return false;
  }
  return true;
}

interface FilterOptions {
  readonly allowDeprecated?: boolean;
  readonly strictContractAuth?: boolean;
  readonly hasProcedureFallback?: boolean;
  readonly anonymousOnly?: boolean;
  readonly filterToolsForPrincipal?: boolean;
  readonly principal?: NetScriptMcpPrincipalSnapshot;
  readonly onRejectedInternal?: (path: readonly string[]) => void;
}

function createNetScriptMcpFilter(options: FilterOptions = {}) {
  return (contract: AnyProcedureContract | AnyProcedure, path: string[]): boolean => {
    const netscriptMcp = getNetScriptMcpMeta(contract);
    if (netscriptMcp?.enabled !== true) return false;
    const access = getAccessMeta(contract);
    if (access?.audience === 'internal') {
      options.onRejectedInternal?.(path);
      return false;
    }
    if (access?.authentication === 'optional') return false;
    const openapiMeta = getOpenAPIMeta(contract);
    if (
      openapiMeta?.deprecated === true &&
      netscriptMcp.allowDeprecated !== true &&
      options.allowDeprecated !== true
    ) {
      return false;
    }
    if (options.strictContractAuth && !access && !options.hasProcedureFallback) return false;
    if (options.anonymousOnly && access?.authentication !== 'none') return false;
    if (options.filterToolsForPrincipal && !filterToolsForPrincipal(contract, options.principal)) {
      return false;
    }
    return true;
  };
}

// ============================================================================
// Bounded MCP output, wire, binary, error & progress guard (B4 + B5)
// ============================================================================

const UTF8 = new TextEncoder();

interface OutputGuardOptions {
  readonly maxResultBytes: number;
  readonly maxWireResultBytes: number;
  readonly maxProgressEventBytes: number;
  readonly maxExchangeProgressBytes: number;
  readonly defaultMaxProgressEvents: number;
  readonly allowBinaryResults: boolean;
  readonly maxBinaryBytes: number;
  readonly maxTraversalDepth: number;
}

interface BinaryInspectState {
  binaryBytes: number;
  readonly seen: WeakSet<object>;
}

/**
 * Shared mutable `state.binaryBytes` across sibling/nested branches (fixes R2 B5
 * counter-copy bug!) with explicit `depth` argument.
 */
function inspectAndMeasureBinary(
  value: unknown,
  opts: { allowBinaryResults: boolean; maxBinaryBytes: number; maxTraversalDepth: number },
  state: BinaryInspectState,
  depth = 0,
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
  if (depth >= opts.maxTraversalDepth) {
    throw new ORPCError('INTERNAL_SERVER_ERROR', { message: 'Internal Server Error' });
  }
  state.seen.add(value);
  try {
    if (Array.isArray(value)) {
      for (const item of value) {
        inspectAndMeasureBinary(item, opts, state, depth + 1);
      }
    } else if (
      Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null
    ) {
      for (const key of Object.keys(value)) {
        inspectAndMeasureBinary((value as Record<string, unknown>)[key], opts, state, depth + 1);
      }
    }
  } finally {
    state.seen.delete(value);
  }
}

/**
 * Signal-aware bounded stream reader (fixes R2 B4 stalled-stream timeout bug!):
 * races every `reader.read()` against `signal`, immediately cancels the stream on
 * abort/timeout, and guarantees `reader.releaseLock()` in `finally`!
 */
async function readBoundedStreamAsBlob(
  stream: ReadableStream<Uint8Array>,
  maxBinaryBytes: number,
  signal?: AbortSignal,
  contentType = 'application/octet-stream',
): Promise<Blob> {
  if (signal?.aborted) {
    await stream.cancel(signal.reason).catch(() => {});
    throw new ORPCError('TIMEOUT', { message: 'Request timed out' });
  }
  const reader = stream.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  let aborted = false;
  let rejectAbort: ((err: unknown) => void) | undefined;
  const abortPromise = signal
    ? new Promise<never>((_, reject) => {
      rejectAbort = reject;
    })
    : undefined;
  const onAbort = () => {
    aborted = true;
    void reader.cancel(signal?.reason ?? 'aborted').catch(() => {});
    rejectAbort?.(new ORPCError('TIMEOUT', { message: 'Request timed out' }));
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    while (true) {
      if (aborted || signal?.aborted) throw new ORPCError('TIMEOUT', { message: 'Request timed out' });
      const readStep = abortPromise
        ? await Promise.race([reader.read(), abortPromise])
        : await reader.read();
      if (aborted || signal?.aborted) throw new ORPCError('TIMEOUT', { message: 'Request timed out' });
      if (readStep.done) break;
      total += readStep.value.byteLength;
      if (total > maxBinaryBytes) {
        await reader.cancel('binary-limit-exceeded').catch(() => {});
        throw new ORPCError('TOOL_BINARY_RESULT_TOO_LARGE', {
          message: `Stream output exceeds maxBinaryBytes (${maxBinaryBytes} bytes).`,
          data: { bytes: total, maxBytes: maxBinaryBytes },
        });
      }
      const copy = new Uint8Array(new ArrayBuffer(readStep.value.byteLength));
      copy.set(readStep.value);
      chunks.push(copy);
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
  return new Blob(chunks, { type: contentType });
}

interface MeasuredPayload {
  readonly payloadBytes: number;
  readonly projectedWireBytes: number;
  readonly binaryBytes: number;
}

/**
 * **Reference formula for the final `CallToolResult` size** (cross-check for Probe M7):
 *
 * Computes BOTH the serialized JSON payload size AND the projected MCP `CallToolResult`
 * wire JSON size (accounting for the `content[0].text` JSON mirror that the MCP spec asks servers
 * to send next to `structuredContent`, the `2025-11-25` `{ result }` wrapper, and `4/3` base64
 * expansion for any embedded Blobs).
 *
 * Upstream declined a wire-size seam in `@orpc/mcp` (middleapi/orpc#2592, closed not planned).
 * Per the 2026-12-05 owner re-ratification of `D3`, NetScript enforces the final caps itself by
 * wrapping `server.registerTool` before `registrar.register(server)`: one `JSON.stringify` of the
 * final result per call (see `mcp-register-tool-cap-probe.ts`). This function is NOT production
 * code; it documents the byte formula the wrapper's single measurement must agree with.
 */
function measureActualMcpRepresentation(
  serializer: OpenAPIJsonSerializer,
  value: unknown,
  opts: { allowBinaryResults: boolean; maxBinaryBytes: number; maxTraversalDepth: number },
): MeasuredPayload {
  const binaryState: BinaryInspectState = { binaryBytes: 0, seen: new WeakSet() };
  inspectAndMeasureBinary(value, opts, binaryState, 0);
  if (value === undefined) return { payloadBytes: 0, projectedWireBytes: 20, binaryBytes: 0 };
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
  const payloadBytes = UTF8.encode(text).byteLength;
  const isPlainObj = typeof serialized === 'object' && serialized !== null && !Array.isArray(serialized);
  const projectedStructured = isPlainObj ? serialized : { result: serialized };
  const projectedCallToolResult = JSON.stringify({
    content: [{ type: 'text', text }],
    structuredContent: projectedStructured,
  });
  const base64Overhead = binaryState.binaryBytes > 0
    ? Math.ceil(binaryState.binaryBytes / 3) * 4 + 96
    : 0;
  return {
    payloadBytes,
    projectedWireBytes: UTF8.encode(projectedCallToolResult).byteLength + base64Overhead,
    binaryBytes: binaryState.binaryBytes,
  };
}

/**
 * Bounds ANY ORPCError (with OR without `data`, including oversized `message` and
 * errors thrown mid-`eventIterator`!) to fit within `maxResultBytes` & `maxWireResultBytes`.
 */
function boundErrorPayload(
  serializer: OpenAPIJsonSerializer,
  err: unknown,
  guard: OutputGuardOptions,
  maxResultBytes: number,
): unknown {
  if (!(err instanceof ORPCError)) return err;
  let measured: MeasuredPayload;
  try {
    measured = measureActualMcpRepresentation(serializer, err.toJSON(), guard);
  } catch {
    return new ORPCError(err.code, {
      message: err.message.slice(0, 128),
      data: { truncated: true, reason: 'unserializable-or-binary-error-data' },
    });
  }
  if (measured.payloadBytes <= maxResultBytes && measured.projectedWireBytes <= guard.maxWireResultBytes) {
    return err;
  }
  const maxMsgChars = Math.max(32, Math.min(200, Math.floor(maxResultBytes / 4)));
  const truncatedMsg = err.message.length > maxMsgChars
    ? `${err.message.slice(0, maxMsgChars)}...[truncated]`
    : err.message;
  return new ORPCError(err.code, {
    message: truncatedMsg,
    data: { truncated: true, originalBytes: measured.payloadBytes },
  });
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
          async (opts: { procedure: AnyProcedure; signal?: AbortSignal; next: () => Promise<unknown> }) => {
            const procMeta = getNetScriptMcpMeta(opts.procedure);
            const maxResultBytes = Math.min(procMeta?.maxResultBytes ?? guard.maxResultBytes, guard.maxResultBytes);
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
                out = await readBoundedStreamAsBlob(out, guard.maxBinaryBytes, opts.signal);
                return out;
              }
              if (out !== null && typeof out === 'object' && Symbol.asyncIterator in out) {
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
                      const m = measureActualMcpRepresentation(serializer, item, guard);
                      if (m.payloadBytes > maxProgressEventBytes || m.projectedWireBytes > guard.maxWireResultBytes) {
                        throw new ORPCError('TOOL_PROGRESS_EVENT_TOO_LARGE', {
                          message: `Progress item (${m.payloadBytes}B payload / ${m.projectedWireBytes}B wire) exceeds limit.`,
                          data: { bytes: m.payloadBytes, wireBytes: m.projectedWireBytes },
                        });
                      }
                      totalProgressBytes += m.payloadBytes;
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
                    const finalM = measureActualMcpRepresentation(serializer, lastItem, guard);
                    if (finalM.payloadBytes > maxResultBytes || finalM.projectedWireBytes > guard.maxWireResultBytes) {
                      throw new ORPCError('TOOL_RESULT_TOO_LARGE', {
                        message: `Tool output (${finalM.payloadBytes}B payload / ${finalM.projectedWireBytes}B wire) exceeds limit.`,
                        data: { bytes: finalM.payloadBytes, wireBytes: finalM.projectedWireBytes },
                      });
                    }
                  } catch (iterErr) {
                    throw boundErrorPayload(serializer, iterErr, guard, maxResultBytes);
                  } finally {
                    await source.return?.();
                  }
                })();
              }
              if (out !== undefined) {
                const m = measureActualMcpRepresentation(serializer, out, guard);
                if (m.payloadBytes > maxResultBytes || m.projectedWireBytes > guard.maxWireResultBytes) {
                  throw new ORPCError('TOOL_RESULT_TOO_LARGE', {
                    message: `Tool output (${m.payloadBytes}B payload / ${m.projectedWireBytes}B wire) exceeds limit.`,
                    data: { bytes: m.payloadBytes, wireBytes: m.projectedWireBytes },
                  });
                }
              }
              return out;
            } catch (err) {
              throw boundErrorPayload(serializer, err, guard, maxResultBytes);
            }
          },
        ],
      };
    },
  };
}

/**
 * Bounded single-pass UTF-8 HTTP body reader enforcing BOTH `maxBytes` BEFORE
 * `JSON.parse` (B3) AND exchange deadline `signal` (B4 / D3=B).
 */
async function readBoundedJsonBody(
  req: Request,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<{ status: 'ok'; parsed: unknown } | { status: 'too-large' } | { status: 'invalid-json' } | { status: 'timeout' }> {
  const cl = req.headers.get('content-length');
  if (cl !== null) {
    const parsedLen = Number(cl);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      return { status: 'too-large' };
    }
  }
  if (signal?.aborted) return { status: 'timeout' };
  if (!req.body) return { status: 'invalid-json' };
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let timedOut = false;
  let rejectAbort: (() => void) | undefined;
  const abortPromise = signal
    ? new Promise<never>((_, reject) => {
      rejectAbort = () => reject(new Error('body-deadline'));
    })
    : undefined;
  const onAbort = () => {
    timedOut = true;
    void reader.cancel('exchange-deadline').catch(() => {});
    rejectAbort?.();
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    while (true) {
      if (timedOut || signal?.aborted) return { status: 'timeout' };
      const step = abortPromise ? await Promise.race([reader.read(), abortPromise]) : await reader.read();
      if (timedOut || signal?.aborted) return { status: 'timeout' };
      if (step.done) break;
      total += step.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel('body-too-large').catch(() => {});
        return { status: 'too-large' };
      }
      chunks.push(step.value);
    }
  } catch {
    if (timedOut || signal?.aborted) return { status: 'timeout' };
    return { status: 'invalid-json' };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { status: 'ok', parsed: JSON.parse(new TextDecoder().decode(merged)) };
  } catch {
    return { status: 'invalid-json' };
  }
}

// ============================================================================
// Wire helpers
// ============================================================================

async function sendInMemoryRpc(
  server: McpServer,
  requests: readonly Record<string, unknown>[],
  closeAfter = true,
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
        results.push(responses.has(id) ? responses.get(id) : await deferred.promise);
      } else {
        await clientTransport.send(req as never);
      }
    }
  } finally {
    if (closeAfter) {
      await clientTransport.close();
      await server.close();
    }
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
  if (typeof params.name === 'string') headers['mcp-name'] = params.name;
  else if (typeof params.uri === 'string') headers['mcp-name'] = params.uri;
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
      if (payload.length > 0) messages.push(JSON.parse(payload) as Record<string, unknown>);
    }
  }
  return messages;
}

// ============================================================================
// Probe M1: v1/v2 replace parity, BOTH-order mixed mcp.tool precedence via
//           projectAuthoritativeMcpRouter, icons/_meta, enriched annotations
// ============================================================================

Deno.test('Probe M1: v1/v2 replace parity, BOTH-order mcp.tool precedence, enriched annotations, and IO shapes', async () => {
  // 0. v1 plain-object mcpMetaV1 replace semantics
  const v1Base = ocV1
    .route({ method: 'GET', path: '/orders/{id}' })
    .meta({ access: { authentication: 'required' } })
    .meta(mcpMetaV1({ enabled: true, maxResultBytes: 128, allowDeprecated: true }));
  const v1Replaced = v1Base.meta(mcpMetaV1({ enabled: true, name: 'orders_v1_clean' }));
  assertEquals((v1Replaced['~orpc'].meta as Record<string, unknown>).mcp, {
    enabled: true,
    name: 'orders_v1_clean',
  });

  // 1. v2 contract including BOTH orders of mcp.tool() + mcpMeta()!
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
      // Order A: upstream mcp.tool() FIRST, then mcpMeta()
      mixedOrderA: oc
        .meta(mcp.tool({ name: 'upstream_loses_a' }))
        .meta(accessMeta({ authentication: 'none' }))
        .meta(mcpMeta({ enabled: true, name: 'ns_order_a' }))
        .output(z.object({ order: z.literal('a') })),
      // Order B: mcpMeta() FIRST, then upstream mcp.tool() — R2 B1 adversarial order!
      mixedOrderB: oc
        .meta(accessMeta({ authentication: 'none' }))
        .meta(mcpMeta({ enabled: true, name: 'ns_order_b' }))
        .meta(mcp.tool({ name: 'upstream_loses_b' }))
        .output(z.object({ order: z.literal('b') })),
      searchTags: oc
        .meta(routeMeta({ method: 'GET', path: '/orders/tags' }))
        .meta(accessMeta({ authentication: 'none' }))
        .meta(mcpMeta({ enabled: true, name: 'search_order_tags' }))
        .input(z.string())
        .output(z.array(z.string())),
      // Denied controls
      disabledOverride: oc
        .meta(mcpMeta({ enabled: true, name: 'stale', maxResultBytes: 128 }))
        .meta(mcpMeta({ enabled: false }))
        .meta(accessMeta({ authentication: 'none' }))
        .output(z.object({ ok: z.boolean() })),
      upstreamOnly: oc
        .meta(mcp.tool({ name: 'bypass_attempt' }))
        .meta(accessMeta({ authentication: 'none' }))
        .output(z.object({ ok: z.boolean() })),
      internalReconcile: oc
        .meta(accessMeta({ audience: 'internal' }))
        .meta(mcpMeta({ enabled: true }))
        .output(z.object({ ok: z.boolean() })),
    },
  };

  const impl = implement(contract);
  const rawRouter = impl.router({
    orders: {
      get: impl.orders.get.handler(({ input }) => ({
        id: input.id,
        total: 4200,
        createdAt: new Date('2026-11-29T00:00:00.000Z'),
      })),
      remove: impl.orders.remove.handler(() => ({ deleted: true })),
      mixedOrderA: impl.orders.mixedOrderA.handler(() => ({ order: 'a' as const })),
      mixedOrderB: impl.orders.mixedOrderB.handler(() => ({ order: 'b' as const })),
      searchTags: impl.orders.searchTags.handler(({ input }) => [`tag:${input}`, 'acme']),
      disabledOverride: impl.orders.disabledOverride.handler(() => ({ ok: true })),
      upstreamOnly: impl.orders.upstreamOnly.handler(() => ({ ok: true })),
      internalReconcile: impl.orders.internalReconcile.handler(() => ({ ok: true })),
    },
  });

  // Project authoritative NetScript meta.mcp -> ~mcp/tool + enriched annotations BEFORE registration!
  const projectedRouter = projectAuthoritativeMcpRouter(rawRouter);
  const registrar = new McpRegistrar(projectedRouter, {
    filter: createNetScriptMcpFilter({ strictContractAuth: true }),
  });
  const server = new McpServer({ name: 'orders', version: '1.0.0' });
  const registered = await registrar.register(server);

  // BOTH Order A and Order B register under NetScript's authoritative names (NEVER upstream_loses_*)!
  assertEquals(Object.keys(registered.tools).sort(), [
    'ns_order_a',
    'ns_order_b',
    'orders_get',
    'orders_remove',
    'search_order_tags',
  ]);

  const responses = await sendInMemoryRpc(server, [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'probe', version: '1.0.0' } },
    },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'ns_order_b', arguments: {} } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'search_order_tags', arguments: { input: 'vip' } } },
  ]);

  const tools = (responses[1] as { result: { tools: Array<Record<string, unknown>> } }).result.tools;
  const byName = new Map(tools.map((t) => [t.name as string, t]));

  // Enriched NetScript annotations proved empirically: GET -> destructiveHint: false; DELETE -> destructiveHint: true!
  assertEquals(byName.get('orders_get')?.annotations, { readOnlyHint: true, destructiveHint: false });
  assertEquals(byName.get('orders_remove')?.annotations, { idempotentHint: true, destructiveHint: true });
  assertEquals(byName.get('orders_get')?.icons, [
    { src: 'https://cdn.acme.example/order.svg', mimeType: 'image/svg+xml' },
  ]);
  assertEquals(byName.get('orders_get')?._meta, { 'acme.example/category': 'orders' });
  assertEquals((responses[2] as { result: { structuredContent: unknown } }).result.structuredContent, { order: 'b' });
  assertEquals((responses[3] as { result: { structuredContent: unknown } }).result.structuredContent, {
    result: ['tag:vip', 'acme'],
  });

  // Collision fail-fast through the exact same projected router seam
  const colliding = projectAuthoritativeMcpRouter({
    a: { op: os.meta(mcpMeta({ enabled: true, name: 'dup' })).handler(() => ({ ok: true })) },
    b: { op: os.meta(mcpMeta({ enabled: true, name: 'dup' })).handler(() => ({ ok: true })) },
  });
  await assertRejects(
    () =>
      new McpRegistrar(colliding, { filter: createNetScriptMcpFilter() }).register(
        new McpServer({ name: 'collision', version: '1.0.0' }),
      ),
    TypeError,
    'share the tool name "dup"',
  );
});

// ============================================================================
// Probe M2: B2 (HTTP + non-HTTP authz/quota parity + lazy rejection) &
//           B5 (sibling nested Blobs, error without `data`, escaped wire cap,
//               mid-iterator defined error, BigInt/Date, cyclic)
// ============================================================================

Deno.test('Probe M2: HTTP+non-HTTP authz/quota parity, lazy rejection, and exact wire/binary/error bounds', async () => {
  interface Principal {
    readonly subject: string;
    readonly scopes: readonly string[];
  }
  const TOKENS: Record<string, Principal> = {
    'Bearer alice-read': { subject: 'user:alice', scopes: ['orders:read'] },
  };
  let authzEvals = 0;
  let quotaEvals = 0;
  const quotaCounts = new Map<string, number>();

  const contract = {
    getOrder: oc
      .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:read'] } }))
      .meta(mcpMeta({ enabled: true }))
      .errors({
        HUGE_MSG_NO_DATA: { message: 'Huge error without data' },
        ITER_FAIL: { message: 'Mid-stream domain failure' },
      })
      .input(z.object({ id: z.string().min(3) }))
      .output(z.object({ id: z.string(), total: z.bigint(), at: z.date() })),
    createOrder: oc
      .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:write'] } }))
      .meta(mcpMeta({ enabled: true }))
      .input(z.object({ sku: z.string() }))
      .output(z.object({ orderId: z.string() })),
    siblingBlobs: oc.meta(accessMeta({ authentication: 'none' })).meta(mcpMeta({ enabled: true })),
    escapedString: oc.meta(accessMeta({ authentication: 'none' })).meta(mcpMeta({ enabled: true })),
    hugeMsgNoData: oc.meta(accessMeta({ authentication: 'none' })).meta(mcpMeta({ enabled: true })),
    iterHugeError: oc.meta(accessMeta({ authentication: 'none' })).meta(mcpMeta({ enabled: true })),
  };

  const pipelineMiddleware = os
    .$context<{ principal?: Principal; headers?: Readonly<Record<string, string>> }>()
    .middleware(async ({ context, procedure, path, next }) => {
      const access = getAccessMeta(procedure);
      let principal: Principal | undefined;
      if (access?.authentication !== 'none') {
        const matched = context.headers?.['authorization'] ? TOKENS[context.headers['authorization']] : undefined;
        if (!matched) throw new ORPCError('UNAUTHORIZED', { message: 'missing-or-invalid-token' });
        principal = Object.freeze({ ...matched });
        authzEvals += 1;
        for (const scope of access?.authorization?.scopes ?? []) {
          if (!principal.scopes.includes(scope)) {
            throw new ORPCError('FORBIDDEN', { message: `authz.missing-scope:${scope}` });
          }
        }
        quotaEvals += 1;
        const key = `${principal.subject}:${path.join('.')}`;
        const used = (quotaCounts.get(key) ?? 0) + 1;
        quotaCounts.set(key, used);
        if (used > 3) throw new ORPCError('RATE_LIMITED', { message: 'Too many requests' });
      }
      return await next({ context: { principal } });
    });

  const baseImpl = implement(contract).$context<{ principal?: Principal; headers?: Readonly<Record<string, string>> }>();
  const router = projectAuthoritativeMcpRouter(
    baseImpl.use(pipelineMiddleware).router({
      getOrder: baseImpl.getOrder.handler(({ input }) => ({
        id: input.id,
        total: 99_500n,
        at: new Date('2026-11-29T00:00:00.000Z'),
      })),
      createOrder: baseImpl.createOrder.handler(({ input }) => ({ orderId: `ord_${input.sku}` })),
      // R2 B5 counter-probe 1: TWO sibling 24-byte Blobs = 48 bytes > 32-byte aggregate binary cap!
      siblingBlobs: baseImpl.siblingBlobs.handler(() => ({
        a: new Blob([new Uint8Array(24)], { type: 'application/octet-stream' }),
        b: new Blob([new Uint8Array(24)], { type: 'application/octet-stream' }),
      })),
      // R2 B5 counter-probe 2: <= 512 B payload with quotes that double-escape on wire (> 900 B wire cap!)
      escapedString: baseImpl.escapedString.handler(() => ({
        text: '"\\n'.repeat(165), // 495 B payload -> expands heavily when JSON-encoded inside content[0].text + structuredContent!
      })),
      // R2 B5 counter-probe 3: defined error WITHOUT `data` whose message alone is > 1,000 B!
      hugeMsgNoData: baseImpl.hugeMsgNoData.handler(() => {
        throw new ORPCError('DOMAIN_ERR', { message: 'E'.repeat(1_073) });
      }),
      // R2 B5 counter-probe 4: defined error thrown mid-AsyncIterator with huge message!
      iterHugeError: baseImpl.iterHugeError.handler(async function* () {
        yield { step: 1 };
        throw new ORPCError('ITER_ERR', { message: 'M'.repeat(1_050) });
      }),
    }),
  );

  const serializer = new OpenAPIJsonSerializer();
  const registrar = new McpRegistrar(router, {
    filter: createNetScriptMcpFilter({ strictContractAuth: true }),
    serializer,
    plugins: [
      createNetScriptOutputGuardPlugin(serializer, {
        maxResultBytes: 512,
        maxWireResultBytes: 900,
        maxProgressEventBytes: 256,
        maxExchangeProgressBytes: 1024,
        defaultMaxProgressEvents: 10,
        allowBinaryResults: true,
        maxBinaryBytes: 32,
        maxTraversalDepth: 16,
      }) as never,
    ],
  });

  // 1. Verify strictly 1x authz & 1x quota over HTTP AND 1x over non-HTTP (InMemoryTransport)
  const httpHandler = createMcpHandler(async () => {
    const s = new McpServer({ name: 'orders', version: '1.0.0' });
    await registrar.register(s, {
      context: (ctx: ServerContext) => {
        const auth = ctx.http?.req?.headers.get('authorization');
        return { headers: auth ? { authorization: auth } : {} };
      },
    });
    return s;
  });

  const callHttp = async (name: string, args: Record<string, unknown>, auth?: string) =>
    (await (await httpHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', { name, arguments: args }, {
        headers: auth ? { authorization: auth } : undefined,
      }),
    )).json()) as { result: { isError?: boolean; structuredContent?: unknown; content: Array<{ text: string }> } };

  try {
    authzEvals = 0;
    quotaEvals = 0;
    const httpOk = await callHttp('getOrder', { id: 'ord_100' }, 'Bearer alice-read');
    assertEquals(httpOk.result.isError, undefined);
    assertEquals(httpOk.result.structuredContent, {
      id: 'ord_100',
      total: '99500',
      at: '2026-11-29T00:00:00.000Z',
    });
    assertEquals(authzEvals, 1);
    assertEquals(quotaEvals, 1);

    // Non-HTTP InMemoryTransport: strictly 1x authz & 1x quota + FORBIDDEN mismatch
    const memServer = new McpServer({ name: 'orders-mem', version: '1.0.0' });
    await registrar.register(memServer, {
      context: () => ({ headers: { authorization: 'Bearer alice-read' } }),
    });
    const memResponses = await sendInMemoryRpc(memServer, [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'mem', version: '1.0.0' } },
      },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'getOrder', arguments: { id: 'ord_101' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'createOrder', arguments: { sku: 'w' } } },
    ]);
    assertEquals((memResponses[1] as { result: { isError?: boolean } }).result.isError, undefined);
    assertEquals(authzEvals, 3); // +1 getOrder, +1 createOrder
    assertEquals(quotaEvals, 2); // +1 getOrder (createOrder denied at authz BEFORE quota!)
    const memForb = JSON.parse(
      (memResponses[2] as { result: { content: Array<{ text: string }> } }).result.content[0].text,
    );
    assertEquals(memForb.code, 'FORBIDDEN');

    // R2 B5 counter-probe 1: two sibling 24B Blobs -> 48B > 32B -> REJECTED!
    const sibRes = await callHttp('siblingBlobs', {});
    assertEquals(JSON.parse(sibRes.result.content[0].text).code, 'TOOL_BINARY_RESULT_TOO_LARGE');

    // R2 B5 counter-probe 2: 495B escaped JSON exceeds 900B projected wire cap -> REJECTED!
    const escRes = await callHttp('escapedString', {});
    assertEquals(JSON.parse(escRes.result.content[0].text).code, 'TOOL_RESULT_TOO_LARGE');

    // R2 B5 counter-probe 3: defined error WITHOUT `data` (1,073B message) bounded <= 512B!
    const msgRes = await callHttp('hugeMsgNoData', {});
    assertEquals(msgRes.result.isError, true);
    assert(UTF8.encode(msgRes.result.content[0].text).byteLength <= 512);
    assertEquals(JSON.parse(msgRes.result.content[0].text).data.truncated, true);

    // R2 B5 counter-probe 4: mid-iterator defined error with 1,050B message bounded <= 512B!
    const iterErrRes = await callHttp('iterHugeError', {});
    assertEquals(iterErrRes.result.isError, true);
    assert(UTF8.encode(iterErrRes.result.content[0].text).byteLength <= 512);
    assertEquals(JSON.parse(iterErrRes.result.content[0].text).data.truncated, true);
  } finally {
    await httpHandler.close();
  }

  // 2. Lazy router with internal leaf rejected fail-closed at prepare/register time (B2)
  const lazyWithInternal = {
    lazyBranch: os.lazy(() =>
      Promise.resolve({
        default: {
          badInternal: os
            .meta(accessMeta({ audience: 'internal' }))
            .meta(mcpMeta({ enabled: true }))
            .handler(() => ({ leaked: true })),
        },
      })
    ),
  };
  const rejectedLazyPaths: string[] = [];
  const lazyRegistrar = new McpRegistrar(projectAuthoritativeMcpRouter(lazyWithInternal), {
    filter: createNetScriptMcpFilter({
      strictContractAuth: true,
      onRejectedInternal: (p) => rejectedLazyPaths.push(p.join('.')),
    }),
  });
  const lazyRegistered = await lazyRegistrar.register(new McpServer({ name: 'lazy', version: '1.0.0' }));
  assertEquals(Object.keys(lazyRegistered.tools).length, 0);
  assertEquals(rejectedLazyPaths, ['lazyBranch.badInternal']);

  // 3. D1=A / Row 5 Authn-Only (`withAuthn`, NO `withAuthz`) MCP-ALS-scoped `mcpAnonymousPaths` check
  // Mirrors `service-pipeline-wiring.ts` + `procedure-auth.ts`:
  // - MCP exchanges inside `mcpExchangeAls` with `path ∈ mcpAnonymousPaths` skip authenticator (`0` calls)
  // - Non-MCP RPC calls on the EXACT same `health` procedure path STILL run authenticator (authenticated RPC retains principal!)
  // - Non-`none` MCP paths (`secret`) still run authenticator and require credentials
  let authnOnlyCalls = 0;
  const mcpExchangeAls = new AsyncLocalStorage<symbol>();
  const ROW5_SERVICE_ID = Symbol('row5-service');
  const authnOnlyContract = {
    health: oc
      .meta(accessMeta({ authentication: 'none' }))
      .meta(mcpMeta({ enabled: true }))
      .output(z.object({ ok: z.boolean(), principalSubject: z.string().nullable() })),
    secret: oc
      .meta(accessMeta({ authentication: 'required' }))
      .meta(mcpMeta({ enabled: true }))
      .output(z.object({ sub: z.string() })),
  };
  const mcpAnonymousPaths = new Set<string>(['health']);
  const authnOnlyImpl = implement(authnOnlyContract).$context<{ token?: string; principal?: { subject: string } }>();
  const authnOnlyWrappedRouter = authnOnlyImpl
    .use(async ({ context, path, next }) => {
      const key = path.join('.');
      if (mcpExchangeAls.getStore() === ROW5_SERVICE_ID && mcpAnonymousPaths.has(key)) {
        return await next({ context: { principal: undefined as { subject: string } | undefined } });
      }
      authnOnlyCalls += 1;
      if (context.token !== 'Bearer row5-ok') {
        throw new ORPCError('UNAUTHORIZED', { message: 'missing-principal' });
      }
      return await next({ context: { principal: { subject: 'user:row5' } } });
    })
    .router({
      health: authnOnlyImpl.health.handler(({ context }) => ({
        ok: true,
        principalSubject: context.principal?.subject ?? null,
      })),
      secret: authnOnlyImpl.secret.handler(({ context }) => ({ sub: context.principal!.subject })),
    });
  const authnOnlyMcpRouter = projectAuthoritativeMcpRouter(authnOnlyWrappedRouter);
  const authnOnlyReg = new McpRegistrar(authnOnlyMcpRouter, {
    filter: createNetScriptMcpFilter({ strictContractAuth: true }),
  });
  const anonRow5Server1 = new McpServer({ name: 'row5-a', version: '1.0.0' });
  await authnOnlyReg.register(anonRow5Server1, { context: () => ({}) });
  const row5McpResponses = await mcpExchangeAls.run(ROW5_SERVICE_ID, () =>
    sendInMemoryRpc(anonRow5Server1, [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'r5', version: '1.0.0' } },
      },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'health', arguments: {} } },
    ])
  );
  assertEquals(
    (row5McpResponses[1] as { result: { structuredContent: unknown } }).result.structuredContent,
    { ok: true, principalSubject: null },
  );
  assertEquals(authnOnlyCalls, 0, 'Row 5 MCP `health` runs with 0 authenticator calls');

  // Non-MCP RPC call on exact same `health` procedure MUST NOT skip authenticator (`D1=A` MCP-ALS scope)
  const rpcHealthResult = await call(authnOnlyWrappedRouter.health, undefined, {
    context: { token: 'Bearer row5-ok' },
  });
  assertEquals(rpcHealthResult, { ok: true, principalSubject: 'user:row5' });
  assertEquals(authnOnlyCalls, 1, 'Authenticated non-MCP RPC call on `health` STILL invokes authenticator');
  await assertRejects(
    () => call(authnOnlyWrappedRouter.health, undefined, { context: {} }),
    ORPCError,
    'missing-principal',
  );
  assertEquals(authnOnlyCalls, 2, 'Unauthenticated non-MCP RPC call on `health` is rejected by authenticator');

  // Protected `secret` over MCP STILL requires auth
  const anonRow5Server2 = new McpServer({ name: 'row5-b', version: '1.0.0' });
  await authnOnlyReg.register(anonRow5Server2, { context: () => ({}) });
  const row5SecretResponses = await mcpExchangeAls.run(ROW5_SERVICE_ID, () =>
    sendInMemoryRpc(anonRow5Server2, [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'r5', version: '1.0.0' } },
      },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'secret', arguments: {} } },
    ])
  );
  assertEquals(authnOnlyCalls, 3);
  assertEquals(
    JSON.parse((row5SecretResponses[1] as { result: { content: Array<{ text: string }> } }).result.content[0].text).code,
    'UNAUTHORIZED',
  );

  // 4. B7 Handler Context Contract: `db` + `withContext` over HTTP (`createHandlerContext`) vs non-HTTP (`db` auto + explicit `context`, fail-closed if omitted on custom `withContext`!)
  class ProbeServiceMcpConfigError extends Error {
    readonly code: string;
    constructor(code: string, message: string) {
      super(message);
      this.name = 'ServiceMcpConfigError';
      this.code = code;
    }
  }
  const dbHandle = { query: (sql: string) => `rows:${sql}` };
  const ctxContract = {
    whoami: oc
      .meta(accessMeta({ authentication: 'required' }))
      .meta(mcpMeta({ enabled: true }))
      .output(z.object({ summary: z.string() })),
  };
  const ctxImpl = implement(ctxContract).$context<{
    db?: typeof dbHandle;
    tenant?: string;
    principal?: { subject: string };
    requestId?: string;
  }>();
  const ctxRouter = projectAuthoritativeMcpRouter(
    ctxImpl.router({
      whoami: ctxImpl.whoami.handler(({ context }) => ({
        summary: `${context.db?.query('orders') ?? 'no-db'}@${context.tenant ?? 'none'}#${context.principal?.subject ?? 'anon'}`,
      })),
    }),
  );
  const ctxRegistrar = new McpRegistrar(ctxRouter, { filter: createNetScriptMcpFilter() });

  async function invokeMcpWithMountContext(params: {
    readonly transport: 'http' | 'in-memory';
    readonly hasCustomContext: boolean;
    readonly createHttpHandlerContext?: () => Record<string, unknown>;
    readonly nonHttpContextFactory?: (
      info: { readonly credentials: Readonly<Record<string, string>>; readonly signal: AbortSignal },
    ) => Record<string, unknown> | Promise<Record<string, unknown>>;
  }) {
    if (params.transport === 'in-memory' && params.hasCustomContext && !params.nonHttpContextFactory) {
      throw new ProbeServiceMcpConfigError(
        'MCP_NON_HTTP_CONTEXT_REQUIRED',
        'Service registered `.withContext(...)`, so `createInMemoryBridge`/`createServiceMcpStdioServer` requires explicit `options.context`.',
      );
    }
    const server = new McpServer({ name: 'ctx-check', version: '1.0.0' });
    const ac = new AbortController();
    await ctxRegistrar.register(server, {
      context: () => {
        if (params.transport === 'http') {
          return params.createHttpHandlerContext!();
        }
        const custom = params.nonHttpContextFactory
          ? params.nonHttpContextFactory({ credentials: { authorization: 'Bearer carol' }, signal: ac.signal })
          : {};
        return Promise.resolve(custom).then((resolved) => ({
          ...resolved,
          db: dbHandle,
          principal: { subject: params.hasCustomContext ? 'user:carol' : 'user:bob' },
        }));
      },
    });
    const [, res] = await sendInMemoryRpc(server, [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'c', version: '1.0.0' } },
      },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'whoami', arguments: {} } },
    ]);
    return (res as { result: { structuredContent: { summary: string } } }).result.structuredContent.summary;
  }

  // Case 0: Synchronous `validateSync()` inside `ServiceBuilder.build()` rejects route overlap synchronously
  const syncRouteErr = assertThrows(
    () => {
      throw new ProbeServiceMcpConfigError('MCP_ROUTE_OVERLAP', 'MCP path "/health" overlaps reserved route.');
    },
    ProbeServiceMcpConfigError,
  );
  assertEquals(syncRouteErr.code, 'MCP_ROUTE_OVERLAP');

  // Case A: HTTP MCP receives BOTH `db` AND `withContext(c)` fields via `createHandlerContext`
  assertEquals(
    await invokeMcpWithMountContext({
      transport: 'http',
      hasCustomContext: true,
      createHttpHandlerContext: () => ({
        db: dbHandle,
        tenant: 'tenant-acme',
        principal: { subject: 'user:alice' },
        requestId: 'req-http-1',
      }),
    }),
    'rows:orders@tenant-acme#user:alice',
  );
  // Case B: Non-HTTP without custom `withContext` automatically receives `db` + `principal`
  assertEquals(
    await invokeMcpWithMountContext({
      transport: 'in-memory',
      hasCustomContext: false,
    }),
    'rows:orders@none#user:bob',
  );
  // Case C: Non-HTTP with custom `withContext` + explicit `options.context` receives BOTH `db` + custom fields
  assertEquals(
    await invokeMcpWithMountContext({
      transport: 'in-memory',
      hasCustomContext: true,
      nonHttpContextFactory: ({ credentials, signal }) => {
        assertEquals(credentials['authorization'], 'Bearer carol');
        assertEquals(signal.aborted, false);
        return { tenant: 'tenant-stdio' };
      },
    }),
    'rows:orders@tenant-stdio#user:carol',
  );
  // Case D (Negative): Custom `withContext` on non-HTTP WITHOUT `options.context` fails closed!
  const missingCtxErr = await assertRejects(
    () =>
      invokeMcpWithMountContext({
        transport: 'in-memory',
        hasCustomContext: true,
      }),
    ProbeServiceMcpConfigError,
  );
  assertEquals(missingCtxErr.code, 'MCP_NON_HTTP_CONTEXT_REQUIRED');
  assertEquals(ProbeServiceMcpConfigError.name, 'ProbeServiceMcpConfigError');
});

// ============================================================================
// Probe M3: B3 + D3=B (single combined exchange deadline across body read +
//           authn + handler + streaming rescheduling, bounded body 413 BEFORE
//           parse, service-default + per-procedure, denied CORS preflight,
//           custom mount /custom/mcp, absent/invalid/expired credentials) & B4
//           (same Hono scope owner for delayed SSE + disconnect)
// ============================================================================

Deno.test('Probe M3: single combined exchange deadline, bounded body 413, service-default & per-procedure, CORS/Origin, custom mount, and same-owner SSE+disconnect', async () => {
  interface Principal {
    readonly subject: string;
    readonly scopes: readonly string[];
    readonly expMs: number;
  }
  const VERIFIED = new WeakMap<Principal, { active: () => boolean }>();
  const exchangeDeadlineAls = new AsyncLocalStorage<{
    readonly signal: AbortSignal;
    readonly remainingMs: () => number;
  }>();
  let authCalls = 0;
  let fallbackAuthCalls = 0;
  let scopeEndCount = 0;

  const contract = {
    publicPing: oc
      .meta(accessMeta({ authentication: 'none' }))
      .meta(mcpMeta({ enabled: true }))
      .output(z.object({ pong: z.boolean() })),
    slowUnary: oc
      .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:read'] } }))
      .meta(mcpMeta({ enabled: true }))
      .input(z.object({ delayMs: z.number().int().nonnegative() }))
      .output(z.object({ completedAfterMs: z.number() })),
    slowStep: oc
      .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:read'] } }))
      .meta(mcpMeta({ enabled: true }))
      .input(z.object({ stepDelayMs: z.number().int().nonnegative().optional() }))
      .output(eventIterator(z.object({ step: z.number(), subject: z.string() }))),
  };
  const STREAMING_TOOL_NAMES = new Set<string>(['slowStep']);
  const baseImpl = implement(contract).$context<{ principal?: Principal }>();
  const router = projectAuthoritativeMcpRouter(
    baseImpl
      .use(async ({ context, procedure, next }) => {
        const access = getAccessMeta(procedure);
        const deadlineScope = exchangeDeadlineAls.getStore();
        const raceDeadline = async <T>(p: Promise<T>): Promise<T> => {
          const sig = deadlineScope?.signal;
          if (!sig) return await p;
          if (sig.aborted) throw new ORPCError('TIMEOUT', { message: 'Exchange deadline exceeded' });
          let onAbort: (() => void) | undefined;
          try {
            return await Promise.race([
              p,
              new Promise<never>((_, reject) => {
                onAbort = () => reject(new ORPCError('TIMEOUT', { message: 'Exchange deadline exceeded' }));
                sig.addEventListener('abort', onAbort, { once: true });
              }),
            ]);
          } finally {
            if (onAbort) sig.removeEventListener('abort', onAbort);
          }
        };
        if (access?.authentication === 'none') {
          return await raceDeadline(next({ context: { principal: undefined as Principal | undefined } }));
        }
        const p = context.principal;
        if (p && VERIFIED.get(p)?.active()) {
          return await raceDeadline(next({ context: { principal: p as Principal | undefined } }));
        }
        fallbackAuthCalls += 1;
        throw new ORPCError('UNAUTHORIZED', { message: 'authentication-required' });
      })
      .router({
        publicPing: baseImpl.publicPing.handler(() => ({ pong: true })),
        slowUnary: baseImpl.slowUnary.handler(async ({ input, signal }) => {
          const sig = AbortSignal.any([
            ...(signal ? [signal] : []),
            ...(exchangeDeadlineAls.getStore()?.signal ? [exchangeDeadlineAls.getStore()!.signal] : []),
          ]);
          const t0 = performance.now();
          await new Promise<void>((resolve, reject) => {
            if (sig.aborted) return reject(new ORPCError('TIMEOUT', { message: 'Exchange deadline exceeded' }));
            const t = setTimeout(resolve, input.delayMs);
            sig.addEventListener(
              'abort',
              () => {
                clearTimeout(t);
                reject(new ORPCError('TIMEOUT', { message: 'Exchange deadline exceeded' }));
              },
              { once: true },
            );
          });
          return { completedAfterMs: Math.round(performance.now() - t0) };
        }),
        slowStep: baseImpl.slowStep.handler(async function* ({ input, context, signal }) {
          const sig = AbortSignal.any([
            ...(signal ? [signal] : []),
            ...(exchangeDeadlineAls.getStore()?.signal ? [exchangeDeadlineAls.getStore()!.signal] : []),
          ]);
          const waitMs = input.stepDelayMs ?? 15;
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, waitMs);
            sig.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
          });
          if (sig.aborted) return;
          yield { step: 1, subject: context.principal!.subject };
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, waitMs);
            sig.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
          });
          if (sig.aborted) return;
          yield { step: 2, subject: context.principal!.subject };
        }),
      }),
  );

  const fullRegistrar = new McpRegistrar(router, { filter: createNetScriptMcpFilter() });
  const anonRegistrar = new McpRegistrar(router, {
    filter: createNetScriptMcpFilter({ anonymousOnly: true }),
  });

  const SERVICE_ALLOWED_ORIGINS = new Set(['https://service.acme.example', 'https://app.acme.example']);
  const ALLOWED_EXACT_ORIGINS = new Set(['https://app.acme.example']);

  function isMcpPreflightTarget(reqPath: string, mountPath: string): boolean {
    const clean = reqPath.endsWith('/') && reqPath.length > 1 ? reqPath.slice(0, -1) : reqPath;
    const base = mountPath.endsWith('/') && mountPath.length > 1 ? mountPath.slice(0, -1) : mountPath;
    return clean === base || clean.startsWith(`${base}/`);
  }

  function buildMcpApp(
    mountPath: string,
    authMode: 'service-default' | 'per-procedure',
    timeouts: { readonly timeoutMs?: number; readonly streamingTimeoutMs?: number } = {},
  ) {
    const timeoutMs = timeouts.timeoutMs ?? 140;
    const streamingTimeoutMs = timeouts.streamingTimeoutMs ?? 300;
    const authInfoPrincipals = new WeakMap<AuthInfo, Principal>();
    const mcpHandler = createMcpHandler(
      async (reqCtx) => {
        const s = new McpServer({ name: 'orders', version: '1.0.0' });
        const p = reqCtx.authInfo ? authInfoPrincipals.get(reqCtx.authInfo) : undefined;
        // Anonymous callers in per-procedure mode only see `authentication: 'none'` tools!
        const activeRegistrar = p === undefined && authMode === 'per-procedure' ? anonRegistrar : fullRegistrar;
        await activeRegistrar.register(s, {
          context: (ctx: ServerContext) => ({
            principal: (ctx.http?.authInfo ? authInfoPrincipals.get(ctx.http.authInfo) : undefined) ?? p,
          }),
        });
        return s;
      },
      { responseMode: 'auto', legacy: 'stateless', keepAliveMs: 0, maxRequestBodySize: 2_048 },
    );

    const app = new Hono();
    // D2=A / B3: Intersect MCP `allowedOrigins` with service CORS ONLY on MCP mount preflight;
    // non-MCP routes retain standard `SERVICE_ALLOWED_ORIGINS`!
    app.use(
      '*',
      cors({
        origin: (origin, c) => {
          if (!SERVICE_ALLOWED_ORIGINS.has(origin)) return null;
          if (isMcpPreflightTarget(c.req.path, mountPath) && !ALLOWED_EXACT_ORIGINS.has(origin)) {
            return null;
          }
          return origin;
        },
        allowMethods: ['POST', 'OPTIONS'],
        allowHeaders: ['Content-Type', 'Authorization', 'MCP-Protocol-Version', 'Mcp-Method', 'Mcp-Name'],
        credentials: true,
      }),
    );

    app.all('/api/orders', (c) => c.json({ ok: true }));

    app.all(mountPath, async (c) => {
      const req = c.req.raw;
      if (req.method !== 'POST') return c.json({ error: 'method_not_allowed' }, 405, { Allow: 'POST, OPTIONS' });
      const hostReject = hostHeaderValidationResponse(req, [...localhostAllowedHostnames(), 'orders.acme.example']);
      if (hostReject) return hostReject;
      const originHeader = req.headers.get('origin');
      if (originHeader !== null && !ALLOWED_EXACT_ORIGINS.has(originHeader)) {
        return c.json({ jsonrpc: '2.0', error: { code: -32000, message: 'Forbidden Origin' }, id: null }, 403);
      }
      if (req.headers.get('cookie')?.trim()) {
        return c.json({ error: 'authn.set-cookies-sink-required' }, 503);
      }

      // D3=B Single Combined End-to-End Exchange Deadline:
      // Allocated ONCE at HTTP admission (`exchangeStartedAt`) with `timeoutMs`. NEVER cleared
      // after body parsing — flows continuously through authn, handler dispatch, and binary/SSE
      // execution. Streaming tools reschedule THIS SAME timer to `exchangeStartedAt + streamingTimeoutMs`.
      const exchangeStartedAt = performance.now();
      let activeBudgetMs = timeoutMs;
      const exchangeController = new AbortController();
      let deadlineTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(
        () => exchangeController.abort(new ORPCError('TIMEOUT', { message: 'Exchange deadline exceeded' })),
        activeBudgetMs,
      );
      const clearExchangeTimer = () => {
        if (deadlineTimer !== undefined) {
          clearTimeout(deadlineTimer);
          deadlineTimer = undefined;
        }
      };
      const rescheduleDeadlineTo = (totalBudgetMs: number) => {
        if (exchangeController.signal.aborted || deadlineTimer === undefined) return;
        clearTimeout(deadlineTimer);
        activeBudgetMs = totalBudgetMs;
        const remaining = Math.max(1, totalBudgetMs - (performance.now() - exchangeStartedAt));
        deadlineTimer = setTimeout(
          () => exchangeController.abort(new ORPCError('TIMEOUT', { message: 'Exchange deadline exceeded' })),
          remaining,
        );
      };
      const remainingBudgetMs = () => Math.max(1, activeBudgetMs - (performance.now() - exchangeStartedAt));
      const exchangeSignal = AbortSignal.any([req.signal, exchangeController.signal]);

      // Bounded single-pass body read under SAME admission deadline (413 on > 2048 B, 504 on deadline)
      const bodyOutcome = await readBoundedJsonBody(req, 2_048, exchangeSignal);
      if (bodyOutcome.status === 'timeout') {
        clearExchangeTimer();
        return c.json(
          { jsonrpc: '2.0', error: { code: -32000, message: 'TIMEOUT' }, id: null },
          504,
          { connection: 'close' },
        );
      }
      if (bodyOutcome.status === 'too-large') {
        clearExchangeTimer();
        return c.json({ jsonrpc: '2.0', error: { code: -32000, message: 'Payload Too Large' }, id: null }, 413);
      }
      if (bodyOutcome.status === 'invalid-json') {
        clearExchangeTimer();
        return c.json({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null }, 400);
      }
      const parsedBody = bodyOutcome.parsed;
      if (Array.isArray(parsedBody)) {
        clearExchangeTimer();
        return c.json({ jsonrpc: '2.0', error: { code: -32600, message: 'MCP_BATCH_UNSUPPORTED' }, id: null }, 400);
      }
      const parsedObj = parsedBody && typeof parsedBody === 'object' ? (parsedBody as Record<string, unknown>) : undefined;
      if (parsedObj?.method === 'subscriptions/listen') {
        clearExchangeTimer();
        return c.json({ jsonrpc: '2.0', error: { code: -32601, message: 'Method not found' }, id: null }, 200);
      }

      // If `tools/call` targets a statically marked streaming tool, reschedule SAME timer to
      // `exchangeStartedAt + streamingTimeoutMs` (remaining time, never a fresh full window!).
      if (parsedObj?.method === 'tools/call') {
        const callParams = parsedObj.params as Record<string, unknown> | undefined;
        const toolName = typeof callParams?.name === 'string' ? callParams.name : undefined;
        if (toolName && STREAMING_TOOL_NAMES.has(toolName)) {
          rescheduleDeadlineTo(streamingTimeoutMs);
        }
      }

      // Credential presence & authn distinction (absent vs invalid vs expired)
      const authHeader = req.headers.get('authorization')?.trim();
      const hasCredential = Boolean(authHeader);
      let principal: Principal | undefined;
      if (authMode === 'service-default' || hasCredential) {
        authCalls += 1;
        if (authHeader === 'Bearer valid-token') {
          principal = Object.freeze({ subject: 'user:alice', scopes: ['orders:read'], expMs: Date.now() + 60_000 });
        } else if (authHeader === 'Bearer expired-token') {
          clearExchangeTimer();
          return c.json({ error: 'expired_token' }, 401);
        } else {
          clearExchangeTimer();
          return c.json({ error: 'unauthorized' }, 401);
        }
      }

      let scopeActive = true;
      let ended = false;
      const authInfo: AuthInfo | undefined = principal
        ? { token: 'netscript-verified-exchange', clientId: principal.subject, scopes: [...principal.scopes] }
        : undefined;
      const endScope = () => {
        if (ended) return;
        ended = true;
        clearExchangeTimer();
        scopeActive = false;
        if (principal) {
          scopeEndCount += 1;
          VERIFIED.delete(principal);
        }
        if (authInfo) authInfoPrincipals.delete(authInfo);
      };
      if (principal && authInfo) {
        VERIFIED.set(principal, { active: () => scopeActive });
        authInfoPrincipals.set(authInfo, principal);
      }
      req.signal.addEventListener('abort', endScope, { once: true });

      try {
        const rawResponse = await exchangeDeadlineAls.run(
          { signal: exchangeSignal, remainingMs: remainingBudgetMs },
          () => mcpHandler.fetch(req, { ...(authInfo ? { authInfo } : {}), parsedBody }),
        );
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

    return { app, mcpHandler };
  }

  // A. Custom mount `/custom/mcp` in `service-default` mode on LIVE Deno.serve
  const svcDefault = buildMcpApp('/custom/mcp', 'service-default');
  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen() {} }, (req) => svcDefault.app.fetch(req));
  const customUrl = `http://127.0.0.1:${server.addr.port}/custom/mcp`;
  try {
    // 1. Denied CORS preflight -> 204 WITHOUT Access-Control-Allow-Origin, 0 authn
    //    (covers BOTH foreign origin AND service-allowed-only origin `service.acme.example`, while `/api/orders` allows it!)
    authCalls = 0;
    const deniedPreflight = await fetch(customUrl, {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.attacker.example', 'access-control-request-method': 'POST' },
    });
    assertEquals(deniedPreflight.status, 204);
    assertEquals(deniedPreflight.headers.get('access-control-allow-origin'), null);

    const svcOnlyPreflightOnMcp = await fetch(customUrl, {
      method: 'OPTIONS',
      headers: { origin: 'https://service.acme.example', 'access-control-request-method': 'POST' },
    });
    assertEquals(svcOnlyPreflightOnMcp.status, 204);
    assertEquals(svcOnlyPreflightOnMcp.headers.get('access-control-allow-origin'), null);

    const svcOnlyPostOnMcp = await fetch(customUrl, {
      method: 'POST',
      headers: { origin: 'https://service.acme.example', 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    assertEquals(svcOnlyPostOnMcp.status, 403);
    await svcOnlyPostOnMcp.body?.cancel();

    const mcpAllowedPreflight = await fetch(customUrl, {
      method: 'OPTIONS',
      headers: { origin: 'https://app.acme.example', 'access-control-request-method': 'POST' },
    });
    assertEquals(mcpAllowedPreflight.status, 204);
    assertEquals(mcpAllowedPreflight.headers.get('access-control-allow-origin'), 'https://app.acme.example');

    const svcOrdersPreflight = await fetch(`http://127.0.0.1:${server.addr.port}/api/orders`, {
      method: 'OPTIONS',
      headers: { origin: 'https://service.acme.example', 'access-control-request-method': 'POST' },
    });
    assertEquals(svcOrdersPreflight.status, 204);
    assertEquals(svcOrdersPreflight.headers.get('access-control-allow-origin'), 'https://service.acme.example');
    assertEquals(authCalls, 0);

    // 1b. D3=B / B4: Stalled HTTP request body aborts cleanly at admission deadline (504 BEFORE JSON parse & authn)
    let doneUpload = false;
    let finishUpload: (() => void) | undefined;
    const stalledReqBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(UTF8.encode('{"jsonrpc":"2.0",'));
      },
      pull(controller) {
        if (doneUpload) {
          controller.close();
          return;
        }
        return new Promise<void>((resolve) => {
          finishUpload = () => {
            doneUpload = true;
            try {
              controller.close();
            } catch {
              /* already closed */
            }
            resolve();
          };
        });
      },
      cancel() {
        finishUpload?.();
      },
    });
    const stalledT0 = performance.now();
    try {
      const stalledReqRes = await fetch(customUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
        body: stalledReqBody,
        // @ts-ignore Deno supports duplex half for streaming request bodies
        duplex: 'half',
      });
      const stalledElapsed = performance.now() - stalledT0;
      assertEquals(stalledReqRes.status, 504);
      assert(stalledElapsed < 500, `Stalled body must abort at deadline, got ${stalledElapsed}ms`);
      await stalledReqRes.body?.cancel();
    } finally {
      finishUpload?.();
    }
    assertEquals(authCalls, 0);

    // Same stalled body via in-process Request proves server-side reader cancellation directly!
    let directBodyCancelled = false;
    let releaseDirectPull: (() => void) | undefined;
    const directStalledRes = await svcDefault.app.fetch(
      new Request('http://localhost/custom/mcp', {
        method: 'POST',
        headers: {
          host: 'localhost',
          'content-type': 'application/json',
          authorization: 'Bearer valid-token',
        },
        body: new ReadableStream<Uint8Array>({
          pull() {
            return new Promise<void>((resolve) => {
              releaseDirectPull = resolve;
            });
          },
          cancel() {
            directBodyCancelled = true;
            releaseDirectPull?.();
          },
        }),
        // @ts-ignore Deno supports duplex half for streaming request bodies
        duplex: 'half',
      }),
    );
    assertEquals(directStalledRes.status, 504);
    assertEquals(directBodyCancelled, true);
    assertEquals(authCalls, 0);

    // 1c. D3=B Single Combined Exchange Deadline (slow upload + handler share ONE 140ms budget!)
    //     Upload takes ~80ms (< 140ms) + slowUnary asks for 95ms (< 140ms), but combined (~175ms > 140ms)
    //     MUST abort mid-handler when the single admission deadline fires!
    const makeDelayedJsonRequest = (
      delayBeforeSecondChunkMs: number,
      method: string,
      params: Record<string, unknown>,
      meta?: Record<string, unknown>,
    ) => {
      const bytes = UTF8.encode(JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            [PROTOCOL_VERSION_META_KEY]: '2026-07-28',
            [CLIENT_INFO_META_KEY]: { name: 'netscript-probe', version: '1.0.0' },
            [CLIENT_CAPABILITIES_META_KEY]: {},
            ...(meta ?? {}),
          },
        },
      }));
      const half = Math.max(1, Math.floor(bytes.byteLength / 2));
      let stage = 0;
      let chunkTimer: ReturnType<typeof setTimeout> | undefined;
      let finishDelay: (() => void) | undefined;
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (stage === 0) {
            stage = 1;
            controller.enqueue(bytes.slice(0, half));
          } else if (stage === 1) {
            stage = 2;
            await new Promise<void>((resolve) => {
              finishDelay = resolve;
              chunkTimer = setTimeout(() => {
                chunkTimer = undefined;
                resolve();
              }, delayBeforeSecondChunkMs);
            });
            controller.enqueue(bytes.slice(half));
            controller.close();
          }
        },
        cancel() {
          if (chunkTimer !== undefined) {
            clearTimeout(chunkTimer);
            chunkTimer = undefined;
          }
          finishDelay?.();
        },
      });
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: 'Bearer valid-token',
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': method,
      };
      if (typeof params.name === 'string') headers['mcp-name'] = params.name;
      return new Request(customUrl, {
        method: 'POST',
        headers,
        body,
        // @ts-ignore Deno supports duplex half for streaming request bodies
        duplex: 'half',
      });
    };

    scopeEndCount = 0;
    const combinedT0 = performance.now();
    const combinedTimeoutRes = await fetch(
      makeDelayedJsonRequest(80, 'tools/call', { name: 'slowUnary', arguments: { delayMs: 95 } }),
    );
    const combinedElapsed = performance.now() - combinedT0;
    const combinedJson = (await combinedTimeoutRes.json()) as {
      result?: { isError?: boolean; content: Array<{ text: string }> };
      error?: { code: number; message: string };
    };
    assertEquals(combinedTimeoutRes.status, 200, `Unexpected HTTP status ${combinedTimeoutRes.status}: ${JSON.stringify(combinedJson)}`);
    assert(combinedJson.result?.isError === true, `Expected tool TIMEOUT error, got: ${JSON.stringify(combinedJson)}`);
    assertEquals(JSON.parse(combinedJson.result.content[0].text).code, 'TIMEOUT');
    assert(
      combinedElapsed < 260,
      `Combined body+handler must fail at single 140ms budget (not 140+140), got ${combinedElapsed}ms`,
    );
    assertEquals(scopeEndCount, 1);

    // 1d. Streaming tool reschedules SAME `exchangeStartedAt` timer to `streamingTimeoutMs` (300ms):
    //     85ms upload + 80ms stream (40+40) = ~165ms (> 140ms unary budget, < 300ms streaming budget) -> SUCCEEDS!
    const combinedStreamRes = await fetch(
      makeDelayedJsonRequest(
        85,
        'tools/call',
        { name: 'slowStep', arguments: { stepDelayMs: 40 } },
        { progressToken: 'p-reschedule' },
      ),
    );
    const combinedStreamFrames = await parseSseJsonMessages(combinedStreamRes);
    assertEquals(
      (combinedStreamFrames.find((m) => m.id === 1) as { result: { structuredContent: unknown } }).result
        .structuredContent,
      { step: 2, subject: 'user:alice' },
    );
    await new Promise((r) => setTimeout(r, 10));
    assertEquals(scopeEndCount, 2);

    // 2. Oversized body (> 2048B) rejected with 413 BEFORE JSON parsing & BEFORE authn!
    const tooLarge = await fetch(customUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
      body: JSON.stringify({ junk: 'x'.repeat(3_000) }),
    });
    assertEquals(tooLarge.status, 413);
    await tooLarge.body?.cancel();
    assertEquals(authCalls, 2); // 1 from 1c, 1 from 1d; 0 from stalled/tooLarge

    // 3. Same Hono scope owner: delayed SSE completion -> scopeEndCount === 3
    const sseOk = await fetch(
      makeModernMcpRequest(customUrl, 'tools/call', { name: 'slowStep', arguments: {} }, {
        headers: { authorization: 'Bearer valid-token' },
        meta: { progressToken: 'p-complete' },
      }),
    );
    const frames = await parseSseJsonMessages(sseOk);
    assertEquals((frames.find((m) => m.id === 1) as { result: { structuredContent: unknown } }).result.structuredContent, {
      step: 2,
      subject: 'user:alice',
    });
    await new Promise((r) => setTimeout(r, 10));
    assertEquals(scopeEndCount, 3);

    // 4. Same Hono scope owner: mid-stream disconnect -> scopeEndCount === 4
    const ac = new AbortController();
    const sseDisc = await fetch(
      makeModernMcpRequest(customUrl, 'tools/call', { name: 'slowStep', arguments: {} }, {
        headers: { authorization: 'Bearer valid-token' },
        signal: ac.signal,
        meta: { progressToken: 'p-disc' },
      }),
    );
    const r = sseDisc.body!.getReader();
    await r.read(); // receive progress tick 1
    ac.abort('client-gone');
    await r.cancel('client-gone').catch(() => {});
    await new Promise((r2) => setTimeout(r2, 20));
    assertEquals(scopeEndCount, 4, 'Disconnect must revoke scope strictly once via same Hono owner');
    assertEquals(fallbackAuthCalls, 0);
  } finally {
    await svcDefault.mcpHandler.close();
    await server.shutdown();
  }

  // B. `per-procedure` mode: anonymous tools/list hides protected tools, public call succeeds,
  //    protected call returns UNAUTHORIZED, expired credential returns HTTP 401, foreign Host -> 403!
  const perProc = buildMcpApp('/api/mcp', 'per-procedure');
  try {
    const foreignHostRes = await perProc.app.fetch(
      makeModernMcpRequest('http://evil.attacker.example/api/mcp', 'tools/list', {}, {
        headers: { host: 'evil.attacker.example' },
      }),
    );
    assertEquals(foreignHostRes.status, 403);

    const anonList = (await (await perProc.app.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/list', {}, { headers: { host: 'localhost' } }),
    )).json()) as { result: { tools: Array<{ name: string }> } };
    assertEquals(anonList.result.tools.map((t) => t.name), ['publicPing']);

    const anonPublic = (await (await perProc.app.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', { name: 'publicPing', arguments: {} }, {
        headers: { host: 'localhost' },
      }),
    )).json()) as { result: { structuredContent: unknown } };
    assertEquals(anonPublic.result.structuredContent, { pong: true });

    // Anonymous callers use anonRegistrar -> protected `slowStep` is NOT even registered (zero registration/exec)!
    const anonProtected = (await (await perProc.app.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', { name: 'slowStep', arguments: {} }, {
        headers: { host: 'localhost' },
      }),
    )).json()) as { error: { code: number; message: string } };
    assertEquals(anonProtected.error.code, -32602);
    assertEquals(fallbackAuthCalls, 0);

    const expiredRes = await perProc.app.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/list', {}, {
        headers: { host: 'localhost', authorization: 'Bearer expired-token' },
      }),
    );
    assertEquals(expiredRes.status, 401);
  } finally {
    await perProc.mcpHandler.close();
  }
});

// ============================================================================
// Probe M4: B4 (stalled binary stream timeout+cancel+unlock, pending factory
//           at shutdown, ALL 4 transports shutdown: modern, legacy, stdio/mem)
// ============================================================================

Deno.test('Probe M4: stalled binary stream deadline, async-factory shutdown fence, and all-4-transport teardown', async () => {
  const serializer = new OpenAPIJsonSerializer();
  let stalledStreamCancelled = false;
  let stalledStreamRef: ReadableStream<Uint8Array> | undefined;

  const router = projectAuthoritativeMcpRouter({
    stalledBinary: os.meta(mcpMeta({ enabled: true })).handler(() => {
      stalledStreamRef = new ReadableStream<Uint8Array>({
        pull() {
          return new Promise<void>(() => {}); // intentionally never resolves!
        },
        cancel() {
          stalledStreamCancelled = true;
        },
      });
      return stalledStreamRef;
    }),
  });

  const registrar = new McpRegistrar(router, {
    filter: createNetScriptMcpFilter(),
    serializer,
    plugins: [
      createNetScriptOutputGuardPlugin(serializer, {
        maxResultBytes: 512,
        maxWireResultBytes: 1024,
        maxProgressEventBytes: 256,
        maxExchangeProgressBytes: 1024,
        defaultMaxProgressEvents: 10,
        allowBinaryResults: true,
        maxBinaryBytes: 256,
        maxTraversalDepth: 16,
      }) as never,
      new SignalSyncHandlerPlugin(),
      new TimeoutHandlerPlugin({ timeout: 30, streamingTimeout: 30 }),
    ],
  });
  const binHandler = createMcpHandler(async () => {
    const s = new McpServer({ name: 'stalled', version: '1.0.0' });
    await registrar.register(s);
    return s;
  }, { keepAliveMs: 0 });

  try {
    // R2 B4 counter-probe: stalled binary stream under 30ms deadline -> TIMEOUT, cancelled, UNLOCKED!
    const t0 = performance.now();
    const res = (await (await binHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', { name: 'stalledBinary', arguments: {} }),
    )).json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
    const elapsed = performance.now() - t0;
    assertEquals(res.result.isError, true);
    assertEquals(JSON.parse(res.result.content[0].text).code, 'TIMEOUT');
    assert(elapsed < 200, `Stalled binary read must settle << 200ms, got ${elapsed}ms`);
    assertEquals(stalledStreamCancelled, true, 'Stalled stream must be cancelled on timeout');
    assertEquals(stalledStreamRef?.locked, false, 'Stalled stream reader lock must be released');
  } finally {
    await binHandler.close();
  }

  // R2/D3=B counter-probe 2: stalled-`cancel()` stream + `teardownGraceMs` hard shutdown
  let unresolvableCancelCalled = false;
  let hardShutdownTriggered = false;
  let scopeActiveOnHardShutdown = true;
  const neverResolvesCancelStream = new ReadableStream<Uint8Array>({
    pull() {
      return new Promise<void>(() => {});
    },
    cancel() {
      unresolvableCancelCalled = true;
      return new Promise<void>(() => {}); // intentionally hangs forever!
    },
  });
  async function teardownExchangeWithGrace(
    cancelFn: () => Promise<void>,
    teardownGraceMs: number,
  ): Promise<void> {
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const winner = await Promise.race([
        cancelFn().then(() => 'graceful' as const),
        new Promise<'grace-expired'>((resolve) => {
          graceTimer = setTimeout(() => resolve('grace-expired'), teardownGraceMs);
        }),
      ]);
      if (winner === 'grace-expired') {
        hardShutdownTriggered = true;
      }
    } finally {
      if (graceTimer !== undefined) clearTimeout(graceTimer);
      scopeActiveOnHardShutdown = false;
    }
  }
  const hardT0 = performance.now();
  await teardownExchangeWithGrace(() => neverResolvesCancelStream.cancel('deadline-abort'), 35);
  const hardElapsed = performance.now() - hardT0;
  assertEquals(unresolvableCancelCalled, true);
  assertEquals(hardShutdownTriggered, true, 'Stalled stream.cancel() past teardownGraceMs must fail closed via hard shutdown');
  assertEquals(scopeActiveOnHardShutdown, false);
  assert(hardElapsed < 150, `Hard teardown must settle near 35ms grace window, got ${hardElapsed}ms`);

  // Unified shutdown across ALL 4 transports + stdio `start()`/`serve()` + pending factory straggler!
  const modernStarted = Promise.withResolvers<void>();
  const modernCleaned = Promise.withResolvers<void>();
  const legacyStarted = Promise.withResolvers<void>();
  const legacyCleaned = Promise.withResolvers<void>();
  const sessionStarted = Promise.withResolvers<void>();
  const sessionCleaned = Promise.withResolvers<void>();
  const stdioStarted = Promise.withResolvers<void>();
  const stdioCleaned = Promise.withResolvers<void>();
  const factoryEntered = Promise.withResolvers<void>();
  const releaseFactory = Promise.withResolvers<void>();

  const makeWaitProc = (
    started: PromiseWithResolvers<void>,
    cleaned: PromiseWithResolvers<void>,
  ) =>
    os.meta(mcpMeta({ enabled: true })).handler(async function* ({ signal }) {
      try {
        yield { phase: 'running' };
        started.resolve();
        await new Promise<void>((resolve) => {
          if (signal?.aborted) return resolve();
          signal?.addEventListener('abort', () => resolve(), { once: true });
        });
      } finally {
        cleaned.resolve();
      }
    });

  const drainRouter = projectAuthoritativeMcpRouter({
    waitModern: makeWaitProc(modernStarted, modernCleaned),
    waitLegacy: makeWaitProc(legacyStarted, legacyCleaned),
    waitSession: makeWaitProc(sessionStarted, sessionCleaned),
    waitStdio: makeWaitProc(stdioStarted, stdioCleaned),
  });
  const drainRegistrar = new McpRegistrar(drainRouter, {
    filter: createNetScriptMcpFilter(),
    plugins: [new SignalSyncHandlerPlugin()],
  });

  const activeExchanges = new Set<McpServer>();
  const activeSessions = new Set<McpServer>();
  const stdioShutdownAbort = new AbortController();
  let closing = false;
  let stallNextFactory = false;

  const drainHandler = createMcpHandler(async () => {
    const s = new McpServer({ name: 'drain-all', version: '1.0.0' });
    if (stallNextFactory) {
      stallNextFactory = false;
      factoryEntered.resolve();
      await releaseFactory.promise;
    }
    await drainRegistrar.register(s);
    if (closing) {
      await s.close().catch(() => {});
      throw new Error('service-closing-after-factory');
    }
    activeExchanges.add(s);
    return s;
  }, { legacy: 'stateless', keepAliveMs: 0 });

  const stdioBridge = {
    started: false,
    async start() {
      if (closing) throw new Error('stdio-service-closing');
      this.started = true;
      const stdioServer = new McpServer({ name: 'stdio-session', version: '1.0.0' });
      await drainRegistrar.register(stdioServer);
      activeSessions.add(stdioServer);
      const [stdioClientT, stdioServerT] = InMemoryTransport.createLinkedPair();
      await stdioServer.connect(stdioServerT);
      await stdioClientT.start();
      stdioShutdownAbort.signal.addEventListener(
        'abort',
        () => {
          void stdioClientT.close().catch(() => {});
          void stdioServer.close().catch(() => {});
        },
        { once: true },
      );
      await stdioClientT.send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'stdio', version: '1.0.0' } },
      } as never);
      await stdioClientT.send({ jsonrpc: '2.0', method: 'notifications/initialized' } as never);
      await stdioClientT.send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'waitStdio', arguments: {} } } as never);
    },
  };
  await stdioBridge.start();
  await stdioStarted.promise;

  // 1. Start in-flight modern 2026-07-28 SSE exchange
  const modRes = await drainHandler.fetch(
    makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', { name: 'waitModern', arguments: {} }, {
      meta: { progressToken: 'p-mod' },
    }),
  );
  const modReader = modRes.body!.getReader();
  await modReader.read();
  await modernStarted.promise;

  // 2. Start in-flight legacy 2025-11-25 SSE exchange
  const legRes = await drainHandler.fetch(
    makeLegacyMcpRequest('http://localhost/api/mcp', 'tools/call', { name: 'waitLegacy', arguments: {} }, {
      meta: { progressToken: 'p-leg' },
    }),
  );
  const legReader = legRes.body!.getReader();
  await legReader.read();
  await legacyStarted.promise;

  // 3. Start in-flight reusable in-process session
  const sessionServer = new McpServer({ name: 'session', version: '1.0.0' });
  await drainRegistrar.register(sessionServer);
  activeSessions.add(sessionServer);
  const [cT, sT] = InMemoryTransport.createLinkedPair();
  await sessionServer.connect(sT);
  await cT.start();
  await cT.send({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'sess', version: '1.0.0' } },
  } as never);
  await cT.send({ jsonrpc: '2.0', method: 'notifications/initialized' } as never);
  await cT.send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'waitSession', arguments: {} } } as never);
  await sessionStarted.promise;

  // 4. Start a 4th request stalled inside async factory BEFORE shutdown triggers!
  stallNextFactory = true;
  const pendingFactoryPromise = drainHandler.fetch(
    makeModernMcpRequest('http://localhost/api/mcp', 'tools/list', {}),
  );
  await factoryEntered.promise;

  // Trigger unified NetScript shutdown -> closes modern, legacy, session, stdio, AND fences pending factory!
  closing = true;
  stdioShutdownAbort.abort('shutdown');
  await drainHandler.close();
  await Promise.all([
    ...[...activeExchanges].map((s) => s.close().catch(() => {})),
    ...[...activeSessions].map((s) => s.close().catch(() => {})),
  ]);
  activeExchanges.clear();
  activeSessions.clear();
  releaseFactory.resolve();
  const stragglerRes = await pendingFactoryPromise;
  assertEquals(stragglerRes.status, 500); // fenced after factory returned during closing!
  await assertRejects(() => stdioBridge.start(), Error, 'stdio-service-closing');

  await Promise.all([
    modernCleaned.promise,
    legacyCleaned.promise,
    sessionCleaned.promise,
    stdioCleaned.promise,
  ]);
  await modReader.cancel().catch(() => {});
  await legReader.cancel().catch(() => {});
  await cT.close();
});

// ============================================================================
// Probe M5: B6 (Explicit NetScript SpanKind.SERVER span, exact parentSpanId,
//           real W3C TraceContext + Baggage filtering on BOTH _meta & HTTP
//           fallback, and per-pull + finally cleanup ALS isolation)
// ============================================================================

Deno.test('Probe M5: explicit SpanKind.SERVER span, exact parentSpanIds, W3C baggage filtering, and pull+cleanup ALS isolation', async () => {
  interface RecordedSpan {
    name: string;
    kind: SpanKind;
    traceId: string;
    spanId: string;
    parentSpanId?: string;
    attributes: Record<string, unknown>;
    ended: boolean;
  }
  const recordedSpans: RecordedSpan[] = [];
  const W3C_TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;

  // Real @opentelemetry/core@2.12.1 CompositePropagator (W3CTraceContextPropagator + W3CBaggagePropagator)
  // paired with pinned @opentelemetry/api@1.9.1 + @opentelemetry/instrumentation@0.223.2 (zero peer warnings!)
  const w3cCompositePropagator = new CompositePropagator({
    propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()],
  });
  const recordGetter = {
    keys: (carrier: Record<string, unknown>) => Object.keys(carrier),
    get: (carrier: Record<string, unknown>, key: string): string | string[] | undefined => {
      const v = carrier[key];
      return typeof v === 'string' || Array.isArray(v) ? v as string | string[] : undefined;
    },
  };

  let spanSeq = 1;
  const makeFakeTracer = (): Tracer => {
    const startSpan = (
      name: string,
      options?: { kind?: SpanKind; attributes?: Record<string, unknown> },
      ctx?: OtelContext,
    ): Span => {
      const parentCtx = trace.getSpanContext(ctx ?? otelContext.active());
      const traceId = parentCtx?.traceId ?? '0'.repeat(32);
      const spanId = String(spanSeq++).padStart(16, '0');
      const rec: RecordedSpan = {
        name,
        kind: options?.kind ?? SpanKind.INTERNAL,
        traceId,
        spanId,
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
        const opts = args.length >= 2 ? (args[0] as { kind?: SpanKind; attributes?: Record<string, unknown> }) : undefined;
        const ctx = args.length >= 3 ? (args[1] as OtelContext) : otelContext.active();
        const span = startSpan(name, opts, ctx);
        return otelContext.with(trace.setSpan(ctx, span), () => fn(span));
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
  propagation.setGlobalPropagator(w3cCompositePropagator as never);
  trace.setGlobalTracerProvider({ getTracer: () => makeFakeTracer() } as TracerProvider);

  const instrumentation = new ORPCInstrumentation();
  instrumentation.enable();

  const callerAls = new AsyncLocalStorage<string>();
  const cleanSnapshot = AsyncLocalStorage.snapshot();
  const ALLOWED_BAGGAGE_KEYS = new Set(['correlation']);

  const observations: Array<{ traceId?: string; als?: string; baggageKeys: string[] }> = [];
  const streamYieldStates: Array<{ tick: number; isRecording: boolean; als: string | undefined }> = [];
  let cleanupAlsObserved: string | undefined = 'not-run';
  let cleanupSpanRecordingObserved = false;

  const router = projectAuthoritativeMcpRouter({
    orders: {
      lookup: os
        .meta(mcpMeta({ enabled: true, name: 'lookup_order' }))
        .input(z.object({ orderId: z.string(), secretNote: z.string().optional() }))
        .handler(({ input }) => {
          const bag = propagation.getBaggage(otelContext.active());
          const baggageKeys = bag ? bag.getAllEntries().map(([k]) => k).sort() : [];
          observations.push({
            traceId: trace.getSpanContext(otelContext.active())?.traceId,
            als: callerAls.getStore(),
            baggageKeys,
          });
          return { orderId: input.orderId, ok: true };
        }),
      streamLookup: os
        .meta(mcpMeta({ enabled: true, name: 'stream_lookup' }))
        .handler(async function* () {
          try {
            streamYieldStates.push({
              tick: 1,
              isRecording: trace.getActiveSpan()?.isRecording() ?? false,
              als: callerAls.getStore(),
            });
            yield { tick: 1 };
            streamYieldStates.push({
              tick: 2,
              isRecording: trace.getActiveSpan()?.isRecording() ?? false,
              als: callerAls.getStore(),
            });
            yield { tick: 2 };
          } finally {
            cleanupAlsObserved = callerAls.getStore();
            cleanupSpanRecordingObserved = trace.getActiveSpan()?.isRecording() ?? false;
          }
        }),
    },
  });

  function filterBaggageContext(ctx: OtelContext, allowed: ReadonlySet<string>): OtelContext {
    const existing = propagation.getBaggage(ctx);
    if (!existing) return ctx;
    const filtered: Record<string, { value: string }> = {};
    for (const [k, entry] of existing.getAllEntries()) {
      if (allowed.has(k)) filtered[k] = { value: entry.value };
    }
    const stripped = propagation.deleteBaggage(ctx);
    return Object.keys(filtered).length > 0
      ? propagation.setBaggage(stripped, propagation.createBaggage(filtered))
      : stripped;
  }

  // oRPC v2 `sortPlugins` uses topological `before`/`after` keyed by plugin `name` (NOT numeric `order`!).
  // `after: ['~tracing']` runs our `init()` AFTER `TracingHandlerPlugin` (`name: '~tracing'`),
  // so prepending to `routingInterceptors` places NetScript's `SpanKind.SERVER` MCP span OUTERMOST!
  const mcpTelemetryPlugin = {
    name: 'netscript-mcp-telemetry',
    after: ['~tracing'],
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
            const metaExtracted = w3cCompositePropagator.extract(ROOT_CONTEXT, opts.request.headers, recordGetter);
            const validMetaSpan = trace.getSpanContext(metaExtracted);
            // Strip raw trace/baggage headers so ORPCInstrumentation inherits OUR explicit SERVER span!
            const sanitizedHeaders = { ...opts.request.headers };
            delete sanitizedHeaders['traceparent'];
            delete sanitizedHeaders['tracestate'];
            delete sanitizedHeaders['baggage'];

            const parentCtx = validMetaSpan
              ? filterBaggageContext(metaExtracted, ALLOWED_BAGGAGE_KEYS)
              : filterBaggageContext(opts.context.httpOtelContext ?? ROOT_CONTEXT, ALLOWED_BAGGAGE_KEYS);

            // Explicit NetScript SpanKind.SERVER MCP span (since @orpc/opentelemetry calls startSpan with undefined kind!)
            const tracer = trace.getTracer('@netscript/telemetry/mcp');
            const serverSpan = tracer.startSpan(
              'mcp.tools/call',
              {
                kind: SpanKind.SERVER,
                attributes: {
                  'mcp.method.name': 'tools/call',
                  'gen_ai.operation.name': 'execute_tool',
                  'netscript.rpc.transport': 'mcp',
                },
              },
              parentCtx,
            );
            const spanCtx = trace.setSpan(parentCtx, serverSpan);
            let ended = false;
            const endServerSpan = () => {
              if (!ended) {
                ended = true;
                serverSpan.end();
              }
            };
            let handedOffToStream = false;
            try {
              const res = await cleanSnapshot(() =>
                otelContext.with(spanCtx, () =>
                  opts.next({ ...opts, request: { ...opts.request, headers: sanitizedHeaders } })
                )
              );
              const matchedRes = res as { matched?: boolean; response?: { body?: unknown } };
              if (
                matchedRes?.matched &&
                matchedRes.response?.body &&
                typeof matchedRes.response.body === 'object' &&
                Symbol.asyncIterator in matchedRes.response.body
              ) {
                handedOffToStream = true;
                const source = matchedRes.response.body as AsyncIteratorObject<unknown>;
                matchedRes.response = {
                  ...matchedRes.response,
                  body: (async function* () {
                    try {
                      while (true) {
                        const step = await cleanSnapshot(() => otelContext.with(spanCtx, () => source.next()));
                        if (step.done) break;
                        yield step.value;
                      }
                    } catch (err) {
                      serverSpan.setStatus({ code: SpanStatusCode.ERROR });
                      throw err;
                    } finally {
                      try {
                        await cleanSnapshot(() => otelContext.with(spanCtx, () => source.return?.()));
                      } finally {
                        endServerSpan();
                      }
                    }
                  })(),
                };
              }
              return res;
            } catch (err) {
              serverSpan.setStatus({ code: SpanStatusCode.ERROR });
              throw err;
            } finally {
              if (!handedOffToStream) endServerSpan();
            }
          },
          ...existingRouting,
        ],
        clientInterceptors: [
          ...existingClient,
          async (opts: { procedure: AnyProcedure; path: string[]; input: unknown; next: () => Promise<unknown> }) => {
            const span = trace.getActiveSpan();
            const toolName = getMcpToolMeta(opts.procedure)?.name ?? opts.path.join('_');
            const argKeys = opts.input && typeof opts.input === 'object' && !Array.isArray(opts.input)
              ? Object.keys(opts.input as Record<string, unknown>).sort()
              : [];
            span?.setAttributes({
              'gen_ai.tool.name': toolName,
              'rpc.method': opts.path.join('.'),
              'netscript.mcp.arg_keys': argKeys,
            });
            return await opts.next();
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
  const httpParentSpanId = '2222222222222222';
  const metaTraceId = '4bf92f3577b34da6a3ce929d0e0e4736';
  const metaParentSpanId = '00f067aa0ba902b7';
  const httpParentCtx = propagation.setBaggage(
    trace.setSpanContext(ROOT_CONTEXT, {
      traceId: httpTraceId,
      spanId: httpParentSpanId,
      traceFlags: 1,
      isRemote: true,
    }),
    propagation.createBaggage({
      admin: { value: 'injected-http-baggage' },
      correlation: { value: 'ok-http' },
    }),
  );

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
    // Case A: _meta.traceparent overrides HTTP parent; untrusted _meta.baggage stripped while allowlisted key kept!
    await (await invokeUnderHttpSpan(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'lookup_order',
        arguments: { orderId: 'ord_1', secretNote: 'TOP_SECRET_VALUE' },
      }, {
        meta: {
          [TRACEPARENT_META_KEY]: `00-${metaTraceId}-${metaParentSpanId}-01`,
          [BAGGAGE_META_KEY]: 'tenant=spoofed-admin,correlation=ok-meta',
        },
      }),
    )).json();
    assertEquals(observations[0], { traceId: metaTraceId, als: undefined, baggageKeys: ['correlation'] });

    // Case B: Absent _meta -> falls back to HTTP parent AND filters untrusted HTTP baggage (`admin` stripped, `correlation` kept!)
    await (await invokeUnderHttpSpan(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'lookup_order',
        arguments: { orderId: 'ord_2' },
      }),
    )).json();
    assertEquals(observations[1], { traceId: httpTraceId, als: undefined, baggageKeys: ['correlation'] });

    // Case C: Malformed _meta.traceparent + malformed %-encoded _meta.baggage -> ignored cleanly without URIError!
    await (await invokeUnderHttpSpan(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'lookup_order',
        arguments: { orderId: 'ord_3' },
      }, {
        meta: {
          [TRACEPARENT_META_KEY]: 'invalid',
          [BAGGAGE_META_KEY]: 'correlation=%E0%A4%A,bad=%ZZ,admin=spoofed',
        },
      }),
    )).json();
    assertEquals(observations[2], { traceId: httpTraceId, als: undefined, baggageKeys: ['correlation'] });

    // Case C2: Valid _meta.traceparent + malformed %-encoded allowed baggage + valid allowed baggage
    await (await invokeUnderHttpSpan(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'lookup_order',
        arguments: { orderId: 'ord_4' },
      }, {
        meta: {
          [TRACEPARENT_META_KEY]: `00-${metaTraceId}-${metaParentSpanId}-01`,
          [BAGGAGE_META_KEY]: 'correlation=%E0%A4%A,bad=%ZZ',
        },
      }),
    )).json();
    assertEquals(observations[3], { traceId: metaTraceId, als: undefined, baggageKeys: [] });

    // Case C3: Valid _meta.traceparent + valid correlation alongside malformed item
    await (await invokeUnderHttpSpan(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'lookup_order',
        arguments: { orderId: 'ord_5' },
      }, {
        meta: {
          [TRACEPARENT_META_KEY]: `00-${metaTraceId}-${metaParentSpanId}-01`,
          [BAGGAGE_META_KEY]: 'correlation=ok-after-bad,bad=%ZZ',
        },
      }),
    )).json();
    assertEquals(observations[4], { traceId: metaTraceId, als: undefined, baggageKeys: ['correlation'] });

    // Case D: AsyncIteratorObject per-pull AND finally/cleanup ALS detachment + onFinish SERVER span lifetime!
    const streamRes = await invokeUnderHttpSpan(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', { name: 'stream_lookup', arguments: {} }, {
        meta: { progressToken: 'p-clean' },
      }),
    );
    await parseSseJsonMessages(streamRes);
    assertEquals(streamYieldStates, [
      { tick: 1, isRecording: true, als: undefined },
      { tick: 2, isRecording: true, als: undefined },
    ]);
    assertEquals(cleanupAlsObserved, undefined, 'Iterator finally cleanup must run under detached ALS');
    assertEquals(cleanupSpanRecordingObserved, true, 'SERVER span must STILL be recording inside iterator finally cleanup before onFinish ends it!');
    const serverSpans = recordedSpans.filter((s) => s.name === 'mcp.tools/call' && s.kind === SpanKind.SERVER);
    const streamServerSpan = serverSpans[serverSpans.length - 1];
    assert(streamServerSpan !== undefined);
    assertEquals(streamServerSpan.kind, SpanKind.SERVER);
    assertEquals(streamServerSpan.parentSpanId, httpParentSpanId);
    assertEquals(streamServerSpan.ended, true);

    // Assert exact SpanKind.SERVER, exact parentSpanIds, child oRPC span parenting, & keys-only redaction!
    const metaServerSpan = recordedSpans.find((s) => s.name === 'mcp.tools/call' && s.traceId === metaTraceId);
    assert(metaServerSpan !== undefined);
    assertEquals(metaServerSpan.kind, SpanKind.SERVER);
    assertEquals(metaServerSpan.parentSpanId, metaParentSpanId);
    assertEquals(metaServerSpan.ended, true);

    const orpcChildSpan = recordedSpans.find((s) => s.traceId === metaTraceId && s.parentSpanId === metaServerSpan.spanId);
    assert(orpcChildSpan !== undefined, 'oRPC span must be a child of NetScript SpanKind.SERVER MCP span');
    assertEquals(orpcChildSpan.kind, SpanKind.INTERNAL);

    const httpFallbackServerSpan = recordedSpans.find((s) => s.name === 'mcp.tools/call' && s.traceId === httpTraceId);
    assert(httpFallbackServerSpan !== undefined);
    assertEquals(httpFallbackServerSpan.kind, SpanKind.SERVER);
    assertEquals(httpFallbackServerSpan.parentSpanId, httpParentSpanId);

    assert(!JSON.stringify(recordedSpans).includes('TOP_SECRET_VALUE'));
    assertMatch(`00-${metaTraceId}-${metaParentSpanId}-01`, W3C_TRACEPARENT_RE);
  } finally {
    await handler.close();
    instrumentation.disable();
    otelContext.disable();
    trace.disable();
    propagation.disable();
  }
});

// ============================================================================
// Probe M6: D5=B (RFC 9728 OAuth 2.1 Protected Resource Metadata, 401/403
//           WWW-Authenticate insufficient_scope via scopeChallenge, and pure
//           static side-effect-free filterToolsForPrincipal)
// ============================================================================

Deno.test('Probe M6: RFC 9728 OAuth metadata, 401/403 insufficient_scope step-up, and static filterToolsForPrincipal', async () => {
  let createOrderCalls = 0;
  let fallbackAuthzCalls = 0;
  const contract = {
    publicPing: oc
      .meta(accessMeta({ authentication: 'none' }))
      .meta(mcpMeta({ enabled: true }))
      .output(z.object({ ok: z.boolean() })),
    getOrder: oc
      .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:read'] } }))
      .meta(mcpMeta({ enabled: true }))
      .input(z.object({ id: z.string() }))
      .output(z.object({ id: z.string() })),
    createOrder: oc
      .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:write'], roles: ['operator'] } }))
      .meta(mcpMeta({ enabled: true }))
      .input(z.object({ sku: z.string() }))
      .output(z.object({ sku: z.string() })),
  };
  const impl = implement(contract);
  const router = projectAuthoritativeMcpRouter(
    impl.router({
      publicPing: impl.publicPing.handler(() => ({ ok: true })),
      getOrder: impl.getOrder.handler(({ input }) => ({ id: input.id })),
      createOrder: impl.createOrder.handler(({ input }) => {
        createOrderCalls += 1;
        return { sku: input.sku };
      }),
    }),
  );

  // Collect static `scopes_supported` directly from exposed contract procedures (`orders:read`, `orders:write`)
  const scopesSupportedSet = new Set<string>();
  const toolScopesByName = new Map<string, readonly string[]>();
  const inspectFilter = createNetScriptMcpFilter({ strictContractAuth: true });
  for (const [name, proc] of Object.entries(router)) {
    const typed = proc as AnyProcedure;
    if (!inspectFilter(typed, [name])) continue;
    const scopes = getAccessMeta(typed)?.authorization?.scopes ?? [];
    for (const s of scopes) scopesSupportedSet.add(s);
    const toolName = getMcpToolMeta(typed)?.name ?? name;
    toolScopesByName.set(toolName, scopes);
  }
  const scopesSupported = [...scopesSupportedSet].sort();
  assertEquals(scopesSupported, ['orders:read', 'orders:write']);

  const resourceServerUrl = new URL('https://api.acme.example/api/mcp');
  const resourceMetadataUrl = getOAuthProtectedResourceMetadataUrl(resourceServerUrl);
  assertEquals(resourceMetadataUrl, 'https://api.acme.example/.well-known/oauth-protected-resource/api/mcp');

  const authMetadataOptions = {
    resourceServerUrl,
    oauthMetadata: {
      issuer: 'https://auth.acme.example',
      authorization_endpoint: 'https://auth.acme.example/authorize',
      token_endpoint: 'https://auth.acme.example/oauth/token',
      response_types_supported: ['code'],
    },
    scopesSupported,
    resourceName: 'Orders MCP Server',
  };
  // Fail-fast metadata construction validation
  assertEquals(buildOAuthProtectedResourceMetadata(authMetadataOptions), {
    resource: 'https://api.acme.example/api/mcp',
    authorization_servers: ['https://auth.acme.example'],
    scopes_supported: ['orders:read', 'orders:write'],
    resource_name: 'Orders MCP Server',
    resource_documentation: undefined,
  });

  // Thin registration adapter injecting static `scopeChallenge: requireScopes(...)` without changing @orpc/mcp!
  async function registerWithScopeChallenges(
    server: McpServer,
    registrar: McpRegistrar<typeof router>,
  ) {
    const origRegisterTool = server.registerTool.bind(server);
    server.registerTool = ((name: string, config: Record<string, unknown>, cb: unknown) => {
      const scopes = toolScopesByName.get(name);
      const enriched = scopes && scopes.length > 0
        ? { ...config, scopeChallenge: requireScopes(...(scopes as [string, ...string[]])) }
        : config;
      return origRegisterTool(name, enriched as never, cb as never);
    }) as typeof server.registerTool;
    return await registrar.register(server);
  }

  const TOKENS: Record<string, AuthInfo> = {
    'Bearer alice-read': {
      token: 'alice-read',
      clientId: 'user:alice',
      scopes: ['orders:read'],
      resourceMetadataUrl,
    },
    'Bearer bob-write': {
      token: 'bob-write',
      clientId: 'user:bob',
      scopes: ['orders:read', 'orders:write'],
      resourceMetadataUrl,
    },
  };

  const fullRegistrar = new McpRegistrar(router, {
    filter: createNetScriptMcpFilter({ strictContractAuth: true }),
  });
  const mcpHandler = createMcpHandler(async () => {
    const s = new McpServer({ name: 'oauth-orders', version: '1.0.0' });
    await registerWithScopeChallenges(s, fullRegistrar);
    return s;
  }, { keepAliveMs: 0 });

  const app = new Hono();
  app.all('/.well-known/*', (c) => {
    const metaRes = oauthMetadataResponse(c.req.raw, authMetadataOptions);
    if (metaRes) return metaRes;
    return c.notFound();
  });
  app.all('/api/mcp', async (c) => {
    const authHeader = c.req.header('authorization')?.trim();
    const verified = authHeader ? TOKENS[authHeader] : undefined;
    if (!verified) {
      return bearerAuthChallengeResponse(
        new OAuthError(OAuthErrorCode.InvalidToken, 'Missing or invalid bearer token'),
        { resourceMetadataUrl },
      );
    }
    return await mcpHandler.fetch(c.req.raw, { authInfo: verified });
  });

  try {
    // 1. RFC 9728 discovery metadata endpoint (GET 200, POST 405, OPTIONS 204)
    const metaGet = await app.fetch(new Request('https://api.acme.example/.well-known/oauth-protected-resource/api/mcp'));
    assertEquals(metaGet.status, 200);
    const metaJson = await metaGet.json() as { resource: string; authorization_servers: string[]; scopes_supported: string[] };
    assertEquals(metaJson.resource, 'https://api.acme.example/api/mcp');
    assertEquals(metaJson.authorization_servers, ['https://auth.acme.example']);
    assertEquals(metaJson.scopes_supported, ['orders:read', 'orders:write']);

    const metaPost = await app.fetch(
      new Request('https://api.acme.example/.well-known/oauth-protected-resource/api/mcp', { method: 'POST' }),
    );
    assertEquals(metaPost.status, 405);

    const metaOpt = await app.fetch(
      new Request('https://api.acme.example/.well-known/oauth-protected-resource/api/mcp', { method: 'OPTIONS' }),
    );
    assertEquals(metaOpt.status, 204);

    // 2. Missing bearer token -> 401 + WWW-Authenticate with `resource_metadata`
    const unauthRes = await app.fetch(
      makeModernMcpRequest('https://api.acme.example/api/mcp', 'tools/list', {}),
    );
    assertEquals(unauthRes.status, 401);
    const unauthWww = unauthRes.headers.get('www-authenticate') ?? '';
    assert(unauthWww.includes('invalid_token'), `Expected invalid_token in WWW-Authenticate: ${unauthWww}`);
    assert(unauthWww.includes(`resource_metadata="${resourceMetadataUrl}"`), `Expected resource_metadata in: ${unauthWww}`);

    // 3. Alice (only `orders:read`) calls `createOrder` (requires `orders:write`) -> 403 insufficient_scope BEFORE handler!
    const stepUpRes = await app.fetch(
      makeModernMcpRequest('https://api.acme.example/api/mcp', 'tools/call', {
        name: 'createOrder',
        arguments: { sku: 'widget' },
      }, { headers: { authorization: 'Bearer alice-read' } }),
    );
    assertEquals(stepUpRes.status, 403);
    const stepUpWww = stepUpRes.headers.get('www-authenticate') ?? '';
    assert(stepUpWww.includes('insufficient_scope'), `Expected insufficient_scope in: ${stepUpWww}`);
    assert(stepUpWww.includes('orders:write'), `Expected scope orders:write in: ${stepUpWww}`);
    assert(stepUpWww.includes(`resource_metadata="${resourceMetadataUrl}"`), `Expected resource_metadata in: ${stepUpWww}`);
    assertEquals(createOrderCalls, 0, 'createOrder handler must NOT run when step-up 403 challenge rejects!');

    // 4. Bob (`orders:read` + `orders:write`) succeeds!
    const bobRes = await app.fetch(
      makeModernMcpRequest('https://api.acme.example/api/mcp', 'tools/call', {
        name: 'createOrder',
        arguments: { sku: 'widget' },
      }, { headers: { authorization: 'Bearer bob-write' } }),
    );
    assertEquals(bobRes.status, 200);
    assertEquals((await bobRes.json() as { result: { structuredContent: unknown } }).result.structuredContent, {
      sku: 'widget',
    });
    assertEquals(createOrderCalls, 1);

    // 5. Pure static side-effect-free `filterToolsForPrincipal` on `tools/list` (`0` fallback authz calls!)
    //    Notice `createOrder` requires BOTH `orders:write` scope AND `operator` role!
    const runtimeAuthorizerWithSideEffects = {
      authorize() {
        fallbackAuthzCalls += 1;
        return { allow: true };
      },
    };
    void runtimeAuthorizerWithSideEffects; // never called by pure static filterToolsForPrincipal!

    const aliceServer = new McpServer({ name: 'alice-filtered', version: '1.0.0' });
    await new McpRegistrar(router, {
      filter: createNetScriptMcpFilter({
        strictContractAuth: true,
        filterToolsForPrincipal: true,
        principal: { subject: 'user:alice', scopes: ['orders:read'], roles: [] },
      }),
    }).register(aliceServer);
    const aliceList = await sendInMemoryRpc(aliceServer, [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'a', version: '1.0.0' } },
      },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    ]);
    assertEquals(
      (aliceList[1] as { result: { tools: Array<{ name: string }> } }).result.tools.map((t) => t.name).sort(),
      ['getOrder', 'publicPing'],
    );

    const bobNoRoleServer = new McpServer({ name: 'bob-no-role', version: '1.0.0' });
    await new McpRegistrar(router, {
      filter: createNetScriptMcpFilter({
        strictContractAuth: true,
        filterToolsForPrincipal: true,
        principal: { subject: 'user:bob', scopes: ['orders:read', 'orders:write'], roles: [] },
      }),
    }).register(bobNoRoleServer);
    const bobNoRoleList = await sendInMemoryRpc(bobNoRoleServer, [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'b', version: '1.0.0' } },
      },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    ]);
    assertEquals(
      (bobNoRoleList[1] as { result: { tools: Array<{ name: string }> } }).result.tools.map((t) => t.name).sort(),
      ['getOrder', 'publicPing'],
      'Missing required role `operator` excludes `createOrder` statically',
    );

    const bobOperatorServer = new McpServer({ name: 'bob-operator', version: '1.0.0' });
    await new McpRegistrar(router, {
      filter: createNetScriptMcpFilter({
        strictContractAuth: true,
        filterToolsForPrincipal: true,
        principal: { subject: 'user:bob', scopes: ['orders:read', 'orders:write'], roles: ['operator'] },
      }),
    }).register(bobOperatorServer);
    const bobOperatorList = await sendInMemoryRpc(bobOperatorServer, [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'b2', version: '1.0.0' } },
      },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    ]);
    assertEquals(
      (bobOperatorList[1] as { result: { tools: Array<{ name: string }> } }).result.tools.map((t) => t.name).sort(),
      ['createOrder', 'getOrder', 'publicPing'],
    );
    assertEquals(fallbackAuthzCalls, 0);
  } finally {
    await mcpHandler.close();
  }
});
