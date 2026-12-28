import { context } from '@opentelemetry/api';
import { type CommitResult, isPostgresRefusal } from '@netscript/database/driver';
import type {
  DbInstrumentation,
  DbQueryScope,
  InstrumentedConnection,
} from '@netscript/database-drizzle/telemetry';
import { type Connection, createPool, type Pool } from 'drizzle-orm/postgres';
import { createPostgresErrors, type PostgresErrors, raisedByMigration } from '../domain/errors.ts';
import type {
  PostgresClientPort,
  PostgresEndOptions,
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
  /** Error boundary of the target. A pool of its own gets one without a hook. */
  readonly errors?: PostgresErrors;
  /** Use this pool of the driver instead of a new one for `url`. */
  readonly pool?: Pool;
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

type DriverQuery = (
  sql: string,
  params?: readonly unknown[],
  options?: Record<string, unknown>,
) => Promise<{
  readonly rows: readonly unknown[];
  readonly rowCount?: number | null;
  readonly command?: string | null;
}>;

function driverOptions(options: PostgresQueryOptions): Record<string, unknown> {
  const { mode = 'object', name, shape, signal, timeout } = options;
  const driverOpts: Record<string, unknown> = { mode };
  if (name !== undefined) driverOpts.name = name;
  if (shape !== undefined) driverOpts.shape = shape;
  if (signal) driverOpts.signal = signal;
  if (timeout !== undefined) driverOpts.timeout = timeout;
  return driverOpts;
}

function readResult<Row>(result: Awaited<ReturnType<DriverQuery>>): PostgresQueryResult<Row> {
  return {
    rows: result.rows as readonly Row[],
    rowCount: result.rowCount ?? null,
    command: result.command ?? null,
  };
}

function siteOf({ phase = 'query', space, rlsContext, signal }: PostgresQueryOptions) {
  return { phase, space, rlsContext, signal };
}

/** Create a `PostgresPoolPort` backed by `drizzle-orm/postgres` pure-TS wire connections. */
export function createNativePostgresPool(config: NativePostgresPoolConfig): PostgresPoolPort {
  const { target, url, max, idleTimeoutMillis, acquireTimeoutMillis, telemetry } = config;
  const errors = config.errors ?? createPostgresErrors(target);
  const instrumentedByConn = new WeakMap<Connection, InstrumentedConnection>();
  const instrumentedByPid = new Map<number, InstrumentedConnection>();
  // Telemetry that names each query itself measures around the driver and needs no plugin in it.
  const bindings = telemetry?.operation ? undefined : telemetry;
  const plugins = bindings ? [createRouterPlugin(instrumentedByPid)] : undefined;

  const pool: Pool = config.pool ?? createPool({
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
          return readResult<Row>(
            await (conn.query as DriverQuery)(sqlText, params, driverOptions(options)),
          );
        } catch (error) {
          throw (options.migration ? raisedByMigration(error) : undefined) ??
            errors[options.measured ? 'record' : 'translate'](error, siteOf(options));
        }
      },
      async commit(options: PostgresEndOptions = {}): Promise<CommitResult> {
        const { signal } = options;
        if (signal?.aborted) return errors.commitFailed('not_sent', signal.reason, options);
        if (conn.state === 'closed') {
          return errors.commitFailed('not_sent', new Error('No connection for COMMIT.'), options);
        }
        try {
          const { command } = await (conn.query as DriverQuery)(
            'COMMIT',
            [],
            driverOptions({ signal }),
          );
          if (command === 'COMMIT') return { outcome: 'committed' };
          return errors.commitFailed(
            'refused',
            new Error('PostgreSQL rolled back at COMMIT, because a statement had failed.'),
            options,
          );
        } catch (error) {
          return errors.commitFailed(
            isPostgresRefusal(error) ? 'refused' : 'unknown',
            error,
            options,
          );
        }
      },
      async rollback({ signal, savepoint } = {}): Promise<boolean> {
        if (signal?.aborted || conn.state === 'closed') return false;
        try {
          await (conn.query as DriverQuery)(
            savepoint ? `ROLLBACK TO SAVEPOINT ${savepoint}` : 'ROLLBACK',
            [],
            driverOptions({ signal }),
          );
          return true;
        } catch {
          return false;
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
    async acquire(signal, options): Promise<PostgresClientPort> {
      const site = { phase: 'acquire', signal } as const;
      const translate = errors[options?.measured ? 'record' : 'translate'];
      if (signal?.aborted) throw translate(signal.reason, site);
      reportPoolCounts();
      let conn: Connection;
      try {
        conn = await pool.acquire();
      } catch (error) {
        throw translate(error, site);
      }
      if (signal?.aborted) {
        await conn.end().catch(() => {});
        pool.release(conn);
        throw translate(signal.reason, site);
      }
      reportPoolCounts();
      return wrapConnection(conn);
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
        return readResult<Row>(
          await (pool.execute as DriverQuery)(sqlText, params, driverOptions(options)),
        );
      } catch (error) {
        throw errors.translate(error, siteOf(options));
      }
    },
    async end(): Promise<void> {
      instrumentedByPid.clear();
      await pool.end();
      await telemetry?.shutdown();
    },
  };
}
