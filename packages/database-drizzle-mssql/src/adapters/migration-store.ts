import { DbError } from '@netscript/database/contracts';
import type {
  ExtensionRequirement,
  ExtensionState,
  MigrationSession,
  MigrationState,
  MigrationStep,
  MigrationStore,
} from '@netscript/database-drizzle/migrations';
import mssql from 'mssql';
import { resolveMssqlConnection } from '../domain/capabilities.ts';
import { mapMssqlError } from '../domain/errors.ts';
import {
  mssqlIdentifier,
  mssqlLockResource,
  quoteIdent,
  sha256Hex,
  targetIdentifier,
} from '../domain/identifiers.ts';
import { createMssqlPool } from './mssql-pool.ts';

/** Options for constructing a SQL Server `MigrationStore`. */
export interface MssqlMigrationStoreOptions {
  /** Logical target identifier. */
  readonly target: string;
  /** SQL Server ADO.NET connection string, URI, or lazy resolver. */
  readonly connection: string | (() => string);
  /** Lock wait timeout in milliseconds for `sp_getapplock`. Defaults to `30000`. */
  readonly lockTimeoutMs?: number;
  /** Per-request timeout in milliseconds for migration DDL and locks. Defaults to `120000`. */
  readonly requestTimeoutMs?: number;
  /** Optional custom catalog verification hook. */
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

async function inspectWithPool(
  pool: mssql.ConnectionPool,
  namespace: string,
  matchesCatalog?: (namespace: string, rows: readonly Record<string, unknown>[]) => boolean,
): Promise<MigrationState> {
  const safeNs = mssqlIdentifier(namespace, 'schema');
  const nsReq = pool.request();
  nsReq.input('schemaName', safeNs);
  const nsRes = await nsReq.query<{ readonly exists_flag: number }>(
    `SELECT CASE WHEN EXISTS (SELECT 1 FROM sys.schemas WHERE name = @schemaName) THEN 1 ELSE 0 END AS exists_flag`,
  );
  if (!nsRes.recordset[0]?.exists_flag) {
    return Object.freeze({
      catalogDigest: await sha256Hex(`missing:${safeNs}`),
      matchesSchema: false,
      journal: Object.freeze([]),
    });
  }

  const catReq = pool.request();
  catReq.input('schemaName', safeNs);
  const catRes = await catReq.query<Record<string, unknown>>(
    `SELECT o.name AS rel, o.name AS obj, o.type_desc AS kind,
            c.name AS col,
            CASE
              WHEN TYPE_NAME(c.user_type_id) IN (N'nvarchar', N'nchar') THEN
                TYPE_NAME(c.user_type_id) + N'(' + CASE WHEN c.max_length = -1 THEN N'max' ELSE CAST(c.max_length / 2 AS nvarchar(16)) END + N')'
              WHEN TYPE_NAME(c.user_type_id) IN (N'varchar', N'char', N'varbinary', N'binary') THEN
                TYPE_NAME(c.user_type_id) + N'(' + CASE WHEN c.max_length = -1 THEN N'max' ELSE CAST(c.max_length AS nvarchar(16)) END + N')'
              WHEN TYPE_NAME(c.user_type_id) IN (N'decimal', N'numeric') THEN
                TYPE_NAME(c.user_type_id) + N'(' + CAST(c.precision AS nvarchar(16)) + N',' + CAST(c.scale AS nvarchar(16)) + N')'
              WHEN TYPE_NAME(c.user_type_id) IN (N'datetime2', N'datetimeoffset', N'time') THEN
                TYPE_NAME(c.user_type_id) + N'(' + CAST(c.scale AS nvarchar(16)) + N')'
              ELSE TYPE_NAME(c.user_type_id)
            END AS typ,
            c.is_nullable AS nullable,
            CASE WHEN c.is_nullable = 0 THEN 1 ELSE 0 END AS not_null
       FROM sys.schemas s
       LEFT JOIN sys.objects o
         ON o.schema_id = s.schema_id
         AND (o.type = 'U' OR o.type = 'V')
         AND o.name <> N'__ns_migrations'
       LEFT JOIN sys.columns c
         ON c.object_id = o.object_id
      WHERE s.name = @schemaName
      ORDER BY o.name ASC, c.column_id ASC`,
  );

  const hasJournalReq = pool.request();
  hasJournalReq.input('schemaName', safeNs);
  const hasJournal = await hasJournalReq.query<{ readonly present: number }>(
    `SELECT CASE WHEN OBJECT_ID(QUOTENAME(@schemaName) + N'.[__ns_migrations]', N'U') IS NOT NULL
                 THEN 1 ELSE 0 END AS present`,
  );

  let journal: readonly {
    readonly id: string;
    readonly digest: string;
    readonly appliedAt: string;
  }[] = Object.freeze([]);

  if (hasJournal.recordset[0]?.present) {
    const quotedNs = quoteIdent(safeNs, 'schema');
    const rows = await pool.request().query<{
      readonly id: string;
      readonly digest: string;
      readonly applied_at: string;
    }>(
      `SELECT id, digest, CONVERT(varchar(33), applied_at, 127) AS applied_at
         FROM ${quotedNs}.[__ns_migrations]
        ORDER BY seq ASC, id ASC`,
    );
    journal = Object.freeze(
      (rows.recordset as readonly {
        readonly id: string;
        readonly digest: string;
        readonly applied_at: string;
      }[]).map((row) =>
        Object.freeze({
          id: String(row.id),
          digest: String(row.digest),
          appliedAt: String(row.applied_at),
        })
      ),
    );
  }

  const catalogDigest = await sha256Hex(JSON.stringify([safeNs, catRes.recordset]));
  const matchesSchema = matchesCatalog ? matchesCatalog(safeNs, catRes.recordset) : true;
  return Object.freeze({ catalogDigest, matchesSchema, journal });
}

/**
 * Create a live SQL Server `MigrationStore` using a dedicated single-session
 * `sp_getapplock` (`@LockOwner = 'Session'`) and atomic per-step DDL transactions
 * into `[<space>].[__ns_migrations]`.
 */
export function createMssqlMigrationStore(
  options: MssqlMigrationStoreOptions,
): MigrationStore & AsyncDisposable {
  const target = targetIdentifier(options.target);
  const settings = resolveMssqlConnection(options.connection, target);
  const lockTimeoutMs = Math.max(1000, Math.floor(options.lockTimeoutMs ?? 30000));
  const requestTimeoutMs = Math.max(
    lockTimeoutMs + 30_000,
    Math.floor(options.requestTimeoutMs ?? 120_000),
  );
  const readPoolPort = createMssqlPool({ target, settings, max: 2, requestTimeoutMs });

  return {
    target,
    async inspect(namespace: string): Promise<MigrationState> {
      await readPoolPort.ensureConnected();
      try {
        return await inspectWithPool(
          readPoolPort.rawPool as mssql.ConnectionPool,
          namespace,
          options.matchesCatalog,
        );
      } catch (error) {
        throw mapMssqlError(error, { target });
      }
    },
    extension(_req: ExtensionRequirement): Promise<ExtensionState | undefined> {
      return Promise.resolve(undefined);
    },
    async withLock<T>(
      work: (session: MigrationSession) => Promise<T>,
      signal?: AbortSignal,
    ): Promise<T> {
      checkAborted(signal);
      const resource = await mssqlLockResource(target);
      // Dedicated single-connection pool guarantees Session-owner sp_getapplock affinity.
      const lockPoolPort = createMssqlPool({
        target,
        settings,
        max: 1,
        min: 1,
        requestTimeoutMs,
      });
      await lockPoolPort.ensureConnected(signal);
      const lockPool = lockPoolPort.rawPool as mssql.ConnectionPool;
      let lockHeld = false;

      try {
        const lockReq = lockPool.request();
        lockReq.input('resource', resource);
        lockReq.input('timeoutMs', lockTimeoutMs);
        let lockRes: mssql.IResult<{ readonly rc: number }>;
        try {
          lockRes = await lockReq.query<{ readonly rc: number }>(
            `DECLARE @rc INT;
             EXEC @rc = sp_getapplock
               @Resource = @resource,
               @LockMode = 'Exclusive',
               @LockOwner = 'Session',
               @LockTimeout = @timeoutMs;
             SELECT @rc AS rc;`,
          );
        } catch (error) {
          throw mapMssqlError(error, { target });
        }
        const rc = Number(lockRes.recordset[0]?.rc ?? -999);
        if (rc < 0) {
          throw new DbError(
            rc === -1 ? 'db.connection.timeout' : 'db.connection.unavailable',
            { target },
          );
        }
        lockHeld = true;

        const session: MigrationSession = {
          async inspect(namespace: string): Promise<MigrationState> {
            try {
              return await inspectWithPool(lockPool, namespace, options.matchesCatalog);
            } catch (error) {
              throw mapMssqlError(error, { target });
            }
          },
          extension(_req: ExtensionRequirement): Promise<ExtensionState | undefined> {
            return Promise.resolve(undefined);
          },
          install(): Promise<void> {
            return Promise.reject(new DbError('db.capability.unsupported', { target }));
          },
          async commit(step: MigrationStep, stepSignal?: AbortSignal): Promise<void> {
            checkAborted(stepSignal);
            const safeNs = mssqlIdentifier(step.namespace, 'schema');
            const quotedNs = quoteIdent(safeNs, 'schema');
            const tx = new mssql.Transaction(lockPool);
            try {
              await tx.begin();
            } catch (error) {
              throw mapMssqlError(error, { target });
            }
            let commitPhase = false;
            try {
              // Ensure schema exists inside the atomic DDL transaction.
              const schemaReq = tx.request();
              schemaReq.input('schemaName', safeNs);
              await schemaReq.query(
                `IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = @schemaName)
                 BEGIN
                   EXEC(N'CREATE SCHEMA ${quotedNs}');
                 END`,
              );
              await tx.request().batch(
                `IF OBJECT_ID(N'${quotedNs}.[__ns_migrations]', N'U') IS NULL
                 BEGIN
                   CREATE TABLE ${quotedNs}.[__ns_migrations] (
                     [seq] BIGINT IDENTITY(1,1) PRIMARY KEY,
                     [id] NVARCHAR(128) NOT NULL UNIQUE,
                     [digest] CHAR(64) NOT NULL,
                     [applied_at] DATETIMEOFFSET(3) NOT NULL DEFAULT SYSUTCDATETIME()
                   );
                 END`,
              );
              for (const stmt of step.statements) {
                checkAborted(stepSignal);
                await tx.request().batch(stmt);
              }
              const insertReq = tx.request();
              insertReq.input('stepId', step.id);
              insertReq.input('stepDigest', step.digest);
              await insertReq.query(
                `INSERT INTO ${quotedNs}.[__ns_migrations] ([id], [digest]) VALUES (@stepId, @stepDigest)`,
              );
              commitPhase = true;
              await tx.commit();
            } catch (error) {
              if (commitPhase) {
                const mapped = mapMssqlError(error, { target, commitPhase: true });
                throw mapped.code === 'db.tx.unknown_commit_outcome'
                  ? mapped
                  : new DbError('db.tx.unknown_commit_outcome', { target });
              }
              try {
                await tx.rollback();
              } catch {
                // Preserve root error.
              }
              if (stepSignal?.aborted) {
                throw new DOMException('Migration cancelled.', 'AbortError');
              }
              throw mapMssqlError(error, { target });
            }
          },
        };

        return await work(session);
      } finally {
        if (lockHeld && !signal?.aborted) {
          try {
            const relReq = lockPool.request();
            relReq.input('resource', resource);
            await relReq.query(
              `EXEC sp_releaseapplock @Resource = @resource, @LockOwner = 'Session';`,
            );
          } catch {
            // Closing lockPool also releases any session app lock.
          }
        }
        await lockPoolPort.close();
      }
    },
    async [Symbol.asyncDispose](): Promise<void> {
      await readPoolPort.close();
    },
  };
}
