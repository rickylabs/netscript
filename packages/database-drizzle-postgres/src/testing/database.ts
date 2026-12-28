import { createNativePostgresPool } from '../adapters/postgres-pool.ts';
import { resolvePostgresConnection } from '../domain/capabilities.ts';
import { pgIdentifier, quoteIdent } from '../domain/identifiers.ts';

/** Options for creating an isolated PostgreSQL test database. */
export interface TestDatabaseOptions {
  /** Administrative PostgreSQL connection URL (must hold `CREATEDB` or superuser). */
  readonly adminUrl: string;
  /** Optional existing template database cloned via `CREATE DATABASE ... TEMPLATE`. */
  readonly template?: string;
  /** Optional database name prefix. Defaults to `'ns_test'`. */
  readonly prefix?: string;
}

/** Isolated PostgreSQL database handle with deterministic teardown. */
export interface TestDatabaseHandle extends AsyncDisposable {
  /** Connection URL pointing to the newly created isolated database. */
  readonly url: string;
  /** Physical PostgreSQL database name. */
  readonly databaseName: string;
  /** Terminate active test sessions and drop the database. Safe to call repeatedly. */
  drop(): Promise<void>;
}

function replaceDatabaseInUrl(url: string, databaseName: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${encodeURIComponent(databaseName)}`;
  return parsed.toString();
}

/**
 * Create a disposable isolated PostgreSQL database (optionally cloning a template via
 * `CREATE DATABASE ... TEMPLATE`) and drop it cleanly on `drop()` or `await using`.
 *
 * @param options Administrative URL, optional template name, and name prefix.
 * @returns A `TestDatabaseHandle` pointing to the isolated database.
 * @example
 * ```ts
 * import { createTestDatabase } from '@netscript/database-drizzle-postgres/testing';
 * async function setup(adminUrl: string) {
 *   return await createTestDatabase({ adminUrl, prefix: 'orders_test' });
 * }
 * ```
 */
export async function createTestDatabase(
  options: TestDatabaseOptions,
): Promise<TestDatabaseHandle> {
  const adminUrl = resolvePostgresConnection(options.adminUrl, 'testing');
  const prefix = pgIdentifier(options.prefix ?? 'ns_test', 'prefix');
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 12);
  const databaseName = pgIdentifier(`${prefix}_${suffix}`.slice(0, 62), 'databaseName');
  const dbIdent = quoteIdent(databaseName, 'databaseName');
  const templateClause = options.template !== undefined
    ? ` TEMPLATE ${quoteIdent(options.template, 'template')}`
    : '';

  const adminPool = createNativePostgresPool({ target: 'testing', url: adminUrl, max: 1 });
  try {
    const client = await adminPool.acquire();
    try {
      await client.query(`CREATE DATABASE ${dbIdent}${templateClause}`);
    } finally {
      adminPool.release(client);
    }
  } catch (error) {
    await adminPool.end();
    throw error;
  }

  let dropped = false;
  async function drop(): Promise<void> {
    if (dropped) return;
    dropped = true;
    try {
      const client = await adminPool.acquire();
      try {
        let lastError: unknown;
        for (let attempt = 0; attempt < 10; attempt++) {
          await client.query(
            `SELECT pg_catalog.pg_terminate_backend(pid)
               FROM (
                 SELECT pid FROM pg_catalog.pg_stat_activity
                  WHERE datname = $1 AND pid <> pg_catalog.pg_backend_pid()
                 UNION
                 SELECT active_pid AS pid FROM pg_catalog.pg_replication_slots
                  WHERE database = $1 AND active_pid IS NOT NULL AND active_pid <> pg_catalog.pg_backend_pid()
               ) AS targets`,
            [databaseName],
          );
          await client.query(
            `SELECT pg_catalog.pg_drop_replication_slot(slot_name)
               FROM pg_catalog.pg_replication_slots
              WHERE database = $1 AND NOT active`,
            [databaseName],
          ).catch(() => {});
          try {
            await client.query(`DROP DATABASE IF EXISTS ${dbIdent} WITH (FORCE)`);
            lastError = undefined;
            break;
          } catch (error) {
            lastError = error;
            if (attempt < 9) {
              await new Promise((resolve) => setTimeout(resolve, 150));
            }
          }
        }
        if (lastError !== undefined) throw lastError;
      } finally {
        adminPool.release(client);
      }
    } finally {
      await adminPool.end();
    }
  }

  return Object.freeze({
    url: replaceDatabaseInUrl(adminUrl, databaseName),
    databaseName,
    drop,
    [Symbol.asyncDispose]: drop,
  });
}

class RollbackSentinel<T> {
  constructor(readonly value: T) {}
}

/**
 * Execute `fn` inside a real PostgreSQL transaction and unconditionally roll back on exit
 * while returning `fn`'s resolved value. Leaves zero committed rows behind.
 *
 * @param db Connected PostgreSQL database handle.
 * @param spaces Spaces participating in the rolled-back transaction.
 * @param fn Test body receiving space-keyed Drizzle handles and transaction handle.
 * @returns The resolved return value of `fn` after the transaction has rolled back.
 * @example
 * ```ts
 * import { defineAppDatabase, defineDbSpace, postgres } from '@netscript/database-drizzle-postgres';
 * import { withRollback } from '@netscript/database-drizzle-postgres/testing';
 * const space = defineDbSpace('orders', { schema: {} });
 * async function run() {
 *   const db = await defineAppDatabase({
 *     target: postgres({ connection: 'postgres://app:secret@127.0.0.1:5432/app' }),
 *     space,
 *   }).connect();
 *   return await withRollback(db, [space], () => Promise.resolve('rolled-back'));
 * }
 * ```
 */
export async function withRollback<T>(
  db: {
    withSpaces<R>(
      spaces: readonly ReturnType<
        (typeof import('@netscript/database-drizzle'))['defineDbSpace']
      >[],
      fn: (
        handles: Readonly<
          Record<string, InstanceType<(typeof import('drizzle-orm/postgres'))['PostgresDatabase']>>
        >,
        tx: Parameters<
          Parameters<
            ReturnType<
              (typeof import('@netscript/database/runtime'))['createTransactionScope']
            >['run']
          >[2]
        >[0],
      ) => Promise<R>,
    ): Promise<R>;
  },
  spaces: readonly ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>[],
  fn: (
    handles: Readonly<
      Record<string, InstanceType<(typeof import('drizzle-orm/postgres'))['PostgresDatabase']>>
    >,
    tx: Parameters<
      Parameters<
        ReturnType<(typeof import('@netscript/database/runtime'))['createTransactionScope']>['run']
      >[2]
    >[0],
  ) => Promise<T>,
): Promise<T> {
  let captured: RollbackSentinel<T> | undefined;
  try {
    await db.withSpaces(spaces, async (handles, tx) => {
      const value = await fn(handles, tx);
      captured = new RollbackSentinel(value);
      throw captured;
    });
  } catch (error) {
    if (captured !== undefined) return captured.value;
    throw error;
  }
  throw new Error('withRollback unexpectedly committed.');
}
