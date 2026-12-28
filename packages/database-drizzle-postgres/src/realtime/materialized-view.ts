import { DbError } from '@netscript/database/contracts';
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import { createSingleflight } from '@netscript/kv/singleflight';
import { createNativePostgresPool } from '../adapters/postgres-pool.ts';
import { mapPostgresError } from '../domain/errors.ts';
import {
  pgIdentifier,
  physicalName,
  quoteIdent,
  quotePhysicalName,
  targetIdentifier,
} from '../domain/identifiers.ts';
import { TENANT_ROLE_NAME } from '../domain/principals.ts';
import type { PostgresClientPort } from '../ports/pool.ts';
import {
  comparePgWatermarks,
  encodePgLsnWatermark,
  mvAdvisoryLockKeys,
} from './standard-schema.ts';
import type { MaterializedViewRefresher } from './types.ts';

const WATERMARK_TABLE = '__ns_mv_watermarks';
const DEFAULT_DEBOUNCE_MS = 100;
const DEFAULT_READ_DEADLINE_MS = 5_000;

function watermarkTableSql(space: string): string {
  return `${quoteIdent(space, 'space')}.${quoteIdent(WATERMARK_TABLE, 'table')}`;
}

/**
 * Provision the durable materialized-view watermark ledger `<space>.__ns_mv_watermarks`
 * under `migration_owner` credentials (never run implicitly under `tenant_runtime`).
 *
 * @param options Target, space schema, and `migration_owner` PostgreSQL connection URL.
 * @example
 * ```ts
 * import { ensureMaterializedViewWatermarkTable } from '@netscript/database-drizzle-postgres/realtime';
 * await ensureMaterializedViewWatermarkTable({
 *   target: 'main',
 *   space: 'orders',
 *   connection: 'postgres://postgres:secret@127.0.0.1:5432/app',
 * });
 * ```
 */
export async function ensureMaterializedViewWatermarkTable(
  options: Readonly<{
    readonly target: string;
    readonly space: string;
    readonly connection: string;
  }>,
): Promise<void> {
  const target = targetIdentifier(options.target);
  const space = pgIdentifier(options.space, 'space');
  const url = normalizePostgresConnectionString(options.connection);
  const pool = createNativePostgresPool({ target, url, max: 1 });
  try {
    await pool.outsideTransaction(async (client) => {
      await client.query(`CREATE SCHEMA IF NOT EXISTS ${quoteIdent(space, 'space')}`);
      await client.query(`
        CREATE TABLE IF NOT EXISTS ${watermarkTableSql(space)} (
          view_name TEXT PRIMARY KEY,
          pending_watermark TEXT,
          published_watermark TEXT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `);
    });
  } catch (error) {
    throw mapPostgresError(error, { target, space });
  } finally {
    await pool.end();
  }
}

/**
 * Create a debounced, singleflight-coalesced, advisory-locked PostgreSQL
 * `REFRESH MATERIALIZED VIEW CONCURRENTLY` coordinator for a `ViewDescriptor`.
 *
 * Marks the view dirty durably in `<space>.__ns_mv_watermarks`, schedules one 100 ms
 * debounce timer from the first dirty event without extending on subsequent commits in
 * that window, coalesces per-process via `@netscript/kv/singleflight` (zero soft TTL/SWR),
 * coordinates across replicas via `pg_advisory_lock` on the distinct `netscript:mv:*`
 * namespace, verifies populated status and unique index, commits the concurrent refresh
 * before publishing the watermark, and reschedules if a newer commit arrives mid-refresh.
 *
 * @param options Target, space, view name, `ViewDescriptor`, connection URL, and hooks.
 * @returns Managed `MaterializedViewRefresher` with `AsyncDisposable` cleanup.
 * @example
 * ```ts
 * import { defineView } from '@netscript/database-drizzle';
 * import { createMaterializedViewRefresher } from '@netscript/database-drizzle-postgres/realtime';
 * const desc = defineView({}, {
 *   dto: {},
 *   scope: 'public',
 *   sources: [{ space: 'orders', table: 'orders' }],
 *   materialized: { uniqueIndex: 'orders_daily_summary_pk' },
 * });
 * const refresher = createMaterializedViewRefresher({
 *   target: 'main',
 *   space: 'orders',
 *   view: 'orders_daily_summary',
 *   descriptor: desc,
 *   connection: 'postgres://postgres:secret@127.0.0.1:5432/app',
 * });
 * ```
 */
export function createMaterializedViewRefresher(
  options: Readonly<{
    readonly target: string;
    readonly space: string;
    readonly view: string;
    readonly descriptor: Readonly<{
      readonly scope: 'tenant' | 'public' | 'cross-tenant';
      readonly materialized?: Readonly<{ readonly uniqueIndex: string }>;
    }>;
    readonly connection: string;
    readonly debounceMs?: number;
    readonly onPublished?: (
      info: Readonly<{
        readonly target: string;
        readonly space: string;
        readonly view: string;
        readonly watermark: string;
      }>,
    ) => void | Promise<void>;
    readonly onRefreshStart?: () => void | Promise<void>;
    readonly onRefreshError?: (error: Error) => void;
  }>,
): MaterializedViewRefresher {
  const target = targetIdentifier(options.target);
  const space = pgIdentifier(options.space, 'space');
  const view = physicalName(options.view, 'view');
  const uniqueIndex = options.descriptor.materialized?.uniqueIndex
    ? physicalName(options.descriptor.materialized.uniqueIndex, 'unique index')
    : null;
  if (!uniqueIndex) {
    throw new DbError('db.capability.unsupported', { target, space, entity: view });
  }
  const url = normalizePostgresConnectionString(options.connection);
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  if (!Number.isFinite(debounceMs) || debounceMs < 0) {
    throw new RangeError('Materialized view debounceMs must be non-negative.');
  }

  const pool = createNativePostgresPool({ target, url, max: 3 });
  const singleflight = createSingleflight({ softTtlMs: 0, staleWhileRevalidateMs: 0 });
  const flightKey = `${target}:${space}:${view}`;
  const tableSql = watermarkTableSql(space);
  const qualifiedView = `${quoteIdent(space, 'space')}.${quotePhysicalName(view, 'view')}`;

  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const publishedWaiters = new Set<() => void>();

  const notifyWaiters = (): void => {
    for (const wake of publishedWaiters) wake();
  };

  const readWatermarks = (
    client?: Pick<PostgresClientPort, 'query'>,
  ): Promise<Readonly<{ readonly pending: string | null; readonly published: string | null }>> => {
    const queryOn = async (c: Pick<PostgresClientPort, 'query'>) => {
      const res = await c.query<
        { pending_watermark: string | null; published_watermark: string | null }
      >(
        `SELECT pending_watermark, published_watermark FROM ${tableSql} WHERE view_name = $1`,
        [view],
      );
      return {
        pending: res.rows[0]?.pending_watermark ?? null,
        published: res.rows[0]?.published_watermark ?? null,
      };
    };
    return client ? queryOn(client) : pool.outsideTransaction(queryOn);
  };

  const scheduleDebounce = (): void => {
    if (closed || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (closed) return;
      void refreshNow().catch((err) => {
        options.onRefreshError?.(err instanceof Error ? err : new Error(String(err)));
      });
    }, debounceMs);
  };

  const verifyMatViewPreconditions = async (conn: PostgresClientPort): Promise<void> => {
    const mvRows = await conn.query<{ ispopulated: boolean }>(
      `SELECT ispopulated FROM pg_catalog.pg_matviews WHERE schemaname = $1 AND matviewname = $2`,
      [space, view],
    );
    if (!mvRows.rows[0] || !mvRows.rows[0].ispopulated) {
      throw new DbError('db.policy.denied', { target, space, entity: view });
    }

    const idxRows = await conn.query<{ indisunique: boolean }>(
      `SELECT i.indisunique
       FROM pg_catalog.pg_index i
       JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
       JOIN pg_catalog.pg_class tc ON tc.oid = i.indrelid
       JOIN pg_catalog.pg_namespace n ON n.oid = tc.relnamespace
       WHERE n.nspname = $1 AND tc.relname = $2 AND ic.relname = $3 AND i.indisvalid = true`,
      [space, view, uniqueIndex],
    );
    if (!idxRows.rows[0] || !idxRows.rows[0].indisunique) {
      throw new DbError('db.policy.denied', { target, space, entity: uniqueIndex });
    }

    if (options.descriptor.scope === 'cross-tenant') {
      const privRows = await conn.query<{ granted: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM pg_catalog.pg_roles r
           WHERE r.rolname IN ($1, 'tenant_runtime')
             AND pg_catalog.has_table_privilege(r.oid, pg_catalog.format('%I.%I', $2::text, $3::text)::regclass, 'SELECT')
         ) AS granted`,
        [TENANT_ROLE_NAME, space, view],
      );
      if (privRows.rows[0]?.granted) {
        throw new DbError('db.rls.denied', { target, space, entity: view });
      }
    }
  };

  const executeLockedRefresh = async (): Promise<
    Readonly<{
      readonly refreshed: boolean;
      readonly publishedWatermark: string | null;
      readonly pendingWatermark: string | null;
    }>
  > => {
    const [k1, k2] = await mvAdvisoryLockKeys(target, space, view);
    const conn = await pool.acquire();
    let locked = false;
    let tainted = false;
    try {
      await conn.query('SELECT pg_catalog.pg_advisory_lock($1::int4, $2::int4)', [k1, k2]);
      locked = true;

      const { pending: pendingBefore, published: publishedBefore } = await readWatermarks(conn);

      if (
        pendingBefore === null ||
        (publishedBefore !== null && comparePgWatermarks(pendingBefore, publishedBefore) <= 0)
      ) {
        return {
          refreshed: false,
          publishedWatermark: publishedBefore,
          pendingWatermark: pendingBefore,
        };
      }

      await verifyMatViewPreconditions(conn);
      await options.onRefreshStart?.();
      await conn.query(`REFRESH MATERIALIZED VIEW CONCURRENTLY ${qualifiedView}`);

      await options.onPublished?.({ target, space, view, watermark: pendingBefore });

      await conn.query(
        `UPDATE ${tableSql}
         SET published_watermark = CASE
           WHEN published_watermark IS NULL OR published_watermark < $2 THEN $2
           ELSE published_watermark
         END,
         updated_at = now()
         WHERE view_name = $1`,
        [view, pendingBefore],
      );

      const after = await readWatermarks(conn);
      const pendingAfter = after.pending ?? pendingBefore;
      const publishedAfter = after.published ?? pendingBefore;

      notifyWaiters();
      if (pendingAfter !== null && comparePgWatermarks(pendingAfter, publishedAfter) > 0) {
        scheduleDebounce();
      }
      return {
        refreshed: true,
        publishedWatermark: publishedAfter,
        pendingWatermark: pendingAfter,
      };
    } catch (error) {
      tainted = true;
      throw mapPostgresError(error, { target, space, entity: view });
    } finally {
      if (locked && !tainted) {
        try {
          await conn.query('SELECT pg_catalog.pg_advisory_unlock($1::int4, $2::int4)', [k1, k2]);
        } catch {
          tainted = true;
        }
      }
      if (tainted) {
        await conn.destroy();
      }
      pool.release(conn);
    }
  };

  const refreshNow = (): Promise<
    Readonly<{
      readonly refreshed: boolean;
      readonly publishedWatermark: string | null;
      readonly pendingWatermark: string | null;
    }>
  > => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    return singleflight.do(flightKey, executeLockedRefresh);
  };

  const getState = async () => {
    const { pending, published } = await readWatermarks();
    const dirty = pending !== null &&
      (published === null || comparePgWatermarks(pending, published) > 0);
    return Object.freeze({
      target,
      space,
      view,
      pendingWatermark: pending,
      publishedWatermark: published,
      dirty,
    });
  };

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    singleflight.clear();
    notifyWaiters();
    await pool.end();
  };

  return {
    async markDirty(rawWatermark: string): Promise<void> {
      const trimmed = rawWatermark.trim();
      const encoded = /^[0-9A-Fa-f]{1,8}\/[0-9A-Fa-f]{1,8}$/.test(trimmed)
        ? encodePgLsnWatermark(trimmed)
        : /^[0-9a-fA-F]{16}$/.test(trimmed)
        ? trimmed.toLowerCase()
        : '';
      if (!encoded) {
        throw new TypeError(
          'Materialized view watermark must be a PostgreSQL LSN (hi/lo) or 16-char hex watermark.',
        );
      }
      try {
        await pool.outsideTransaction((client) =>
          client.query(
            `INSERT INTO ${tableSql} (view_name, pending_watermark, updated_at)
             VALUES ($1, $2, now())
             ON CONFLICT (view_name) DO UPDATE
             SET pending_watermark = CASE
               WHEN ${tableSql}.pending_watermark IS NULL OR ${tableSql}.pending_watermark < EXCLUDED.pending_watermark
               THEN EXCLUDED.pending_watermark
               ELSE ${tableSql}.pending_watermark
             END,
             updated_at = now()`,
            [view, encoded],
          )
        );
      } catch (error) {
        throw mapPostgresError(error, { target, space, entity: view });
      }
      scheduleDebounce();
    },
    refreshNow,
    async readWithFreshness<T>(
      readOptions: Readonly<{
        readonly readView: () => Promise<T>;
        readonly liveFallback?: () => Promise<T>;
        readonly readDeadlineMs?: number;
        readonly signal?: AbortSignal;
      }>,
    ): Promise<Readonly<{ readonly data: T; readonly source: 'view' | 'live-fallback' }>> {
      const initial = await getState();
      if (!initial.dirty) {
        return { data: await readOptions.readView(), source: 'view' };
      }
      if (readOptions.liveFallback) {
        return { data: await readOptions.liveFallback(), source: 'live-fallback' };
      }
      const deadline = Date.now() + (readOptions.readDeadlineMs ?? DEFAULT_READ_DEADLINE_MS);
      while (Date.now() < deadline) {
        if (readOptions.signal?.aborted) {
          throw new DbError('db.connection.timeout', { target, space, entity: view });
        }
        const remaining = Math.max(1, deadline - Date.now());
        await new Promise<void>((resolve) => {
          const onWake = (): void => {
            clearTimeout(waitTimer);
            publishedWaiters.delete(onWake);
            resolve();
          };
          const waitTimer = setTimeout(onWake, Math.min(remaining, 25));
          publishedWaiters.add(onWake);
        });
        const next = await getState();
        if (!next.dirty) {
          return { data: await readOptions.readView(), source: 'view' };
        }
      }
      throw new DbError('db.connection.timeout', { target, space, entity: view });
    },
    getState,
    close,
    [Symbol.asyncDispose](): Promise<void> {
      return close();
    },
  };
}
