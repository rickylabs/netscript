import { join } from '@std/path';

import { DbEngineRegistry } from '../../../../kernel/application/registries/db-engine-registry.ts';
import type { DatabaseDriver, DbEngine } from '../../../../kernel/domain/db-engine.ts';
import { SCAFFOLD_FILES } from '../../../../kernel/constants/scaffold/scaffold-files.ts';
import { ScaffoldValidationError } from '../../../../kernel/domain/errors.ts';
import type { FileSystemPort } from '../../../../kernel/ports/file-system-port.ts';
import type { DbAddPlan, DbAddRequest } from '../../../domain/db-add-plan.ts';

/** Dependencies used while planning a database-add flow. */
export interface PlanDbAddDependencies {
  /** Filesystem used to read project metadata. */
  readonly fs: FileSystemPort;

  /** Engine provider registry. */
  readonly registry?: DbEngineRegistry;
}

/** Resolve and validate the database-add request before writing files. */
export async function planDbAdd(
  request: DbAddRequest,
  dependencies: PlanDbAddDependencies,
): Promise<DbAddPlan> {
  const registry = dependencies.registry ?? new DbEngineRegistry();
  const engine = parseDbEngine(request.engine, registry);
  const rawDriver = request.driver as string | undefined;
  if (rawDriver !== undefined && rawDriver !== 'drizzle') {
    throw new ScaffoldValidationError(
      rawDriver === 'prisma'
        ? 'Prisma scaffolding has been removed. NetScript scaffolds Drizzle ORM v1 by default; use `netscript db adopt` to migrate an existing Prisma database.'
        : `Unsupported database driver: ${rawDriver}`,
      { driver: rawDriver },
    );
  }
  const driver: DatabaseDriver = 'drizzle';
  const legacyPrismaEngines = await detectLegacyPrismaWorkspaces(
    dependencies.fs,
    request.projectRoot,
    registry,
  );
  if (legacyPrismaEngines.length > 0) {
    throw new ScaffoldValidationError(
      `Legacy Prisma database workspace detected (${legacyPrismaEngines.join(', ')}). ` +
        'Run `netscript db adopt` to migrate existing Prisma databases to Drizzle ORM v1 before running `netscript db add`.',
      { legacyPrismaEngines },
    );
  }
  const provider = registry.get(engine);
  const { projectName, existingKeys } = await readProjectMetadata(
    dependencies.fs,
    request.projectRoot,
  );
  const configKey = request.configKey ??
    (existingKeys.length === 0 ? 'main' : provider.engine);
  if (existingKeys.includes(configKey)) {
    throw new ScaffoldValidationError(`Database "${configKey}" already exists.`, {
      configKey,
    });
  }

  return {
    engine,
    driver,
    configKey,
    projectName,
    projectRoot: request.projectRoot,
    overwrite: request.overwrite,
  };
}

function parseDbEngine(engineRaw: string, registry: DbEngineRegistry): DbEngine {
  const engine = engineRaw.toLowerCase() as DbEngine;
  if (!registry.has(engine)) {
    throw new ScaffoldValidationError(`Unsupported database engine: ${engineRaw}`, {
      supportedEngines: registry.engines(),
    });
  }
  return engine;
}

async function readProjectMetadata(
  fs: FileSystemPort,
  projectRoot: string,
): Promise<{ readonly projectName: string; readonly existingKeys: readonly string[] }> {
  const appsettingsPath = join(projectRoot, SCAFFOLD_FILES.APPSETTINGS);
  if (await fs.exists(appsettingsPath)) {
    const parsed = JSON.parse(await fs.readFile(appsettingsPath)) as unknown;
    const netScript = asRecord(asRecord(parsed).NetScript);
    const name = typeof netScript.Name === 'string'
      ? netScript.Name
      : projectRoot.split(/[\\/]/).pop() ?? 'app';
    const existingKeys = Object.keys(asRecord(netScript.Databases));
    return { projectName: name, existingKeys };
  }
  return {
    projectName: projectRoot.split(/[\\/]/).pop() ?? 'app',
    existingKeys: [],
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

async function detectLegacyPrismaWorkspaces(
  fs: FileSystemPort,
  projectRoot: string,
  registry: DbEngineRegistry,
): Promise<readonly string[]> {
  const legacy: string[] = [];
  for (const engine of registry.engines()) {
    const provider = registry.get(engine);
    const engineRoot = join(projectRoot, 'database', provider.dirName);
    const prismaSchema = join(engineRoot, 'schema', 'schema.prisma');
    const drizzleSpaces = join(engineRoot, 'spaces');
    if (await fs.exists(prismaSchema) && !(await fs.exists(drizzleSpaces))) {
      legacy.push(provider.dirName);
    }
  }
  return legacy;
}
