/**
 * @module kernel/adapters/database/adoption/workspace/workspace-files
 *
 * Writes the text of the files that `db adopt` puts into a workspace.
 */

import { basename, join } from '@std/path';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { generateDrizzleConfig } from '../../../../templates/drizzle/generate-drizzle-config.ts';
import { generateAdoptedSeedScript } from '../../../../templates/drizzle/generate-adopted-seed-script.ts';
import {
  generateDrizzleAppSpaceBundle,
  generateDrizzleDatabaseDenoJson,
  generateDrizzleDatabaseFacadeMod,
  generateDrizzleDatabaseRegistry,
  generateDrizzleEngineMod,
  generateDrizzleMigrateScript,
  generateDrizzleSeedScript,
  generateDrizzleSpacesRegistry,
} from '../../../../templates/drizzle/generate-drizzle-workspace.ts';
import type { WorkspaceFile } from './file-changes.ts';

/** Generated parts of the space `public`. */
export interface PublicSpaceFiles {
  readonly schema: string;
  readonly dto: string;
  readonly snapshot: string;
  readonly migration: { readonly id: string; readonly sql: string; readonly kitSnapshot: string };
}

const PUBLIC_SPACE = `import { defineDbSpace } from '@netscript/database-drizzle-postgres';
import * as schema from './schema.ts';
import { migrations } from './migrations.generated.ts';

export const appSpace = defineDbSpace('public', {
  adoptPublic: true,
  schema,
  migrations,
  dependsOn: [],
  rls: { enabled: false },
});
`;

async function readJson(path: string): Promise<Record<string, unknown> | undefined> {
  try {
    return JSON.parse(await Deno.readTextFile(path)) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
}

function jsonFile(path: string, value: unknown): WorkspaceFile {
  return { path, content: `${JSON.stringify(value, null, 2)}\n` };
}

async function publicSpaceFiles(
  spacesDir: string,
  space: PublicSpaceFiles,
): Promise<readonly WorkspaceFile[]> {
  const dir = join(spacesDir, 'public');
  const { id, sql, kitSnapshot } = space.migration;
  const migrations = JSON.stringify([{ id, sql, digest: await migrationDigest(sql) }], null, 2);
  return [
    { path: join(dir, 'schema.ts'), content: space.schema },
    { path: join(dir, 'dto.ts'), content: space.dto },
    { path: join(dir, 'migrations', id, 'migration.sql'), content: sql },
    { path: join(dir, 'migrations', id, 'snapshot.json'), content: kitSnapshot },
    {
      path: join(dir, 'migrations.generated.ts'),
      content: '// deno-fmt-ignore-file\n' +
        "import type { SpaceMigration } from '@netscript/database-drizzle';\n\n" +
        `export const migrations: readonly SpaceMigration[] = ${migrations};\n`,
    },
    { path: join(dir, 'snapshot.json'), content: space.snapshot },
    { path: join(dir, 'space.ts'), content: PUBLIC_SPACE },
  ];
}

const STARTER_MODEL = 'ExampleRecord';

async function starterSpaceFiles(
  spacesDir: string,
): Promise<{ readonly tableName: string; readonly files: readonly WorkspaceFile[] }> {
  const dir = join(spacesDir, 'app');
  const bundle = await generateDrizzleAppSpaceBundle({ modelName: STARTER_MODEL });
  const init = join(dir, 'migrations', '0001_init');
  return {
    tableName: bundle.tableName,
    files: [
      { path: join(dir, 'schema.ts'), content: bundle.schemaTs },
      { path: join(dir, 'dto.ts'), content: bundle.dtoTs },
      { path: join(dir, 'space.ts'), content: bundle.spaceTs },
      { path: join(dir, 'migrations.generated.ts'), content: bundle.migrationsTs },
      { path: join(dir, 'snapshot.json'), content: bundle.snapshotJson },
      { path: join(init, 'migration.sql'), content: bundle.initSql },
      { path: join(init, 'snapshot.json'), content: bundle.kitSnapshotJson },
    ],
  };
}

async function settingsFiles(
  projectRoot: string,
  target: string,
): Promise<{ readonly projectName: string; readonly files: readonly WorkspaceFile[] }> {
  const files: WorkspaceFile[] = [];
  const appsettingsPath = join(projectRoot, 'appsettings.json');
  const appsettings = await readJson(appsettingsPath);
  const settings = (appsettings?.NetScript ?? {}) as Record<string, unknown>;
  if (appsettings) {
    const databases = (settings.Databases ?? {}) as Record<string, Record<string, unknown>>;
    if (databases[target]) {
      databases[target] = {
        ...databases[target],
        AutoMigrate: databases[target].AutoMigrate ?? 'on-start',
        AutoSeed: databases[target].AutoSeed ?? 'on-empty',
        RoleScoped: databases[target].RoleScoped ?? true,
      };
    }
    const tools = (settings.Tools ?? {}) as Record<string, unknown>;
    delete tools['prisma-studio'];
    files.push(
      jsonFile(appsettingsPath, { ...appsettings, NetScript: { ...settings, Tools: tools } }),
    );
  }

  const denoPath = join(projectRoot, 'deno.json');
  const denoJson = await readJson(denoPath);
  const tasks = denoJson?.tasks as Record<string, unknown> | undefined;
  if (tasks && /prisma/i.test(String(tasks['db:generate'] ?? ''))) {
    files.push(jsonFile(denoPath, {
      ...denoJson,
      tasks: { ...tasks, 'db:generate': 'deno task --cwd database/postgres db:generate' },
    }));
  }
  const projectName = typeof settings.Name === 'string' && settings.Name
    ? settings.Name
    : basename(projectRoot) || 'app';
  return { projectName, files };
}

/**
 * Collect every file of the converted workspace.
 *
 * @param options Project root, target key, and the space `public`. Without that space, the workspace
 *   gets the starter space `app`.
 */
export async function buildWorkspaceFiles(options: {
  readonly projectRoot: string;
  readonly target: string;
  readonly publicSpace?: PublicSpaceFiles;
}): Promise<readonly WorkspaceFile[]> {
  const { projectRoot, target: configKey, publicSpace } = options;
  const workspaceDir = join(projectRoot, 'database', 'postgres');
  const spacesDir = join(workspaceDir, 'spaces');
  const spaceDir = publicSpace ? 'public' : 'app';
  const { projectName, files: settings } = await settingsFiles(projectRoot, configKey);
  const starter = publicSpace ? undefined : await starterSpaceFiles(spacesDir);
  return [
    {
      path: join(workspaceDir, 'drizzle.config.ts'),
      content: generateDrizzleConfig({ configKey }),
    },
    ...(publicSpace ? await publicSpaceFiles(spacesDir, publicSpace) : starter!.files),
    {
      path: join(spacesDir, 'registry.generated.ts'),
      content: generateDrizzleSpacesRegistry([
        { spaceId: spaceDir, entryFile: 'space.ts', exportName: 'appSpace' },
      ]),
    },
    {
      path: join(workspaceDir, 'deno.json'),
      content: generateDrizzleDatabaseDenoJson({
        projectName,
        configKey,
        importMode: 'jsr',
        spaceDir,
      }),
    },
    { path: join(workspaceDir, 'mod.ts'), content: generateDrizzleEngineMod(configKey, spaceDir) },
    {
      path: join(workspaceDir, 'scripts', 'migrate.ts'),
      content: generateDrizzleMigrateScript({ configKey, spaceDir }),
    },
    {
      path: join(workspaceDir, 'scripts', 'seed.ts'),
      content: starter
        ? generateDrizzleSeedScript({
          configKey,
          modelName: STARTER_MODEL,
          tableName: starter.tableName,
          spaceDir,
        })
        : generateAdoptedSeedScript({ configKey }),
    },
    {
      path: join(projectRoot, 'database', 'registry.ts'),
      content: generateDrizzleDatabaseRegistry(configKey),
    },
    { path: join(projectRoot, 'database', 'mod.ts'), content: generateDrizzleDatabaseFacadeMod() },
    ...settings,
  ];
}
