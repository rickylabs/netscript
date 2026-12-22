/**
 * Drizzle space bridge for Better Auth's first-party `drizzleAdapter`.
 *
 * Wraps a NetScript space handle in a genuine `drizzle-orm/postgres` instance
 * whose underlying query client dispatches every statement through
 * `space.execute(...)`. This preserves synchronous Drizzle subquery construction
 * (`consumeOne` / `incrementOne`), `{ rowCount }` propagation, RLS, hooks,
 * sanitized telemetry, and closed `DbError` mapping.
 *
 * @module
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { DbError } from '@netscript/database/contracts';
import type { DbDialect } from '@netscript/database/ports';
import type { BetterAuthOptions } from 'better-auth';
import { createPool, drizzle } from 'drizzle-orm/postgres';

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
  /** Optional explicit dialect override validated via {@link betterAuthProvider}. */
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

/** Better Auth Drizzle adapter provider names supported by NetScript. */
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

interface BridgedQueryClient {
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
  transaction?(
    arg1: unknown,
    arg2?: unknown,
  ): Promise<unknown>;
  begin?(
    arg1: unknown,
    arg2?: unknown,
  ): Promise<unknown>;
}

/**
 * Map a NetScript `DbDialect` to Better Auth's Drizzle adapter provider name.
 *
 * Fails closed with `DbError('db.capability.unsupported')` for `'mssql'` (deferred to
 * cross-dialect qualification) and `'pglite'` (gated in RFC 0019 §9).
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

function isBridgedQueryClient(value: unknown): value is BridgedQueryClient {
  return typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'query') === 'function';
}

function isTxCallback(
  value: unknown,
): value is (txClient: BridgedQueryClient) => Promise<unknown> {
  return typeof value === 'function';
}

function readUnderlyingClient(drizzleDb: unknown): BridgedQueryClient {
  if (typeof drizzleDb === 'object' && drizzleDb !== null) {
    const client = Reflect.get(drizzleDb, '$client');
    if (isBridgedQueryClient(client)) {
      return client;
    }
  }
  throw new DbError('db.tx.context_mismatch');
}

function mergeAuthSchemas(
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
  // Alias canonical `ns_auth` table exports to Better Auth's core logical model names.
  if (!('user' in merged) && 'authUsers' in merged) merged.user = merged.authUsers;
  if (!('session' in merged) && 'authSessions' in merged) merged.session = merged.authSessions;
  if (!('account' in merged) && 'authAccounts' in merged) merged.account = merged.authAccounts;
  if (!('verification' in merged) && 'authVerifications' in merged) {
    merged.verification = merged.authVerifications;
  }
  return Object.freeze(merged);
}

/**
 * Build a Better Auth `drizzleAdapter` configuration bound to a NetScript space handle.
 *
 * Every query executed by Better Auth runs inside `space.execute(...)`, preserving
 * NetScript's hooks, telemetry, RLS, and sanitized `DbError` boundary while keeping
 * genuine synchronous Drizzle query builders intact.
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
  if (provider !== 'pg') {
    throw new DbError('db.capability.unsupported', { space: space.descriptor.id });
  }
  const schema = mergeAuthSchemas(space, extensionSpaces);
  const activeTxClient = new AsyncLocalStorage<BridgedQueryClient>();

  function runWithClient<T>(work: (client: BridgedQueryClient) => Promise<T>): Promise<T> {
    const active = activeTxClient.getStore();
    if (active) return work(active);
    return space.execute((drizzleDb) => work(readUnderlyingClient(drizzleDb)));
  }

  const bridgedClient: BridgedQueryClient = {
    query(sqlText, params, opts) {
      return runWithClient((client) => client.query(sqlText, params ?? [], opts));
    },
    bulkInsert(table, columns, rows, opts) {
      return runWithClient((client) => {
        if (!client.bulkInsert) {
          throw new DbError('db.capability.unsupported', { space: space.descriptor.id });
        }
        return client.bulkInsert(table, columns, rows, opts);
      });
    },
    bulkUpdate(table, columns, rows, opts) {
      return runWithClient((client) => {
        if (!client.bulkUpdate) {
          throw new DbError('db.capability.unsupported', { space: space.descriptor.id });
        }
        return client.bulkUpdate(table, columns, rows, opts);
      });
    },
    async transaction(arg1, arg2) {
      const fn = typeof arg1 === 'function' ? arg1 : arg2;
      if (!isTxCallback(fn)) {
        throw new DbError('db.tx.context_mismatch', { space: space.descriptor.id });
      }
      const txOpts = typeof arg1 === 'function' ? undefined : arg1;
      let callbackError: unknown;
      let hasCallbackError = false;
      const invokeOnTx = (txConn: unknown): Promise<unknown> => {
        const scopedClient = isBridgedQueryClient(txConn) ? txConn : undefined;
        const runBody = async (): Promise<unknown> => {
          try {
            return await fn(scopedClient ?? bridgedClient);
          } catch (error) {
            callbackError = error;
            hasCallbackError = true;
            throw error;
          }
        };
        return scopedClient ? activeTxClient.run(scopedClient, runBody) : runBody();
      };
      const runTx = (client: BridgedQueryClient): Promise<unknown> => {
        if (typeof client.transaction === 'function') {
          return txOpts !== undefined
            ? client.transaction(txOpts, invokeOnTx)
            : client.transaction(invokeOnTx);
        }
        return invokeOnTx(client);
      };
      try {
        return await runWithClient(runTx);
      } catch (error) {
        if (hasCallbackError) throw callbackError;
        throw error;
      }
    },
    begin(arg1, arg2) {
      return bridgedClient.transaction!(arg1, arg2);
    },
  };

  // Lazy Pool shell never opens a socket; every query/tx dispatches via space.execute(...).
  const lazyShell = createPool({ url: 'postgresql://127.0.0.1:1/netscript_bridge', max: 1 });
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

  const db = drizzle({
    client: proxiedPool,
    paramsInErrors: false,
  });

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
