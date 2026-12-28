import { DbError } from '@netscript/database/contracts';
import { fillPlaceholders, is, Param, Placeholder } from 'drizzle-orm';
import { PgBasePreparedQuery, PgBoundQuery } from 'drizzle-orm/pg-core';
import {
  drizzle,
  type PostgresBatchItem,
  type PostgresClient,
  type PostgresDatabase,
} from 'drizzle-orm/postgres';
import type { CompiledPreparedQueryPort, PostgresQueryResult } from '../ports/pool.ts';

/** Internal Drizzle prepared-query surface used for compilation and multi-query execution. */
export type DrizzlePreparedInternals = PgBasePreparedQuery & {
  readonly name?: string;
  readonly shape?: unknown;
  readonly mode?: 'arrays' | 'objects' | 'raw' | 'call';
  readonly mapper?: (rows: unknown[]) => unknown;
  bind?(placeholderValues?: Record<string, unknown>): unknown;
};

/** Minimal driver query result shape returned by `drizzle-orm/postgres` connections. */
export interface DriverQueryResultLike {
  readonly rows: readonly unknown[];
  readonly rowCount?: number | null;
  readonly command?: string | null;
  readonly metrics?: {
    readonly statementName?: string;
    readonly prepared?: boolean;
  };
}

/** Normalized item ready for guarded `batch()`, `pipeline()`, or `parallel()` execution. */
export interface PreparedMultiEntry {
  readonly prepared: DrizzlePreparedInternals;
  readonly sql: string;
  readonly params: readonly unknown[];
  readonly mode: 'arrays' | 'objects' | 'raw' | 'call';
  readonly name?: string;
  readonly shape?: unknown;
}

/** Shared empty relations object for non-RQB guarded sessions. */
export const EMPTY_RELATIONS: Record<string, never> = {};

function makeDriverClient(methods: Record<string, unknown>): PostgresClient {
  return Object.assign(Object.create(null), methods);
}

const COMPILE_ONLY_CLIENT: PostgresClient = makeDriverClient({
  query(): never {
    throw new DbError('db.capability.unsupported');
  },
  bulkInsert(): never {
    throw new DbError('db.capability.unsupported');
  },
  bulkUpdate(): never {
    throw new DbError('db.capability.unsupported');
  },
  transaction(): never {
    throw new DbError('db.capability.unsupported');
  },
  begin(): never {
    throw new DbError('db.capability.unsupported');
  },
});

/**
 * Single module-level Drizzle instance whose stateless `PgDialect` (including `jitCompatCheck`,
 * `postgresCodecs`, `shapeGenerator`, and compiled JIT row-mapper caches) is reused across every
 * guarded session and space-scoped prepared query without per-call dialect allocation.
 */
const COMPILE_ONLY_DB: PostgresDatabase = drizzle({
  client: COMPILE_ONLY_CLIENT,
  paramsInErrors: false,
});

/** Shared stateless JIT-enabled `PgDialect` reused across all guarded PostgreSQL handles. */
export const SHARED_DIALECT: ConstructorParameters<typeof PostgresDatabase>[0] = Reflect.get(
  COMPILE_ONLY_DB,
  'dialect',
) as ConstructorParameters<typeof PostgresDatabase>[0];

function paramsContainPlaceholder(params: readonly unknown[]): boolean {
  for (let i = 0; i < params.length; ++i) {
    const p = params[i];
    if (is(p, Placeholder) || (is(p, Param) && is(p.value, Placeholder))) return true;
  }
  return false;
}

function resolveBatchParams(
  params: readonly unknown[],
  values?: Record<string, unknown>,
): readonly unknown[] {
  return paramsContainPlaceholder(params)
    ? fillPlaceholders(params as unknown[], values ?? {})
    : params;
}

/** Map a driver result through a prepared query's JIT mapper or return raw/rows per mode. */
export function mapMultiValue(
  prepared: DrizzlePreparedInternals,
  result: DriverQueryResultLike | PostgresQueryResult<unknown>,
): unknown {
  if (prepared.mapper) return prepared.mapper(result.rows as unknown[]);
  return prepared.mode === 'raw' ? result : result.rows;
}

/** Normalize `batch()` / `pipeline()` / `parallel()` items into prepared SQL entries. */
export function extractPreparedMultiItems(
  queries: readonly PostgresBatchItem[],
): PreparedMultiEntry[] {
  const entries = new Array<PreparedMultiEntry>(queries.length);
  for (let i = 0; i < queries.length; ++i) {
    const item = queries[i] as unknown;
    let prepared: DrizzlePreparedInternals;
    let boundValues: Record<string, unknown> | undefined;
    if (is(item, PgBoundQuery)) {
      prepared = item.prepared;
      boundValues = item.placeholderValues;
    } else if (is(item, PgBasePreparedQuery)) {
      prepared = item;
    } else {
      prepared = (item as { _prepare(): DrizzlePreparedInternals })._prepare();
    }
    const built = prepared.getQuery();
    entries[i] = {
      prepared,
      sql: built.sql,
      params: resolveBatchParams(built.params, boundValues),
      mode: prepared.mode ?? 'objects',
      name: prepared.name,
      shape: prepared.shape,
    };
  }
  return entries;
}

/** Build `drizzle-orm/postgres` driver query options for a multi-query item. */
export function buildDriverQueryOpts(
  entry: PreparedMultiEntry,
  signal: AbortSignal | undefined,
  metrics?: true | 'ms' | 'us',
): Record<string, unknown> {
  const mode = entry.mode === 'arrays' ? 'array' : 'object';
  return {
    mode,
    ...(entry.name !== undefined ? { name: entry.name } : {}),
    ...(entry.shape !== undefined ? { shape: entry.shape } : {}),
    ...(signal ? { signal } : {}),
    ...(metrics ? { metrics } : {}),
  };
}

/** Format batch wire metrics matching `drizzle-orm/postgres` `Pool.batch()` output. */
export function buildBatchMetrics(
  unit: true | 'ms' | 'us',
  t0: number,
  acquired: number,
  end: number,
  results: readonly DriverQueryResultLike[],
  wire: {
    readonly statements: number;
    readonly writes: number;
    readonly roundTrips: number;
    readonly backendPid: number | undefined;
  },
): Record<string, unknown> {
  const scale = unit === 'us'
    ? (x: number) => Math.round(x * 1e3)
    : unit === 'ms'
    ? Math.round
    : (x: number) => x;
  const queries = new Array(results.length);
  let parsed = 0;
  let reused = 0;
  let unnamed = 0;
  for (let i = 0; i < results.length; ++i) {
    const m = results[i]?.metrics;
    queries[i] = m;
    if (m?.statementName === undefined) unnamed++;
    else if (m.prepared) reused++;
    else parsed++;
  }
  return {
    unit: unit === 'us' ? 'us' : 'ms',
    acquire: scale(acquired - t0),
    total: scale(end - t0),
    ...wire,
    parsed,
    reused,
    unnamed,
    queries,
  };
}

/**
 * Compile a Drizzle `.prepare(name)` builder once against the shared stateless `PgDialect`
 * so repeated space executions skip AST construction and reuse named prepared statements.
 */
export function compilePreparedQuery<TPrepared>(
  build: (drizzleDb: PostgresDatabase) => TPrepared,
): CompiledPreparedQueryPort {
  const candidate: unknown = build(COMPILE_ONLY_DB);
  if (!is(candidate, PgBasePreparedQuery)) {
    throw new TypeError(
      'space.prepare(build) requires the callback to return a Drizzle `.prepare(...)` query.',
    );
  }
  const compiled: DrizzlePreparedInternals = candidate;
  const built = compiled.getQuery();
  const rawParams = built.params;
  const hasPlaceholders = paramsContainPlaceholder(rawParams);
  return {
    name: compiled.name,
    sql: built.sql,
    mode: compiled.mode ?? 'objects',
    shape: compiled.shape,
    fillParams(placeholderValues?: Record<string, unknown>): readonly unknown[] {
      return hasPlaceholders
        ? fillPlaceholders(rawParams as unknown[], placeholderValues ?? {})
        : rawParams;
    },
    mapResult(result: PostgresQueryResult<unknown>): unknown {
      return mapMultiValue(compiled, result);
    },
    bind(placeholderValues?: Record<string, unknown>): unknown {
      if (typeof compiled.bind === 'function') {
        return compiled.bind(placeholderValues);
      }
      return new PgBoundQuery(compiled, placeholderValues ?? {});
    },
  };
}
