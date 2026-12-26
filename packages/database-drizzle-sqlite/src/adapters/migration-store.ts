import { DbError } from '@netscript/database/contracts';
import type {
  ExtensionRequirement,
  ExtensionState,
  MigrationSession,
  MigrationState,
  MigrationStep,
  MigrationStore,
} from '@netscript/database-drizzle/migrations';
import { resolveSqliteLocation } from '../domain/capabilities.ts';
import { mapSqliteError } from '../domain/errors.ts';
import { quoteIdent, sha256Hex, sqliteNamespace, targetIdentifier } from '../domain/identifiers.ts';
import type { SqliteConnectionPort } from '../ports/connection.ts';
import { openNodeSqliteConnection } from './node-sqlite.ts';
import { withCrossProcessFileLock } from './file-lock.ts';

/** Options for constructing a SQLite `MigrationStore`. */
export interface SqliteMigrationStoreOptions {
  /** Logical target identifier. */
  readonly target: string;
  /** SQLite file path, `:memory:`, `file:` URL, or lazy resolver. */
  readonly connection: string | (() => string);
  /** SQLite busy timeout in milliseconds. Defaults to `5000`. */
  readonly busyTimeoutMs?: number;
  /** Open the SQLite file read-only with `PRAGMA query_only = ON` and refuse writes. */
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
  return `${sqliteNamespace(namespace)}ns_migrations`;
}

async function inspectWithConnection(
  conn: SqliteConnectionPort,
  target: string,
  namespace: string,
  matchesCatalog?: (namespace: string, rows: readonly Record<string, unknown>[]) => boolean,
): Promise<MigrationState> {
  try {
    const safeNs = sqliteNamespace(namespace);
    const journalTable = journalTableName(safeNs);
    const likePattern = `${safeNs.replaceAll('_', '\\_')}%`;

    const masterRows = (await conn.all(
      `SELECT type, name, tbl_name, sql
         FROM sqlite_master
        WHERE name LIKE ? ESCAPE '\\'
          AND name <> ?
        ORDER BY type ASC, name ASC`,
      [likePattern, journalTable],
      'object',
    )) as {
      readonly type: string;
      readonly name: string;
      readonly tbl_name: string;
      readonly sql: string | null;
    }[];

    const catalogRows: Record<string, unknown>[] = [];
    for (const obj of masterRows) {
      if (obj.type === 'table') {
        const quotedTbl = quoteIdent(obj.name, 'table');
        const cols = (await conn.all(
          `PRAGMA table_info(${quotedTbl})`,
          [],
          'object',
        )) as {
          readonly name: string;
          readonly type: string;
          readonly notnull: number | bigint;
          readonly pk: number | bigint;
        }[];
        if (cols.length === 0) {
          catalogRows.push({
            rel: obj.name,
            kind: 'table',
            col: null,
            typ: null,
            not_null: false,
            sql: obj.sql,
          });
        } else {
          for (const col of cols) {
            catalogRows.push({
              rel: obj.name,
              kind: 'table',
              col: String(col.name),
              typ: String(col.type ?? ''),
              not_null: Number(col.notnull ?? 0) !== 0 || Number(col.pk ?? 0) !== 0,
            });
          }
        }
      } else {
        catalogRows.push({
          rel: obj.name,
          kind: obj.type,
          col: null,
          typ: null,
          not_null: false,
          sql: obj.sql,
        });
      }
    }

    const hasJournal = await conn.get(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`,
      [journalTable],
      'object',
    );

    let journal: readonly {
      readonly id: string;
      readonly digest: string;
      readonly appliedAt: string;
    }[] = Object.freeze([]);

    if (hasJournal) {
      const quoted = quoteIdent(journalTable, 'journal table');
      const rows = (await conn.all(
        `SELECT id, digest, applied_at FROM ${quoted} ORDER BY seq ASC, applied_at ASC, id ASC`,
        [],
        'object',
      )) as { readonly id: string; readonly digest: string; readonly applied_at: string }[];
      journal = Object.freeze(
        rows.map((row) =>
          Object.freeze({
            id: String(row.id),
            digest: String(row.digest),
            appliedAt: String(row.applied_at),
          })
        ),
      );
    }

    const catalogDigest = await sha256Hex(JSON.stringify([safeNs, catalogRows]));
    const matchesSchema = matchesCatalog ? matchesCatalog(safeNs, catalogRows) : true;
    return Object.freeze({ catalogDigest, matchesSchema, journal });
  } catch (error) {
    throw mapSqliteError(error, { target });
  }
}

/**
 * Create a live `node:sqlite` `MigrationStore` executing atomic `BEGIN IMMEDIATE`
 * DDL commits into `<space>__ns_migrations`.
 */
export function createSqliteMigrationStore(
  options: SqliteMigrationStoreOptions,
): MigrationStore & AsyncDisposable {
  const target = targetIdentifier(options.target);
  const location = resolveSqliteLocation(options.connection, target);
  let conn: SqliteConnectionPort | undefined;

  function getConnection(): SqliteConnectionPort {
    if (!conn) {
      conn = openNodeSqliteConnection({
        target,
        location,
        busyTimeoutMs: options.busyTimeoutMs,
        readOnly: options.readOnly,
      });
    }
    return conn;
  }

  return {
    target,
    async inspect(namespace: string): Promise<MigrationState> {
      if (options.readOnly && location !== ':memory:' && !conn) {
        try {
          Deno.statSync(location);
        } catch (error) {
          if (error instanceof Deno.errors.NotFound) {
            const safeNs = sqliteNamespace(namespace);
            const emptyCatalog: readonly Record<string, unknown>[] = [];
            return Object.freeze({
              catalogDigest: await sha256Hex(JSON.stringify([safeNs, emptyCatalog])),
              matchesSchema: options.matchesCatalog
                ? options.matchesCatalog(safeNs, emptyCatalog)
                : true,
              journal: Object.freeze([]),
            });
          }
          throw mapSqliteError(error, { target });
        }
      }
      return await inspectWithConnection(
        getConnection(),
        target,
        namespace,
        options.matchesCatalog,
      );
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
      try {
        return await withCrossProcessFileLock(
          location,
          () =>
            getConnection().withExclusive((exclusive) => {
              const session: MigrationSession = {
                inspect(namespace: string): Promise<MigrationState> {
                  return inspectWithConnection(
                    exclusive,
                    target,
                    namespace,
                    options.matchesCatalog,
                  );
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
                  let commitPhase = false;
                  try {
                    await exclusive.exec('BEGIN IMMEDIATE', stepSignal);
                    exclusive.inTransaction = true;
                    await exclusive.exec(
                      `CREATE TABLE IF NOT EXISTS ${quoted} (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT,
                    id TEXT NOT NULL UNIQUE,
                    digest TEXT NOT NULL,
                    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                  )`,
                      stepSignal,
                    );
                    for (const stmt of step.statements) {
                      checkAborted(stepSignal);
                      await exclusive.exec(stmt, stepSignal);
                    }
                    await exclusive.run(
                      `INSERT INTO ${quoted} (id, digest) VALUES (?, ?)`,
                      [step.id, step.digest],
                      stepSignal,
                    );
                    commitPhase = true;
                    await exclusive.exec('COMMIT', stepSignal);
                    exclusive.inTransaction = false;
                  } catch (error) {
                    if (commitPhase) {
                      exclusive.inTransaction = false;
                      const mapped = mapSqliteError(error, { target, commitPhase: true });
                      throw mapped.code === 'db.tx.unknown_commit_outcome'
                        ? mapped
                        : new DbError('db.tx.unknown_commit_outcome', { target });
                    }
                    if (exclusive.inTransaction) {
                      try {
                        await exclusive.exec('ROLLBACK');
                      } finally {
                        exclusive.inTransaction = false;
                      }
                    }
                    if (stepSignal?.aborted) {
                      throw new DOMException('Migration cancelled.', 'AbortError');
                    }
                    throw mapSqliteError(error, { target });
                  }
                },
              };
              return work(session);
            }, signal),
          signal,
        );
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') throw error;
        throw mapSqliteError(error, { target });
      }
    },
    async [Symbol.asyncDispose](): Promise<void> {
      if (conn) {
        const active = conn;
        conn = undefined;
        await active.close();
      }
    },
  };
}
