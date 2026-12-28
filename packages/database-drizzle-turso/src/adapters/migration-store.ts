import { DbError } from '@netscript/database/contracts';
import type {
  ExtensionRequirement,
  ExtensionState,
  MigrationSession,
  MigrationState,
  MigrationStep,
  MigrationStore,
} from '@netscript/database-drizzle/migrations';
import {
  assertNotWasmDriver,
  normalizeTursoLocalPath,
  normalizeTursoRemoteUrl,
  resolveOptionalToken,
  resolveRequiredString,
  type TursoMode,
} from '../domain/capabilities.ts';
import { mapTursoError } from '../domain/errors.ts';
import { quoteIdent, sha256Hex, targetIdentifier, tursoNamespace } from '../domain/identifiers.ts';
import type { TursoConnectionPort } from '../ports/connection.ts';
import { openTursoConnection } from './turso-driver.ts';
import { withCrossProcessFileLock } from './file-lock.ts';

/** Options for constructing a Turso `MigrationStore` across Local, Sync, or External modes. */
export interface TursoMigrationStoreOptions {
  /** Logical target identifier. */
  readonly target: string;
  /** Turso runtime mode. Defaults to `'Local'`. */
  readonly mode?: 'Local' | 'Sync' | 'External';
  /** Local file path (`Local`/`Sync`) or remote URL (`External`), or lazy resolver. */
  readonly connection: string | (() => string);
  /** Optional auth token for `'External'` mode. */
  readonly authToken?: string | (() => string | undefined);
  /** Required sync policy when `mode === 'Sync'`. */
  readonly sync?: {
    /** Remote sync server or Turso Cloud URL (`http://`, `https://`, or `libsql://`). */
    readonly remoteUrl: string | (() => string);
    /** Optional auth token or lazy resolver for the remote primary. */
    readonly authToken?: string | (() => string | undefined);
    /** Optional startup pull toggle. */
    readonly pullOnConnect?: boolean;
  };
  /** Optional driver hint; WASM drivers are refused fail-closed. */
  readonly driver?: string;
  /** Busy timeout in milliseconds for file-backed Local targets. Defaults to `5000`. */
  readonly busyTimeoutMs?: number;
  /** Enable `experimental: ['multiprocess_wal']` on file-backed Local targets. Defaults to `true`. */
  readonly multiprocessWal?: boolean;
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
  return `${tursoNamespace(namespace)}ns_migrations`;
}

async function inspectWithConnection(
  conn: TursoConnectionPort,
  target: string,
  namespace: string,
  matchesCatalog?: (namespace: string, rows: readonly Record<string, unknown>[]) => boolean,
): Promise<MigrationState> {
  try {
    const safeNs = tursoNamespace(namespace);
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
    throw mapTursoError(error, { target, mode: conn.mode });
  }
}

/**
 * Create a live Turso `MigrationStore` across Local, Sync, and External modes.
 * In `Sync` mode, DDL executes under a remote-primary sync session (`pull` -> DDL -> `push`)
 * and fails closed with `db.connection.unavailable` whenever the remote primary is unreachable.
 */
export function createTursoMigrationStore(
  options: TursoMigrationStoreOptions,
): MigrationStore & AsyncDisposable {
  const target = targetIdentifier(options.target);
  const mode: TursoMode = options.mode ?? 'Local';
  assertNotWasmDriver(
    options.driver,
    typeof options.connection === 'string' ? options.connection : undefined,
    target,
  );
  if (mode === 'Sync' && !options.sync?.remoteUrl) {
    throw new TypeError("Turso migration store in 'Sync' mode requires sync.remoteUrl.");
  }

  let connPromise: Promise<TursoConnectionPort> | undefined;

  function getConnection(): Promise<TursoConnectionPort> {
    if (!connPromise) {
      connPromise = (async () => {
        const raw = resolveRequiredString(options.connection, target);
        assertNotWasmDriver(options.driver, raw, target);
        if (mode === 'External') {
          return await openTursoConnection({
            target,
            mode,
            location: normalizeTursoRemoteUrl(raw, target),
            authToken: resolveOptionalToken(options.authToken),
          });
        }
        if (mode === 'Sync') {
          const location = normalizeTursoLocalPath(raw, target);
          if (location === ':memory:') {
            throw new DbError('db.capability.unsupported', { target });
          }
          const remoteUrl = normalizeTursoRemoteUrl(
            resolveRequiredString(options.sync!.remoteUrl, target),
            target,
          );
          return await openTursoConnection({
            target,
            mode,
            location,
            remoteUrl,
            authToken: resolveOptionalToken(options.sync!.authToken ?? options.authToken),
            pullOnConnect: false,
          });
        }
        return await openTursoConnection({
          target,
          mode,
          location: normalizeTursoLocalPath(raw, target),
          busyTimeoutMs: options.busyTimeoutMs,
          multiprocessWal: options.multiprocessWal,
        });
      })().catch((error) => {
        connPromise = undefined;
        throw mapTursoError(error, { target, mode });
      });
    }
    return connPromise;
  }

  return {
    target,
    async inspect(namespace: string): Promise<MigrationState> {
      const conn = await getConnection();
      return await inspectWithConnection(conn, target, namespace, options.matchesCatalog);
    },
    extension(_req: ExtensionRequirement): Promise<ExtensionState | undefined> {
      return Promise.resolve(undefined);
    },
    async withLock<T>(
      work: (session: MigrationSession) => Promise<T>,
      signal?: AbortSignal,
    ): Promise<T> {
      checkAborted(signal);
      try {
        const localLocation = mode === 'External'
          ? ':memory:'
          : normalizeTursoLocalPath(resolveRequiredString(options.connection, target), target);
        return await withCrossProcessFileLock(
          localLocation,
          async () => {
            const conn = await getConnection();
            return await conn.withExclusive(async (exclusive) => {
              // Sync mode must verify remote primary reachability before executing DDL.
              if (exclusive.mode === 'Sync' && exclusive.sync) {
                await exclusive.sync.pull();
              }
              const beginSql = exclusive.mode === 'External' ? 'BEGIN' : 'BEGIN IMMEDIATE';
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
                    await exclusive.exec(beginSql, stepSignal);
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
                    if (exclusive.mode === 'Sync' && exclusive.sync) {
                      await exclusive.sync.push();
                    }
                  } catch (error) {
                    if (commitPhase) {
                      exclusive.inTransaction = false;
                      if (error instanceof DbError) throw error;
                      const mapped = mapTursoError(error, {
                        target,
                        commitPhase: true,
                        mode: exclusive.mode,
                      });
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
                    throw mapTursoError(error, { target, mode: exclusive.mode });
                  }
                },
              };
              return await work(session);
            }, signal);
          },
          signal,
        );
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') throw error;
        throw mapTursoError(error, { target, mode });
      }
    },
    async [Symbol.asyncDispose](): Promise<void> {
      if (connPromise) {
        const conn = await connPromise.catch(() => undefined);
        connPromise = undefined;
        if (conn) await conn.close();
      }
    },
  };
}
