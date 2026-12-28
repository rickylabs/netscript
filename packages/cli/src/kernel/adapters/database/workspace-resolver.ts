/**
 * @module infra/database/workspace-resolver
 */

import { join } from '@std/path';

import { ScaffoldValidationError } from '../../domain/errors.ts';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import { DbEngineRegistry } from '../../application/registries/db-engine-registry.ts';
import type { DbEngine, DiscoveredDatabase, ResolvedTarget } from '../../domain/db-engine.ts';
import { requireAppsettingsPath } from '../config/appsettings/appsettings-file.ts';

/** Resolves database workspaces from project configuration. */
export class DbWorkspaceResolver {
  /**
   * Create a workspace resolver.
   *
   * @param fs - Filesystem adapter.
   * @param registry - Engine provider registry.
   */
  constructor(
    private readonly fs: FileSystemPort,
    private readonly registry: DbEngineRegistry = new DbEngineRegistry(),
  ) {}

  /**
   * Discover configured databases from `appsettings.json`.
   *
   * @param projectRoot - Absolute project root.
   * @returns Enabled and disabled database entries.
   * @throws {ConfigNotFoundError} When `appsettings.json` is absent.
   */
  async discoverDatabases(projectRoot: string): Promise<readonly DiscoveredDatabase[]> {
    const appsettingsPath = await requireAppsettingsPath(this.fs, projectRoot);

    const raw = JSON.parse(await this.fs.readFile(appsettingsPath)) as unknown;
    const netScript = asRecord(asRecord(raw).NetScript);
    const databases = asRecord(netScript.Databases);
    const discovered: DiscoveredDatabase[] = [];

    for (const [configKey, value] of Object.entries(databases)) {
      const entry = asRecord(value);
      const engine = mapEngine(entry.Engine);
      const provider = this.registry.get(engine);
      const workspaceDir = join('database', provider.dirName);
      discovered.push({
        configKey,
        engine,
        mode: mapDatabaseMode(entry.Mode, engine),
        driver: 'drizzle',
        databaseName: typeof entry.DatabaseName === 'string' ? entry.DatabaseName : configKey,
        workspaceDir,
        enabled: entry.Enabled !== false,
      });
    }

    return discovered;
  }

  /**
   * Resolve a CLI `--db` target.
   *
   * @param databases - Discovered databases.
   * @param dbFlag - Optional target flag.
   * @returns Concrete target.
   */
  resolveTarget(
    databases: readonly DiscoveredDatabase[],
    dbFlag?: string,
  ): ResolvedTarget {
    const enabled = databases.filter((database) => database.enabled);
    if (enabled.length === 0) {
      throw new ScaffoldValidationError('No enabled databases are configured.');
    }

    if (dbFlag === 'all') {
      return { kind: 'all', databases: enabled };
    }

    if (!dbFlag && enabled.length === 1) {
      return { kind: 'single', database: enabled[0] };
    }

    const match = dbFlag ? findConfiguredDatabase(enabled, dbFlag) : undefined;
    if (!match) {
      throw new ScaffoldValidationError(`Unknown database target: ${dbFlag ?? '(default)'}`, {
        target: dbFlag,
        configuredDatabases: enabled.map((database) => database.configKey),
      });
    }

    return { kind: 'single', database: match };
  }
}

/**
 * Find one configured database matching `targetArg` by `configKey`, then `databaseName`,
 * then an unambiguous unique `engine` match (allowing `--db postgres` to resolve `main`
 * while preserving strict disambiguation when multiple databases share an engine).
 */
export function findConfiguredDatabase(
  databases: readonly DiscoveredDatabase[],
  targetArg: string,
): DiscoveredDatabase | undefined {
  const byKey = databases.find((database) => database.configKey === targetArg);
  if (byKey) return byKey;

  const byName = databases.find((database) => database.databaseName === targetArg);
  if (byName) return byName;

  const normalized = targetArg.trim().toLowerCase();
  const byEngine = databases.filter((database) => database.engine === normalized);
  return byEngine.length === 1 ? byEngine[0] : undefined;
}

/** Map config-schema engine names to CLI engine identifiers. */
export function mapEngine(engine: unknown): DbEngine {
  switch (engine) {
    case 'Postgres':
    case 'postgres':
      return 'postgres';
    case 'Mysql':
    case 'mysql':
      return 'mysql';
    case 'Mssql':
    case 'mssql':
      return 'mssql';
    case 'Sqlite':
    case 'sqlite':
      return 'sqlite';
    case 'Turso':
    case 'turso':
      return 'turso';
    default:
      throw new ScaffoldValidationError(`Unsupported database engine: ${String(engine)}`, {
        engine,
      });
  }
}

function mapDatabaseMode(
  mode: unknown,
  engine: DbEngine,
): 'Container' | 'External' | 'File' | 'Local' | 'Sync' {
  if (mode === 'External' || mode === 'external') return 'External';
  if (mode === 'Local' || mode === 'local') return 'Local';
  if (mode === 'Sync' || mode === 'sync') return 'Sync';
  if (mode === 'File' || mode === 'file' || engine === 'sqlite') return 'File';
  if (engine === 'turso') return 'Local';
  return 'Container';
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}
