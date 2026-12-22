/**
 * Cross-dialect Drizzle space bridge for Better Auth's first-party `drizzleAdapter`.
 *
 * Wraps a NetScript space handle in a genuine Drizzle database instance whose
 * underlying executor dispatches every statement through `space.execute(...)`:
 * - PostgreSQL (`'pg'`): `drizzle-orm/postgres`
 * - MySQL (`'mysql'`): `drizzle-orm/mysql-proxy` (zero `mysql2` driver import)
 * - SQLite / Turso (`'sqlite'`): `drizzle-orm/sqlite-proxy` (zero native/FFI import)
 *
 * SQL Server (`'mssql'`) uses the dedicated Drizzle QB adapter in
 * `./mssql-drizzle-adapter.ts` via `createAdapterFactory`.
 *
 * @module
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { DbError } from '@netscript/database/contracts';
import type { DbDialect } from '@netscript/database/ports';
import type { BetterAuthOptions } from 'better-auth';
import { drizzle as drizzleMysqlProxy } from 'drizzle-orm/mysql-proxy';
import { createPool as createPgPool, drizzle as drizzlePg } from 'drizzle-orm/postgres';
import { drizzle as drizzleSqliteProxy } from 'drizzle-orm/sqlite-proxy';

/** Options for constructing a better-auth instance backed by a NetScript Drizzle database space. */
export interface NetscriptBetterAuthDrizzleOptions {
  /** Compiled NetScript auth space handle (for example, `db.spaces.ns_auth`). */
  readonly space: {
    readonly descriptor: {
      readonly id: string;
      readonly dialect: DbDialect;
      readonly schema: object;
    };
    execute<T>(work: (drizzleDb: unknown) => Promise<T>): Promise<T>;
  };
  /** Optional sibling space descriptors contributing plugin tables (for example, organization or two-factor). */
  readonly extensionSpaces?: readonly {
    readonly descriptor: {
      readonly id: string;
      readonly dialect: DbDialect;
      readonly schema: object;
    };
  }[];
  /** Optional explicit dialect override validated against the space descriptor. */
  readonly dialect?: DbDialect;
  /** Enable better-auth Drizzle adapter debug logs. */
  readonly debugLogs?: boolean;
  /** Use plural better-auth table names. */
  readonly usePlural?: boolean;
  /** Enable better-auth adapter transactions when supported by the provider. */
  readonly transaction?: boolean;
  /** better-auth application name. */
  readonly appName?: string;
  /** better-auth base URL. */
  readonly baseURL?: string;
  /** better-auth base path. */
  readonly basePath?: string;
  /** better-auth secret. */
  readonly secret?: string;
  /** Origins trusted by better-auth. */
  readonly trustedOrigins?: string[];
  /** better-auth advanced runtime options used by NetScript tests and local adapters. */
  readonly advanced?: {
    readonly disableCSRFCheck?: boolean;
  };
  /** better-auth telemetry options. */
  readonly telemetry?: {
    readonly enabled?: boolean;
    readonly debug?: boolean;
  };
  /** better-auth server plugins. */
  readonly plugins?: BetterAuthOptions['plugins'];
  /**
   * Additional better-auth options not surfaced directly by NetScript.
   *
   * NetScript owns `database` through the Drizzle space adapter, and `plugins`
   * should use the dedicated top-level field.
   */
  readonly betterAuthOptions?: Omit<BetterAuthOptions, 'database' | 'plugins'>;
}

/** Better Auth Drizzle adapter provider names supported by Better Auth's `drizzleAdapter`. */
export type BetterAuthSupportedProvider = 'pg' | 'mysql' | 'sqlite';

/** Structural NetScript space handle accepted by `toBetterAuthDrizzleConfig`. */
export interface BetterAuthSpaceHandleLike {
  /** Space descriptor carrying its logical ID, dialect, and Drizzle table map. */
  readonly descriptor: {
    readonly id: string;
    readonly dialect: DbDialect;
    readonly schema: object;
  };
  /** Execute a callback with a lifetime-fenced Drizzle database instance for this space. */
  execute<T>(work: (drizzleDb: unknown) => Promise<T>): Promise<T>;
}

/** Descriptor-only extension space merged into Better Auth's Drizzle schema map. */
export interface BetterAuthExtensionSpaceLike {
  /** Extension space descriptor whose schema tables are merged for Better Auth plugins. */
  readonly descriptor: {
    readonly id: string;
    readonly dialect: DbDialect;
    readonly schema: object;
  };
}

/** Resolved Better Auth Drizzle adapter configuration returned by {@link toBetterAuthDrizzleConfig}. */
export interface BetterAuthDrizzleConfig {
  /** Genuine Drizzle instance dispatching every SQL statement through the NetScript space handle. */
  readonly db: object;
  /** Better Auth Drizzle adapter provider token (`'pg'`, `'mysql'`, or `'sqlite'`). */
  readonly provider: BetterAuthSupportedProvider;
  /** Merged Drizzle table map aliasing canonical `ns_auth` tables to Better Auth model names. */
  readonly schema: Readonly<Record<string, unknown>>;
}

interface BridgedPgClient {
  query(
    sqlText: string,
    params?: readonly unknown[],
    opts?: Record<string, unknown>,
  ): Promise<unknown>;
  bulkInsert?(
    table: string,
    columns: Readonly<Record<string, unknown>>,
    rows: readonly unknown[],
    opts?: Record<string, unknown>,
  ): Promise<unknown>;
  bulkUpdate?(
    table: string,
    columns: Readonly<Record<string, unknown>>,
    rows: readonly unknown[],
    opts?: Record<string, unknown>,
  ): Promise<unknown>;
  transaction?(arg1: unknown, arg2?: unknown): Promise<unknown>;
  begin?(arg1: unknown, arg2?: unknown): Promise<unknown>;
}

interface BridgedMysqlClient {
  query(
    sqlOrOptions: string | Readonly<Record<string, unknown>>,
    params?: readonly unknown[],
  ): Promise<readonly [unknown, unknown?]>;
}

interface BridgedSqliteClient {
  get(sqlText: string, params: unknown[], rowMode?: 'array' | 'object'): Promise<unknown>;
  all(sqlText: string, params: unknown[], rowMode?: 'array' | 'object'): Promise<unknown>;
  run(sqlText: string, params: unknown[]): Promise<unknown>;
}

/**
 * Map a NetScript `DbDialect` to Better Auth's first-party `drizzleAdapter` provider name.
 *
 * Fails closed with `DbError('db.capability.unsupported')` for `'mssql'` (which routes
 * through NetScript's dedicated SQL Server Drizzle adapter inside `createNetscriptBetterAuth`)
 * and `'pglite'` (gated in RFC 0019 §9).
 */
export function betterAuthProvider(dialect: DbDialect): BetterAuthSupportedProvider {
  switch (dialect) {
    case 'postgres':
      return 'pg';
    case 'mysql':
      return 'mysql';
    case 'sqlite':
    case 'turso':
      return 'sqlite';
    case 'mssql':
    case 'pglite':
      throw new DbError('db.capability.unsupported');
  }
}

function isBridgedPgClient(value: unknown): value is BridgedPgClient {
  return typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'query') === 'function';
}

function readPgClient(drizzleDb: unknown): BridgedPgClient {
  if (typeof drizzleDb === 'object' && drizzleDb !== null) {
    const client = Reflect.get(drizzleDb, '$client');
    if (isBridgedPgClient(client)) return client;
  }
  throw new DbError('db.tx.context_mismatch');
}

function readMysqlSession(drizzleDb: unknown): {
  readonly client: BridgedMysqlClient;
  readonly rawTextTypeCast?: unknown;
} {
  if (typeof drizzleDb === 'object' && drizzleDb !== null) {
    const session = Reflect.get(drizzleDb, 'session');
    const sessionClient = session && typeof session === 'object'
      ? Reflect.get(session, 'client')
      : undefined;
    const client = sessionClient ?? Reflect.get(drizzleDb, '$client');
    if (
      client && typeof client === 'object' && typeof Reflect.get(client, 'query') === 'function'
    ) {
      return {
        client: client as BridgedMysqlClient,
        rawTextTypeCast: session && typeof session === 'object'
          ? Reflect.get(session, 'rawTextTypeCast')
          : undefined,
      };
    }
  }
  throw new DbError('db.tx.context_mismatch');
}

function readSqliteClient(drizzleDb: unknown): BridgedSqliteClient {
  if (typeof drizzleDb === 'object' && drizzleDb !== null) {
    const session = Reflect.get(drizzleDb, 'session');
    const client = session && typeof session === 'object'
      ? Reflect.get(session, 'client')
      : Reflect.get(drizzleDb, '$client');
    if (
      client && typeof client === 'object' &&
      typeof Reflect.get(client, 'all') === 'function' &&
      typeof Reflect.get(client, 'get') === 'function' &&
      typeof Reflect.get(client, 'run') === 'function'
    ) {
      return client as BridgedSqliteClient;
    }
  }
  throw new DbError('db.tx.context_mismatch');
}

/** Merge `ns_auth` and extension space schemas and alias canonical Better Auth models. */
export function mergeAuthSchemas(
  space: BetterAuthSpaceHandleLike,
  extensionSpaces?: readonly BetterAuthExtensionSpaceLike[],
): Readonly<Record<string, unknown>> {
  const merged: Record<string, unknown> = { ...space.descriptor.schema };
  for (const extension of extensionSpaces ?? []) {
    if (extension.descriptor.dialect !== space.descriptor.dialect) {
      throw new DbError('db.capability.unsupported', { space: extension.descriptor.id });
    }
    Object.assign(merged, extension.descriptor.schema);
  }
  if (!('user' in merged) && 'authUsers' in merged) merged.user = merged.authUsers;
  if (!('session' in merged) && 'authSessions' in merged) merged.session = merged.authSessions;
  if (!('account' in merged) && 'authAccounts' in merged) merged.account = merged.authAccounts;
  if (!('verification' in merged) && 'authVerifications' in merged) {
    merged.verification = merged.authVerifications;
  }
  return Object.freeze(merged);
}

function buildPostgresBridge(space: BetterAuthSpaceHandleLike): object {
  const activeTxClient = new AsyncLocalStorage<BridgedPgClient>();
  const runWithClient = <T>(work: (client: BridgedPgClient) => Promise<T>): Promise<T> => {
    const active = activeTxClient.getStore();
    if (active) return work(active);
    return space.execute((drizzleDb) => work(readPgClient(drizzleDb)));
  };

  const bridgedClient: BridgedPgClient = {
    query: (sqlText, params, opts) =>
      runWithClient((client) => client.query(sqlText, params ?? [], opts)),
    bulkInsert: (table, columns, rows, opts) =>
      runWithClient((client) => {
        if (!client.bulkInsert) {
          throw new DbError('db.capability.unsupported', { space: space.descriptor.id });
        }
        return client.bulkInsert(table, columns, rows, opts);
      }),
    bulkUpdate: (table, columns, rows, opts) =>
      runWithClient((client) => {
        if (!client.bulkUpdate) {
          throw new DbError('db.capability.unsupported', { space: space.descriptor.id });
        }
        return client.bulkUpdate(table, columns, rows, opts);
      }),
    async transaction(arg1, arg2) {
      const fn = typeof arg1 === 'function' ? arg1 : arg2;
      if (typeof fn !== 'function') {
        throw new DbError('db.tx.context_mismatch', { space: space.descriptor.id });
      }
      const txOpts = typeof arg1 === 'function' ? undefined : arg1;
      let callbackError: unknown;
      let hasCallbackError = false;
      const invokeOnTx = (txConn: unknown): Promise<unknown> => {
        const scoped = isBridgedPgClient(txConn) ? txConn : undefined;
        const runBody = async (): Promise<unknown> => {
          try {
            return await (fn as (tx: BridgedPgClient) => Promise<unknown>)(
              scoped ?? bridgedClient,
            );
          } catch (error) {
            callbackError = error;
            hasCallbackError = true;
            throw error;
          }
        };
        return scoped ? activeTxClient.run(scoped, runBody) : runBody();
      };
      try {
        return await runWithClient((client) =>
          typeof client.transaction === 'function'
            ? (txOpts !== undefined
              ? client.transaction(txOpts, invokeOnTx)
              : client.transaction(invokeOnTx))
            : invokeOnTx(client)
        );
      } catch (error) {
        if (hasCallbackError) throw callbackError;
        throw error;
      }
    },
    begin(arg1, arg2) {
      return bridgedClient.transaction!(arg1, arg2);
    },
  };

  const lazyShell = createPgPool({ url: 'postgresql://127.0.0.1:1/netscript_bridge', max: 1 });
  const proxiedPool = new Proxy(lazyShell, {
    get(target, prop, receiver) {
      if (prop === 'query') return bridgedClient.query;
      if (prop === 'bulkInsert') return bridgedClient.bulkInsert;
      if (prop === 'bulkUpdate') return bridgedClient.bulkUpdate;
      if (prop === 'transaction') return bridgedClient.transaction;
      if (prop === 'begin') return bridgedClient.begin;
      return Reflect.get(target, prop, receiver);
    },
  });
  return drizzlePg({ client: proxiedPool, paramsInErrors: false });
}

function buildMysqlBridge(space: BetterAuthSpaceHandleLike): object {
  const activeTxDb = new AsyncLocalStorage<unknown>();
  const runDb = <T>(work: (drizzleDb: unknown) => Promise<T>): Promise<T> => {
    const active = activeTxDb.getStore();
    if (active) return work(active);
    return space.execute(work);
  };

  const db = drizzleMysqlProxy(
    async (sqlText, params, method) => {
      return await runDb(async (drizzleDb) => {
        const { client, rawTextTypeCast } = readMysqlSession(drizzleDb);
        if (method === 'all') {
          const [rows] = await client.query(
            {
              sql: sqlText,
              rowsAsArray: true,
              ...(rawTextTypeCast ? { typeCast: rawTextTypeCast } : {}),
            },
            params,
          );
          return { rows: Array.isArray(rows) ? rows : [] };
        }
        const [result] = await client.query(sqlText, params);
        if (Array.isArray(result)) {
          return { rows: result };
        }
        const header = (result && typeof result === 'object' ? result : {}) as {
          insertId?: number;
          affectedRows?: number;
        };
        return {
          rows: [header],
          insertId: header.insertId,
          affectedRows: header.affectedRows,
        };
      });
    },
    { paramsInErrors: false },
  );

  Object.defineProperty(db, 'transaction', {
    configurable: true,
    value: async <T>(fn: (txDb: unknown) => Promise<T>): Promise<T> => {
      return await runDb(async (drizzleDb) => {
        const txRunner = Reflect.get(drizzleDb as object, 'transaction');
        if (typeof txRunner === 'function') {
          return await (txRunner as (
            cb: (tx: unknown) => Promise<T>,
          ) => Promise<T>).call(drizzleDb, (tx) => activeTxDb.run(tx, () => fn(db)));
        }
        return await activeTxDb.run(drizzleDb, () => fn(db));
      });
    },
  });

  return db;
}

function buildSqliteBridge(space: BetterAuthSpaceHandleLike): object {
  const activeTxDb = new AsyncLocalStorage<unknown>();
  const runDb = <T>(work: (drizzleDb: unknown) => Promise<T>): Promise<T> => {
    const active = activeTxDb.getStore();
    if (active) return work(active);
    return space.execute(work);
  };

  const db = drizzleSqliteProxy(
    {
      get(sqlText, params, rowMode) {
        return runDb((drizzleDb) =>
          readSqliteClient(drizzleDb).get(sqlText, params, rowMode ?? 'array')
        ) as // deno-lint-ignore no-explicit-any
        Promise<any>;
      },
      all(sqlText, params, rowMode) {
        return runDb((drizzleDb) =>
          readSqliteClient(drizzleDb).all(sqlText, params, rowMode ?? 'array')
        ) as // deno-lint-ignore no-explicit-any
        Promise<any>;
      },
      run(sqlText, params) {
        return runDb((drizzleDb) => readSqliteClient(drizzleDb).run(sqlText, params));
      },
    },
    { paramsInErrors: false },
  );

  Object.defineProperty(db, 'transaction', {
    configurable: true,
    value: async <T>(fn: (txDb: unknown) => Promise<T>): Promise<T> => {
      return await runDb(async (drizzleDb) => {
        const txRunner = Reflect.get(drizzleDb as object, 'transaction');
        if (typeof txRunner === 'function') {
          return await (txRunner as (
            cb: (tx: unknown) => Promise<T>,
          ) => Promise<T>).call(drizzleDb, (tx) => activeTxDb.run(tx, () => fn(db)));
        }
        return await activeTxDb.run(drizzleDb, () => fn(db));
      });
    },
  });

  return db;
}

/**
 * Build a Better Auth `drizzleAdapter` configuration bound to a NetScript space handle.
 *
 * Every query executed by Better Auth runs inside `space.execute(...)`, preserving
 * NetScript's hooks, telemetry, RLS, and sanitized `DbError` boundary while keeping
 * genuine synchronous Drizzle query builders intact across PostgreSQL, MySQL, SQLite,
 * and Turso without pulling unused native database drivers.
 */
export function toBetterAuthDrizzleConfig(
  space: {
    readonly descriptor: {
      readonly id: string;
      readonly dialect: DbDialect;
      readonly schema: object;
    };
    execute<T>(work: (drizzleDb: unknown) => Promise<T>): Promise<T>;
  },
  extensionSpaces?: readonly {
    readonly descriptor: {
      readonly id: string;
      readonly dialect: DbDialect;
      readonly schema: object;
    };
  }[],
): BetterAuthDrizzleConfig {
  const provider = betterAuthProvider(space.descriptor.dialect);
  const schema = mergeAuthSchemas(space, extensionSpaces);
  const db = provider === 'pg'
    ? buildPostgresBridge(space)
    : provider === 'mysql'
    ? buildMysqlBridge(space)
    : buildSqliteBridge(space);

  return Object.freeze({
    db,
    provider,
    schema,
  });
}

/** Runtime type guard distinguishing Drizzle space handles from legacy Prisma clients. */
export function isBetterAuthSpaceHandle(value: unknown): value is BetterAuthSpaceHandleLike {
  if (typeof value !== 'object' || value === null) return false;
  const descriptor = Reflect.get(value, 'descriptor');
  return typeof descriptor === 'object' &&
    descriptor !== null &&
    typeof Reflect.get(descriptor, 'id') === 'string' &&
    typeof Reflect.get(descriptor, 'dialect') === 'string' &&
    typeof Reflect.get(descriptor, 'schema') === 'object' &&
    Reflect.get(descriptor, 'schema') !== null &&
    typeof Reflect.get(value, 'execute') === 'function';
}
