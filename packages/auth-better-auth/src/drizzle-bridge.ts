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

import { DbError } from '@netscript/database/contracts';
import type { DbDialect } from '@netscript/database/ports';
import { type Connection, drizzle } from 'drizzle-orm/postgres';

/** Better Auth Drizzle adapter provider names supported by NetScript. */
export type BetterAuthSupportedProvider = 'pg' | 'mysql' | 'sqlite';

/** Structural NetScript space handle accepted by `toBetterAuthDrizzleConfig`. */
export interface BetterAuthSpaceHandleLike {
  /** Space descriptor carrying its logical ID, dialect, and Drizzle table map. */
  readonly descriptor: {
    readonly id: string;
    readonly dialect: DbDialect;
    readonly schema: Record<string, unknown>;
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
    readonly schema: Record<string, unknown>;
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

function readUnderlyingClient(drizzleDb: unknown): BridgedQueryClient {
  if (typeof drizzleDb === 'object' && drizzleDb !== null) {
    const client = Reflect.get(drizzleDb, '$client');
    if (
      typeof client === 'object' && client !== null &&
      typeof Reflect.get(client, 'query') === 'function'
    ) {
      return client as BridgedQueryClient;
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
      readonly schema: Record<string, unknown>;
    };
    execute<T>(work: (drizzleDb: unknown) => Promise<T>): Promise<T>;
  },
  extensionSpaces?: readonly {
    readonly descriptor: {
      readonly id: string;
      readonly dialect: DbDialect;
      readonly schema: Record<string, unknown>;
    };
  }[],
): BetterAuthDrizzleConfig {
  const provider = betterAuthProvider(space.descriptor.dialect);
  if (provider !== 'pg') {
    throw new DbError('db.capability.unsupported', { space: space.descriptor.id });
  }
  const schema = mergeAuthSchemas(space, extensionSpaces);
  const bridgedClient: BridgedQueryClient = {
    query(sqlText, params, opts) {
      return space.execute((drizzleDb) =>
        readUnderlyingClient(drizzleDb).query(sqlText, params ?? [], opts)
      );
    },
    bulkInsert(table, columns, rows, opts) {
      return space.execute((drizzleDb) => {
        const client = readUnderlyingClient(drizzleDb);
        if (!client.bulkInsert) {
          throw new DbError('db.capability.unsupported', { space: space.descriptor.id });
        }
        return client.bulkInsert(table, columns, rows, opts);
      });
    },
    bulkUpdate(table, columns, rows, opts) {
      return space.execute((drizzleDb) => {
        const client = readUnderlyingClient(drizzleDb);
        if (!client.bulkUpdate) {
          throw new DbError('db.capability.unsupported', { space: space.descriptor.id });
        }
        return client.bulkUpdate(table, columns, rows, opts);
      });
    },
    transaction(arg1, arg2) {
      const fn = typeof arg1 === 'function' ? arg1 : arg2;
      if (typeof fn !== 'function') {
        throw new DbError('db.tx.context_mismatch', { space: space.descriptor.id });
      }
      return space.execute((drizzleDb) => {
        const client = readUnderlyingClient(drizzleDb);
        if (typeof client.transaction === 'function') {
          return client.transaction(arg1, arg2);
        }
        return (fn as (txClient: BridgedQueryClient) => Promise<unknown>)(client);
      });
    },
    begin(arg1, arg2) {
      return bridgedClient.transaction!(arg1, arg2);
    },
  };

  const db = drizzle({
    client: bridgedClient as Connection,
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
