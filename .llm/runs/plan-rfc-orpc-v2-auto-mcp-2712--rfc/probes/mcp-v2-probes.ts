/**
 * RFC Empirical Probes for #2712 — oRPC v2 Native MCP Tool Exposure (`@orpc/mcp@2.0.0-beta.53`
 * + `@modelcontextprotocol/server@2.3.1` + RFC 0012 procedure pipeline on Deno 2.9.8).
 *
 * Runs completely standalone (`--no-lock --no-config`) so workspace `packages/`, `plugins/`,
 * `deno.json`, and `deno.lock` remain untouched.
 *
 * Usage:
 *   deno check --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
 *   deno test --no-lock --no-config -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
 */

import { assert, assertEquals, assertMatch, assertRejects, assertStringIncludes } from 'jsr:@std/assert@1';
import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'npm:zod@4.6.7';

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
import { getOpenAPIMeta } from 'npm:@orpc/openapi@2.0.0-beta.53';
import { getMcpToolMeta, mcp, McpRegistrar } from 'npm:@orpc/mcp@2.0.0-beta.53';
import { ORPCInstrumentation } from 'npm:@orpc/opentelemetry@2.0.0-beta.53';
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  createMcpHandler,
  hostHeaderValidationResponse,
  InMemoryTransport,
  localhostAllowedHostnames,
  localhostAllowedOrigins,
  McpServer,
  originValidationResponse,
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

interface NetScriptMcpMeta {
  readonly enabled: boolean;
  readonly name?: string;
  readonly title?: string;
  readonly description?: string;
  readonly annotations?: NetScriptMcpToolAnnotations;
  readonly maxResultBytes?: number;
  readonly maxProgressEvents?: number;
  readonly allowDeprecated?: boolean;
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
 * Browser-safe `mcpMeta(...)` plugin writing BOTH NetScript's `meta.mcp` policy
 * record AND upstream `@orpc/mcp`'s `meta['~mcp/tool']` descriptor (when enabled)
 * without importing `@orpc/mcp` or `@modelcontextprotocol/server` into `@netscript/contracts`.
 */
function mcpMeta(incoming: NetScriptMcpMeta) {
  return {
    name: 'mcp' as const,
    init(meta: Meta): Meta {
      const existingNetscript = meta['mcp'] as NetScriptMcpMeta | undefined;
      const mergedNetscript: NetScriptMcpMeta = {
        ...existingNetscript,
        ...incoming,
        ...(existingNetscript?.annotations || incoming.annotations
          ? {
            annotations: {
              ...existingNetscript?.annotations,
              ...incoming.annotations,
            },
          }
          : {}),
      };

      const existingUpstream = meta['~mcp/tool'] as Record<string, unknown> | undefined;
      const upstreamToolMeta: Record<string, unknown> = {
        ...existingUpstream,
        ...(mergedNetscript.name !== undefined ? { name: mergedNetscript.name } : {}),
        ...(mergedNetscript.title !== undefined ? { title: mergedNetscript.title } : {}),
        ...(mergedNetscript.description !== undefined
          ? { description: mergedNetscript.description }
          : {}),
        ...(mergedNetscript.annotations !== undefined
          ? { annotations: mergedNetscript.annotations }
          : {}),
      };

      return {
        ...meta,
        mcp: mergedNetscript,
        '~mcp/tool': upstreamToolMeta,
      };
    },
  };
}

function getNetScriptMcpMeta(
  procedure: AnyProcedureContract | AnyProcedure,
): NetScriptMcpMeta | undefined {
  return (procedure['~orpc'].meta as Record<string, unknown>)['mcp'] as
    | NetScriptMcpMeta
    | undefined;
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

// Helper for direct JSON-RPC exchange over InMemoryTransport (no extra client dep needed)
async function sendInMemoryRpc(
  server: McpServer,
  requests: readonly Record<string, unknown>[],
  options: { readonly abortAfterMs?: number; readonly onNotification?: (msg: unknown) => void } = {},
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
    } else {
      options.onNotification?.(rec);
    }
  };

  await server.connect(serverTransport);
  await clientTransport.start();

  const results: unknown[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    for (const req of requests) {
      const id = req.id as number | string | undefined;
      if (id !== undefined) {
        const deferred = Promise.withResolvers<unknown>();
        waiters.set(id, deferred);
        await clientTransport.send(req as never);
        if (options.abortAfterMs !== undefined && req.method === 'tools/call') {
          timer = setTimeout(() => {
            void clientTransport.send({
              jsonrpc: '2.0',
              method: 'notifications/cancelled',
              params: { requestId: id, reason: 'client-cancelled' },
            } as never);
          }, options.abortAfterMs);
        }
        const res = responses.has(id) ? responses.get(id) : await deferred.promise;
        results.push(res);
      } else {
        await clientTransport.send(req as never);
      }
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer);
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
  } = {},
): Request {
  const body = {
    jsonrpc: '2.0',
    id: options.id ?? 1,
    method,
    params,
  };
  return new Request(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(options.headers ?? {}),
    },
    body: JSON.stringify(body),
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
// Probe M1: Browser-safe mcpMeta, default-deny filter, annotations, shapes
// ============================================================================

Deno.test('Probe M1: browser-safe mcpMeta, fail-closed filter, OpenAPI annotation delta, and IO shapes', async () => {
  const contract = {
    orders: {
      get: oc
        .meta(routeMeta({ method: 'GET', path: '/orders/{id}', summary: 'Fetch an order' }))
        .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:read'] } }))
        .meta(mcpMeta({ enabled: true }))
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

      // MUST BE EXCLUDED: explicitly disabled after base enable
      disabledOverride: oc
        .meta(mcpMeta({ enabled: true }))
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
      searchTags: impl.orders.searchTags.handler(({ input }) => [`tag:${input}`, 'acme']),
      ping: impl.orders.ping.handler(() => ({ ok: true })),
      unmarkedPublic: impl.orders.unmarkedPublic.handler(() => ({ count: 1 })),
      disabledOverride: impl.orders.disabledOverride.handler(() => ({ secret: 'nope' })),
      upstreamOnly: impl.orders.upstreamOnly.handler(() => ({ bypassed: true })),
      internalReconcile: impl.orders.internalReconcile.handler(() => ({ reconciled: true })),
      legacyList: impl.orders.legacyList.handler(() => ({ items: [] })),
    },
  });

  // Confirm server-free `mcpMeta` populated upstream `getMcpToolMeta` without `@orpc/mcp` at contract time
  assertEquals(getMcpToolMeta(contract.orders.searchTags)?.name, 'search_order_tags');
  assertEquals(getNetScriptMcpMeta(contract.orders.disabledOverride)?.enabled, false);

  // 1. Failing control: upstream default McpRegistrar (no filter) exposes ALL 10 procedures incl. internal!
  const unsafeRegistrar = new McpRegistrar(router);
  const unsafeServer = new McpServer({ name: 'unsafe', version: '1.0.0' });
  const unsafeRegistered = await unsafeRegistrar.register(unsafeServer);
  assertEquals(Object.keys(unsafeRegistered.tools).length, 10);
  assert('orders_internalReconcile' in unsafeRegistered.tools);
  assert('orders_unmarkedPublic' in unsafeRegistered.tools);
  assert('bypass_attempt' in unsafeRegistered.tools);

  // 2. Passing control: NetScript fail-closed filter exposes ONLY the 5 explicitly opted-in, safe procedures
  const rejectedInternal: string[] = [];
  const safeRegistrar = new McpRegistrar(router, {
    filter: createNetScriptMcpFilter({
      strictContractAuth: true,
      onRejectedInternal: (p) => rejectedInternal.push(p.join('.')),
    }),
  });
  const safeServer = new McpServer({ name: 'orders', version: '1.0.0' });
  const safeRegistered = await safeRegistrar.register(safeServer);
  const toolNames = Object.keys(safeRegistered.tools).sort();
  assertEquals(toolNames, [
    'orders_get',
    'orders_ping',
    'orders_remove',
    'orders_removeAnnotated',
    'search_order_tags',
  ]);
  assertEquals(rejectedInternal, ['orders.internalReconcile']);

  // 3. Inspect exact listed tool definitions (annotations + wrapped primitive input + array output)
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

  // Verify upstream @orpc/mcp OpenAPI annotation behavior empirically:
  // GET -> { readOnlyHint: true }; DELETE -> { idempotentHint: true } (NO destructiveHint unless explicit!)
  assertEquals(byName.get('orders_get')?.annotations, { readOnlyHint: true });
  assertEquals(byName.get('orders_remove')?.annotations, { idempotentHint: true });
  assertEquals(byName.get('orders_removeAnnotated')?.annotations, {
    idempotentHint: true,
    destructiveHint: true,
    openWorldHint: false,
  });

  // Verify non-object input is wrapped under `{ input: ... }`
  const tagsInputSchema = byName.get('search_order_tags')?.inputSchema as Record<string, unknown>;
  assertEquals(tagsInputSchema.type, 'object');
  assertEquals((tagsInputSchema.properties as Record<string, Record<string, unknown>>).input.type, 'string');
  assertEquals(tagsInputSchema.required, ['input']);

  // Verify Date serialization via OpenAPIJsonSerializer
  const getCall = (rpcResponses[2] as { result: Record<string, unknown> }).result;
  assertEquals(getCall.isError, undefined);
  assertEquals(getCall.structuredContent, {
    id: 'ord_1',
    total: 4200,
    createdAt: '2026-11-29T00:00:00.000Z',
  });

  // Verify non-object array output on 2025-11-25 era: SDK v2.3.1 WireCodec wraps `{ result: [...] }`!
  const tagsCall = (rpcResponses[3] as { result: Record<string, unknown> }).result;
  assertEquals(tagsCall.isError, undefined);
  assertEquals(tagsCall.structuredContent, { result: ['tag:vip', 'acme'] });

  // Verify void-input procedure works with `{}`
  const pingCall = (rpcResponses[4] as { result: Record<string, unknown> }).result;
  assertEquals(pingCall.structuredContent, { ok: true });

  // Verify non-object array output on 2026-07-28 era (raw array allowed vs 2025 wrap)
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

  // 4. Verify tool name collision detection fails fast on McpRegistrar.register()
  const collidingRouter = {
    a: {
      op: os
        .meta(mcpMeta({ enabled: true, name: 'duplicate_tool' }))
        .handler(() => ({ ok: true })),
    },
    b: {
      op: os
        .meta(mcpMeta({ enabled: true, name: 'duplicate_tool' }))
        .handler(() => ({ ok: true })),
    },
  };
  const collidingRegistrar = new McpRegistrar(collidingRouter, {
    filter: createNetScriptMcpFilter(),
  });
  await assertRejects(
    () => collidingRegistrar.register(new McpServer({ name: 'collision', version: '1.0.0' })),
    TypeError,
    'share the tool name "duplicate_tool"',
  );
});

// ============================================================================
// Probe M2: RFC 0012 procedure pipeline parity (authn/authz/quota/error/bytes)
// ============================================================================

Deno.test('Probe M2: RFC 0012 procedure authn before validation, authz, quota, error masking, and byte cap', async () => {
  interface Principal {
    readonly subject: string;
    readonly scopes: readonly string[];
  }
  interface VerifiedRecord {
    readonly serviceId: symbol;
    readonly expiresAtMs: number;
    readonly active: () => boolean;
  }
  const VERIFIED = new WeakMap<Principal, VerifiedRecord>();
  const serviceId = Symbol('orders');
  const otherServiceId = Symbol('billing');

  const TOKENS: Record<string, Principal> = {
    'Bearer alice-read': { subject: 'user:alice', scopes: ['orders:read'] },
    'Bearer bob-write': { subject: 'user:bob', scopes: ['orders:read', 'orders:write'] },
  };

  const authCalls = { count: 0 };
  const quotaCounts = new Map<string, number>();
  const QUOTA_LIMIT = 2;

  const contract = {
    getOrder: oc
      .meta(routeMeta({ method: 'GET', path: '/orders/{id}' }))
      .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:read'] } }))
      .meta(mcpMeta({ enabled: true }))
      .errors({
        ORDER_LOCKED: { message: 'Order is locked', data: z.object({ orderId: z.string() }) },
        UNAUTHORIZED: { message: 'Authentication required' },
        FORBIDDEN: { message: 'Access denied' },
        RATE_LIMITED: { message: 'Too many requests', data: z.object({ retryAfter: z.number() }) },
      })
      .input(z.object({ id: z.string().min(3) }))
      .output(z.object({ id: z.string(), status: z.string() })),

    createOrder: oc
      .meta(routeMeta({ method: 'POST', path: '/orders' }))
      .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:write'] } }))
      .meta(mcpMeta({ enabled: true }))
      .input(z.object({ sku: z.string() }))
      .output(z.object({ orderId: z.string() })),

    crashDb: oc
      .meta(routeMeta({ method: 'POST', path: '/crash' }))
      .meta(accessMeta({ authentication: 'none' }))
      .meta(mcpMeta({ enabled: true }))
      .output(z.object({ ok: z.boolean() })),

    badOutput: oc
      .meta(routeMeta({ method: 'GET', path: '/bad-output' }))
      .meta(accessMeta({ authentication: 'none' }))
      .meta(mcpMeta({ enabled: true }))
      .output(z.object({ safeField: z.string() })),

    hugePayload: oc
      .meta(routeMeta({ method: 'GET', path: '/huge' }))
      .meta(accessMeta({ authentication: 'none' }))
      .meta(mcpMeta({ enabled: true, maxResultBytes: 128 }))
      .output(z.object({ body: z.string() })),
  };

  // Simulated RFC 0012 procedure pipeline middleware running BEFORE Zod input validation!
  // Note: in oRPC v2, middleware attached via `os.use(...)` BEFORE `.input()` executes
  // BEFORE input validation.
  const pipelineMiddleware = os
    .$context<{
      principal?: Principal;
      headers?: Readonly<Record<string, string>>;
    }>()
    .middleware(async ({ context, procedure, path, next }) => {
      const access = getAccessMeta(procedure);
      let principal: Principal | undefined;
      if (access?.authentication !== 'none') {
        const candidate = context.principal;
        const brand = candidate ? VERIFIED.get(candidate) : undefined;
        if (
          candidate &&
          brand &&
          brand.serviceId === serviceId &&
          brand.active() &&
          Number.isFinite(brand.expiresAtMs) &&
          Date.now() < brand.expiresAtMs
        ) {
          principal = candidate;
        } else {
          authCalls.count += 1;
          const authHeader = context.headers?.['authorization'];
          const matched = authHeader ? TOKENS[authHeader] : undefined;
          if (!matched) {
            throw new ORPCError('UNAUTHORIZED', { message: 'missing-or-invalid-token' });
          }
          principal = Object.freeze({ ...matched });
        }

        const requiredScopes = access?.authorization?.scopes ?? [];
        for (const scope of requiredScopes) {
          if (!principal.scopes.includes(scope)) {
            throw new ORPCError('FORBIDDEN', { message: `authz.missing-scope:${scope}` });
          }
        }
      }

      // Procedure-level quota (RFC 0012 withProcedureRateLimit)
      if (principal) {
        const key = `${principal.subject}:${path.join('.')}`;
        const used = (quotaCounts.get(key) ?? 0) + 1;
        quotaCounts.set(key, used);
        if (used > QUOTA_LIMIT) {
          throw new ORPCError('RATE_LIMITED', {
            message: 'Too many requests',
            data: { retryAfter: 30 },
          });
        }
      }

      return await next({ context: { principal } });
    });

  // In oRPC v2, middleware deduplication was removed: attach pipelineMiddleware ONCE
  // at the router boundary (`baseImpl.use(pipelineMiddleware).router(...)`), matching
  // RFC 0012's ServiceBuilder-level procedure pipeline attachment (NOT both on leaf & router!).
  const baseImpl = implement(contract)
    .$context<{ principal?: Principal; headers?: Readonly<Record<string, string>> }>();

  const router = baseImpl.use(pipelineMiddleware).router({
    getOrder: baseImpl.getOrder.handler(({ input, errors }) => {
      if (input.id === 'locked') {
        throw errors.ORDER_LOCKED({ data: { orderId: input.id } });
      }
      return { id: input.id, status: 'open' };
    }),
    createOrder: baseImpl.createOrder.handler(({ input }) => ({ orderId: `ord_${input.sku}` })),
    crashDb: baseImpl.crashDb.handler(() => {
      throw new Error('postgres://admin:supersecret@db.internal:5432/prod syntax error');
    }),
    badOutput: baseImpl.badOutput.handler(() => {
      // Simulate internal leaked object failing output schema validation
      return { safeField: 12345, secretToken: 'sk_live_leak_999' } as unknown as {
        safeField: string;
      };
    }),
    hugePayload: baseImpl.hugePayload.handler(() => ({ body: 'x'.repeat(2048) })),
  });

  // Also test a NetScript MCP error-sanitization + response-size-bound handler interceptor
  const MAX_DEFAULT_BYTES = 1024;
  const mcpGuardPlugin = {
    name: 'netscript-mcp-guards',
    init(options: Record<string, unknown>) {
      const existingClient = (options.clientInterceptors as Array<(...a: unknown[]) => unknown>) ?? [];
      const existingRoot = (options.interceptors as Array<(...a: unknown[]) => unknown>) ?? [];
      return {
        ...options,
        clientInterceptors: [
          ...existingClient,
          async (opts: { procedure: AnyProcedure; next: () => Promise<unknown> }) => {
            try {
              const out = await opts.next();
              const maxBytes = getNetScriptMcpMeta(opts.procedure)?.maxResultBytes ?? MAX_DEFAULT_BYTES;
              if (out !== undefined) {
                const encoded = new TextEncoder().encode(JSON.stringify(out)).byteLength;
                if (encoded > maxBytes) {
                  throw new ORPCError('TOOL_RESULT_TOO_LARGE', {
                    message: `Tool output (${encoded} bytes) exceeds limit (${maxBytes} bytes).`,
                    data: { bytes: encoded, maxBytes },
                  });
                }
              }
              return out;
            } catch (err) {
              // Sanitize OUTPUT_VALIDATION_FAILED so internal schema/data details never leak to LLM
              if (err instanceof ORPCError && err.code === 'OUTPUT_VALIDATION_FAILED') {
                throw new ORPCError('INTERNAL_SERVER_ERROR', {
                  message: 'Internal server error',
                });
              }
              throw err;
            }
          },
        ],
        interceptors: existingRoot,
      };
    },
  };

  // First check raw McpRegistrar behavior on crashDb & badOutput (measure actual upstream leakage!)
  const rawRegistrar = new McpRegistrar(router, { filter: createNetScriptMcpFilter() });
  const rawHandler = createMcpHandler(async () => {
    const s = new McpServer({ name: 'raw', version: '1.0.0' });
    await rawRegistrar.register(s, { context: {} });
    return s;
  });
  try {
    const crashRes = await (await rawHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', { name: 'crashDb', arguments: {} }),
    )).json() as { result: { isError: boolean; content: Array<{ text: string }> } };
    assertEquals(crashRes.result.isError, true);
    // Upstream toORPCError masks uncaught Error to INTERNAL_SERVER_ERROR without secret message!
    const crashPayload = JSON.parse(crashRes.result.content[0].text) as Record<string, unknown>;
    assertEquals(crashPayload.code, 'INTERNAL_SERVER_ERROR');
    assertEquals(crashPayload.message, 'Internal Server Error');
    assert(!crashRes.result.content[0].text.includes('supersecret'));

    const badOutRes = await (await rawHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', { name: 'badOutput', arguments: {} }),
    )).json() as { result: { isError: boolean; content: Array<{ text: string }> } };
    assertEquals(badOutRes.result.isError, true);
    const badOutPayload = JSON.parse(badOutRes.result.content[0].text) as Record<string, unknown>;
    console.log('[Probe M2] Raw badOutput payload:', JSON.stringify(badOutPayload));
    assertEquals(badOutPayload.code, 'INTERNAL_SERVER_ERROR');
    assert(!badOutRes.result.content[0].text.includes('sk_live_leak_999'));
  } finally {
    await rawHandler.close();
  }

  // Now verify full NetScript guarded McpRegistrar
  const guardedRegistrar = new McpRegistrar(router, {
    filter: createNetScriptMcpFilter(),
    plugins: [mcpGuardPlugin as never],
  });

  const guardedHandler = createMcpHandler(async () => {
    const s = new McpServer({ name: 'orders', version: '1.0.0' });
    await guardedRegistrar.register(s, {
      context: (ctx: ServerContext) => {
        const auth = ctx.http?.req?.headers.get('authorization');
        const spoof = ctx.http?.req?.headers.get('x-spoof-principal');
        const crossService = ctx.http?.req?.headers.get('x-cross-service');
        let principal: Principal | undefined;
        if (spoof === '1') {
          // Unbranded spoofed principal MUST be ignored by pipeline!
          principal = { subject: 'admin:spoofed', scopes: ['orders:read', 'orders:write'] };
        } else if (crossService === '1') {
          principal = Object.freeze({ subject: 'user:other', scopes: ['orders:read'] });
          VERIFIED.set(principal, {
            serviceId: otherServiceId,
            expiresAtMs: Date.now() + 60_000,
            active: () => true,
          });
        }
        return {
          principal,
          headers: auth ? { authorization: auth } : {},
        };
      },
    });
    return s;
  });

  try {
    // 1. Auth BEFORE Zod input validation: unauthenticated + invalid short id ("a") -> UNAUTHORIZED (NOT BAD_REQUEST!)
    const unauthInvalid = await (await guardedHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'getOrder',
        arguments: { id: 'a' },
      }),
    )).json() as { result: { isError: boolean; content: Array<{ text: string }> } };
    assertEquals(unauthInvalid.result.isError, true);
    assertEquals(JSON.parse(unauthInvalid.result.content[0].text).code, 'UNAUTHORIZED');

    // 2. Spoofed unbranded principal rejected fail-closed -> UNAUTHORIZED
    const spoofed = await (await guardedHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'getOrder',
        arguments: { id: 'ord_123' },
      }, { headers: { 'x-spoof-principal': '1' } }),
    )).json() as { result: { isError: boolean; content: Array<{ text: string }> } };
    assertEquals(JSON.parse(spoofed.result.content[0].text).code, 'UNAUTHORIZED');

    // 3. Cross-service branded principal rejected fail-closed -> UNAUTHORIZED
    const crossSvc = await (await guardedHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'getOrder',
        arguments: { id: 'ord_123' },
      }, { headers: { 'x-cross-service': '1' } }),
    )).json() as { result: { isError: boolean; content: Array<{ text: string }> } };
    assertEquals(JSON.parse(crossSvc.result.content[0].text).code, 'UNAUTHORIZED');

    // 4. Missing scope (alice has orders:read, calls createOrder requiring orders:write) -> FORBIDDEN
    const missingScope = await (await guardedHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'createOrder',
        arguments: { sku: 'widget' },
      }, { headers: { authorization: 'Bearer alice-read' } }),
    )).json() as { result: { isError: boolean; content: Array<{ text: string }> } };
    assertEquals(missingScope.result.isError, true);
    const forbiddenJson = JSON.parse(missingScope.result.content[0].text);
    assertEquals(forbiddenJson.code, 'FORBIDDEN');
    assertStringIncludes(forbiddenJson.message, 'authz.missing-scope:orders:write');

    // 5. Defined domain error (ORDER_LOCKED) surfaces cleanly with structured data
    const locked = await (await guardedHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'getOrder',
        arguments: { id: 'locked' },
      }, { headers: { authorization: 'Bearer alice-read' } }),
    )).json() as { result: { isError: boolean; content: Array<{ text: string }> } };
    const lockedJson = JSON.parse(locked.result.content[0].text);
    assertEquals(lockedJson.code, 'ORDER_LOCKED');
    assertEquals(lockedJson.defined, true);
    assertEquals(lockedJson.data, { orderId: 'locked' });

    // 6. Rate limiting across MCP calls (call 2 succeeds, call 3 returns RATE_LIMITED)
    const ok2 = await (await guardedHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'getOrder',
        arguments: { id: 'ord_200' },
      }, { headers: { authorization: 'Bearer alice-read' } }),
    )).json() as { result: { isError?: boolean; structuredContent: unknown; content?: unknown } };
    assertEquals(ok2.result.isError, undefined, `Unexpected ok2 error: ${JSON.stringify(ok2)}`);
    assertEquals(ok2.result.structuredContent, { id: 'ord_200', status: 'open' });

    const limited3 = await (await guardedHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'getOrder',
        arguments: { id: 'ord_300' },
      }, { headers: { authorization: 'Bearer alice-read' } }),
    )).json() as { result: { isError: boolean; content: Array<{ text: string }> } };
    assertEquals(limited3.result.isError, true);
    const limitedJson = JSON.parse(limited3.result.content[0].text);
    assertEquals(limitedJson.code, 'RATE_LIMITED');
    assertEquals(limitedJson.data, { retryAfter: 30 });

    // 7. Response byte limit enforced fail-closed
    const huge = await (await guardedHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'hugePayload',
        arguments: {},
      }),
    )).json() as { result: { isError: boolean; content: Array<{ text: string }> } };
    assertEquals(huge.result.isError, true);
    const hugeJson = JSON.parse(huge.result.content[0].text);
    assertEquals(hugeJson.code, 'TOOL_RESULT_TOO_LARGE');
    assertEquals(hugeJson.data.maxBytes, 128);
  } finally {
    await guardedHandler.close();
  }
});

// ============================================================================
// Probe M3: HTTP Era Parity (2026 + 2025), SSE PrincipalScope Trap & Fix, DNS Rebinding
// ============================================================================

Deno.test('Probe M3: SSE RequestPrincipalScope premature-end trap (failing-then-passing), single-authn, Host/Origin guards', async () => {
  interface Principal {
    readonly subject: string;
  }
  const VERIFIED = new WeakMap<Principal, { active: () => boolean }>();
  let httpAuthCalls = 0;
  let pipelineFallbackAuthCalls = 0;

  const contract = {
    slowStep: oc
      .meta(accessMeta({ authentication: 'required' }))
      .meta(mcpMeta({ enabled: true }))
      .output(eventIterator(z.object({ step: z.number(), subject: z.string() }))),
  };
  const impl = implement(contract)
    .$context<{ principal?: Principal; headers?: Readonly<Record<string, string>> }>()
    .use(async ({ context, next }) => {
      const candidate = context.principal;
      const brand = candidate ? VERIFIED.get(candidate) : undefined;
      if (candidate && brand?.active()) {
        return await next({ context: { principal: candidate } });
      }
      pipelineFallbackAuthCalls += 1;
      if (context.headers?.['authorization'] === 'Bearer valid-token') {
        return await next({ context: { principal: { subject: 'fallback-reauthed' } } });
      }
      throw new ORPCError('UNAUTHORIZED', { message: 'scope-ended-before-tool' });
    });

  const router = impl.router({
    slowStep: impl.slowStep.handler(async function* ({ context }) {
      await new Promise((r) => setTimeout(r, 10));
      yield { step: 1, subject: context.principal!.subject };
      await new Promise((r) => setTimeout(r, 10));
      yield { step: 2, subject: context.principal!.subject };
    }),
  });

  const registrar = new McpRegistrar(router, { filter: createNetScriptMcpFilter() });

  // A. FAILING CONTROL: Naive Hono `finally { scope.end() }` kills principalScope BEFORE tool executes in SSE mode!
  const requestPrincipals = new WeakMap<Request, Principal>();
  const sseHandler = createMcpHandler(
    async (reqCtx) => {
      const s = new McpServer({ name: 'orders', version: '1.0.0' });
      const principal = reqCtx.requestInfo ? requestPrincipals.get(reqCtx.requestInfo) : undefined;
      await registrar.register(s, {
        context: () => ({ principal }),
      });
      return s;
    },
    { responseMode: 'sse' },
  );

  try {
    const req = makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
      name: 'slowStep',
      arguments: {},
    }, {
      headers: { authorization: 'Bearer valid-token' },
      meta: { progressToken: 'p-fail' },
    });

    // Simulate naive Hono createAuthnMiddleware wrapping handler.fetch()
    let scopeActive = true;
    const principal: Principal = { subject: 'user:alice' };
    httpAuthCalls += 1;
    VERIFIED.set(principal, { active: () => scopeActive });
    requestPrincipals.set(req, principal);

    let response: Response;
    try {
      response = await sseHandler.fetch(req);
    } finally {
      // Hono's `finally` runs as soon as `sseHandler.fetch()` returns the SSE `Response`!
      scopeActive = false;
      VERIFIED.delete(principal);
    }

    const frames = await parseSseJsonMessages(response);
    const terminal = frames.find((m) => m.id === 1) as {
      result: { isError?: boolean; content: Array<{ text: string }> };
    };
    // PROVED: naive Hono finally ended principalScope BEFORE the SSE tool even ran!
    assertEquals(terminal.result.isError, true);
    assertEquals(JSON.parse(terminal.result.content[0].text).message, 'scope-ended-before-tool');
    assertEquals(pipelineFallbackAuthCalls, 1);
  } finally {
    await sseHandler.close();
  }

  // B. PASSING FIX: Exchange-scoped principal lifetime tied to Response stream completion / abort
  //    AND keyed by per-exchange `AuthInfo` (NOT `Request` identity!) because `createMcpHandler`
  //    calls `request.clone()` before invoking the legacy 2025-11-25 fallback (`index.mjs:1173`).
  httpAuthCalls = 0;
  pipelineFallbackAuthCalls = 0;
  const authInfoPrincipals = new WeakMap<AuthInfo, Principal>();
  const requestIdentityCheck = new WeakSet<Request>();
  let legacySawOriginalRequestIdentity: boolean | undefined;

  const fixedHandler = createMcpHandler(
    async (reqCtx) => {
      if (reqCtx.era === 'legacy' && reqCtx.requestInfo) {
        legacySawOriginalRequestIdentity = requestIdentityCheck.has(reqCtx.requestInfo);
      }
      const s = new McpServer({ name: 'orders', version: '1.0.0' });
      const principal = reqCtx.authInfo ? authInfoPrincipals.get(reqCtx.authInfo) : undefined;
      await registrar.register(s, {
        context: (ctx: ServerContext) => {
          const fromHttp = ctx.http?.authInfo ? authInfoPrincipals.get(ctx.http.authInfo) : undefined;
          return { principal: fromHttp ?? principal };
        },
      });
      return s;
    },
    { responseMode: 'auto', legacy: 'stateless' },
  );

  async function invokeWithExchangeScopedAuth(req: Request): Promise<{
    response: Response;
    principal: Principal;
  }> {
    let scopeActive = true;
    const endScope = () => {
      if (!scopeActive) return;
      scopeActive = false;
      VERIFIED.delete(principal);
      authInfoPrincipals.delete(authInfo);
    };
    const principal: Principal = { subject: 'user:alice' };
    const authInfo: AuthInfo = {
      token: 'netscript-verified-exchange',
      clientId: principal.subject,
      scopes: [],
    };
    httpAuthCalls += 1;
    VERIFIED.set(principal, { active: () => scopeActive });
    authInfoPrincipals.set(authInfo, principal);
    requestIdentityCheck.add(req);
    req.signal.addEventListener('abort', endScope, { once: true });

    try {
      const rawResponse = await fixedHandler.fetch(req, { authInfo });
      if (rawResponse.headers.get('content-type')?.includes('text/event-stream') && rawResponse.body) {
        const reader = rawResponse.body.getReader();
        const wrappedBody = new ReadableStream<Uint8Array>({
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
        return {
          response: new Response(wrappedBody, {
            status: rawResponse.status,
            statusText: rawResponse.statusText,
            headers: rawResponse.headers,
          }),
          principal,
        };
      }
      // Non-streaming JSON response: tool already settled before fetch() returned!
      endScope();
      return { response: rawResponse, principal };
    } catch (err) {
      endScope();
      throw err;
    }
  }

  try {
    // 1. Modern 2026-07-28 `auto` mode upgrading to SSE on progressToken
    const modernReq = makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
      name: 'slowStep',
      arguments: {},
    }, {
      headers: { authorization: 'Bearer valid-token' },
      meta: { progressToken: 'p-modern' },
    });
    const { response: modernRes, principal: p1 } = await invokeWithExchangeScopedAuth(modernReq);
    assertStringIncludes(modernRes.headers.get('content-type') ?? '', 'text/event-stream');
    const modernFrames = await parseSseJsonMessages(modernRes);
    const progressNotifs = modernFrames.filter((m) => m.method === 'notifications/progress');
    assertEquals(progressNotifs.length, 2);
    const modernTerminal = modernFrames.find((m) => m.id === 1) as {
      result: { structuredContent: unknown; isError?: boolean };
    };
    assertEquals(modernTerminal.result.isError, undefined);
    assertEquals(modernTerminal.result.structuredContent, { step: 2, subject: 'user:alice' });
    // Single-authn verified AND brand deleted immediately after stream completion!
    assertEquals(httpAuthCalls, 1);
    assertEquals(pipelineFallbackAuthCalls, 0);
    assertEquals(VERIFIED.has(p1), false);

    // 2. Legacy 2025-11-25 stateless call over the EXACT SAME handler
    const legacyReq = makeLegacyMcpRequest('http://localhost/api/mcp', 'tools/call', {
      name: 'slowStep',
      arguments: {},
    }, { headers: { authorization: 'Bearer valid-token' } });
    const { response: legacyRes, principal: p2 } = await invokeWithExchangeScopedAuth(legacyReq);
    const legacyContentType = legacyRes.headers.get('content-type') ?? '';
    const legacyResult = legacyContentType.includes('text/event-stream')
      ? ((await parseSseJsonMessages(legacyRes)).find((m) => m.id === 1) as {
        result: { structuredContent: unknown };
      }).result
      : ((await legacyRes.json()) as { result: { structuredContent: unknown } }).result;
    // EMPIRICAL FINDING: createMcpHandler clones `Request` before legacy fallback, so `WeakMap<Request>` misses,
    // while `authInfo` passed via `handler.fetch(req, { authInfo })` preserves exact identity across both eras!
    assertEquals(legacySawOriginalRequestIdentity, false);
    assertEquals(legacyResult.structuredContent, { step: 2, subject: 'user:alice' });
    assertEquals(httpAuthCalls, 2);
    assertEquals(pipelineFallbackAuthCalls, 0);
    assertEquals(VERIFIED.has(p2), false);

    // 3. Modern 2026-07-28 `server/discover` works cleanly on the same endpoint
    const discoverRes = await fixedHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'server/discover', {}),
    );
    assertEquals(discoverRes.status, 200);
    const discoverJson = await discoverRes.json() as {
      result: { supportedVersions: string[]; capabilities: Record<string, unknown> };
    };
    assert(discoverJson.result.supportedVersions.includes('2026-07-28'));
    assert('tools' in discoverJson.result.capabilities);

    // 4. DNS rebinding protection via SDK v2 Host + Origin validation helpers
    const badHostReq = new Request('http://evil.attacker.example/api/mcp', {
      method: 'POST',
      headers: { host: 'evil.attacker.example' },
    });
    const hostReject = hostHeaderValidationResponse(badHostReq, localhostAllowedHostnames());
    assert(hostReject !== undefined);
    assertEquals(hostReject.status, 403);

    const badOriginReq = new Request('http://localhost/api/mcp', {
      method: 'POST',
      headers: { host: 'localhost:3000', origin: 'https://evil.attacker.example' },
    });
    const originReject = originValidationResponse(badOriginReq, localhostAllowedOrigins());
    assert(originReject !== undefined);
    assertEquals(originReject.status, 403);
  } finally {
    await fixedHandler.close();
  }
});

// ============================================================================
// Probe M4: AsyncIterator progress, empty iterator, SignalSync + Timeout + Deno HTTP cancel
// ============================================================================

Deno.test('Probe M4: progress notifications, empty iterator trap, SignalSync + Timeout cancellation, and live Deno HTTP abort latency', async () => {
  // 1. Empty AsyncIterator with declared outputSchema -> McpServer rejects missing structuredContent
  const emptyContract = {
    emptyStream: oc
      .meta(mcpMeta({ enabled: true }))
      .output(eventIterator(z.object({ done: z.boolean() }))),
  };
  const emptyImpl = implement(emptyContract);
  const emptyRouter = emptyImpl.router({
    emptyStream: emptyImpl.emptyStream.handler(async function* () {
      // yields zero events
    }),
  });
  const emptyRegistrar = new McpRegistrar(emptyRouter, { filter: createNetScriptMcpFilter() });
  const emptyHandler = createMcpHandler(async () => {
    const s = new McpServer({ name: 'empty', version: '1.0.0' });
    await emptyRegistrar.register(s);
    return s;
  });
  try {
    const emptyRes = await (await emptyHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', { name: 'emptyStream', arguments: {} }),
    )).json() as { result: { isError: boolean; content: Array<{ text: string }> } };
    // EMPIRICAL FINDING: empty AsyncIterator with declared outputSchema fails McpServer.validateToolOutput!
    assertEquals(emptyRes.result.isError, true);
    assertStringIncludes(emptyRes.result.content[0].text, 'no structured content was provided');
  } finally {
    await emptyHandler.close();
  }

  // 2a. Non-cooperative generator (ignores `signal`) vs 2b. Cooperative generator (honors `signal`)
  //     plus 2c. Infinite eventIterator bounded by NetScript `maxProgressEvents` guard.
  let nonCoopFinallyRan = false;
  let coopFinallyRan = false;
  let infiniteFinallyRan = false;
  let nonCoopTimer: ReturnType<typeof setTimeout> | undefined;
  let nonCoopResolve: (() => void) | undefined;

  const progressCapPlugin = {
    name: 'netscript-mcp-progress-cap',
    init(options: Record<string, unknown>) {
      const existingClient = (options.clientInterceptors as Array<(...a: unknown[]) => unknown>) ?? [];
      return {
        ...options,
        clientInterceptors: [
          ...existingClient,
          async (opts: { procedure: AnyProcedure; next: () => Promise<unknown> }) => {
            const output = await opts.next();
            const cap = getNetScriptMcpMeta(opts.procedure)?.maxProgressEvents;
            if (
              cap !== undefined &&
              output !== null &&
              typeof output === 'object' &&
              Symbol.asyncIterator in output
            ) {
              const source = output as AsyncIteratorObject<unknown>;
              return (async function* () {
                let count = 0;
                try {
                  for await (const item of source) {
                    count += 1;
                    if (count > cap) {
                      throw new ORPCError('TOOL_PROGRESS_LIMIT_EXCEEDED', {
                        message: `Tool exceeded maxProgressEvents (${cap})`,
                        data: { maxProgressEvents: cap },
                      });
                    }
                    yield item;
                  }
                } finally {
                  await source.return?.();
                }
              })();
            }
            return output;
          },
        ],
      };
    },
  };

  const streamingRouter = {
    hangWithoutSignal: os
      .meta(mcpMeta({ enabled: true }))
      .handler(async function* () {
        try {
          yield { pct: 10 };
          await new Promise<void>((resolve) => {
            nonCoopResolve = resolve;
            nonCoopTimer = setTimeout(resolve, 60_000);
          });
          yield { pct: 100 };
        } finally {
          nonCoopFinallyRan = true;
        }
      }),
    hangWithSignal: os
      .meta(mcpMeta({ enabled: true }))
      .handler(async function* ({ signal }) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          yield { pct: 10 };
          await new Promise<void>((resolve, reject) => {
            if (signal?.aborted) {
              reject(signal.reason);
              return;
            }
            const onAbort = () => {
              if (timer !== undefined) clearTimeout(timer);
              reject(signal?.reason);
            };
            signal?.addEventListener('abort', onAbort, { once: true });
            timer = setTimeout(() => {
              signal?.removeEventListener('abort', onAbort);
              resolve();
            }, 60_000);
          });
          yield { pct: 100 };
        } finally {
          if (timer !== undefined) clearTimeout(timer);
          coopFinallyRan = true;
        }
      }),
    infinitePubSub: os
      .meta(mcpMeta({ enabled: true, maxProgressEvents: 3 }))
      .handler(async function* () {
        let n = 0;
        try {
          while (true) {
            yield { seq: ++n };
          }
        } finally {
          infiniteFinallyRan = true;
        }
      }),
  };

  const syncedRegistrar = new McpRegistrar(streamingRouter, {
    filter: createNetScriptMcpFilter(),
    plugins: [
      progressCapPlugin as never,
      new SignalSyncHandlerPlugin(),
      new TimeoutHandlerPlugin({ timeout: 5_000, streamingTimeout: 80 }),
    ],
  });
  const syncedHandler = createMcpHandler(async () => {
    const s = new McpServer({ name: 'sync', version: '1.0.0' });
    await syncedRegistrar.register(s);
    return s;
  });
  try {
    // 2a. Non-cooperative generator: SignalSync + Timeout terminates MCP transport in ~80ms (bounded!),
    //     while JS async-generator `finally` cannot run until the uncancelled inner await settles.
    const t0 = performance.now();
    const resNonCoop = await syncedHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'hangWithoutSignal',
        arguments: {},
      }, { meta: { progressToken: 'p-noncoop' } }),
    );
    const framesNonCoop = await parseSseJsonMessages(resNonCoop);
    const nonCoopMs = performance.now() - t0;
    const termNonCoop = framesNonCoop.find((m) => m.id === 1) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    assertEquals(termNonCoop.result.isError, true);
    assert(nonCoopMs < 2_000, `Expected bounded streamingTimeout << 2s, got ${nonCoopMs}ms`);
    // EMPIRICAL FINDING: JS async-generator `return()` queues behind an uncancellable inner `await`!
    assertEquals(nonCoopFinallyRan, false);
    // Release the non-cooperative timer cleanly so Deno leak sanitizer stays green
    if (nonCoopTimer !== undefined) {
      clearTimeout(nonCoopTimer);
      nonCoopTimer = undefined;
    }
    nonCoopResolve?.();
    await new Promise((r) => setTimeout(r, 10));
    assertEquals(nonCoopFinallyRan, true);

    // 2b. Cooperative generator: honors `signal`, so TimeoutHandlerPlugin aborts immediately & runs `finally`!
    const t1 = performance.now();
    const resCoop = await syncedHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'hangWithSignal',
        arguments: {},
      }, { meta: { progressToken: 'p-coop' } }),
    );
    const framesCoop = await parseSseJsonMessages(resCoop);
    const coopMs = performance.now() - t1;
    const termCoop = framesCoop.find((m) => m.id === 1) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    assertEquals(termCoop.result.isError, true);
    assert(coopMs < 2_000, `Expected cooperative timeout << 2s, got ${coopMs}ms`);
    assertEquals(coopFinallyRan, true, 'Cooperative handler must run finally immediately on signal abort');

    // 2c. Infinite pub-sub generator bounded fail-closed by NetScript `maxProgressEvents: 3`
    const resInf = await syncedHandler.fetch(
      makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', {
        name: 'infinitePubSub',
        arguments: {},
      }, { meta: { progressToken: 'p-inf' } }),
    );
    const framesInf = await parseSseJsonMessages(resInf);
    const infProgress = framesInf.filter((m) => m.method === 'notifications/progress');
    assertEquals(infProgress.length, 3);
    const termInf = framesInf.find((m) => m.id === 1) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    assertEquals(termInf.result.isError, true);
    assertEquals(JSON.parse(termInf.result.content[0].text).code, 'TOOL_PROGRESS_LIMIT_EXCEEDED');
    assertEquals(infiniteFinallyRan, true, 'Infinite generator must clean up immediately on progress cap');
    console.log(
      `[Probe M4] Timeout/cap timings: nonCoop=${Math.round(nonCoopMs)}ms (finally deferred until inner await), coop=${Math.round(coopMs)}ms (immediate finally), maxProgressEvents=3 enforced`,
    );
  } finally {
    if (nonCoopTimer !== undefined) clearTimeout(nonCoopTimer);
    nonCoopResolve?.();
    await syncedHandler.close();
  }

  // 3. Live Deno.serve HTTP client-disconnect cancellation latency measurement (#1701)
  //    AND StartedService.stop() shutdown-signal abort propagation
  let serverAbortObservedAt: number | undefined;
  let serverCleanupRan = false;
  const serverStarted = Promise.withResolvers<void>();
  const serverAborted = Promise.withResolvers<void>();
  const serverCleanupDone = Promise.withResolvers<void>();

  const liveRouter = {
    waitAbort: os
      .meta(mcpMeta({ enabled: true }))
      .handler(async function* ({ signal }) {
        try {
          yield { status: 'started' };
          serverStarted.resolve();
          await new Promise<void>((resolve) => {
            if (signal?.aborted) {
              resolve();
              return;
            }
            const onAbort = () => {
              serverAbortObservedAt = performance.now();
              serverAborted.resolve();
              resolve();
            };
            signal?.addEventListener('abort', onAbort, { once: true });
          });
          if (signal?.aborted) {
            return;
          }
          yield { status: 'done' };
        } finally {
          serverCleanupRan = true;
          serverCleanupDone.resolve();
        }
      }),
  };

  const liveRegistrar = new McpRegistrar(liveRouter, {
    filter: createNetScriptMcpFilter(),
    plugins: [new SignalSyncHandlerPlugin()],
  });
  const liveMcpHandler = createMcpHandler(async () => {
    const s = new McpServer({ name: 'live', version: '1.0.0' });
    await liveRegistrar.register(s);
    return s;
  }, { keepAliveMs: 0 });

  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen() {} }, (req) => {
    return liveMcpHandler.fetch(req);
  });

  const abortController = new AbortController();
  let clientAbortAt = 0;
  try {
    const url = `http://127.0.0.1:${server.addr.port}/api/mcp`;
    const fetchPromise = fetch(
      makeModernMcpRequest(url, 'tools/call', { name: 'waitAbort', arguments: {} }, {
        signal: abortController.signal,
        meta: { progressToken: 'p-live-abort' },
      }),
    );

    // Wait for first progress frame so the SSE stream is actively open and handler is waiting
    const res = await fetchPromise;
    const reader = res.body!.getReader();
    await reader.read(); // read first SSE progress frame
    await serverStarted.promise;

    // Cancel reader + abort client request to trigger TCP/HTTP disconnect on Deno 2.9.8
    clientAbortAt = performance.now();
    abortController.abort('client-disconnected');
    await reader.cancel('client-disconnected').catch(() => {});

    // Wait up to 3 seconds for BOTH server-side abort propagation AND generator finally cleanup
    const outcome = await Promise.race([
      Promise.all([serverAborted.promise, serverCleanupDone.promise]).then(() => 'aborted' as const),
      new Promise<'timed-out'>((r) => setTimeout(() => r('timed-out'), 3_000)),
    ]);

    const cancelLatencyMs = serverAbortObservedAt !== undefined
      ? Math.round((serverAbortObservedAt - clientAbortAt) * 10) / 10
      : -1;
    console.log(
      `[Probe M4] Live Deno 2.9.8 + MCP SDK 2.3.1 HTTP SSE cancel: outcome=${outcome}, latencyMs=${cancelLatencyMs}, cleanupRan=${serverCleanupRan}`,
    );
    assertEquals(outcome, 'aborted', 'Server must observe HTTP client disconnect abort');
    assert(serverCleanupRan, 'Generator finally cleanup must run on client disconnect');
  } finally {
    await liveMcpHandler.close();
    await server.shutdown();
  }

  // 4. StartedService.stop() shutdown drain: handler.close() aborts in-flight MCP tool via ctx.mcpReq.signal
  let shutdownAbortObserved = false;
  let shutdownCleanupRan = false;
  const shutdownStarted = Promise.withResolvers<void>();
  const shutdownCleaned = Promise.withResolvers<void>();
  const shutdownRouter = {
    waitShutdown: os
      .meta(mcpMeta({ enabled: true }))
      .handler(async function* ({ signal }) {
        try {
          yield { phase: 'running' };
          shutdownStarted.resolve();
          await new Promise<void>((resolve) => {
            if (signal?.aborted) {
              shutdownAbortObserved = true;
              resolve();
              return;
            }
            signal?.addEventListener('abort', () => {
              shutdownAbortObserved = true;
              resolve();
            }, { once: true });
          });
        } finally {
          shutdownCleanupRan = true;
          shutdownCleaned.resolve();
        }
      }),
  };
  const shutdownRegistrar = new McpRegistrar(shutdownRouter, {
    filter: createNetScriptMcpFilter(),
    plugins: [new SignalSyncHandlerPlugin()],
  });
  const shutdownHandler = createMcpHandler(async () => {
    const s = new McpServer({ name: 'shutdown', version: '1.0.0' });
    await shutdownRegistrar.register(s);
    return s;
  }, { keepAliveMs: 0 });
  const shutdownRes = await shutdownHandler.fetch(
    makeModernMcpRequest('http://localhost/api/mcp', 'tools/call', { name: 'waitShutdown', arguments: {} }, {
      meta: { progressToken: 'p-shutdown' },
    }),
  );
  const shutdownReader = shutdownRes.body!.getReader();
  await shutdownReader.read();
  await shutdownStarted.promise;
  // Calling handler.close() during StartedService.stop() aborts in-flight exchanges & rejects subsequent calls
  await shutdownHandler.close();
  await shutdownCleaned.promise;
  await shutdownReader.cancel().catch(() => {});
  assertEquals(shutdownAbortObserved, true, 'handler.close() must abort in-flight MCP tool signal');
  assertEquals(shutdownCleanupRan, true, 'handler.close() must trigger generator finally cleanup');
  await assertRejects(
    () =>
      shutdownHandler.fetch(
        makeModernMcpRequest('http://localhost/api/mcp', 'tools/list', {}),
      ),
    Error,
    'closed',
  );
});

// ============================================================================
// Probe M5: Distributed Tracing (_meta.traceparent + OTel GenAI/MCP semconv) & ALS
// ============================================================================

Deno.test('Probe M5: _meta.traceparent propagation into @orpc/opentelemetry, mcp.*/gen_ai.* semconv, and ALS isolation', async () => {
  // Minimal W3C traceparent propagator + in-memory span recorder (zero extra npm deps)
  interface RecordedSpan {
    name: string;
    traceId: string;
    parentSpanId?: string;
    attributes: Record<string, unknown>;
    ended: boolean;
  }
  const recordedSpans: RecordedSpan[] = [];

  const w3cPropagator = {
    fields: () => ['traceparent', 'tracestate'],
    inject(_ctx: OtelContext, _carrier: unknown) {},
    extract(ctx: OtelContext, carrier: Record<string, unknown>, getter: { get: (c: Record<string, unknown>, k: string) => unknown }): OtelContext {
      const tp = getter.get(carrier, 'traceparent');
      if (typeof tp !== 'string') return ctx;
      const parts = tp.split('-');
      if (parts.length !== 4) return ctx;
      const spanCtx: SpanContext = {
        traceId: parts[1],
        spanId: parts[2],
        traceFlags: parseInt(parts[3], 16),
        isRemote: true,
      };
      return trace.setSpanContext(ctx, spanCtx);
    },
  };

  let spanSeq = 1;
  const makeFakeTracer = (): Tracer => {
    const startSpan = (
      name: string,
      options?: { attributes?: Record<string, unknown> },
      ctx?: OtelContext,
    ): Span => {
      const parentCtx = trace.getSpanContext(ctx ?? otelContext.active());
      const traceId = parentCtx?.traceId ?? '00000000000000000000000000000000';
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
        setAttribute(k: string, v: unknown) {
          rec.attributes[k] = v;
          return span;
        },
        setAttributes(attrs: Record<string, unknown>) {
          Object.assign(rec.attributes, attrs);
          return span;
        },
        addEvent() { return span; },
        addLink() { return span; },
        addLinks() { return span; },
        setStatus(s: { code: SpanStatusCode }) {
          rec.attributes['status.code'] = s.code;
          return span;
        },
        updateName(n: string) {
          rec.name = n;
          return span;
        },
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

  // Simple ALS-backed OTel ContextManager so `otelContext.with(...)` propagates across awaits!
  const otelAls = new AsyncLocalStorage<OtelContext>();
  const contextManager = {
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
  };

  otelContext.setGlobalContextManager(contextManager);
  propagation.setGlobalPropagator(w3cPropagator as never);
  const tracerProvider: TracerProvider = { getTracer: () => makeFakeTracer() };
  trace.setGlobalTracerProvider(tracerProvider);

  const instrumentation = new ORPCInstrumentation();
  instrumentation.enable();

  // Caller ALS store to verify clean root detachment
  const callerAls = new AsyncLocalStorage<string>();
  const cleanSnapshot = AsyncLocalStorage.snapshot();

  const observed: { traceId?: string; als?: string } = {};

  const router = {
    orders: {
      lookup: os
        .meta(mcpMeta({ enabled: true, name: 'lookup_order' }))
        .input(z.object({ orderId: z.string() }))
        .handler(({ input }) => {
          observed.traceId = trace.getSpanContext(otelContext.active())?.traceId;
          observed.als = callerAls.getStore();
          return { orderId: input.orderId, ok: true };
        }),
    },
  };

  // NetScript MCP telemetry + ALS detachment plugin (emits OTel MCP + GenAI semconv attributes)
  const mcpTelemetryPlugin = {
    name: 'netscript-mcp-telemetry',
    init(options: Record<string, unknown>) {
      const existingClient = (options.clientInterceptors as Array<(...a: unknown[]) => unknown>) ?? [];
      return {
        ...options,
        clientInterceptors: [
          ...existingClient,
          async (opts: { procedure: AnyProcedure; path: string[]; input: unknown; next: () => Promise<unknown> }) => {
            const activeCtx = otelContext.active();
            const span = trace.getActiveSpan();
            const toolName = getMcpToolMeta(opts.procedure)?.name ?? opts.path.join('_');
            span?.setAttributes({
              'mcp.method.name': 'tools/call',
              'gen_ai.operation.name': 'execute_tool',
              'gen_ai.tool.name': toolName,
              'netscript.rpc.transport': 'mcp',
              'rpc.method': opts.path.join('.'),
            });
            // Detach ambient caller ALS while preserving extracted OTel trace context!
            return await cleanSnapshot(() => otelContext.with(activeCtx, () => opts.next()));
          },
        ],
      };
    },
  };

  const registrar = new McpRegistrar(router, {
    filter: createNetScriptMcpFilter(),
    plugins: [mcpTelemetryPlugin as never],
  });

  const expectedTraceId = '4bf92f3577b34da6a3ce929d0e0e4736';
  const expectedParentSpanId = '00f067aa0ba902b7';
  const traceparent = `00-${expectedTraceId}-${expectedParentSpanId}-01`;

  const server = new McpServer({ name: 'orders', version: '1.0.0' });
  await registrar.register(server);

  try {
    // Run inside poisoned caller ALS to verify clean detachment while preserving _meta.traceparent
    await callerAls.run('leaked-caller-tenant', async () => {
      const responses = await sendInMemoryRpc(server, [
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
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'lookup_order',
            arguments: { orderId: 'ord_99' },
            _meta: { [TRACEPARENT_META_KEY]: traceparent },
          },
        },
      ]);
      const callRes = (responses[1] as { result: { structuredContent: unknown } }).result;
      assertEquals(callRes.structuredContent, { orderId: 'ord_99', ok: true });
    });

    // Verify traceparent extracted from MCP `_meta` by McpRegistrar -> @orpc/opentelemetry!
    assertEquals(observed.traceId, expectedTraceId);
    assertEquals(observed.als, undefined);

    const enrichedSpan = recordedSpans.find((s) => s.attributes['gen_ai.tool.name'] === 'lookup_order');
    assert(enrichedSpan !== undefined, 'Expected active span enriched with gen_ai.tool.name');
    assertEquals(enrichedSpan.traceId, expectedTraceId);
    assertEquals(enrichedSpan.attributes['mcp.method.name'], 'tools/call');
    assertEquals(enrichedSpan.attributes['gen_ai.operation.name'], 'execute_tool');
    assertEquals(enrichedSpan.attributes['netscript.rpc.transport'], 'mcp');
    assertEquals(enrichedSpan.attributes['rpc.method'], 'orders.lookup');
    assertEquals(enrichedSpan.ended, true);
    assertMatch(traceparent, /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  } finally {
    instrumentation.disable();
    otelContext.disable();
    trace.disable();
    propagation.disable();
  }
});
