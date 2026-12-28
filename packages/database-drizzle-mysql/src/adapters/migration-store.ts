import { DbError } from '@netscript/database/contracts';
import type {
  ExtensionRequirement,
  ExtensionState,
  MigrationSession,
  MigrationState,
  MigrationStep,
  MigrationStore,
} from '@netscript/database-drizzle/migrations';
import { resolveMysqlConnection } from '../domain/capabilities.ts';
import { mapMysqlError } from '../domain/errors.ts';
import {
  mysqlLockName,
  mysqlNamespace,
  quoteIdent,
  sha256Hex,
  targetIdentifier,
} from '../domain/identifiers.ts';
import type { MysqlClientPort, MysqlPoolPort } from '../ports/pool.ts';
import { createMysql2Pool } from './mysql-pool.ts';

/** Options for constructing a MySQL `MigrationStore`. */
export interface MysqlMigrationStoreOptions {
  /** Logical target identifier. */
  readonly target: string;
  /** MySQL URI, Aspire ADO.NET settings string, or lazy resolver. */
  readonly connection: string | (() => string);
  /** Lock wait timeout in seconds for `GET_LOCK`. Defaults to `30`. */
  readonly lockTimeoutSeconds?: number;
  /** Enforce `SET SESSION TRANSACTION READ ONLY` on inspection sessions and refuse writes. */
  readonly readOnly?: boolean;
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

function journalTableName(namespace: string): string {
  return `${mysqlNamespace(namespace)}ns_migrations`;
}

async function inspectWithClient(
  client: MysqlClientPort,
  namespace: string,
  matchesCatalog?: (namespace: string, rows: readonly Record<string, unknown>[]) => boolean,
): Promise<MigrationState> {
  const safeNs = mysqlNamespace(namespace);
  const journalTable = journalTableName(safeNs);
  const likePattern = `${safeNs.replaceAll('_', '\\_')}%`;

  const catalogRows = await client.query<Record<string, unknown>>(
    `SELECT t.TABLE_NAME AS rel, t.TABLE_TYPE AS kind,
            c.COLUMN_NAME AS col, c.COLUMN_TYPE AS typ,
            CASE WHEN c.IS_NULLABLE = 'NO' THEN 1 ELSE 0 END AS not_null
       FROM information_schema.TABLES t
       LEFT JOIN information_schema.COLUMNS c
         ON c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME
      WHERE t.TABLE_SCHEMA = DATABASE()
        AND t.TABLE_NAME LIKE ? ESCAPE '\\\\'
        AND t.TABLE_NAME <> ?
      ORDER BY t.TABLE_NAME ASC, c.ORDINAL_POSITION ASC`,
    [likePattern, journalTable],
  );

  const hasJournal = await client.query<{ readonly TABLE_NAME: string }>(
    `SELECT TABLE_NAME FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
    [journalTable],
  );

  let journal: readonly {
    readonly id: string;
    readonly digest: string;
    readonly appliedAt: string;
  }[] = Object.freeze([]);
  let hasPending = false;
  const pendingIds: string[] = [];

  if (hasJournal.length > 0) {
    const quoted = quoteIdent(journalTable, 'journal table');
    const rows = await client.query<{
      readonly id: string;
      readonly digest: string;
      readonly status: string;
      readonly applied_at: string;
    }>(
      `SELECT id, digest, status,
              DATE_FORMAT(applied_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS applied_at
         FROM ${quoted}
        ORDER BY seq ASC, id ASC`,
    );
    const entries: {
      readonly id: string;
      readonly digest: string;
      readonly appliedAt: string;
    }[] = [];
    for (const row of rows) {
      if (row.status === 'pending') {
        hasPending = true;
        pendingIds.push(`${row.id}:${row.digest}`);
        // Surface unresolved pending DDL steps with an explicit non-timestamp marker so
        // inspect() reports matchesSchema=false and plan()/apply() fail closed with stale_plan.
        entries.push(
          Object.freeze({
            id: String(row.id),
            digest: String(row.digest),
            appliedAt: 'pending',
          }),
        );
      } else {
        entries.push(
          Object.freeze({
            id: String(row.id),
            digest: String(row.digest),
            appliedAt: String(row.applied_at),
          }),
        );
      }
    }
    journal = Object.freeze(entries);
  }

  const catalogDigest = await sha256Hex(JSON.stringify([safeNs, catalogRows, pendingIds]));
  const matchesSchema = !hasPending &&
    (matchesCatalog ? matchesCatalog(safeNs, catalogRows) : true);
  return Object.freeze({ catalogDigest, matchesSchema, journal });
}

/**
 * Create a live MySQL `MigrationStore` serialized under `GET_LOCK`.
 * Because MySQL DDL commits implicitly, each step records a `'pending'` row in
 * `<space>__ns_migrations` before executing statements, updates it to `'applied'`
 * after completion, and leaves `'pending'` + throws `db.tx.unknown_commit_outcome`
 * on mid-step failure so subsequent `inspect`/`plan`/`apply` calls fail closed.
 */
export function createMysqlMigrationStore(
  options: MysqlMigrationStoreOptions,
): MigrationStore & AsyncDisposable {
  const target = targetIdentifier(options.target);
  const settings = resolveMysqlConnection(options.connection, target);
  const lockTimeoutSeconds = Math.max(1, Math.floor(options.lockTimeoutSeconds ?? 30));
  const pool: MysqlPoolPort = createMysql2Pool({ target, settings, max: 2 });

  async function withReader<T>(work: (client: MysqlClientPort) => Promise<T>): Promise<T> {
    const client = await pool.acquire();
    let failed = false;
    try {
      if (options.readOnly) {
        await client.query('SET SESSION TRANSACTION READ ONLY');
      }
      return await work(client);
    } catch (error) {
      failed = true;
      throw mapMysqlError(error, { target });
    } finally {
      if (failed || client.closed || client.inTransaction) await client.destroy();
      pool.release(client);
    }
  }

  return {
    target,
    inspect(namespace: string): Promise<MigrationState> {
      return withReader((client) => inspectWithClient(client, namespace, options.matchesCatalog));
    },
    extension(_req: ExtensionRequirement): Promise<ExtensionState | undefined> {
      return Promise.resolve(undefined);
    },
    async withLock<T>(
      work: (session: MigrationSession) => Promise<T>,
      signal?: AbortSignal,
    ): Promise<T> {
      if (options.readOnly) {
        throw new DbError('db.policy.denied', { target });
      }
      checkAborted(signal);
      const lockName = await mysqlLockName(target);
      const client = await pool.acquire(signal);
      let lockHeld = false;
      let retire = false;

      try {
        const lockRows = await client.query<{ readonly acquired: number | null }>(
          'SELECT GET_LOCK(?, ?) AS acquired',
          [lockName, lockTimeoutSeconds],
          { signal },
        );
        if (Number(lockRows[0]?.acquired ?? 0) !== 1) {
          throw new DbError('db.connection.timeout', { target });
        }
        lockHeld = true;

        const session: MigrationSession = {
          async inspect(namespace: string): Promise<MigrationState> {
            try {
              return await inspectWithClient(client, namespace, options.matchesCatalog);
            } catch (error) {
              throw mapMysqlError(error, { target });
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
            const journalTable = journalTableName(step.namespace);
            const quoted = quoteIdent(journalTable, 'journal table');
            try {
              await client.query(
                `CREATE TABLE IF NOT EXISTS ${quoted} (
                  seq BIGINT AUTO_INCREMENT PRIMARY KEY,
                  id VARCHAR(128) NOT NULL UNIQUE,
                  digest CHAR(64) NOT NULL,
                  status ENUM('pending', 'applied') NOT NULL DEFAULT 'pending',
                  applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                )`,
                [],
                { signal: stepSignal },
              );
              // Record pending intent BEFORE executing implicit-commit DDL statements.
              await client.query(
                `INSERT INTO ${quoted} (id, digest, status) VALUES (?, ?, 'pending')`,
                [step.id, step.digest],
                { signal: stepSignal },
              );
            } catch (error) {
              if (stepSignal?.aborted) {
                retire = true;
                throw new DOMException('Migration cancelled.', 'AbortError');
              }
              throw mapMysqlError(error, { target });
            }
            try {
              for (const stmt of step.statements) {
                checkAborted(stepSignal);
                await client.query(stmt, [], { signal: stepSignal });
              }
              await client.query(
                `UPDATE ${quoted} SET status = 'applied', applied_at = CURRENT_TIMESTAMP(3) WHERE id = ?`,
                [step.id],
                { signal: stepSignal },
              );
            } catch (error) {
              // Because prior DDL statements may have implicitly committed, leave status='pending'
              // and fail closed with unknown_commit_outcome until explicit operator recovery.
              retire = true;
              if (stepSignal?.aborted) {
                throw new DOMException('Migration cancelled.', 'AbortError');
              }
              const mapped = mapMysqlError(error, { target, commitPhase: true });
              throw mapped.code === 'db.tx.unknown_commit_outcome'
                ? mapped
                : new DbError('db.tx.unknown_commit_outcome', { target });
            }
          },
        };

        return await work(session);
      } catch (error) {
        if (signal?.aborted || client.closed || client.inTransaction) {
          retire = true;
        }
        if (error instanceof DOMException && error.name === 'AbortError') throw error;
        throw mapMysqlError(error, { target });
      } finally {
        if (lockHeld && !retire && !signal?.aborted && !client.closed) {
          try {
            await client.query('SELECT RELEASE_LOCK(?)', [lockName]);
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
