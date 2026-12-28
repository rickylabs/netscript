import { DbError } from '@netscript/database/contracts';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { createPool, drizzle } from 'drizzle-orm/postgres';
import { pulse } from 'drizzle-pulse';
import { createRuntime, LogLevel, type PulseEvent } from 'drizzle-pulse/embedded';
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import { mapPostgresError } from '../domain/errors.ts';
import { pgIdentifier, targetIdentifier } from '../domain/identifiers.ts';
import { makeRealtimeIdempotencyKey, wrapStandardSchemaForPulse } from './standard-schema.ts';
import type {
  EmbeddedRealtimeRuntime,
  RealtimeCollection,
  RealtimeEvent,
  RealtimeQueryConfig,
} from './types.ts';

function assertSinglePkTable(table: PgTable, space: string): string {
  const cfg = getTableConfig(table);
  const inlinePks = cfg.columns.filter((col) => col.primary);
  const compositePks = cfg.primaryKeys.flatMap((pk) => pk.columns);
  const totalPkColumns = compositePks.length > 0 ? compositePks.length : inlinePks.length;
  if (totalPkColumns !== 1) {
    throw new DbError('db.capability.unsupported', {
      space,
      entity: cfg.name,
    });
  }
  return cfg.name;
}

function pruneColumns<TRow extends Record<string, unknown>>(
  row: Record<string, unknown>,
  columns: readonly string[] | undefined,
): Partial<TRow> {
  if (!columns || columns.length === 0) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      if (k !== '$pk') out[k] = v;
    }
    return out as Partial<TRow>;
  }
  const out: Record<string, unknown> = {};
  for (const col of columns) {
    if (Object.hasOwn(row, col)) {
      out[col] = row[col];
    }
  }
  return out as Partial<TRow>;
}

function normalizePulseEvent<TRow extends Record<string, unknown>>(
  event: PulseEvent<Record<string, unknown>>,
  lsn: string,
  columns: readonly string[] | undefined,
  scope: string,
): RealtimeEvent<TRow> {
  const pk = String(event.pk);
  const idempotencyKey = makeRealtimeIdempotencyKey(pk, lsn, scope);
  if (event.op === 'insert') {
    return Object.freeze({
      op: 'insert',
      row: pruneColumns<TRow>(event.row, columns) as TRow,
      oldRow: null,
      pk,
      lsn,
      idempotencyKey,
    });
  }
  if (event.op === 'update') {
    return Object.freeze({
      op: 'update',
      row: pruneColumns<TRow>(event.row, columns) as TRow,
      oldRow: pruneColumns<TRow>(event.old_row, columns),
      pk,
      lsn,
      idempotencyKey,
      matchesNew: event.matchesNew,
    });
  }
  return Object.freeze({
    op: 'delete',
    row: null,
    oldRow: pruneColumns<TRow>(event.old_row, columns),
    pk,
    lsn,
    idempotencyKey,
  });
}

/**
 * Validate and freeze a space's declarative embedded PostgreSQL realtime query map.
 *
 * Enforces single-PK table eligibility (composite-PK multi-tenant tables must use
 * `defineCdcStreamProjection` and `createPostgresCdcPort`), validates query names, and
 * ensures Standard Schema v1 args validators bridge cleanly without exposing HTTP polling.
 *
 * @param space Registered NetScript space identifier.
 * @param queries Named realtime query definitions.
 * @returns Frozen realtime query map ready for `createEmbeddedRealtime`.
 * @example
 * ```ts
 * import { integer, pgTable, text } from 'drizzle-orm/pg-core';
 * import { defineRealtimeQueries } from '@netscript/database-drizzle-postgres/realtime';
 * const items = pgTable('items', { id: integer('id').primaryKey(), status: text('status').notNull() });
 * const queries = defineRealtimeQueries('orders', { active: { table: items, columns: ['id', 'status'] } });
 * ```
 */
export function defineRealtimeQueries<
  TQueries extends Readonly<Record<string, RealtimeQueryConfig>>,
>(
  space: string,
  queries: TQueries,
): Readonly<{ readonly space: string; readonly queries: TQueries }> {
  const safeSpace = pgIdentifier(space, 'space');
  const entries = Object.entries(queries);
  if (entries.length === 0) {
    throw new TypeError('defineRealtimeQueries requires at least one query definition.');
  }
  for (const [name, def] of entries) {
    if (!name.trim()) throw new TypeError('Realtime query name must be non-empty.');
    if (!def || typeof def.table !== 'object' || def.table === null) {
      throw new TypeError(`Realtime query '${name}' requires a Drizzle pgTable binding.`);
    }
    assertSinglePkTable(def.table as PgTable, safeSpace);
    if (def.args !== undefined) {
      wrapStandardSchemaForPulse(def.args);
    }
    if (def.columns !== undefined && def.columns.length === 0) {
      throw new TypeError(`Realtime query '${name}' columns allowlist cannot be empty.`);
    }
  }
  return Object.freeze({ space: safeSpace, queries: Object.freeze({ ...queries }) });
}

/**
 * Create an in-process embedded PostgreSQL realtime runtime over `drizzle-pulse/embedded`.
 *
 * Runs strictly in embedded mode (`pull: false`) with zero HTTP polling endpoints, bridges
 * Standard Schema v1 args validators synchronously, and emits column-pruned camelCase
 * `{ op, row, oldRow, pk, lsn, idempotencyKey }` events in commit order.
 *
 * @param options Target, PostgreSQL connection URL, validated query definitions, and WAL slot/publication config.
 * @returns Managed `EmbeddedRealtimeRuntime` with `AsyncDisposable` cleanup.
 * @example
 * ```ts
 * import { integer, pgTable, text } from 'drizzle-orm/pg-core';
 * import { createEmbeddedRealtime, defineRealtimeQueries } from '@netscript/database-drizzle-postgres/realtime';
 * const items = pgTable('items', { id: integer('id').primaryKey(), status: text('status').notNull() });
 * const defs = defineRealtimeQueries('orders', { active: { table: items, columns: ['id', 'status'] } });
 * const rt = createEmbeddedRealtime({ target: 'main', connection: 'postgres://postgres:secret@127.0.0.1:5432/app', definitions: defs });
 * ```
 */
export function createEmbeddedRealtime<
  TQueries extends Readonly<Record<string, RealtimeQueryConfig>>,
>(
  options: Readonly<{
    readonly target: string;
    readonly connection: string;
    readonly definitions: Readonly<{ readonly space: string; readonly queries: TQueries }>;
    readonly publicationName?: string;
    readonly slotName?: string;
  }>,
): EmbeddedRealtimeRuntime<TQueries> {
  const target = targetIdentifier(options.target);
  const databaseUrl = normalizePostgresConnectionString(options.connection);
  const { space, queries } = options.definitions;

  const builtBuilders: Record<string, ReturnType<typeof pulse> | unknown> = {};
  const columnsByQuery = new Map<string, readonly string[] | undefined>();
  const hasArgsByQuery = new Map<string, boolean>();
  const checkedTables: { readonly schema: string; readonly table: string }[] = [];
  const seenTables = new Set<string>();

  for (const [name, def] of Object.entries(queries)) {
    assertSinglePkTable(def.table as PgTable, space);
    const tableCfg = getTableConfig(def.table as PgTable);
    const tableSchema = tableCfg.schema ?? 'public';
    const tableKey = `${tableSchema}.${tableCfg.name}`;
    if (!seenTables.has(tableKey)) {
      seenTables.add(tableKey);
      checkedTables.push({ schema: tableSchema, table: tableCfg.name });
    }
    columnsByQuery.set(name, def.columns);
    hasArgsByQuery.set(name, def.args !== undefined);

    // Build drizzle-pulse builder chain without exposing HTTP polling.
    let chain: unknown = pulse(def.table as PgTable);
    if (def.columns && def.columns.length > 0) {
      const selection: Record<string, boolean> = {};
      for (const col of def.columns) selection[col] = true;
      chain = (chain as { columns: (sel: Record<string, boolean>) => unknown }).columns(selection);
    }
    if (def.args !== undefined) {
      const adapted = wrapStandardSchemaForPulse(def.args);
      chain = (chain as { args: (schema: { parse(v: unknown): unknown }) => unknown }).args(
        adapted,
      );
    }
    if (def.where !== undefined) {
      const whereFn = def.where;
      chain = (chain as {
        query: (
          fn: (ctx: {
            args: Record<string, unknown>;
            auth: Readonly<{ readonly userId: string | null } & Record<string, unknown>>;
            query: (clause: Record<string, unknown>) => Record<string, unknown>;
          }) => Record<string, unknown> | null,
        ) => unknown;
      }).query((ctx) => {
        const clause = whereFn({ args: ctx.args, auth: ctx.auth });
        return clause === null ? null : ctx.query(clause);
      });
    } else {
      chain = (chain as { query: () => unknown }).query();
    }
    if (def.order !== undefined) {
      chain = (chain as { order: (dir: 'asc' | 'desc') => unknown }).order(def.order);
    }
    if (def.limit !== undefined) {
      chain = (chain as { limit: (n: number) => unknown }).limit(def.limit);
    }
    builtBuilders[name] = chain;
  }

  const pool = createPool({ url: databaseUrl, max: 4 });
  const sourceDb = drizzle({ client: pool });
  const runtime = createRuntime({
    databaseUrl,
    sourceDb,
    queries: builtBuilders as Parameters<typeof createRuntime>[0]['queries'],
    logLevel: LogLevel.Silent,
    wal: {
      ...(options.publicationName ? { publicationName: options.publicationName } : {}),
      ...(options.slotName ? { slotName: options.slotName } : {}),
    },
  });

  let closed = false;
  const fatalListeners = new Set<(error: Error) => void>();

  const stop = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    fatalListeners.clear();
    try {
      await runtime.stop();
    } finally {
      await pool.end();
    }
  };

  return {
    async start(): Promise<void> {
      try {
        for (const entry of checkedTables) {
          const res = await pool.execute(
            `SELECT pg_catalog.row_security_active(c.oid) AS rls_active,
                    pg_catalog.has_table_privilege(c.oid, 'SELECT') AS can_select
             FROM pg_catalog.pg_class c
             JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('r', 'p')`,
            [entry.schema, entry.table],
            { mode: 'object' },
          );
          const rows = res.rows as readonly {
            readonly rls_active?: boolean;
            readonly can_select?: boolean;
          }[];
          const entity = `${entry.schema}.${entry.table}`;
          if (rows[0] && rows[0].can_select === false) {
            throw new DbError('db.policy.denied', { target, space, entity });
          }
          if (rows[0]?.rls_active) {
            throw new DbError('db.rls.snapshot_filtered', { target, space, entity });
          }
        }
        await runtime.start();
      } catch (error) {
        throw mapPostgresError(error, { target, space });
      }
    },
    stop,
    onFatalError(listener: (error: Error) => void): () => void {
      fatalListeners.add(listener);
      const unsub = runtime.onFatalError((error) =>
        listener(mapPostgresError(error, { target, space }))
      );
      return () => {
        fatalListeners.delete(listener);
        unsub();
      };
    },
    async subscribe<K extends keyof TQueries & string>(
      queryName: K,
      args?: Record<string, unknown>,
      subscribeOptions?: Readonly<{
        readonly auth?: Readonly<{ readonly userId: string | null } & Record<string, unknown>>;
      }>,
    ): Promise<RealtimeCollection> {
      const clientFn = Reflect.get(runtime.client, queryName) as
        | ((...callArgs: unknown[]) => Promise<{
          list(): readonly Record<string, unknown>[];
          onChange(
            fn: (change: {
              events: readonly PulseEvent<Record<string, unknown>>[];
              state: readonly Record<string, unknown>[];
              lsn: string;
            }) => void,
          ): () => void;
          onError(fn: (error: Error) => void): () => void;
          dispose(): void;
        }>)
        | undefined;
      if (typeof clientFn !== 'function') {
        throw new TypeError(`Unknown embedded realtime query '${queryName}'.`);
      }
      const cols = columnsByQuery.get(queryName);
      const needsArgs = hasArgsByQuery.get(queryName) === true;
      const callArgs = needsArgs
        ? (subscribeOptions ? [args ?? {}, subscribeOptions] : [args ?? {}])
        : (subscribeOptions ? [subscribeOptions] : []);
      const raw = await clientFn(...callArgs);
      const scope = `${space}.${queryName}`;
      return {
        list(): readonly Record<string, unknown>[] {
          return raw.list().map((row) => pruneColumns(row, cols));
        },
        onChange(listener) {
          return raw.onChange((change) => {
            const events = change.events.map((ev) =>
              normalizePulseEvent(ev, change.lsn, cols, scope)
            );
            const state = change.state.map((row) => pruneColumns(row, cols));
            listener({ events, state, lsn: change.lsn });
          });
        },
        onError(listener) {
          return raw.onError((err) => listener(mapPostgresError(err, { target, space })));
        },
        dispose(): void {
          raw.dispose();
        },
      };
    },
    onEvent<K extends keyof TQueries & string>(
      queryName: K,
      listener: (event: RealtimeEvent, lsn: string) => void | Promise<void>,
      eventOptions?: Readonly<{
        readonly args?: Record<string, unknown>;
        readonly auth?: Readonly<{ readonly userId: string | null } & Record<string, unknown>>;
      }>,
    ): () => void {
      const evFn = Reflect.get(runtime.events, queryName) as
        | ((...callArgs: unknown[]) => () => void)
        | undefined;
      if (typeof evFn !== 'function') {
        throw new TypeError(`Unknown embedded realtime query '${queryName}'.`);
      }
      const cols = columnsByQuery.get(queryName);
      const needsArgs = hasArgsByQuery.get(queryName) === true;
      const scope = `${space}.${queryName}`;
      const wrapped = (ev: PulseEvent<Record<string, unknown>>, lsn: string): void => {
        Promise.resolve()
          .then(() => listener(normalizePulseEvent(ev, lsn, cols, scope), lsn))
          .catch((err) => {
            const mapped = mapPostgresError(err, { target, space });
            for (const fn of fatalListeners) fn(mapped);
          });
      };
      const opts = eventOptions?.auth ? { auth: eventOptions.auth } : undefined;
      const callArgs = needsArgs
        ? (opts ? [eventOptions?.args ?? {}, wrapped, opts] : [eventOptions?.args ?? {}, wrapped])
        : (opts ? [wrapped, opts] : [wrapped]);
      return evFn(...callArgs);
    },
    [Symbol.asyncDispose](): Promise<void> {
      return stop();
    },
  };
}
