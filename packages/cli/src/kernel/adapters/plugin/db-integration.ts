/**
 * @module infra/plugin/db-integration
 *
 * Composition layer between plugin scaffolding and Drizzle database spaces.
 */

import { basename, join } from '@std/path';
import type { GeneratedSourceFormatterPort } from '../../ports/generated-source-formatter-port.ts';

import { SCAFFOLD_DIRS } from '../../constants/scaffold/scaffold-dirs.ts';
import { SCAFFOLD_FILES } from '../../constants/scaffold/scaffold-files.ts';
import { ScaffoldValidationError } from '../../domain/errors.ts';
import type { FileSystemPort } from '../../ports/file-system-port.ts';
import type { PackageSourceMode } from '../../domain/scaffold/scaffold-options.ts';
import type { ScaffolderPort, TemplatePort } from '../../ports/template-port.ts';
import { DbEngineRegistry } from '../../application/registries/db-engine-registry.ts';
import { buildSpaceSnapshotJson } from '../database/drizzle/control-plane-adapter.ts';
import { parseMigrationsModule } from '../database/drizzle/fast-schema-parser.ts';
import { DatabaseScaffolder } from '../database/scaffolder.ts';
import { DatabaseWorkspaceMutator } from '../database/workspace-mutator.ts';
import { DbWorkspaceResolver, findConfiguredDatabase } from '../database/workspace-resolver.ts';
import type {
  DatabaseScaffoldResult,
  DbEngine,
  DiscoveredDatabase,
} from '../../domain/db-engine.ts';
import type {
  PluginDbDetectionResult,
  PluginKindProvider,
  PluginSchemaCopyResult,
} from '../../domain/plugin-kind.ts';
import {
  type DrizzleSpaceRegistryEntry,
  generateDrizzleSpacesRegistry,
} from '../../templates/drizzle/generate-drizzle-workspace.ts';

const DRIZZLE_SPACE_FILE_NAMES = [
  'dto.ts',
  'migrations.generated.ts',
  'schema.ts',
  'space.generated.ts',
  'space.ts',
] as const;

const RESERVED_SPACE_IDS = new Set(['app', 'public']);

/** CLI flags that affect plugin database resolution. */
export interface PluginDbFlags {
  /** Explicit database engine or configured DB key to target. */
  readonly db?: string;
  /** Explicitly disable DB wiring for this plugin. */
  readonly noDb?: boolean;
}

/** Project/package options needed when provisioning a database from plugin install. */
export interface PluginDbProvisioningOptions {
  /** Project name used for generated package names and DB resource names. */
  readonly projectName: string;
  /** Import mode used by the target project. */
  readonly importMode: PackageSourceMode;
  /** Local import base when `importMode` is `local`. */
  readonly localBase?: string;
  /** Whether existing generated DB files may be overwritten. */
  readonly overwrite?: boolean;
}

/** Adapter dependencies used by DB provisioning. */
export interface PluginDbProvisioningAdapters {
  /** Scaffold file writer abstraction. */
  readonly scaffolder: ScaffolderPort;
  /** Filesystem abstraction. */
  readonly fs: FileSystemPort;
  /** Template renderer. */
  readonly templateAdapter: TemplatePort;
  /** Canonical formatter supplied by the command composition root. */
  readonly formatter: GeneratedSourceFormatterPort;
}

/** Package-resolved Drizzle space file supplied by a plugin source adapter. */
export interface ResolvedPluginSchemaFragment {
  readonly path: string;
  readonly content: string;
}

/** Schema source and validation options for plugin database integration. */
export interface PluginSchemaCopyOptions {
  readonly overwrite?: boolean;
  readonly packageFragments?: readonly ResolvedPluginSchemaFragment[];
  readonly schemaDeclared?: boolean;
  readonly packageSearchPath?: string;
}

/** Detect whether a plugin needs a database and which database it should target. */
export async function detectPluginDbRequirement(
  projectRoot: string,
  provider: PluginKindProvider,
  flags: PluginDbFlags,
  fs: FileSystemPort,
  registry: DbEngineRegistry = new DbEngineRegistry(),
): Promise<PluginDbDetectionResult> {
  if (flags.noDb) {
    return noDatabaseRequired();
  }

  const explicitDb = flags.db?.trim();
  const requiresDb = explicitDb !== undefined && explicitDb.length > 0 ||
    provider.defaultRequiresDb;
  if (!requiresDb) {
    return noDatabaseRequired();
  }

  const databases = await discoverDatabases(projectRoot, fs);

  if (explicitDb !== undefined && explicitDb.length > 0) {
    return resolveExplicitDatabase(explicitDb, databases, registry);
  }

  if (databases.length > 0) {
    const primaryDatabase = await readPrimaryDatabase(projectRoot, fs);
    const enabled = databases.filter((database) => database.enabled);
    const target = enabled.find((database) => database.configKey === primaryDatabase) ??
      enabled[0] ??
      databases[0];
    return {
      requiresDb: true,
      dbExists: true,
      targetConfigKey: target.configKey,
      targetEngine: target.engine,
      needsProvisioning: false,
    };
  }

  return {
    requiresDb: true,
    dbExists: false,
    targetConfigKey: 'main',
    targetEngine: 'postgres',
    needsProvisioning: true,
  };
}

/** Provision a Drizzle database workspace when detection determined one is required. */
export async function provisionDatabaseIfNeeded(
  projectRoot: string,
  detection: PluginDbDetectionResult,
  options: PluginDbProvisioningOptions,
  adapters: PluginDbProvisioningAdapters,
  registry: DbEngineRegistry = new DbEngineRegistry(),
): Promise<DatabaseScaffoldResult | null> {
  if (!detection.needsProvisioning || !detection.targetEngine) {
    return null;
  }

  const provider = registry.get(detection.targetEngine);
  const configKey = detection.targetConfigKey ?? 'main';
  const dbScaffolder = new DatabaseScaffolder(
    adapters.scaffolder,
    adapters.fs,
    adapters.templateAdapter,
    registry,
  );
  const result = await dbScaffolder.scaffold({
    projectName: options.projectName,
    targetPath: projectRoot,
    engine: detection.targetEngine,
    driver: 'drizzle',
    configKey,
    importMode: options.importMode,
    localBase: options.localBase,
    overwrite: options.overwrite,
  });

  const mutator = new DatabaseWorkspaceMutator(
    adapters.fs,
    adapters.scaffolder,
    adapters.templateAdapter,
    adapters.formatter,
  );
  await mutator.addDatabaseToAppsettings(projectRoot, {
    configKey,
    engine: detection.targetEngine,
    driver: 'drizzle',
    databaseName: result.databaseName,
  });
  await mutator.addDatabaseWorkspaceMember(projectRoot, provider.dirName);
  await mutator.regenerateDatabaseFacade(projectRoot);
  await mutator.regenerateAspireConfig(projectRoot);

  return result;
}

/** Copy a single plugin Drizzle space file into the selected root database workspace. */
export async function copyPluginSchemaToRootDb(
  projectRoot: string,
  pluginName: string,
  detection: PluginDbDetectionResult,
  adapters: Pick<PluginDbProvisioningAdapters, 'fs' | 'scaffolder'>,
  options: PluginSchemaCopyOptions = {},
  registry: DbEngineRegistry = new DbEngineRegistry(),
): Promise<PluginSchemaCopyResult | null> {
  const results = await copyPluginSchemasToRootDb(
    projectRoot,
    pluginName,
    detection,
    adapters,
    options,
    registry,
  );
  return results[0] ?? null;
}

/**
 * Install plugin Drizzle space contributions into `database/<engine>/spaces/<spaceId>/`,
 * emit canonical `snapshot.json`, verify space ownership, and regenerate
 * `database/<engine>/spaces/registry.generated.ts`.
 */
export async function copyPluginSchemasToRootDb(
  projectRoot: string,
  pluginName: string,
  detection: PluginDbDetectionResult,
  adapters: Pick<PluginDbProvisioningAdapters, 'fs' | 'scaffolder'>,
  options: PluginSchemaCopyOptions = {},
  registry: DbEngineRegistry = new DbEngineRegistry(),
): Promise<readonly PluginSchemaCopyResult[]> {
  if (!detection.requiresDb || !detection.targetEngine) {
    return [];
  }

  const engine = detection.targetEngine;
  const provider = registry.get(engine);
  const dialectDir = engine === 'turso' ? 'sqlite' : engine;
  const sourceRoot = join(
    projectRoot,
    SCAFFOLD_DIRS.PLUGINS,
    pluginName,
    SCAFFOLD_DIRS.DATABASE,
  );

  const fragments = await collectDrizzleSpaceFragments(
    options.packageFragments ?? [],
    sourceRoot,
    dialectDir,
    adapters.fs,
  );

  const spaceEntry = fragments.find((fragment) => {
    const file = basename(fragment.path);
    return file === 'space.generated.ts' || file === 'space.ts';
  });

  if (!spaceEntry) {
    if (options.schemaDeclared === true) {
      const searchedPaths = [
        join(sourceRoot, dialectDir).replaceAll('\\', '/'),
        sourceRoot.replaceAll('\\', '/'),
        options.packageSearchPath,
      ].filter((path): path is string => path !== undefined);
      throw new ScaffoldValidationError(
        `Plugin "${pluginName}" declares database migrations, but no Drizzle space files resolved for engine "${engine}".`,
        { pluginName, engine, searchedPaths },
      );
    }
    return [];
  }

  const spaceId = extractSpaceId(spaceEntry.content);
  if (!spaceId || RESERVED_SPACE_IDS.has(spaceId)) {
    throw new ScaffoldValidationError(
      `Plugin "${pluginName}" space descriptor "${spaceEntry.path}" must declare a valid non-reserved defineDbSpace("<spaceId>", ...) identifier.`,
      { pluginName, path: spaceEntry.path, spaceId },
    );
  }

  const spacesRoot = join(projectRoot, SCAFFOLD_DIRS.DATABASE, provider.dirName, 'spaces');
  const targetSpaceDir = join(spacesRoot, spaceId);
  const ownerPath = join(targetSpaceDir, '.owner.json');
  if (await adapters.fs.exists(ownerPath)) {
    const existingOwner = readSpaceOwner(await adapters.fs.readFile(ownerPath));
    if (existingOwner && existingOwner !== pluginName) {
      throw new ScaffoldValidationError(
        `Drizzle space "${spaceId}" in database/${provider.dirName} is already owned by plugin "${existingOwner}".`,
        { pluginName, existingOwner, spaceId, engine },
      );
    }
  }

  await adapters.fs.createDir(targetSpaceDir);
  const overwrite = options.overwrite ?? false;
  const results: PluginSchemaCopyResult[] = [];
  let migrationsSource: string | undefined;

  for (const fragment of fragments) {
    const fileName = basename(fragment.path);
    const targetPath = join(targetSpaceDir, fileName);
    const preparedContent = prepareSpaceFragmentForEngine(engine, fileName, fragment.content);
    const written = await adapters.scaffolder.writeFile(targetPath, preparedContent, overwrite);
    if (fileName === 'migrations.generated.ts') {
      migrationsSource = preparedContent;
    }
    results.push({
      sourcePath: fragment.path,
      targetPath,
      written,
      spaceId,
      engine,
    });
  }

  if (migrationsSource !== undefined) {
    const parsedMigrations = parseMigrationsModule(migrationsSource);
    const combinedSql = parsedMigrations.map((entry) => entry.sql).join('\n');
    const snapshotJson = buildSpaceSnapshotJson(spaceId, engine, combinedSql);
    await adapters.scaffolder.writeFile(join(targetSpaceDir, 'snapshot.json'), snapshotJson, true);
  }

  await adapters.scaffolder.writeFile(
    ownerPath,
    `${JSON.stringify({ pluginName, spaceId }, null, 2)}\n`,
    true,
  );

  await regenerateDrizzleSpacesRegistry(
    projectRoot,
    provider.dirName,
    adapters.fs,
    adapters.scaffolder,
  );

  return results;
}

/**
 * Scan `database/<engineDirName>/spaces/` and regenerate
 * `database/<engineDirName>/spaces/registry.generated.ts` cleanly.
 */
export async function regenerateDrizzleSpacesRegistry(
  projectRoot: string,
  engineDirName: string,
  fs: FileSystemPort,
  scaffolder?: ScaffolderPort,
): Promise<boolean> {
  const spacesRoot = join(projectRoot, SCAFFOLD_DIRS.DATABASE, engineDirName, 'spaces');
  if (!(await fs.exists(spacesRoot))) {
    return false;
  }

  const entries: DrizzleSpaceRegistryEntry[] = [];
  for (const entry of await fs.readDir(spacesRoot)) {
    if (!entry.isDirectory) continue;
    const spaceDir = join(spacesRoot, entry.name);
    if (await fs.exists(join(spaceDir, 'space.ts'))) {
      const source = await fs.readFile(join(spaceDir, 'space.ts'));
      const exportName = /\bexport\s+const\s+appSpace\b/.test(source) ? 'appSpace' : 'space';
      entries.push({
        spaceId: entry.name,
        entryFile: 'space.ts',
        exportName,
      });
    } else if (await fs.exists(join(spaceDir, 'space.generated.ts'))) {
      entries.push({
        spaceId: entry.name,
        entryFile: 'space.generated.ts',
        exportName: 'space',
      });
    }
  }

  if (entries.length === 0) {
    return false;
  }

  const registryPath = join(spacesRoot, 'registry.generated.ts');
  const content = generateDrizzleSpacesRegistry(entries);
  if (scaffolder) {
    await scaffolder.writeFile(registryPath, content, true);
  } else {
    await fs.writeFile(registryPath, content);
  }
  return true;
}

async function collectDrizzleSpaceFragments(
  packageFragments: readonly ResolvedPluginSchemaFragment[],
  sourceRoot: string,
  dialectDir: string,
  fs: FileSystemPort,
): Promise<readonly ResolvedPluginSchemaFragment[]> {
  if (packageFragments.length > 0) {
    return packageFragments.filter((fragment) =>
      (DRIZZLE_SPACE_FILE_NAMES as readonly string[]).includes(basename(fragment.path))
    );
  }

  for (const candidateDir of [join(sourceRoot, dialectDir), sourceRoot]) {
    if (!(await fs.exists(candidateDir))) continue;
    const found: ResolvedPluginSchemaFragment[] = [];
    for (const fileName of DRIZZLE_SPACE_FILE_NAMES) {
      const fullPath = join(candidateDir, fileName);
      if (!(await fs.exists(fullPath))) continue;
      found.push({
        path: fullPath.replaceAll('\\', '/'),
        content: await fs.readFile(fullPath),
      });
    }
    if (
      found.some((f) =>
        basename(f.path) === 'space.generated.ts' || basename(f.path) === 'space.ts'
      )
    ) {
      return found;
    }
  }
  return [];
}

function extractSpaceId(spaceSource: string): string | undefined {
  return /defineDbSpace\s*\(\s*['"]([a-zA-Z_][a-zA-Z0-9_]*)['"]/.exec(spaceSource)?.[1];
}

function prepareSpaceFragmentForEngine(
  engine: DbEngine,
  fileName: string,
  content: string,
): string {
  if (engine !== 'turso') return content;
  if (fileName !== 'space.generated.ts' && fileName !== 'space.ts') return content;
  return content.replace(/\bdialect\s*:\s*(['"])sqlite\1/g, 'dialect: $1turso$1');
}

function readSpaceOwner(raw: string): string | undefined {
  try {
    const parsed = JSON.parse(raw) as unknown;
    const owner = asRecord(parsed).pluginName;
    return typeof owner === 'string' && owner.length > 0 ? owner : undefined;
  } catch {
    return undefined;
  }
}

async function discoverDatabases(
  projectRoot: string,
  fs: FileSystemPort,
): Promise<readonly DiscoveredDatabase[]> {
  const resolver = new DbWorkspaceResolver(fs);
  try {
    return await resolver.discoverDatabases(projectRoot);
  } catch (error: unknown) {
    if (error instanceof ScaffoldValidationError) {
      return [];
    }
    throw error;
  }
}

function resolveExplicitDatabase(
  explicitDb: string,
  databases: readonly DiscoveredDatabase[],
  registry: DbEngineRegistry,
): PluginDbDetectionResult {
  const existing = findConfiguredDatabase(databases, explicitDb);
  if (existing) {
    return {
      requiresDb: true,
      dbExists: true,
      targetConfigKey: existing.configKey,
      targetEngine: existing.engine,
      needsProvisioning: false,
    };
  }

  const engine = explicitDb.toLowerCase() as DbEngine;
  if (!registry.has(engine)) {
    throw new ScaffoldValidationError(`Unsupported database engine or target: ${explicitDb}`, {
      target: explicitDb,
      supportedEngines: registry.engines(),
      configuredDatabases: databases.map((database) => database.configKey),
    });
  }

  const matchingByEngine = databases.filter((database) => database.engine === engine);
  if (matchingByEngine.length > 1) {
    const matchingKeys = matchingByEngine.map((database) => database.configKey);
    throw new ScaffoldValidationError(
      `Multiple "${engine}" databases are configured (${matchingKeys.join(', ')}). ` +
        'Specify an explicit target key with --db <configKey>.',
      {
        target: explicitDb,
        engine,
        matchingDatabases: matchingKeys,
      },
    );
  }

  return {
    requiresDb: true,
    dbExists: false,
    targetConfigKey: databases.length === 0 ? 'main' : engine,
    targetEngine: engine,
    needsProvisioning: true,
  };
}

async function readPrimaryDatabase(
  projectRoot: string,
  fs: FileSystemPort,
): Promise<string | null> {
  const appsettingsPath = join(projectRoot, SCAFFOLD_FILES.APPSETTINGS);
  if (!(await fs.exists(appsettingsPath))) {
    return null;
  }

  const parsed = JSON.parse(await fs.readFile(appsettingsPath)) as unknown;
  const primaryDatabase = asRecord(asRecord(parsed).NetScript).PrimaryDatabase;
  return typeof primaryDatabase === 'string' ? primaryDatabase : null;
}

function noDatabaseRequired(): PluginDbDetectionResult {
  return {
    requiresDb: false,
    dbExists: false,
    targetConfigKey: null,
    targetEngine: null,
    needsProvisioning: false,
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}
