/**
 * @module infra/database/workspace-mutator
 *
 * Workspace mutation helpers for database lifecycle commands.
 */

import { parseAppSettings } from '@netscript/aspire/config';
import { join } from '@std/path';

import { SCAFFOLD_DIRS } from '../../constants/scaffold/scaffold-dirs.ts';
import { SCAFFOLD_FILES } from '../../constants/scaffold/scaffold-files.ts';
import { ScaffoldValidationError } from '../../domain/errors.ts';
import { generateTsAspireConfig } from '../../templates/aspire/generate-aspire-config.ts';
import {
  generateDrizzleDatabaseFacadeMod,
  generateMultiEngineDatabaseRegistry,
  type MultiEngineDatabaseTarget,
} from '../../templates/drizzle/generate-drizzle-workspace.ts';
import { regenerateAspireHelpersWithDependencies } from '../service/workspace-mutator.ts';
import type { GeneratedSourceFormatterPort } from '../../ports/generated-source-formatter-port.ts';
import {
  assertNativeDenoAppHost,
  collectConfiguredDbEngines,
  reconcileAppHostPackageDependencies,
} from '../aspire/apphost-package-dependencies.ts';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import type { ScaffolderPort, TemplatePort } from '../../ports/template-port.ts';
import type { DatabaseDriver, DbEngine } from '../../domain/db-engine.ts';
import { mapEngine } from './workspace-resolver.ts';

/** Appsettings database entry data written after a DB workspace is scaffolded. */
export interface DatabaseAppsettingsMutation {
  /** Config key under `NetScript.Databases`. */
  readonly configKey: string;
  /** Database engine identifier. */
  readonly engine: DbEngine;
  /** Database driver family (`drizzle`). */
  readonly driver?: DatabaseDriver;
  /** Aspire resource or SQLite file name for the database. */
  readonly databaseName: string;
}

/** Mutates root config files after scaffolding a database workspace. */
export class DatabaseWorkspaceMutator {
  /** Create a mutator with injected filesystem and template adapters. */
  constructor(
    private readonly fs: FileSystemPort,
    private readonly scaffolder: ScaffolderPort,
    private readonly templateAdapter: TemplatePort,
    private readonly formatter: GeneratedSourceFormatterPort,
  ) {}

  /** Add a database entry to root `appsettings.json`. */
  async addDatabaseToAppsettings(
    projectRoot: string,
    database: DatabaseAppsettingsMutation,
  ): Promise<void> {
    const path = join(projectRoot, SCAFFOLD_FILES.APPSETTINGS);
    if (!(await this.fs.exists(path))) {
      throw new ScaffoldValidationError('appsettings.json not found.', { projectRoot });
    }

    const parsed = JSON.parse(await this.fs.readFile(path)) as unknown;
    const root = asMutableRecord(parsed);
    const netScript = ensureRecord(root, 'NetScript');
    const databases = ensureRecord(netScript, 'Databases');
    if (databases[database.configKey] !== undefined) {
      throw new ScaffoldValidationError(`Database "${database.configKey}" already exists.`, {
        configKey: database.configKey,
      });
    }

    const isFileBacked = database.engine === 'sqlite' || database.engine === 'turso';
    const isServerEngine = !isFileBacked;
    databases[database.configKey] = {
      Enabled: true,
      Engine: toConfigEngine(database.engine),
      Mode: isFileBacked ? 'Local' : 'Container',
      DatabaseName: database.databaseName,
      ...(isFileBacked ? {} : { Persistent: true }),
      ...(isFileBacked
        ? { DataPath: `.data/${database.configKey}/${database.databaseName}` }
        : database.engine === 'mssql'
        ? {}
        : { DataPath: `.data/${database.configKey}` }),
      AutoMigrate: 'on-start',
      AutoSeed: 'on-empty',
      ...(isServerEngine ? { RoleScoped: true } : {}),
    };
    if (typeof netScript.PrimaryDatabase !== 'string') {
      netScript.PrimaryDatabase = database.configKey;
    }

    await this.fs.writeFile(path, JSON.stringify(root, null, 2) + '\n');
  }

  /** Deregister a database and repair primary/tool references. */
  async removeDatabaseFromAppsettings(
    projectRoot: string,
    configKey: string,
  ): Promise<void> {
    const path = join(projectRoot, SCAFFOLD_FILES.APPSETTINGS);
    if (!(await this.fs.exists(path))) {
      throw new ScaffoldValidationError('appsettings.json not found.', { projectRoot });
    }
    const root = asMutableRecord(JSON.parse(await this.fs.readFile(path)) as unknown);
    const netScript = ensureRecord(root, 'NetScript');
    const databases = ensureRecord(netScript, 'Databases');
    if (databases[configKey] === undefined) {
      throw new ScaffoldValidationError(`Database "${configKey}" is not registered.`, {
        configKey,
      });
    }
    delete databases[configKey];
    const replacement = Object.keys(databases)[0];
    if (netScript.PrimaryDatabase === configKey) {
      if (replacement) netScript.PrimaryDatabase = replacement;
      else delete netScript.PrimaryDatabase;
    }
    const tools = ensureRecord(netScript, 'Tools');
    for (const tool of Object.values(tools)) {
      if (tool && typeof tool === 'object' && !Array.isArray(tool)) {
        const record = tool as Record<string, unknown>;
        if (record.Database === configKey) {
          if (replacement) record.Database = replacement;
          else delete record.Database;
        }
      }
    }
    await this.fs.writeFile(path, JSON.stringify(root, null, 2) + '\n');
  }

  /** Remove a database workspace member from root `deno.json`. */
  async removeDatabaseWorkspaceMember(projectRoot: string, engineDirName: string): Promise<void> {
    const path = join(projectRoot, SCAFFOLD_FILES.DENO_JSON);
    if (!(await this.fs.exists(path))) return;
    const root = asMutableRecord(JSON.parse(await this.fs.readFile(path)) as unknown);
    const member = `./${SCAFFOLD_DIRS.DATABASE}/${engineDirName}`;
    if (Array.isArray(root.workspace)) {
      root.workspace = root.workspace.filter((value) =>
        value !== member && value !== member.slice(2)
      );
      await this.fs.writeFile(path, JSON.stringify(root, null, 2) + '\n');
    }
  }

  /** Add a database workspace member to root `deno.json`. */
  async addDatabaseWorkspaceMember(
    projectRoot: string,
    engineDirName: string,
  ): Promise<void> {
    const path = join(projectRoot, SCAFFOLD_FILES.DENO_JSON);
    if (!(await this.fs.exists(path))) {
      throw new ScaffoldValidationError('deno.json not found.', { projectRoot });
    }

    const parsed = JSON.parse(await this.fs.readFile(path)) as unknown;
    const root = asMutableRecord(parsed);
    const workspace = Array.isArray(root.workspace) ? root.workspace : [];
    const member = `${SCAFFOLD_DIRS.DATABASE}/${engineDirName}`;
    const normalized = member.startsWith('./') ? member : `./${member}`;
    if (!workspace.includes(normalized)) {
      root.workspace = [...workspace, normalized];
    }

    await this.fs.writeFile(path, JSON.stringify(root, null, 2) + '\n');
  }

  /** Regenerate `database/registry.ts` and `database/mod.ts` from configured `appsettings.json` databases. */
  async regenerateDatabaseFacade(projectRoot: string): Promise<void> {
    const appsettingsPath = join(projectRoot, SCAFFOLD_FILES.APPSETTINGS);
    if (!(await this.fs.exists(appsettingsPath))) return;

    const root = asMutableRecord(JSON.parse(await this.fs.readFile(appsettingsPath)) as unknown);
    const netScript = asMutableRecord(root.NetScript ?? {});
    const databases = asMutableRecord(netScript.Databases ?? {});
    const targets: MultiEngineDatabaseTarget[] = [];

    for (const [configKey, value] of Object.entries(databases)) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) continue;
      const entry = value as Record<string, unknown>;
      if (entry.Enabled === false) continue;
      const engine = mapEngine(entry.Engine);
      targets.push({
        configKey,
        engine,
        ...(await this.exportsTelemetry(projectRoot, engine) ? {} : { telemetry: false }),
      });
    }

    const databaseRoot = join(projectRoot, SCAFFOLD_DIRS.DATABASE);
    if (targets.length === 0) {
      for (const staleFile of ['registry.ts', SCAFFOLD_FILES.MOD]) {
        const stalePath = join(databaseRoot, staleFile);
        if (await this.fs.exists(stalePath)) {
          await this.fs.remove(stalePath);
        }
      }
      return;
    }

    const declaredPrimary = typeof netScript.PrimaryDatabase === 'string'
      ? netScript.PrimaryDatabase
      : undefined;
    const primary = targets.find((t) => t.configKey === declaredPrimary) ?? targets[0]!;
    await this.fs.createDir(databaseRoot);
    await this.scaffolder.writeFile(
      join(databaseRoot, 'registry.ts'),
      generateMultiEngineDatabaseRegistry(targets, primary.configKey),
      true,
    );
    await this.scaffolder.writeFile(
      join(databaseRoot, SCAFFOLD_FILES.MOD),
      generateDrizzleDatabaseFacadeMod(primary.engine),
      true,
    );
  }

  /** Whether the engine module of this project exports what `database/registry.ts` needs for spans. */
  private async exportsTelemetry(projectRoot: string, engine: DbEngine): Promise<boolean> {
    const path = join(projectRoot, SCAFFOLD_DIRS.DATABASE, engine, SCAFFOLD_FILES.MOD);
    // A new target writes its module after this step.
    if (!(await this.fs.exists(path))) return true;
    const source = (await this.fs.readFile(path)).replaceAll(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    return /\bexport\s+(?:function|const)\s+developmentTelemetry\b/.test(source) ||
      /\bexport\s*\{[^}]*\bdevelopmentTelemetry\s*[,}]/.test(source);
  }

  /** Regenerate `aspire.config.json` with the configured DB engines. */
  async regenerateAspireConfig(projectRoot: string): Promise<void> {
    const aspireDir = join(projectRoot, SCAFFOLD_DIRS.ASPIRE_TS);
    if (!(await this.fs.exists(aspireDir))) {
      return;
    }
    await assertNativeDenoAppHost(this.fs, projectRoot);

    const { config } = await parseAppSettings(join(projectRoot, SCAFFOLD_FILES.APPSETTINGS));
    const aspireConfigContent = generateTsAspireConfig({
      dbEngines: collectConfiguredDbEngines(config.Databases),
    });
    await this.fs.writeFile(join(aspireDir, SCAFFOLD_FILES.ASPIRE_CONFIG), aspireConfigContent);
    await reconcileAppHostPackageDependencies(this.fs, aspireDir, config.Databases);
  }

  /** Regenerate TypeScript AppHost helper files from root `appsettings.json`. */
  async regenerateAppHostHelpers(projectRoot: string): Promise<readonly string[]> {
    const aspireDir = join(projectRoot, SCAFFOLD_DIRS.ASPIRE_TS);
    if (!(await this.fs.exists(aspireDir))) {
      return [];
    }
    await assertNativeDenoAppHost(this.fs, projectRoot);

    return await regenerateAspireHelpersWithDependencies(
      projectRoot,
      this.fs,
      this.scaffolder,
      this.templateAdapter,
      { formatter: this.formatter },
    );
  }
}

function toConfigEngine(engine: DbEngine): 'Postgres' | 'Mysql' | 'Mssql' | 'Sqlite' | 'Turso' {
  switch (engine) {
    case 'postgres':
      return 'Postgres';
    case 'mysql':
      return 'Mysql';
    case 'mssql':
      return 'Mssql';
    case 'sqlite':
      return 'Sqlite';
    case 'turso':
      return 'Turso';
  }
}

function asMutableRecord(value: unknown): Record<string, unknown> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  throw new ScaffoldValidationError('Expected JSON object.');
}

function ensureRecord(parent: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = parent[key];
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  const next: Record<string, unknown> = {};
  parent[key] = next;
  return next;
}
