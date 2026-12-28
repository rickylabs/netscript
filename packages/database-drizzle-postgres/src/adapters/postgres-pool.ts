import { context } from '@opentelemetry/api';
import type { DbDriverErrorMapper } from '@netscript/database/contracts';
import type {
  DbInstrumentation,
  DbQueryScope,
  InstrumentedConnection,
} from '@netscript/database-drizzle/telemetry';
import { type Connection, createPool, type Pool } from 'drizzle-orm/postgres';
import { markPostgresDriverError, resolvePostgresError } from '../domain/error-boundary.ts';
import type {
  PostgresClientPort,
  PostgresPoolPort,
  PostgresQueryOptions,
  PostgresQueryResult,
} from '../ports/pool.ts';

/** Configuration for constructing a native `drizzle-orm/postgres` pool adapter. */
export interface NativePostgresPoolConfig {
  readonly target: string;
  readonly url: string;
  readonly max?: number;
  readonly idleTimeoutMillis?: number;
  readonly acquireTimeoutMillis?: number;
  readonly telemetry?: DbInstrumentation;
  readonly mapError?: DbDriverErrorMapper;
}

type TelemetryPlugin = InstrumentedConnection['plugin'];

interface RoutedState {
  readonly plugin: TelemetryPlugin;
  readonly state: unknown;
}

function createRouterPlugin(
  byPid: Map<number, InstrumentedConnection>,
): TelemetryPlugin {
  return {
    name: 'netscript-pg-router',
    onQueryStart(info: Parameters<NonNullable<TelemetryPlugin['onQueryStart']>>[0]) {
      const pid = info?.backendPid;
      if (typeof pid !== 'number') return undefined;
      const conn = byPid.get(pid);
      if (!conn) return undefined;
      const state = conn.plugin.onQueryStart?.(info);
      return state === undefined
        ? undefined
        : ({ plugin: conn.plugin, state } satisfies RoutedState);
    },
    onQueryEnd(
      routed: unknown,
      info: Parameters<NonNullable<TelemetryPlugin['onQueryEnd']>>[1],
      metrics: Parameters<NonNullable<TelemetryPlugin['onQueryEnd']>>[2],
    ) {
      if (!routed || typeof routed !== 'object') return;
      const entry = routed as RoutedState;
      entry.plugin.onQueryEnd?.(entry.state, info, metrics);
    },
    onQueryError(
      routed: unknown,
      info: Parameters<NonNullable<TelemetryPlugin['onQueryError']>>[1],
      err: Parameters<NonNullable<TelemetryPlugin['onQueryError']>>[2],
      metrics: Parameters<NonNullable<TelemetryPlugin['onQueryError']>>[3],
    ) {
      if (!routed || typeof routed !== 'object') return;
      const entry = routed as RoutedState;
      entry.plugin.onQueryError?.(entry.state, info, err, metrics);
    },
  };
}

/** Create a `PostgresPoolPort` backed by `drizzle-orm/postgres` pure-TS wire connections. */
export function createNativePostgresPool(config: NativePostgresPoolConfig): PostgresPoolPort {
  const { target, url, max, idleTimeoutMillis, acquireTimeoutMillis, telemetry, mapError } = config;
  const instrumentedByConn = new WeakMap<Connection, InstrumentedConnection>();
  const instrumentedByPid = new Map<number, InstrumentedConnection>();
  // Telemetry that names each query itself measures around the driver and needs no plugin in it.
  const bindings = telemetry?.operation ? undefined : telemetry;
  const plugins = bindings ? [createRouterPlugin(instrumentedByPid)] : undefined;

  const pool: Pool = createPool({
    url,
    ...(max !== undefined ? { max } : {}),
    ...(idleTimeoutMillis !== undefined ? { idleTimeoutMillis } : {}),
    ...(acquireTimeoutMillis !== undefined ? { acquireTimeoutMillis } : {}),
    ...(plugins ? { plugins } : {}),
  });
  const wrappedByConn = new WeakMap<Connection, PostgresClientPort>();

  function ensureInstrumented(conn: Connection): InstrumentedConnection | undefined {
    if (!bindings) return undefined;
    let bound = instrumentedByConn.get(conn);
    if (!bound) {
      bound = bindings.connection();
      instrumentedByConn.set(conn, bound);
    }
    const pid = conn.backendKey?.pid;
    if (typeof pid === 'number') instrumentedByPid.set(pid, bound);
    return bound;
  }

  function reportPoolCounts(): void {
    telemetry?.pool(pool.size, pool.waiting);
  }

  function wrapConnection(conn: Connection): PostgresClientPort {
    const bound = ensureInstrumented(conn);
    const cached = wrappedByConn.get(conn);
    if (cached) return cached;
    const wrapped: PostgresClientPort = {
      rawConnection: conn,
      get backendPid(): number | undefined {
        return conn.backendKey?.pid;
      },
      get closed(): boolean {
        return conn.state === 'closed';
      },
      get inTransaction(): boolean {
        return conn.inTransaction;
      },
      async query<Row = Record<string, unknown>>(
        sqlText: string,
        params: readonly unknown[] = [],
        options: PostgresQueryOptions = {},
      ): Promise<PostgresQueryResult<Row>> {
        try {
          const driverOpts: Record<string, unknown> = { mode: options.mode ?? 'object' };
          if (options.name !== undefined) driverOpts.name = options.name;
          if (options.shape !== undefined) driverOpts.shape = options.shape;
          if (options.signal) driverOpts.signal = options.signal;
          if (options.timeout !== undefined) driverOpts.timeout = options.timeout;
          const result = await (conn.query as (
            s: string,
            p?: readonly unknown[],
            o?: Record<string, unknown>,
          ) => Promise<{
            readonly rows: readonly unknown[];
            readonly rowCount?: number | null;
            readonly command?: string | null;
          }>)(sqlText, params, driverOpts);
          return {
            rows: result.rows as readonly Row[],
            rowCount: result.rowCount ?? null,
            command: result.command ?? null,
          };
        } catch (error) {
          markPostgresDriverError(error);
          const commitPhase = options.commitPhase ?? options.phase === 'commit';
          throw resolvePostgresError(error, {
            target,
            space: options.space,
            rlsContext: options.rlsContext,
            commitPhase,
            phase: options.phase ?? (commitPhase ? 'commit' : 'query'),
            mapError,
            skipErrorMapper: options.skipErrorMapper,
          });
        }
      },
      async runInstrumented<T>(
        operationName: string,
        scope: DbQueryScope,
        work: () => PromiseLike<T>,
      ): Promise<T> {
        if (!bound) return await work();
        return await bound.run(operationName, { ...scope, parent: context.active() }, work);
      },
      async destroy(): Promise<void> {
        const pid = conn.backendKey?.pid;
        if (typeof pid === 'number') instrumentedByPid.delete(pid);
        try {
          await conn.end();
        } catch {
          // Destruction errors must never keep a tainted backend alive.
        }
      },
    };
    wrappedByConn.set(conn, wrapped);
    return wrapped;
  }

  return {
    target,
    poolCounts(): { readonly connections: number; readonly pendingRequests: number } {
      return { connections: pool.size, pendingRequests: pool.waiting };
    },
    async acquire(signal?: AbortSignal): Promise<PostgresClientPort> {
      if (signal?.aborted) {
        throw resolvePostgresError(new DOMException('Aborted', 'AbortError'), {
          target,
          phase: 'acquire',
          mapError,
        });
      }
      reportPoolCounts();
      try {
        const conn = await pool.acquire();
        if (signal?.aborted) {
          await conn.end().catch(() => {});
          pool.release(conn);
          throw resolvePostgresError(new DOMException('Aborted', 'AbortError'), {
            target,
            phase: 'acquire',
            mapError,
          });
        }
        reportPoolCounts();
        return wrapConnection(conn);
      } catch (error) {
        markPostgresDriverError(error);
        throw resolvePostgresError(error, { target, phase: 'acquire', mapError });
      }
    },
    release(client: PostgresClientPort): void {
      const conn = client.rawConnection as Connection;
      if (conn.state === 'closed') {
        const pid = conn.backendKey?.pid;
        if (typeof pid === 'number') instrumentedByPid.delete(pid);
      }
      pool.release(conn);
      reportPoolCounts();
    },
    async outsideTransaction<T>(work: (client: PostgresClientPort) => Promise<T>): Promise<T> {
      return await pool.outsideTransaction(async () => {
        const client = await this.acquire();
        let failed = false;
        try {
          return await work(client);
        } catch (error) {
          failed = true;
          throw error;
        } finally {
          if (failed || client.inTransaction || client.closed) {
            await client.destroy();
          }
          this.release(client);
        }
      });
    },
    async queryPipelined<Row = Record<string, unknown>>(
      sqlText: string,
      params: readonly unknown[] = [],
      options: PostgresQueryOptions = {},
    ): Promise<PostgresQueryResult<Row>> {
      try {
        const driverOpts: Record<string, unknown> = { mode: options.mode ?? 'object' };
        if (options.name !== undefined) driverOpts.name = options.name;
        if (options.shape !== undefined) driverOpts.shape = options.shape;
        if (options.signal) driverOpts.signal = options.signal;
        if (options.timeout !== undefined) driverOpts.timeout = options.timeout;
        const result = await (pool.execute as (
          s: string,
          p?: readonly unknown[],
          o?: Record<string, unknown>,
        ) => Promise<{
          readonly rows: readonly unknown[];
          readonly rowCount?: number | null;
          readonly command?: string | null;
        }>)(sqlText, params, driverOpts);
        return {
          rows: result.rows as readonly Row[],
          rowCount: result.rowCount ?? null,
          command: result.command ?? null,
        };
      } catch (error) {
        markPostgresDriverError(error);
        throw resolvePostgresError(error, {
          target,
          space: options.space,
          rlsContext: options.rlsContext,
          phase: options.phase ?? 'query',
          mapError,
          skipErrorMapper: options.skipErrorMapper,
        });
      }
    },
    async end(): Promise<void> {
      instrumentedByPid.clear();
      await pool.end();
      await telemetry?.shutdown();
    },
  };
}
