/**
 * @module kernel/adapters/database/drizzle/drizzle-scaffolder
 *
 * Scaffolds a PostgreSQL 18 Drizzle workspace under `database/postgres/`
 * plus `database/registry.ts` and `database/mod.ts`.
 */

import { join } from '@std/path';
import { normalize as normalizePosix } from '@std/path/posix';
import { DbError } from '@netscript/database/contracts';

import { SCAFFOLD_DIRS } from '../../../constants/scaffold/scaffold-dirs.ts';
import { SCAFFOLD_FILES } from '../../../constants/scaffold/scaffold-files.ts';
import type { ScaffoldResult } from '../../../domain/core-types.ts';
import type { DatabaseScaffoldOptions, DatabaseScaffoldResult } from '../../../domain/db-engine.ts';
import type { FileSystemPort } from '../../../ports/file-system-port.ts';
import type { ScaffolderPort } from '../../../ports/template-port.ts';
import { deriveContainerDbResourceName } from '../../../templates/aspire/generate-appsettings.ts';
import { generateDrizzleConfig } from '../../../templates/drizzle/generate-drizzle-config.ts';
import {
  generateDrizzleAppSpaceBundle,
  generateDrizzleDatabaseDenoJson,
  generateDrizzleDatabaseFacadeMod,
  generateDrizzleDatabaseRegistry,
  generateDrizzleEngineMod,
  generateDrizzleMigrateScript,
  generateDrizzleSeedScript,
} from '../../../templates/drizzle/generate-drizzle-workspace.ts';

/** Creates a PostgreSQL 18 Drizzle database workspace. */
export class DrizzleScaffolder {
  constructor(
    private readonly scaffolder: ScaffolderPort,
    private readonly fs: FileSystemPort,
  ) {}

  /** Scaffold all Drizzle PG 18 files for a project. */
  async scaffold(options: DatabaseScaffoldOptions): Promise<DatabaseScaffoldResult> {
    const start = performance.now();
    if (options.engine !== 'postgres') {
      throw new DbError('db.capability.unsupported', {
        target: options.configKey ?? options.engine,
      });
    }

    const configKey = options.configKey ?? 'main';
    const databaseName = configKey === 'main' || configKey === 'postgres'
      ? deriveContainerDbResourceName(options.projectName)
      : deriveContainerDbResourceName(options.projectName, configKey);
    const modelName = options.modelName ?? 'ExampleRecord';
    const overwrite = options.overwrite ?? false;

    const databaseRoot = join(options.targetPath, SCAFFOLD_DIRS.DATABASE);
    const workspaceDir = join(databaseRoot, 'postgres');
    const spacesDir = join(workspaceDir, 'spaces');
    const appSpaceDir = join(spacesDir, 'app');
    const scriptsDir = join(workspaceDir, 'scripts');

    const filesCreated: string[] = [];
    const filesSkipped: string[] = [];
    const directoriesCreated: string[] = [];

    for (const dir of [databaseRoot, workspaceDir, spacesDir, appSpaceDir, scriptsDir]) {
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

    const appBundle = await generateDrizzleAppSpaceBundle({ modelName });

    await write(join(databaseRoot, 'registry.ts'), generateDrizzleDatabaseRegistry(configKey));
    await write(join(databaseRoot, SCAFFOLD_FILES.MOD), generateDrizzleDatabaseFacadeMod());
    await write(
      join(workspaceDir, SCAFFOLD_FILES.DENO_JSON),
      generateDrizzleDatabaseDenoJson({
        projectName: options.projectName,
        configKey,
        importMode: options.importMode,
        localBase,
      }),
    );
    await write(join(workspaceDir, SCAFFOLD_FILES.MOD), generateDrizzleEngineMod(configKey));
    await write(
      join(workspaceDir, 'drizzle.config.ts'),
      generateDrizzleConfig({ configKey }),
    );
    await write(join(appSpaceDir, 'schema.ts'), appBundle.schemaTs);
    await write(join(appSpaceDir, 'dto.ts'), appBundle.dtoTs);
    await write(join(appSpaceDir, 'space.ts'), appBundle.spaceTs);
    await write(join(appSpaceDir, 'migrations.generated.ts'), appBundle.migrationsTs);
    await write(join(appSpaceDir, 'snapshot.json'), appBundle.snapshotJson);
    await write(
      join(scriptsDir, 'migrate.ts'),
      generateDrizzleMigrateScript({ configKey }),
    );
    await write(
      join(scriptsDir, 'seed.ts'),
      generateDrizzleSeedScript({
        configKey,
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
