/**
 * @module kernel/adapters/database/drizzle/dialect-port-loader
 *
 * Lazy per-dialect dynamic loaders for `@netscript/database-drizzle-{postgres,mysql,mssql,sqlite,turso}`
 * so CLI control-plane commands never eagerly load unused engine drivers.
 */

import { DbError } from '@netscript/database/contracts';
import type { DrizzleMigrationPort, MigrationSpace } from '@netscript/database-drizzle/migrations';
import type { DbEngine } from '../../../domain/db-engine.ts';

/** Options for opening a dialect-appropriate `MigrationPort`. */
export interface OpenDialectMigrationPortOptions {
  readonly engine: DbEngine;
  readonly target: string;
  readonly connectionUrl: string;
  readonly spaces: readonly MigrationSpace[];
  readonly matchesCatalog?: (
    namespace: string,
    catalogRows: readonly Record<string, unknown>[],
  ) => boolean;
  readonly tursoMode?: 'Local' | 'Sync' | 'External';
  readonly syncUrl?: string;
  readonly authToken?: string;
  readonly readOnly?: boolean;
}

/** Normalize a connection string through the target engine's canonical normalizer. */
export async function normalizeConnectionForEngine(
  engine: DbEngine,
  rawUrl: string,
): Promise<string> {
  const trimmed = rawUrl.trim();
  switch (engine) {
    case 'postgres': {
      const { normalizePostgresConnectionString } = await import(
        '@netscript/database/connection-strings/postgres'
      );
      return normalizePostgresConnectionString(trimmed);
    }
    case 'mysql': {
      if (/^mysql:\/\//i.test(trimmed)) return trimmed;
      const { normalizeMysqlConnectionString } = await import(
        '@netscript/database/connection-strings/mysql'
      );
      const s = normalizeMysqlConnectionString(trimmed);
      const sslParam = s.sslMode ? `?sslMode=${encodeURIComponent(s.sslMode)}` : '';
      return `mysql://${encodeURIComponent(s.user)}:${
        encodeURIComponent(s.password)
      }@${s.host}:${s.port}/${encodeURIComponent(s.database)}${sslParam}`;
    }
    case 'mssql': {
      if (/^(?:mssql|sqlserver):\/\//i.test(trimmed)) return trimmed;
      const { normalizeMssqlConnectionString } = await import(
        '@netscript/database/connection-strings/mssql'
      );
      normalizeMssqlConnectionString(trimmed);
      return trimmed;
    }
    case 'sqlite':
    case 'turso':
      return trimmed;
  }
}

/** Apply database-level read-only session posture where supported by the connection URL. */
export function applyReadOnlyConnectionPosture(
  engine: DbEngine,
  normalizedUrl: string,
): string {
  if (engine !== 'postgres') return normalizedUrl;
  try {
    const parsed = new URL(normalizedUrl);
    const existing = parsed.searchParams.get('options') ?? '';
    if (!existing.includes('default_transaction_read_only')) {
      const next = existing.trim().length > 0
        ? `${existing.trim()} -c default_transaction_read_only=on`
        : '-c default_transaction_read_only=on';
      parsed.searchParams.set('options', next);
    }
    return parsed.toString();
  } catch {
    return normalizedUrl;
  }
}

/** Lazily construct an `AsyncDisposable` `DrizzleMigrationPort` for the requested engine. */
export async function createMigrationPortForEngine(
  options: OpenDialectMigrationPortOptions,
): Promise<DrizzleMigrationPort & AsyncDisposable> {
  const connection = await normalizeConnectionForEngine(options.engine, options.connectionUrl);
  switch (options.engine) {
    case 'postgres': {
      const { createPostgresMigrationPort } = await import(
        '@netscript/database-drizzle-postgres/migrations'
      );
      return createPostgresMigrationPort({
        target: options.target,
        connection,
        spaces: options.spaces,
        ...(options.matchesCatalog ? { matchesCatalog: options.matchesCatalog } : {}),
      });
    }
    case 'mysql': {
      const { createMysqlMigrationPort } = await import(
        '@netscript/database-drizzle-mysql/migrations'
      );
      return createMysqlMigrationPort({
        target: options.target,
        connection,
        spaces: options.spaces,
        ...(options.readOnly ? { readOnly: true } : {}),
        ...(options.matchesCatalog ? { matchesCatalog: options.matchesCatalog } : {}),
      });
    }
    case 'mssql': {
      const { createMssqlMigrationPort } = await import(
        '@netscript/database-drizzle-mssql/migrations'
      );
      return createMssqlMigrationPort({
        target: options.target,
        connection,
        spaces: options.spaces,
        ...(options.matchesCatalog ? { matchesCatalog: options.matchesCatalog } : {}),
      });
    }
    case 'sqlite': {
      const { createSqliteMigrationPort } = await import(
        '@netscript/database-drizzle-sqlite/migrations'
      );
      return createSqliteMigrationPort({
        target: options.target,
        connection,
        spaces: options.spaces,
        ...(options.readOnly ? { readOnly: true } : {}),
        ...(options.matchesCatalog ? { matchesCatalog: options.matchesCatalog } : {}),
      });
    }
    case 'turso': {
      const { createTursoMigrationPort } = await import(
        '@netscript/database-drizzle-turso/migrations'
      );
      const mode = options.tursoMode ?? 'Local';
      return createTursoMigrationPort({
        target: options.target,
        mode,
        connection,
        ...(mode === 'Sync' && options.syncUrl
          ? {
            sync: {
              remoteUrl: options.syncUrl,
              ...(options.authToken ? { authToken: options.authToken } : {}),
              pullOnConnect: false,
            },
          }
          : {}),
        ...(mode === 'External' && options.authToken ? { authToken: options.authToken } : {}),
        spaces: options.spaces,
        ...(options.matchesCatalog ? { matchesCatalog: options.matchesCatalog } : {}),
      });
    }
  }
}

/** Execute `netscript db sync [pull|push|status]` against a Turso `Mode: 'Sync'` target. */
export async function runDrizzleTursoSync(options: {
  readonly engine: DbEngine;
  readonly mode?: string;
  readonly target: string;
  readonly connectionUrl: string;
  readonly syncUrl?: string;
  readonly authToken?: string;
  readonly action: 'pull' | 'push' | 'status';
}): Promise<
  {
    readonly target: string;
    readonly action: 'pull' | 'push' | 'status';
    readonly status?: unknown;
    readonly ok: true;
  }
> {
  if (options.engine !== 'turso' || options.mode !== 'Sync') {
    throw new DbError('db.capability.unsupported', { target: options.target });
  }
  if (!options.syncUrl) {
    throw new DbError('db.connection.unavailable', { target: options.target });
  }
  const { defineDatabase, defineDbSpace, turso } = await import(
    '@netscript/database-drizzle-turso'
  );
  const connection = await normalizeConnectionForEngine('turso', options.connectionUrl);
  const syncSpace = defineDbSpace('ns_sync', { schema: {}, migrations: [] });
  const handle = await defineDatabase({
    targets: {
      [options.target]: turso({
        mode: 'Sync',
        connection,
        sync: {
          remoteUrl: options.syncUrl,
          ...(options.authToken ? { authToken: options.authToken } : {}),
          pullOnConnect: false,
        },
      }),
    },
    spaces: { [options.target]: [syncSpace] },
  }).connect();

  try {
    const syncHandle = handle.syncTargets[options.target] ?? handle.sync;
    if (!syncHandle) {
      throw new DbError('db.capability.unsupported', { target: options.target });
    }
    if (options.action === 'pull') {
      await syncHandle.pull();
    } else if (options.action === 'push') {
      await syncHandle.push();
    }
    const status = await syncHandle.status();
    return { target: options.target, action: options.action, status, ok: true };
  } finally {
    await handle.close();
  }
}
