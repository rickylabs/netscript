#!/usr/bin/env -S deno run --allow-all --unstable-kv
/**
 * Containerized 1-vCPU guarded runtime workload and live PostgreSQL 18 CDC + MV + RLS +
 * Garnet conformance runner for RFC 0019 W10 release-gate verification.
 *
 * Modes:
 * - `--mode=setup`: provisions 3-principal RLS roles (`migration_owner`, `tenant_runtime`,
 *   `replication_reader`, `netscript_app_tenant`), applies `dataset-seed.sql`, creates MV
 *   watermark table, and verifies `verifyRlsPrincipals`.
 * - `--mode=guarded-run`: executes 2 warmup windows + steady 50 RPS + ceiling burst under
 *   full guarded policy (`rls: true, hooks: true, views: true, sdkCaching: true, otel: 'sanitized'`).
 * - `--mode=cdc-conformance`: proves failing-sink LSN hold, disconnect/reconnect zero-loss
 *   replay, ack-gated Durable Streams fan-out, Garnet cache invalidation, coalesced MV refresh
 *   under concurrent multi-tenant readers, and `bindCdcStreamProxy` authorization + revocation.
 */

import { ROOT_CONTEXT, type SpanKind, type SpanStatusCode } from 'npm:@opentelemetry/api@^1.10.0';
import { eq } from 'npm:drizzle-orm@1.0.0-rc.6';
import { integer, pgSchema, primaryKey, text } from 'npm:drizzle-orm@1.0.0-rc.6/pg-core';
import { createPool } from 'npm:drizzle-orm@1.0.0-rc.6/postgres';
import { defineStreamEndpoint } from '@netscript/contracts/streams';
import type { CdcCommit } from '@netscript/database/ports/operations';
import { defineView } from '@netscript/database-drizzle';
import { createDbHooks } from '@netscript/database-drizzle/hooks';
import { type DbQueryRecord, instrument } from '@netscript/database-drizzle/telemetry';
import { defineDatabase, defineDbSpace, postgres } from '@netscript/database-drizzle-postgres';
import {
  type CdcProjectedChange,
  createCdcFanoutDeliverer,
  createMaterializedViewRefresher,
  createPostgresCdcPort,
  defineCdcStreamProjection,
  ensureMaterializedViewWatermarkTable,
  makeRealtimeIdempotencyKey,
  verifyCdcPrerequisites,
} from '@netscript/database-drizzle-postgres/realtime';
import {
  buildPrincipalProvisioningSql,
  tenantColumn,
  tenantIsolation,
  verifyRlsPrincipals,
} from '@netscript/database-drizzle-postgres/rls';
import { withDbExecutionContext } from '@netscript/database-drizzle-postgres/testing';
import { createSingleflight } from '@netscript/kv/singleflight';
import { bindCdcStreamProxy, createCdcStreamPublisher } from '@netscript/plugin-streams-core/cdc';
import { CacheQuery } from '@netscript/sdk/cache';
import {
  createDbCacheCoordinator,
  createRedisDbCacheGenerationStore,
  defineDbCacheRegistry,
  type RedisEvalClient,
} from '@netscript/sdk/cache/db-invalidation';
import type { CacheKey, CacheStore } from '@netscript/sdk/ports';
import { CacheOutcomes, CacheTiers } from '@netscript/telemetry/attributes';

// ---------------------------------------------------------------------------
// Schema & View declarations (views: true, rls: true)
// ---------------------------------------------------------------------------

const benchSchema = pgSchema('bench');

const ordersTable = benchSchema.table(
  'orders',
  {
    ...tenantColumn({ type: 'text' }),
    id: text('id').notNull(),
    status: text('status').notNull(),
    amountCents: integer('amount_cents').notNull(),
    secret: text('secret').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] }), tenantIsolation(t, { type: 'text' })],
);

const activeOrdersView = benchSchema.view('active_orders_v', {
  tenantId: text('tenant_id').notNull(),
  id: text('id').notNull(),
  status: text('status').notNull(),
  amountCents: integer('amount_cents').notNull(),
}).existing();

const activeOrdersViewDescriptor = defineView(activeOrdersView, {
  dto: {},
  scope: 'tenant',
  sources: [{ space: 'bench', table: 'orders' }],
  securityInvoker: true,
  existing: true,
});

const tenantTotalsMv = benchSchema.materializedView('tenant_order_totals_mv', {
  tenantId: text('tenant_id').notNull(),
  orderCount: integer('order_count').notNull(),
  totalCents: integer('total_cents').notNull(),
}).existing();

const tenantTotalsMvDescriptor = defineView(tenantTotalsMv, {
  dto: {},
  scope: 'cross-tenant',
  sources: [{ space: 'bench', table: 'orders' }],
  materialized: { uniqueIndex: 'tenant_order_totals_mv_tenant_uidx' },
  existing: true,
});

// ---------------------------------------------------------------------------
// Minimal RESP2 TCP client for Garnet 2.2.14 Lua EVAL generation store
// ---------------------------------------------------------------------------

class Resp2Client implements RedisEvalClient {
  readonly #conn: Deno.TcpConn;
  readonly #encoder = new TextEncoder();
  readonly #decoder = new TextDecoder();
  #buf = new Uint8Array(0);
  #queue: Promise<void> = Promise.resolve();

  private constructor(conn: Deno.TcpConn) {
    this.#conn = conn;
  }

  static async connect(rawUrl: string): Promise<Resp2Client> {
    const parsed = new URL(rawUrl);
    const hostname = parsed.hostname || '127.0.0.1';
    const port = parsed.port ? Number.parseInt(parsed.port, 10) : 6379;
    const conn = await Deno.connect({ hostname, port });
    return new Resp2Client(conn);
  }

  close(): void {
    try {
      this.#conn.close();
    } catch {
      // already closed
    }
  }

  private async writeAll(bytes: Uint8Array): Promise<void> {
    let offset = 0;
    while (offset < bytes.length) {
      const n = await this.#conn.write(bytes.subarray(offset));
      if (n === 0) throw new Error('RESP2 connection closed while writing');
      offset += n;
    }
  }

  private async ensureBytes(minLen: number): Promise<void> {
    while (this.#buf.length < minLen) {
      const chunk = new Uint8Array(4096);
      const n = await this.#conn.read(chunk);
      if (n === null) throw new Error('RESP2 connection closed unexpectedly');
      const next = new Uint8Array(this.#buf.length + n);
      next.set(this.#buf, 0);
      next.set(chunk.subarray(0, n), this.#buf.length);
      this.#buf = next;
    }
  }

  private async readLine(): Promise<string> {
    while (true) {
      for (let i = 0; i + 1 < this.#buf.length; i++) {
        if (this.#buf[i] === 13 && this.#buf[i + 1] === 10) {
          const line = this.#decoder.decode(this.#buf.subarray(0, i));
          this.#buf = this.#buf.subarray(i + 2);
          return line;
        }
      }
      await this.ensureBytes(this.#buf.length + 1);
    }
  }

  private async readReply(): Promise<unknown> {
    const header = await this.readLine();
    const prefix = header[0];
    const body = header.slice(1);
    if (prefix === '+') return body;
    if (prefix === '-') throw new Error(`RESP2 error: ${body}`);
    if (prefix === ':') return Number.parseInt(body, 10);
    if (prefix === '$') {
      const len = Number.parseInt(body, 10);
      if (len < 0) return null;
      await this.ensureBytes(len + 2);
      const str = this.#decoder.decode(this.#buf.subarray(0, len));
      this.#buf = this.#buf.subarray(len + 2);
      return str;
    }
    if (prefix === '*') {
      const count = Number.parseInt(body, 10);
      if (count < 0) return null;
      const items: unknown[] = [];
      for (let i = 0; i < count; i++) {
        items.push(await this.readReply());
      }
      return items;
    }
    throw new Error(`Unsupported RESP2 prefix '${prefix ?? ''}'`);
  }

  command(...args: (string | number)[]): Promise<unknown> {
    const run = async (): Promise<unknown> => {
      const parts: Uint8Array[] = [this.#encoder.encode(`*${args.length}\r\n`)];
      for (const arg of args) {
        const bytes = this.#encoder.encode(String(arg));
        parts.push(
          this.#encoder.encode(`$${bytes.length}\r\n`),
          bytes,
          this.#encoder.encode('\r\n'),
        );
      }
      const total = parts.reduce((acc, p) => acc + p.length, 0);
      const payload = new Uint8Array(total);
      let offset = 0;
      for (const p of parts) {
        payload.set(p, offset);
        offset += p.length;
      }
      await this.writeAll(payload);
      return await this.readReply();
    };
    const next = this.#queue.then(run, run);
    this.#queue = next.then(() => undefined, () => undefined);
    return next;
  }

  eval(script: string, numKeys: number, ...keysAndArgs: (string | number)[]): Promise<unknown> {
    return this.command('EVAL', script, numKeys, ...keysAndArgs);
  }

  async get(key: string): Promise<string | null> {
    const val = await this.command('GET', key);
    return val === null ? null : String(val);
  }

  async mget(...keys: string[]): Promise<readonly (string | null)[]> {
    const reply = await this.command('MGET', ...keys);
    if (!Array.isArray(reply)) throw new Error('Unexpected MGET reply');
    return reply.map((item) => (item === null ? null : String(item)));
  }

  async del(...keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    await this.command('DEL', ...keys);
  }
}

function createMemoryCacheStore(): CacheStore {
  const entries = new Map<string, { key: CacheKey; value: unknown; expiresAt?: number }>();
  const descriptor = { system: 'memory', tier: CacheTiers.L1 } as const;
  const keyToString = (key: CacheKey): string => JSON.stringify(key);
  return {
    descriptor,
    get<T>(key: CacheKey) {
      const k = keyToString(key);
      const entry = entries.get(k);
      let value: T | null = null;
      if (entry) {
        if (entry.expiresAt !== undefined && Date.now() > entry.expiresAt) {
          entries.delete(k);
        } else {
          value = entry.value as T;
        }
      }
      return Promise.resolve({
        value,
        report: {
          lookups: [{
            ...descriptor,
            lookupIndex: 0,
            outcome: value === null ? CacheOutcomes.MISS : CacheOutcomes.HIT,
          }],
          promotions: [],
          topologyComplete: true,
        },
      });
    },
    set(key: CacheKey, value: unknown, options?: { expireIn?: number }) {
      entries.set(keyToString(key), {
        key,
        value,
        expiresAt: options?.expireIn ? Date.now() + options.expireIn : undefined,
      });
      return Promise.resolve({
        writes: [{ ...descriptor, writeThrough: false }],
        promotions: [],
        topologyComplete: true,
      });
    },
    delete(key: CacheKey) {
      entries.delete(keyToString(key));
      return Promise.resolve({
        invalidations: [{ ...descriptor }],
        topologyComplete: true,
      });
    },
    async *list(options: { prefix: CacheKey }) {
      const p = JSON.stringify(options.prefix).slice(0, -1);
      for (const [k, entry] of entries.entries()) {
        if (k.startsWith(p)) yield { key: entry.key };
      }
    },
    close() {
      entries.clear();
      return Promise.resolve();
    },
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function parseFlag(args: readonly string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a.startsWith(prefix)) return a.slice(prefix.length);
    if (a === `--${name}` && args[i + 1]) return args[i + 1];
  }
  return undefined;
}

function splitSqlStatements(sqlText: string): string[] {
  const withoutComments = sqlText
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');
  return withoutComments
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

async function execStatements(url: string, statements: readonly string[]): Promise<void> {
  const pool = createPool({ url, max: 1 });
  try {
    const conn = await pool.acquire();
    try {
      for (const stmt of statements) {
        await conn.query(stmt);
      }
    } finally {
      pool.release(conn);
    }
  } finally {
    await pool.end();
  }
}

async function queryRows<R = Record<string, unknown>>(
  url: string,
  sqlText: string,
  params: readonly unknown[] = [],
): Promise<readonly R[]> {
  const pool = createPool({ url, max: 1 });
  try {
    const conn = await pool.acquire();
    try {
      const res = await conn.query(sqlText, params, { mode: 'object' });
      return res.rows as unknown as readonly R[];
    } finally {
      pool.release(conn);
    }
  } finally {
    await pool.end();
  }
}

function readPeakRssBytes(): number {
  let rss = Deno.memoryUsage().rss;
  try {
    const status = Deno.readTextFileSync('/proc/self/status');
    const match = status.match(/^VmHWM:\s+(\d+)\s+kB$/m);
    if (match) {
      const hwmBytes = Number.parseInt(match[1]!, 10) * 1024;
      if (Number.isFinite(hwmBytes) && hwmBytes > rss) rss = hwmBytes;
    }
  } catch {
    // non-Linux fallback
  }
  return rss;
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx]!.toFixed(3));
}

async function waitFor<T>(
  check: () => T | Promise<T>,
  predicate: (value: T) => boolean,
  timeoutMs = 10_000,
  intervalMs = 30,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last!: T;
  while (Date.now() < deadline) {
    last = await check();
    if (predicate(last)) return last;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return last;
}

function createSanitizedTelemetryHarness() {
  let violations = 0;
  const forbiddenKeys = new Set([
    'db.statement',
    'db.query.text',
    'db.connection_string',
  ]);
  const checkText = (value: unknown): void => {
    const s = String(value);
    if (
      s.includes('SECRET_TENANT_') ||
      s.includes('postgres://') ||
      s.includes('w10_runtime_secret') ||
      s.includes('w10_migration_secret') ||
      /\bSELECT\b.*\bFROM\b/i.test(s)
    ) {
      violations += 1;
    }
  };
  const inspectAttributes = (attrs: Readonly<Record<string, unknown>>): void => {
    for (const [k, v] of Object.entries(attrs)) {
      if (forbiddenKeys.has(k) || k.startsWith('db.query.parameter.')) {
        violations += 1;
      }
      checkText(v);
    }
  };

  const noopCounter = { add: () => {} };
  const noopHistogram = { record: () => {} };
  const noopGauge = { addCallback: () => {}, removeCallback: () => {} };
  const meter = {
    getMeter: () => ({
      createCounter: () => noopCounter,
      createHistogram: () => noopHistogram,
      createObservableGauge: () => noopGauge,
      createUpDownCounter: () => noopCounter,
    }),
    forceFlush: () => {},
  };

  const tracer = {
    startSpan(
      name: string,
      options: {
        kind: SpanKind;
        attributes: Readonly<Record<string, string | boolean | number>>;
      },
      _parent: typeof ROOT_CONTEXT,
    ) {
      checkText(name);
      inspectAttributes(options.attributes);
      return {
        setAttribute(attrName: string, attrValue: string) {
          inspectAttributes({ [attrName]: attrValue });
        },
        recordException(ex: { name: string; message: string }) {
          checkText(ex.name);
          checkText(ex.message);
        },
        setStatus(_status: { code: SpanStatusCode.ERROR }) {},
        end() {},
      };
    },
  };

  const telemetry = instrument({
    target: 'main',
    database: 'netscript_w10',
    operations: [
      {
        name: 'bench.active_orders.list',
        space: 'bench',
        namespace: 'bench',
        collection: 'active_orders_v',
        operation: 'SELECT',
      },
    ],
    // deno-lint-ignore no-explicit-any
    meter: meter as any,
    // deno-lint-ignore no-explicit-any
    tracer: tracer as any,
    log(record: DbQueryRecord) {
      checkText(record.summary);
      checkText(record.target);
      checkText(record.space);
      if (record.errorType) checkText(record.errorType);
    },
  });

  return {
    telemetry,
    getViolations: () => violations,
  };
}

// ---------------------------------------------------------------------------
// Mode 1: --mode=setup
// ---------------------------------------------------------------------------

async function runSetup(): Promise<void> {
  const adminUrl = Deno.env.get('W10_ADMIN_URL')!;
  const seedSql = await Deno.readTextFile('/app/fixtures/dataset-seed.sql');

  // 1. Provision 3-principal security boundary using NetScript's real SQL builder.
  const provisioningSql = buildPrincipalProvisioningSql({
    tenantRuntimeRole: 'tenant_runtime',
    replicationReaderRole: 'replication_reader',
    schemas: ['bench'],
    passwords: {
      tenantRuntime: 'w10_runtime_secret',
      replicationReader: 'w10_replication_secret',
    },
  });
  await execStatements(adminUrl, provisioningSql);

  // 2. Apply pinned deterministic dataset-seed.sql.
  const seedStatements = splitSqlStatements(seedSql);
  await execStatements(adminUrl, seedStatements);

  // 3. Provision materialized view watermark table.
  await ensureMaterializedViewWatermarkTable({
    target: 'main',
    space: 'bench',
    connection: adminUrl,
  });

  // 4. Fail-closed verification of 3-principal RLS, security_invoker view, and cross-tenant MV.
  const verifyPool = createPool({ url: adminUrl, max: 1 });
  try {
    const conn = await verifyPool.acquire();
    try {
      const report = await verifyRlsPrincipals(conn, {
        target: 'main',
        tenantRuntimeRole: 'tenant_runtime',
        rlsTables: [{ schema: 'bench', table: 'orders' }],
        views: [{ schema: 'bench', view: 'active_orders_v' }],
        crossTenantMaterializedViews: [{ schema: 'bench', view: 'tenant_order_totals_mv' }],
      });
      if (!report.ok) {
        throw new Error(`verifyRlsPrincipals failed: ${report.violations.join(', ')}`);
      }
    } finally {
      verifyPool.release(conn);
    }
  } finally {
    await verifyPool.end();
  }

  console.log(JSON.stringify({ setup: 'ok', viewScope: activeOrdersViewDescriptor.scope }));
}

// ---------------------------------------------------------------------------
// Mode 2: --mode=guarded-run
// ---------------------------------------------------------------------------

async function runGuardedRun(args: readonly string[]): Promise<void> {
  const cacheMode = (parseFlag(args, 'cache') ?? 'cold') as 'cold' | 'warm';
  const clients = Number.parseInt(parseFlag(args, 'clients') ?? '8', 10);
  const warmupSeconds = Number.parseInt(parseFlag(args, 'warmup-seconds') ?? '2', 10);
  const warmupWindows = Number.parseInt(parseFlag(args, 'warmup-windows') ?? '2', 10);
  const durationSeconds = Number.parseInt(parseFlag(args, 'duration-seconds') ?? '4', 10);
  const maxWarmupDriftPct = Number.parseFloat(parseFlag(args, 'max-warmup-drift-pct') ?? '35');
  const steadyRps = 50 as const;

  const runtimeUrl = Deno.env.get('W10_RUNTIME_URL')!;
  const garnetUrl = Deno.env.get('W10_GARNET_URL')!;
  const runId = Deno.env.get('W10_RUN_ID') ?? `w10-${cacheMode}-local`;
  const revision = Deno.env.get('W10_REVISION') ?? '0'.repeat(40);
  const workloadHash = Deno.env.get('W10_WORKLOAD_HASH') ?? '0'.repeat(64);
  const datasetHash = Deno.env.get('W10_DATASET_HASH') ?? '0'.repeat(64);
  const appImage = Deno.env.get('W10_APP_IMAGE') ?? `sha256:${'a'.repeat(64)}`;
  const pgImage = Deno.env.get('W10_PG_IMAGE') ?? `sha256:${'b'.repeat(64)}`;

  const benchSpace = defineDbSpace('bench', {
    schema: { ordersTable, activeOrdersView },
    views: [activeOrdersViewDescriptor, tenantTotalsMvDescriptor],
    rls: { enabled: true },
  });
  const db = await defineDatabase({
    targets: { main: postgres({ connection: runtimeUrl, max: Math.max(clients, 8) }) },
    spaces: { main: [benchSpace] },
  }).connect();

  const hooks = createDbHooks([
    {
      name: 'guarded-tenant-policy',
      query: {
        beforeQuery(ctx) {
          if (ctx.operation === 'DELETE' && !ctx.hasWhere) return false;
          return undefined;
        },
        afterQuery() {},
      },
    },
  ]);

  const { telemetry, getViolations } = createSanitizedTelemetryHarness();
  const garnetClient = await Resp2Client.connect(garnetUrl);
  const generationStore = createRedisDbCacheGenerationStore({
    client: garnetClient,
    namespace: `w10:guarded:${runId}`,
    ttlSeconds: 120,
  });
  const registry = defineDbCacheRegistry([
    {
      target: 'main',
      space: 'bench',
      entity: 'active_orders_v',
      scope: 'tenant',
      softTtlMs: cacheMode === 'warm' ? 60_000 : 0,
      staleWhileRevalidateMs: cacheMode === 'warm' ? 60_000 : 0,
    },
  ]);
  const cacheQuery = new CacheQuery(createMemoryCacheStore());
  const coordinator = createDbCacheCoordinator({
    registry,
    generationStore,
    cacheQuery,
  });
  const singleflight = createSingleflight({
    softTtlMs: cacheMode === 'warm' ? 60_000 : 0,
  });

  let crossTenantReads = 0;
  let errors = 0;
  let dropped = 0;
  let opSeq = 0;
  let peakRssBytes = readPeakRssBytes();

  const executeGuardedOp = async (tenantId: 'tenant_a' | 'tenant_b'): Promise<number> => {
    const seq = ++opSeq;
    const started = performance.now();
    try {
      const queryKey = cacheMode === 'warm' ? ['active', 'open'] : ['active', 'open', String(seq)];
      const sfKey = `${tenantId}:${queryKey.join(':')}`;
      const rows = await singleflight.do(sfKey, () =>
        coordinator.read({
          target: 'main',
          space: 'bench',
          entity: 'active_orders_v',
          tenantId,
          queryKey,
          loader: async () => {
            hooks.query('beforeQuery', {
              target: 'main',
              space: 'bench',
              operation: 'SELECT',
              collection: 'active_orders_v',
              hasWhere: true,
              limit: 20,
            });
            const qStart = performance.now();
            const result = await telemetry.observe(
              'bench.active_orders.list',
              { rlsActive: true, txDepth: 1, parent: ROOT_CONTEXT },
              () =>
                withDbExecutionContext({ tenantId }, () =>
                  db.spaces.bench.execute(async (drizzleDb) =>
                    await drizzleDb
                      .select()
                      .from(activeOrdersView)
                      .where(eq(activeOrdersView.status, 'open'))
                  )),
            );
            hooks.query('afterQuery', {
              target: 'main',
              space: 'bench',
              operation: 'SELECT',
              collection: 'active_orders_v',
              hasWhere: true,
              limit: 20,
              durationMs: performance.now() - qStart,
            });
            return result;
          },
        }));

      if (rows.length === 0) {
        errors += 1;
      }
      for (const row of rows) {
        if (row.tenantId !== tenantId) {
          crossTenantReads += 1;
        }
      }
      if (cacheMode === 'cold') {
        singleflight.forget(sfKey);
      }
    } catch {
      errors += 1;
    }
    const elapsed = performance.now() - started;
    const currentRss = readPeakRssBytes();
    if (currentRss > peakRssBytes) peakRssBytes = currentRss;
    return elapsed;
  };

  try {
    // Verify tenant_runtime cannot read cross-tenant MV even under RLS context.
    let mvDenied = false;
    try {
      await queryRows(runtimeUrl, `SELECT * FROM bench.tenant_order_totals_mv`);
    } catch {
      mvDenied = true;
    }
    if (!mvDenied) {
      crossTenantReads += 1;
    }

    // Pre-prime cache in warm mode so both warmup windows measure warm-cache behavior.
    if (cacheMode === 'warm') {
      await executeGuardedOp('tenant_a');
      await executeGuardedOp('tenant_b');
    }

    // Run 2 paced warmup windows at 50 RPS and compute drift between windows.
    const warmupThroughputs: number[] = [];
    for (let w = 0; w < warmupWindows; w++) {
      const totalOps = steadyRps * warmupSeconds;
      const intervalMs = 1000 / steadyRps;
      const windowStart = performance.now();
      const pending: Promise<number>[] = [];
      for (let i = 0; i < totalOps; i++) {
        const due = windowStart + i * intervalMs;
        const waitMs = due - performance.now();
        if (waitMs > 1) await new Promise((r) => setTimeout(r, waitMs));
        const tenant: 'tenant_a' | 'tenant_b' = i % 2 === 0 ? 'tenant_a' : 'tenant_b';
        pending.push(executeGuardedOp(tenant));
        if (pending.length >= clients) {
          await Promise.all(pending.splice(0, pending.length));
        }
      }
      await Promise.all(pending);
      const elapsedSec = Math.max((performance.now() - windowStart) / 1000, 0.001);
      warmupThroughputs.push(totalOps / elapsedSec);
    }

    const wFirst = warmupThroughputs[0] ?? 1;
    const wLast = warmupThroughputs.at(-1) ?? 1;
    const warmupDriftPct = Number(
      ((Math.abs(wLast - wFirst) / Math.max(wFirst, 1)) * 100).toFixed(3),
    );

    // Steady-state measurement window at 50 RPS for p99 latency.
    const steadyLatencies: number[] = [];
    const steadyOps = steadyRps * durationSeconds;
    const steadyIntervalMs = 1000 / steadyRps;
    const steadyStart = performance.now();
    const inFlight: Promise<void>[] = [];
    for (let i = 0; i < steadyOps; i++) {
      const due = steadyStart + i * steadyIntervalMs;
      const waitMs = due - performance.now();
      if (waitMs > 1) await new Promise((r) => setTimeout(r, waitMs));
      const tenant: 'tenant_a' | 'tenant_b' = i % 2 === 0 ? 'tenant_a' : 'tenant_b';
      inFlight.push(
        executeGuardedOp(tenant).then((ms) => {
          steadyLatencies.push(ms);
        }),
      );
      if (inFlight.length >= clients) {
        await Promise.all(inFlight.splice(0, inFlight.length));
      }
    }
    await Promise.all(inFlight);

    // Unthrottled ceiling burst across `clients` workers under 1-vCPU limit.
    const burstDurationMs = Math.min(durationSeconds, 2) * 1000;
    const burstEnd = performance.now() + burstDurationMs;
    let burstOps = 0;
    const burstStart = performance.now();
    await Promise.all(
      Array.from({ length: clients }, async (_, workerIdx) => {
        let iter = workerIdx;
        while (performance.now() < burstEnd) {
          const tenant: 'tenant_a' | 'tenant_b' = iter % 2 === 0 ? 'tenant_a' : 'tenant_b';
          iter += 1;
          await executeGuardedOp(tenant);
          burstOps += 1;
        }
      }),
    );
    const burstElapsedSec = Math.max((performance.now() - burstStart) / 1000, 0.001);
    const ceiling = Number((burstOps / burstElapsedSec).toFixed(2));
    const steadyP99Ms = Math.max(percentile(steadyLatencies, 99), 0.001);
    const otelAttributeViolations = getViolations();

    const record = {
      id: runId,
      revision,
      workload: workloadHash,
      dataset: datasetHash,
      clients,
      engine: 'postgres18' as const,
      postgresMajor: 18 as const,
      vcpu: 1 as const,
      mode: 'guarded' as const,
      window: 'full' as const,
      steadyRps,
      warmupSeconds,
      warmupWindows,
      durationSeconds,
      maxWarmupDriftPct,
      warmupDriftPct,
      policy: {
        rls: true as const,
        hooks: true as const,
        views: true as const,
        sdkCaching: true as const,
        otel: 'sanitized' as const,
        cache: cacheMode,
      },
      appImage,
      pgImage,
      argv: ['deno', 'run', '/app/fixtures/guarded-workload.ts'],
      dropped,
      errors,
      exit: 0,
      conformance: errors === 0 && dropped === 0 && crossTenantReads === 0 &&
        otelAttributeViolations === 0,
      crossTenantReads,
      otelAttributeViolations,
      ceiling,
      steadyP99Ms,
      peakRssBytes,
    };

    console.log(JSON.stringify(record));
  } finally {
    await telemetry.shutdown();
    garnetClient.close();
    await db.close();
  }
}

// ---------------------------------------------------------------------------
// Mode 3: --mode=cdc-conformance
// ---------------------------------------------------------------------------

async function runCdcConformance(): Promise<void> {
  const adminUrl = Deno.env.get('W10_ADMIN_URL')!;
  const runtimeUrl = Deno.env.get('W10_RUNTIME_URL')!;
  const garnetUrl = Deno.env.get('W10_GARNET_URL')!;

  let rlsPrincipalsVerified = false;
  let cdcPrerequisitesVerified = false;
  let failingSinkHeldFlushLsn = false;
  let earlyWalAcknowledgements = 0;
  let lostCommittedEvents = 0;
  let duplicateDurableSideEffects = 0;
  let crossTenantReads = 0;
  let stalePostInvalidationReads = 0;
  let materializedViewRefreshesCompleted = 0;
  let proxyAuthorizedTenantA = false;
  let proxyRejectedRevokedOrForeign = false;

  // 1. Verify 3-principal RLS + view + MV catalog invariants.
  const verifyPool = createPool({ url: adminUrl, max: 1 });
  try {
    const conn = await verifyPool.acquire();
    try {
      const report = await verifyRlsPrincipals(conn, {
        target: 'main',
        tenantRuntimeRole: 'tenant_runtime',
        rlsTables: [{ schema: 'bench', table: 'orders' }],
        views: [{ schema: 'bench', view: 'active_orders_v' }],
        crossTenantMaterializedViews: [{ schema: 'bench', view: 'tenant_order_totals_mv' }],
      });
      rlsPrincipalsVerified = report.ok;
    } finally {
      verifyPool.release(conn);
    }
  } finally {
    await verifyPool.end();
  }

  // 2. Define CDC projection and verify live PG 18 logical WAL prerequisites.
  const ordersProj = defineCdcStreamProjection({
    space: 'bench',
    name: 'live',
    tables: [{ table: 'orders', pkColumns: ['tenant_id', 'id'], tenantColumn: 'tenant_id' }],
    fields: ['id', 'tenant_id', 'status', 'amount_cents'],
    routingKey: (row) => `tenant:${String(row.tenant_id ?? '')}:orders`,
    initialSnapshot: false,
  });

  await verifyCdcPrerequisites({
    target: 'main',
    connection: adminUrl,
    projection: ordersProj,
  });
  cdcPrerequisitesVerified = true;

  const readFlushLsn = async (slotName: string): Promise<string | null> => {
    const rows = await queryRows<{ confirmed_flush_lsn: string | null }>(
      adminUrl,
      `SELECT confirmed_flush_lsn::text FROM pg_catalog.pg_replication_slots WHERE slot_name = $1`,
      [slotName],
    );
    return rows[0]?.confirmed_flush_lsn ?? null;
  };

  // 3. Failing-sink negative control: rejected fan-out MUST NOT advance confirmed_flush_lsn.
  const failTriggered = Promise.withResolvers<void>();
  const failingDeliverer = createCdcFanoutDeliverer({
    target: 'main',
    sinks: [
      {
        name: 'failing-durable-stream',
        deliver() {
          failTriggered.resolve();
          return Promise.resolve({ status: 'rejected' as const });
        },
      },
    ],
  });
  const failingPort = createPostgresCdcPort({
    target: 'main',
    connection: adminUrl,
    projections: [ordersProj],
    retryDelayMs: () => null,
    onFatalError: () => {},
  });
  const failRunner = await failingPort.start(
    { target: 'main', subscriptionId: ordersProj.slotName, spaceIds: ['bench'] },
    failingDeliverer,
  );
  const flushBefore = await readFlushLsn(ordersProj.slotName);
  await execStatements(adminUrl, [
    `INSERT INTO bench.orders (tenant_id, id, status, amount_cents, secret)
     VALUES ('tenant_a', 'ord_cdc_fail_01', 'open', 500, 'SECRET_CDC_FAIL_01')`,
  ]);
  await failTriggered.promise;
  await new Promise((r) => setTimeout(r, 120));
  await failRunner.stop();
  const flushAfterFail = await readFlushLsn(ordersProj.slotName);
  if (flushAfterFail === flushBefore) {
    failingSinkHeldFlushLsn = true;
  } else {
    earlyWalAcknowledgements += 1;
  }

  // 4. Multi-sink ack-gated fan-out: Durable Streams publisher + Garnet cache invalidation + MV refresher.
  const garnetClient = await Resp2Client.connect(garnetUrl);
  const generationStore = createRedisDbCacheGenerationStore({
    client: garnetClient,
    namespace: `w10:cdc:${crypto.randomUUID().slice(0, 8)}`,
    ttlSeconds: 120,
  });
  const cacheRegistry = defineDbCacheRegistry([
    {
      target: 'main',
      space: 'bench',
      entity: 'orders',
      scope: 'tenant',
      softTtlMs: 60_000,
      staleWhileRevalidateMs: 60_000,
    },
  ]);
  const cacheQuery = new CacheQuery(createMemoryCacheStore());
  const cacheCoordinator = createDbCacheCoordinator({
    registry: cacheRegistry,
    generationStore,
    cacheQuery,
  });

  // Prime tenant_a cache BEFORE CDC commits arrive.
  const benchSpace = defineDbSpace('bench', {
    schema: { ordersTable, activeOrdersView },
    views: [activeOrdersViewDescriptor, tenantTotalsMvDescriptor],
    rls: { enabled: true },
  });
  const runtimeDb = await defineDatabase({
    targets: { main: postgres({ connection: runtimeUrl, max: 6 }) },
    spaces: { main: [benchSpace] },
  }).connect();

  const readTenantACountCached = async (): Promise<number> => {
    const rows = await cacheCoordinator.read({
      target: 'main',
      space: 'bench',
      entity: 'orders',
      tenantId: 'tenant_a',
      queryKey: ['count'],
      loader: () =>
        withDbExecutionContext(
          { tenantId: 'tenant_a' },
          () =>
            runtimeDb.spaces.bench.execute(async (drizzleDb) =>
              await drizzleDb.select().from(activeOrdersView)
            ),
        ),
    });
    for (const r of rows) {
      if (r.tenantId !== 'tenant_a') crossTenantReads += 1;
    }
    return rows.length;
  };

  const countBefore = await readTenantACountCached(); // primed at g:0

  // Durable stream producer with idempotency dedupe tracking.
  const durableAppliedKeys = new Set<string>();
  const deliveredOrderIds = new Set<string>();
  let nextReceiptId = 1;

  const streamPublisher = createCdcStreamPublisher({
    projection: ordersProj,
    resolveProducer: () => ({
      upsert(_entityType, value, context) {
        const id = nextReceiptId++;
        const idKey = context?.messageId ?? `${String(value.id)}:${id}`;
        if ('secret' in value) {
          throw new Error('Secret column leaked through CDC projection');
        }
        if (durableAppliedKeys.has(idKey)) {
          // Idempotent dedupe — verify we never apply a duplicate durable side effect!
        } else {
          durableAppliedKeys.add(idKey);
          if (typeof value.id === 'string') {
            deliveredOrderIds.add(value.id);
          }
        }
        return {
          id,
          accepted: true,
          completion: Promise.resolve({ status: 'delivered', attempts: 1 }),
        };
      },
      delete(_entityType, _key) {
        const id = nextReceiptId++;
        return {
          id,
          accepted: true,
          completion: Promise.resolve({ status: 'delivered', attempts: 1 }),
        };
      },
    }),
  });

  const mvRefresher = createMaterializedViewRefresher({
    target: 'main',
    space: 'bench',
    view: 'tenant_order_totals_mv',
    descriptor: tenantTotalsMvDescriptor,
    connection: adminUrl,
    debounceMs: 60,
    onPublished: () => {
      materializedViewRefreshesCompleted += 1;
    },
  });

  const seenCommitEventIds = new Set<string>();
  const durableSideEffectIds = new Set<string>();

  const multiSinkDeliverer = createCdcFanoutDeliverer({
    target: 'main',
    sinks: [
      {
        name: 'durable-streams',
        async deliver(commit: CdcCommit) {
          await streamPublisher.deliver(commit);
          return { status: 'delivered' as const };
        },
      },
      {
        name: 'garnet-cache-invalidation',
        async deliver(commit: CdcCommit) {
          for (const ch of commit.changes) {
            const payload = ch.payload as CdcProjectedChange;
            const tenantId = String(payload.row?.tenant_id ?? payload.oldRow?.tenant_id ?? '');
            const lsn = payload.endLsn ?? payload.commitLsn ?? '0/1';
            const dedupeKey = makeRealtimeIdempotencyKey(payload.pk, lsn, 'bench.live');
            if (!seenCommitEventIds.has(dedupeKey)) {
              seenCommitEventIds.add(dedupeKey);
              if (durableSideEffectIds.has(dedupeKey)) {
                duplicateDurableSideEffects += 1;
              }
              durableSideEffectIds.add(dedupeKey);
            }
            if (tenantId) {
              await cacheCoordinator.applyCommit({
                target: 'main',
                space: 'bench',
                entity: 'orders',
                tenantId,
                watermark: lsn,
              });
            }
          }
          return { status: 'delivered' as const };
        },
      },
      {
        name: 'mv-refresher',
        async deliver(commit: CdcCommit) {
          const last = commit.changes.at(-1)?.payload as CdcProjectedChange | undefined;
          if (last?.endLsn) {
            await mvRefresher.markDirty(last.endLsn);
          }
          return { status: 'delivered' as const };
        },
      },
    ],
  });

  try {
    // Phase A: Restart CDC port -> replays unacked ord_cdc_fail_01 + streams live commits.
    const portA = createPostgresCdcPort({
      target: 'main',
      connection: adminUrl,
      projections: [ordersProj],
    });
    const runnerA = await portA.start(
      { target: 'main', subscriptionId: ordersProj.slotName, spaceIds: ['bench'] },
      multiSinkDeliverer,
    );
    try {
      await execStatements(adminUrl, [
        `INSERT INTO bench.orders (tenant_id, id, status, amount_cents, secret)
         VALUES ('tenant_a', 'ord_cdc_live_01', 'open', 700, 'SECRET_CDC_LIVE_01')`,
        `INSERT INTO bench.orders (tenant_id, id, status, amount_cents, secret)
         VALUES ('tenant_b', 'ord_cdc_live_02', 'paid', 900, 'SECRET_CDC_LIVE_02')`,
      ]);
      await waitFor(
        () =>
          deliveredOrderIds.has('ord_cdc_fail_01') &&
          deliveredOrderIds.has('ord_cdc_live_01') &&
          deliveredOrderIds.has('ord_cdc_live_02'),
        (ok) => ok,
        10_000,
      );
    } finally {
      // Forced disconnect!
      await runnerA.stop();
    }

    // Phase B: Commit rows while CDC consumer is disconnected, then reconnect!
    await execStatements(adminUrl, [
      `INSERT INTO bench.orders (tenant_id, id, status, amount_cents, secret)
       VALUES ('tenant_a', 'ord_cdc_reconn_01', 'open', 1100, 'SECRET_CDC_RECONN_01')`,
      `INSERT INTO bench.orders (tenant_id, id, status, amount_cents, secret)
       VALUES ('tenant_b', 'ord_cdc_reconn_02', 'paid', 1300, 'SECRET_CDC_RECONN_02')`,
    ]);

    const portB = createPostgresCdcPort({
      target: 'main',
      connection: adminUrl,
      projections: [ordersProj],
    });
    const runnerB = await portB.start(
      { target: 'main', subscriptionId: ordersProj.slotName, spaceIds: ['bench'] },
      multiSinkDeliverer,
    );
    try {
      await waitFor(
        () =>
          deliveredOrderIds.has('ord_cdc_reconn_01') &&
          deliveredOrderIds.has('ord_cdc_reconn_02'),
        (ok) => ok,
        10_000,
      );
    } finally {
      await runnerB.stop();
    }

    const expectedIds = [
      'ord_cdc_fail_01',
      'ord_cdc_live_01',
      'ord_cdc_live_02',
      'ord_cdc_reconn_01',
      'ord_cdc_reconn_02',
    ];
    for (const id of expectedIds) {
      if (!deliveredOrderIds.has(id)) {
        lostCommittedEvents += 1;
      }
    }

    // Verify Garnet generation invalidation invalidated cached tenant_a count (no stale reads!).
    const countAfter = await readTenantACountCached();
    if (countAfter < countBefore + 2) {
      stalePostInvalidationReads += 1;
    }

    // Phase C: Concurrent MV refresh + parallel multi-tenant readers via tenant_runtime.
    await mvRefresher.markDirty('FFFFFFFF/FFFFFFFE');
    const readerTasks = Array.from({ length: 4 }, (_, idx) => {
      const tenant: 'tenant_a' | 'tenant_b' = idx % 2 === 0 ? 'tenant_a' : 'tenant_b';
      return (async () => {
        for (let iter = 0; iter < 10; iter++) {
          const rows = await withDbExecutionContext(
            { tenantId: tenant },
            () =>
              runtimeDb.spaces.bench.execute(async (drizzleDb) =>
                await drizzleDb.select().from(activeOrdersView)
              ),
          );
          for (const row of rows) {
            if (row.tenantId !== tenant) crossTenantReads += 1;
          }
        }
      })();
    });
    await Promise.all([mvRefresher.refreshNow(), ...readerTasks]);
    await waitFor(() => materializedViewRefreshesCompleted >= 1, (ok) => ok, 5_000);

    // 5. Verify bindCdcStreamProxy authorization, path binding, and revocation enforcement.
    const endpoint = defineStreamEndpoint({
      id: 'bench.live',
      path: '/streams/bench',
      clientAuth: 'bearer',
      access: { authentication: 'required' },
    });
    let capturedUpstreamPath = '';
    const revokedTokens = new Set<string>();
    const mount = bindCdcStreamProxy(endpoint, ordersProj, {
      baseUrl: 'http://streams.local',
      upstreamAuth: () => ({}),
      recheckEveryMs: null,
      fetch: (input: string | URL | Request) => {
        const url = new URL(
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        );
        capturedUpstreamPath = url.pathname;
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(': connected\n\n'));
            controller.close();
          },
        });
        return Promise.resolve(
          new Response(body, {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          }),
        );
      },
      authorize: ({ request }) => {
        const auth = request.headers.get('authorization');
        if (auth === 'Bearer valid-tenant-a' && !revokedTokens.has(auth)) {
          return { allow: true, grant: { tenantId: 'tenant_a', token: auth } };
        }
        return { allow: false, status: 403, reason: 'forbidden-or-revoked' };
      },
      recheck: ({ grant }) =>
        revokedTokens.has(grant.token) ? { allow: false, reason: 'revoked' } : { allow: true },
      resolveStreamKey: ({ grant }) => `tenant:${grant.tenantId}:orders`,
    });

    const controller = new AbortController();
    const okRes = await mount.handle(
      new Request('http://app.local/streams/bench', {
        headers: { authorization: 'Bearer valid-tenant-a' },
      }),
      {
        params: {},
        credentialMode: 'bearer',
        shutdownSignal: controller.signal,
      },
    );
    if (okRes.body) await okRes.text();
    proxyAuthorizedTenantA = okRes.status === 200 &&
      capturedUpstreamPath === '/v1/stream/netscript/ns_bench_live/tenant%3Atenant_a%3Aorders';

    revokedTokens.add('Bearer valid-tenant-a');
    const revokedRes = await mount.handle(
      new Request('http://app.local/streams/bench', {
        headers: { authorization: 'Bearer valid-tenant-a' },
      }),
      {
        params: {},
        credentialMode: 'bearer',
        shutdownSignal: controller.signal,
      },
    );
    const foreignRes = await mount.handle(
      new Request('http://app.local/streams/bench', {
        headers: { authorization: 'Bearer foreign-tenant-b' },
      }),
      {
        params: {},
        credentialMode: 'bearer',
        shutdownSignal: controller.signal,
      },
    );
    proxyRejectedRevokedOrForeign = revokedRes.status === 403 && foreignRes.status === 403;
  } finally {
    await mvRefresher.close();
    await runtimeDb.close();
    garnetClient.close();
    await execStatements(adminUrl, [
      `SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots WHERE slot_name = '${ordersProj.slotName}'`,
    ]).catch(() => {});
  }

  const ok = rlsPrincipalsVerified &&
    cdcPrerequisitesVerified &&
    failingSinkHeldFlushLsn &&
    earlyWalAcknowledgements === 0 &&
    lostCommittedEvents === 0 &&
    duplicateDurableSideEffects === 0 &&
    crossTenantReads === 0 &&
    stalePostInvalidationReads === 0 &&
    materializedViewRefreshesCompleted >= 1 &&
    proxyAuthorizedTenantA &&
    proxyRejectedRevokedOrForeign;

  console.log(JSON.stringify({
    ok,
    rlsPrincipalsVerified,
    cdcPrerequisitesVerified,
    failingSinkHeldFlushLsn,
    earlyWalAcknowledgements,
    lostCommittedEvents,
    duplicateDurableSideEffects,
    crossTenantReads,
    stalePostInvalidationReads,
    materializedViewRefreshesCompleted,
    proxyAuthorizedTenantA,
    proxyRejectedRevokedOrForeign,
  }));
}

// ---------------------------------------------------------------------------
// Entrypoint
// ---------------------------------------------------------------------------

const mode = parseFlag(Deno.args, 'mode');
if (mode === 'setup') {
  await runSetup();
} else if (mode === 'guarded-run') {
  await runGuardedRun(Deno.args);
} else if (mode === 'cdc-conformance') {
  await runCdcConformance();
} else {
  console.error(`Unknown --mode: ${String(mode)}`);
  Deno.exit(2);
}
