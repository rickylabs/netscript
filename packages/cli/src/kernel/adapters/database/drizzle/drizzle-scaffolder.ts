/**
 * @module kernel/adapters/database/drizzle/drizzle-scaffolder
 *
 * Scaffolds a PostgreSQL 18 Drizzle workspace under `database/postgres/`
 * plus `database/registry.ts` and `database/mod.ts`.
 */

import { join } from '@std/path';
import { normalize as normalizePosix } from '@std/path/posix';

import { SCAFFOLD_DIRS } from '../../../constants/scaffold/scaffold-dirs.ts';
import { SCAFFOLD_FILES } from '../../../constants/scaffold/scaffold-files.ts';
import type { ScaffoldResult } from '../../../domain/core-types.ts';
import type { DatabaseScaffoldOptions, DatabaseScaffoldResult } from '../../../domain/db-engine.ts';
import type { FileSystemPort } from '../../../ports/file-system-port.ts';
import type { ScaffolderPort } from '../../../ports/template-port.ts';
import {
  deriveContainerDbResourceName,
  deriveSqliteDbFileName,
} from '../../../templates/aspire/generate-appsettings.ts';
import { generateDrizzleConfig } from '../../../templates/drizzle/generate-drizzle-config.ts';
import {
  generateDrizzleAppSpaceBundle,
  generateDrizzleDatabaseDenoJson,
  generateDrizzleDatabaseFacadeMod,
  generateDrizzleDatabaseRegistry,
  generateDrizzleEngineMod,
  generateDrizzleMigrateScript,
  generateDrizzleSeedScript,
  generateDrizzleSpacesRegistry,
} from '../../../templates/drizzle/generate-drizzle-workspace.ts';

/** Creates a PostgreSQL 18 Drizzle database workspace. */
export class DrizzleScaffolder {
  constructor(
    private readonly scaffolder: ScaffolderPort,
    private readonly fs: FileSystemPort,
  ) {}

  /** Scaffold all Drizzle workspace files for any supported engine. */
  async scaffold(options: DatabaseScaffoldOptions): Promise<DatabaseScaffoldResult> {
    const start = performance.now();
    const engine = options.engine;
    const configKey = options.configKey ?? 'main';
    const isFileBacked = engine === 'sqlite' || engine === 'turso';
    const databaseName = isFileBacked
      ? deriveSqliteDbFileName(options.projectName)
      : configKey === 'main'
      ? deriveContainerDbResourceName(options.projectName)
      : deriveContainerDbResourceName(options.projectName, configKey);
    const modelName = options.modelName ?? 'ExampleRecord';
    const overwrite = options.overwrite ?? false;

    const databaseRoot = join(options.targetPath, SCAFFOLD_DIRS.DATABASE);
    const workspaceDir = join(databaseRoot, engine);
    const spacesDir = join(workspaceDir, 'spaces');
    const appSpaceDir = join(spacesDir, 'app');
    const initMigrationDir = join(appSpaceDir, 'migrations', '0001_init');
    const scriptsDir = join(workspaceDir, 'scripts');

    const filesCreated: string[] = [];
    const filesSkipped: string[] = [];
    const directoriesCreated: string[] = [];

    for (
      const dir of [
        databaseRoot,
        workspaceDir,
        spacesDir,
        appSpaceDir,
        initMigrationDir,
        scriptsDir,
      ]
    ) {
      await this.fs.createDir(dir);
      directoriesCreated.push(dir);
    }

    const write = async (path: string, content: string): Promise<void> => {
      if (await this.scaffolder.writeFile(path, content, overwrite)) {
        filesCreated.push(path);
      } else {
        filesSkipped.push(path);
      }
    };

    const localBase = options.importMode === 'local'
      ? rebaseLocalImportBase(options.localBase ?? '../..')
      : undefined;

    const appBundle = await generateDrizzleAppSpaceBundle({ modelName, engine });

    await write(
      join(databaseRoot, 'registry.ts'),
      generateDrizzleDatabaseRegistry(configKey, engine),
    );
    await write(
      join(databaseRoot, SCAFFOLD_FILES.MOD),
      generateDrizzleDatabaseFacadeMod(engine),
    );
    await write(
      join(workspaceDir, SCAFFOLD_FILES.DENO_JSON),
      generateDrizzleDatabaseDenoJson({
        projectName: options.projectName,
        configKey,
        engine,
        importMode: options.importMode,
        localBase,
      }),
    );
    await write(
      join(workspaceDir, SCAFFOLD_FILES.MOD),
      generateDrizzleEngineMod(configKey, 'app', engine),
    );
    await write(
      join(workspaceDir, 'drizzle.config.ts'),
      generateDrizzleConfig({ configKey, engine }),
    );
    await write(join(appSpaceDir, 'schema.ts'), appBundle.schemaTs);
    await write(join(appSpaceDir, 'dto.ts'), appBundle.dtoTs);
    await write(join(appSpaceDir, 'space.ts'), appBundle.spaceTs);
    await write(join(appSpaceDir, 'migrations.generated.ts'), appBundle.migrationsTs);
    await write(join(appSpaceDir, 'snapshot.json'), appBundle.snapshotJson);
    await write(join(initMigrationDir, 'migration.sql'), appBundle.initSql);
    await write(join(initMigrationDir, 'snapshot.json'), appBundle.kitSnapshotJson);
    await write(
      join(spacesDir, 'registry.generated.ts'),
      generateDrizzleSpacesRegistry([
        { spaceId: 'app', entryFile: 'space.ts', exportName: 'appSpace' },
      ]),
    );
    await write(
      join(scriptsDir, 'migrate.ts'),
      generateDrizzleMigrateScript({ configKey, engine }),
    );
    await write(
      join(scriptsDir, 'seed.ts'),
      generateDrizzleSeedScript({
        configKey,
        engine,
        modelName,
        tableName: appBundle.tableName,
      }),
    );

    const scaffoldResult: ScaffoldResult = {
      filesCreated,
      directoriesCreated,
      filesSkipped,
      totalOperations: filesCreated.length + directoriesCreated.length,
      durationMs: performance.now() - start,
    };

    return {
      scaffoldResult,
      workspaceDir,
      configKey,
      databaseName,
    };
  }
}

function rebaseLocalImportBase(localBase: string): string {
  const rebased = normalizePosix(`../../${localBase}`);
  return rebased.startsWith('./') || rebased.startsWith('../') || rebased.startsWith('/')
    ? rebased
    : `./${rebased}`;
}
