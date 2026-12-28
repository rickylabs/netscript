import { DbError } from '@netscript/database/contracts';
import type {
  ExtensionInstall,
  ExtensionRequirement,
  ExtensionState,
  MigrationSession,
  MigrationState,
  MigrationStep,
  MigrationStore,
} from '@netscript/database-drizzle/migrations';
import { resolvePostgresConnection } from '../domain/capabilities.ts';
import { mapPostgresError, MigrationRaisedError } from '../domain/errors.ts';
import {
  advisoryLockKeys,
  extensionVersion,
  pgIdentifier,
  quoteIdent,
  quoteLiteral,
  sha256Hex,
  targetIdentifier,
} from '../domain/identifiers.ts';
import type { PostgresClientPort, PostgresPoolPort } from '../ports/pool.ts';
import { createNativePostgresPool } from './postgres-pool.ts';

/** Options for constructing a PostgreSQL 18 `MigrationStore`. */
export interface PostgresMigrationStoreOptions {
  /** Logical target identifier. */
  readonly target: string;
  /** PostgreSQL connection URL or lazy resolver belonging to `migration_owner`. */
  readonly connection: string | (() => string);
  /** Optional expected catalog check callback when custom schema drift comparison is supplied. */
  readonly matchesCatalog?: (
    namespace: string,
    catalogRows: readonly Record<string, unknown>[],
  ) => boolean;
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Migration cancelled.', 'AbortError');
  }
}

async function inspectWithClient(
  client: PostgresClientPort,
  namespace: string,
  matchesCatalog?: (namespace: string, rows: readonly Record<string, unknown>[]) => boolean,
): Promise<MigrationState> {
  const safeNs = pgIdentifier(namespace, 'namespace');
  const nsCheck = await client.query<{ readonly exists: boolean }>(
    'SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = $1) AS exists',
    [safeNs],
  );
  if (!nsCheck.rows[0]?.exists) {
    return Object.freeze({
      catalogDigest: await sha256Hex(`missing:${safeNs}`),
      matchesSchema: false,
      journal: Object.freeze([]),
    });
  }

  const catalogResult = await client.query<Record<string, unknown>>(
    `SELECT c.relname AS rel, c.relkind::text AS kind,
            a.attname AS col, pg_catalog.format_type(a.atttypid, a.atttypmod) AS typ,
            a.attnotnull AS not_null
       FROM pg_catalog.pg_namespace n
       LEFT JOIN pg_catalog.pg_class c
         ON c.relnamespace = n.oid AND c.relkind IN ('r', 'p', 'v', 'm')
         AND c.relname <> '__ns_migrations'
       LEFT JOIN pg_catalog.pg_attribute a
         ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      WHERE n.nspname = $1
      ORDER BY c.relname ASC NULLS FIRST, a.attnum ASC NULLS FIRST`,
    [safeNs],
  );

  const regCheck = await client.query<{ readonly present: boolean }>(
    `SELECT (pg_catalog.to_regclass(pg_catalog.format('%I.__ns_migrations', $1::text)) IS NOT NULL) AS present`,
    [safeNs],
  );

  let journal: readonly {
    readonly id: string;
    readonly digest: string;
    readonly appliedAt: string;
  }[] = Object.freeze([]);

  if (regCheck.rows[0]?.present) {
    const quoted = quoteIdent(safeNs, 'namespace');
    const rows = await client.query<{
      readonly id: string;
      readonly digest: string;
      readonly applied_at: string;
    }>(
      `SELECT id, digest, applied_at::text AS applied_at
         FROM ${quoted}."__ns_migrations"
        ORDER BY seq ASC, applied_at ASC, id ASC`,
    );
    journal = Object.freeze(
      rows.rows.map((row) =>
        Object.freeze({
          id: String(row.id),
          digest: String(row.digest),
          appliedAt: String(row.applied_at),
        })
      ),
    );
  }

  const catalogDigest = await sha256Hex(
    JSON.stringify([safeNs, catalogResult.rows]),
  );
  const matchesSchema = matchesCatalog ? matchesCatalog(safeNs, catalogResult.rows) : true;

  return Object.freeze({ catalogDigest, matchesSchema, journal });
}

async function extensionWithClient(
  client: PostgresClientPort,
  req: ExtensionRequirement,
): Promise<ExtensionState | undefined> {
  const name = pgIdentifier(req.name, 'extension');
  const installed = await client.query<{
    readonly version: string;
    readonly schema: string;
    readonly permitted: boolean;
  }>(
    `SELECT e.extversion AS version,
            n.nspname AS schema,
            pg_catalog.has_schema_privilege(current_user, n.nspname, 'USAGE') AS permitted
       FROM pg_catalog.pg_extension e
       JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
      WHERE e.extname = $1`,
    [name],
  );

  if (installed.rows.length > 0) {
    const row = installed.rows[0]!;
    return Object.freeze({
      version: String(row.version),
      schema: String(row.schema),
      installed: true,
      permitted: Boolean(row.permitted),
    });
  }

  const targetSchema = pgIdentifier(req.schema ?? 'public', 'schema');
  const avail = req.version !== undefined
    ? await client.query<{
      readonly version: string;
      readonly trusted: boolean;
      readonly superuser: boolean;
      readonly can_create_db: boolean;
      readonly schema_exists: boolean;
      readonly can_create_schema: boolean;
    }>(
      `SELECT v.version AS version,
              COALESCE(v.trusted, false) AS trusted,
              r.rolsuper AS superuser,
              pg_catalog.has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_db,
              EXISTS(SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = $3) AS schema_exists,
              CASE WHEN EXISTS(SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = $3)
                   THEN pg_catalog.has_schema_privilege(current_user, $3, 'CREATE')
                   ELSE false END AS can_create_schema
         FROM pg_catalog.pg_available_extension_versions v
         CROSS JOIN pg_catalog.pg_roles r
        WHERE v.name = $1 AND v.version = $2 AND r.rolname = current_user`,
      [name, extensionVersion(req.version), targetSchema],
    )
    : await client.query<{
      readonly version: string;
      readonly trusted: boolean;
      readonly superuser: boolean;
      readonly can_create_db: boolean;
      readonly schema_exists: boolean;
      readonly can_create_schema: boolean;
    }>(
      `SELECT a.default_version AS version,
              COALESCE(v.trusted, false) AS trusted,
              r.rolsuper AS superuser,
              pg_catalog.has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_db,
              EXISTS(SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = $2) AS schema_exists,
              CASE WHEN EXISTS(SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = $2)
                   THEN pg_catalog.has_schema_privilege(current_user, $2, 'CREATE')
                   ELSE false END AS can_create_schema
         FROM pg_catalog.pg_available_extensions a
         LEFT JOIN pg_catalog.pg_available_extension_versions v
           ON v.name = a.name AND v.version = a.default_version
         CROSS JOIN pg_catalog.pg_roles r
        WHERE a.name = $1 AND r.rolname = current_user`,
      [name, targetSchema],
    );

  const row = avail.rows[0];
  if (!row || !row.version) return undefined;

  const canPlaceInSchema = row.schema_exists
    ? Boolean(row.can_create_schema)
    : Boolean(row.can_create_db);
  const permitted = Boolean(row.superuser) || (Boolean(row.trusted) && canPlaceInSchema);
  return Object.freeze({
    version: String(row.version),
    schema: targetSchema,
    installed: false,
    permitted,
  });
}

/**
 * Create a live PostgreSQL 18 `MigrationStore` backed by a dedicated session advisory lock,
 * non-mutating catalog inspection, extension preflight/installation under `migration_owner`,
 * and atomic DDL + `<space>.__ns_migrations` commits with `unknown_commit_outcome` classification.
 *
 * @param options Target identifier and `migration_owner` connection URL or pool port.
 * @returns A `MigrationStore` compatible with `@netscript/database-drizzle/migrations`.
 * @example
 * ```ts
 * import { createPostgresMigrationStore } from '@netscript/database-drizzle-postgres/migrations';
 * const store = createPostgresMigrationStore({
 *   target: 'main',
 *   connection: 'postgres://postgres:secret@127.0.0.1:5432/app',
 * });
 * ```
 */
export function createPostgresMigrationStore(
  options: PostgresMigrationStoreOptions,
): MigrationStore & AsyncDisposable {
  const target = targetIdentifier(options.target);
  const url = resolvePostgresConnection(options.connection, target);
  const pool: PostgresPoolPort = createNativePostgresPool({ target, url, max: 2 });

  async function withReader<T>(work: (client: PostgresClientPort) => Promise<T>): Promise<T> {
    const client = await pool.acquire();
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
      pool.release(client);
    }
  }

  return {
    target,
    inspect(namespace: string): Promise<MigrationState> {
      return withReader((client) => inspectWithClient(client, namespace, options.matchesCatalog));
    },
    extension(req: ExtensionRequirement): Promise<ExtensionState | undefined> {
      return withReader((client) => extensionWithClient(client, req));
    },
    async withLock<T>(
      work: (session: MigrationSession) => Promise<T>,
      signal?: AbortSignal,
    ): Promise<T> {
      checkAborted(signal);
      const [lockKey1, lockKey2] = await advisoryLockKeys(target);
      const client = await pool.acquire(signal);
      let lockHeld = false;
      let retire = false;

      try {
        await client.query(
          'SELECT pg_catalog.pg_advisory_lock($1::int4, $2::int4)',
          [lockKey1, lockKey2],
          { signal },
        );
        lockHeld = true;

        const session: MigrationSession = {
          inspect(namespace: string): Promise<MigrationState> {
            return inspectWithClient(client, namespace, options.matchesCatalog);
          },
          extension(req: ExtensionRequirement): Promise<ExtensionState | undefined> {
            return extensionWithClient(client, req);
          },
          async install(ext: ExtensionInstall, stepSignal?: AbortSignal): Promise<void> {
            checkAborted(stepSignal);
            const extName = quoteIdent(ext.name, 'extension');
            const schemaIdent = quoteIdent(ext.schema, 'schema');
            const verLit = quoteLiteral(extensionVersion(ext.version));
            let commitPhase = false;
            try {
              await client.query('BEGIN', [], { signal: stepSignal });
              await client.query('SET LOCAL search_path = pg_catalog', [], { signal: stepSignal });
              if (ext.schema !== 'public') {
                await client.query(`CREATE SCHEMA IF NOT EXISTS ${schemaIdent}`, [], {
                  signal: stepSignal,
                });
              }
              await client.query(
                `CREATE EXTENSION IF NOT EXISTS ${extName} WITH SCHEMA ${schemaIdent} VERSION ${verLit}`,
                [],
                { signal: stepSignal },
              );
              commitPhase = true;
              await client.query('COMMIT', [], { signal: stepSignal });
            } catch (error) {
              if (commitPhase) {
                retire = true;
                throw mapPostgresError(error, { target, commitPhase: true });
              }
              try {
                await client.query('ROLLBACK');
              } catch {
                retire = true;
              }
              if (stepSignal?.aborted) {
                retire = true;
                throw new DOMException('Migration cancelled.', 'AbortError');
              }
              throw mapPostgresError(error, { target });
            }
          },
          async commit(step: MigrationStep, stepSignal?: AbortSignal): Promise<void> {
            checkAborted(stepSignal);
            const nsIdent = quoteIdent(step.namespace, 'namespace');
            let commitPhase = false;
            try {
              await client.query('BEGIN', [], { signal: stepSignal });
              await client.query(`CREATE SCHEMA IF NOT EXISTS ${nsIdent}`, [], {
                signal: stepSignal,
              });
              await client.query(`SET LOCAL search_path = ${nsIdent}, pg_catalog`, [], {
                signal: stepSignal,
              });
              await client.query(
                `CREATE TABLE IF NOT EXISTS ${nsIdent}."__ns_migrations" (
                  seq bigserial PRIMARY KEY,
                  id text NOT NULL UNIQUE,
                  digest text NOT NULL,
                  applied_at timestamptz NOT NULL DEFAULT now()
                )`,
                [],
                { signal: stepSignal },
              );
              for (const stmt of step.statements) {
                checkAborted(stepSignal);
                await client.query(stmt, [], { signal: stepSignal, migration: true });
              }
              await client.query(
                `INSERT INTO ${nsIdent}."__ns_migrations" (id, digest) VALUES ($1, $2)`,
                [step.id, step.digest],
                { signal: stepSignal },
              );
              commitPhase = true;
              await client.query('COMMIT', [], { signal: stepSignal });
            } catch (error) {
              if (commitPhase) {
                retire = true;
                const mapped = mapPostgresError(error, { target, commitPhase: true });
                throw mapped.code === 'db.tx.unknown_commit_outcome'
                  ? mapped
                  : new DbError('db.tx.unknown_commit_outcome', { target });
              }
              try {
                await client.query('ROLLBACK');
              } catch {
                retire = true;
              }
              if (stepSignal?.aborted) {
                retire = true;
                throw new DOMException('Migration cancelled.', 'AbortError');
              }
              if (error instanceof MigrationRaisedError) {
                throw new MigrationRaisedError(
                  `Migration ${step.namespace}.${step.id} stopped. ${error.message}`,
                );
              }
              throw mapPostgresError(error, { target });
            }
          },
        };

        return await work(session);
      } catch (error) {
        if (signal?.aborted || client.inTransaction || client.closed) {
          retire = true;
        }
        throw error;
      } finally {
        if (lockHeld && !retire && !signal?.aborted && !client.closed && !client.inTransaction) {
          try {
            await client.query(
              'SELECT pg_catalog.pg_advisory_unlock($1::int4, $2::int4)',
              [lockKey1, lockKey2],
            );
          } catch {
            retire = true;
          }
        } else if (lockHeld) {
          retire = true;
        }
        if (retire || client.closed || client.inTransaction) {
          await client.destroy();
        }
        pool.release(client);
      }
    },
    async [Symbol.asyncDispose](): Promise<void> {
      await pool.end();
    },
  };
}
