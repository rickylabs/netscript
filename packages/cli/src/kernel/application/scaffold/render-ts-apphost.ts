import { join } from '@std/path';
import type { NetScriptConfig } from '@netscript/aspire/types';
import { canonicalizeAspireOutputs } from '../../adapters/service/aspire-surface-inventory.ts';
import { PORT_RANGES } from '../../constants/port-ranges.ts';
import { SCAFFOLD_DEFAULTS } from '../../constants/scaffold/scaffold-defaults.ts';
import { SCAFFOLD_DIRS } from '../../constants/scaffold/scaffold-dirs.ts';
import { SCAFFOLD_FILES } from '../../constants/scaffold/scaffold-files.ts';
import type { ScaffoldResult } from '../../domain/core-types.ts';
import type { ValidatedInitOptions } from '../../domain/scaffold/scaffold-options.ts';
import { generateAppHostDenoJson } from '../../templates/aspire/generate-apphost-deno-json.ts';
import { generateTsAspireConfig } from '../../templates/aspire/generate-aspire-config.ts';
import {
  buildCacheBlock,
  buildDatabaseBlock,
  buildDefaultTools,
} from '../../templates/aspire/generate-appsettings.ts';
import { HelpersGeneratorPipeline } from '../../templates/aspire/helpers/helpers-generator-pipeline.ts';
import type { InitPipelineContext } from './context.ts';

export async function scaffoldTsAppHost(
  context: InitPipelineContext,
  options: ValidatedInitOptions,
): Promise<ScaffoldResult> {
  const start = performance.now();
  const filesCreated: string[] = [];
  const directoriesCreated: string[] = [];
  const filesSkipped: string[] = [];
  const targetPath = options.targetPath;

  // All TS AppHost files live here as a native Deno workspace member.
  const aspireDir = join(targetPath, SCAFFOLD_DIRS.ASPIRE_TS);
  await context.scaffolder.createDir(aspireDir);
  directoriesCreated.push(aspireDir);

  // 1. aspire.config.json (TS AppHost format)
  //
  // Pass the selected DB engine so the generator can declare the matching
  // Aspire Hosting NuGet (Postgres/MySql/etc.). Without it, `aspire restore`
  // produces an `.aspire/modules/aspire.mts` SDK that lacks `builder.addPostgres`
  // and friends — and the generated `.helpers/register-infrastructure.ts`
  // throws "is not a function" at apphost start.
  const aspireConfigContent = generateTsAspireConfig({
    dbEngine: options.dbEngine,
    cache: options.cache,
    cacheBackend: options.cacheBackend,
  });
  const aspireConfigPath = join(aspireDir, SCAFFOLD_FILES.ASPIRE_CONFIG);
  if (await context.scaffolder.writeFile(aspireConfigPath, aspireConfigContent, options.force)) {
    filesCreated.push(aspireConfigPath);
  } else {
    filesSkipped.push(aspireConfigPath);
  }

  // 2. aspire/deno.json — Native Deno TypeScript AppHost member config.
  //    Enrolled in root deno.json `workspace` so it shares root `nodeModulesDir`,
  //    `catalog`, and `unstable: [..., "sloppy-imports"]` with zero `aspire/node_modules/`.
  const appHostDenoJsonContent = generateAppHostDenoJson({
    dbEngines: [options.dbEngine],
    importMode: options.importMode,
    localBase: options.localBase,
    packagesAsWorkspaceMembers: context.packagesAsWorkspaceMembers(options),
  });
  const appHostDenoJsonPath = join(aspireDir, SCAFFOLD_FILES.DENO_JSON);
  if (
    await context.scaffolder.writeFile(appHostDenoJsonPath, appHostDenoJsonContent, options.force)
  ) {
    filesCreated.push(appHostDenoJsonPath);
  } else {
    filesSkipped.push(appHostDenoJsonPath);
  }

  // 3. .helpers/ directory (inside aspire/)
  const helpersDir = join(aspireDir, SCAFFOLD_DIRS.HELPERS);
  await context.scaffolder.createDir(helpersDir);
  directoriesCreated.push(helpersDir);

  // 5. Build NetScriptConfig for the helpers generator from validated options.
  //    Mirrors what appsettings.json contains after scaffoldRoot writes it.
  const services: NetScriptConfig['Services'] = {};
  if (options.includeExampleService && options.serviceName) {
    services[options.serviceName] = {
      Enabled: true,
      Runtime: 'deno',
      // No HostPort by default — Aspire allocates the host and target ports so
      // `aspire start --isolated` can run two workspaces at once (#952).
      ...(options.serviceHostPort ? { HostPort: options.serviceHostPort } : {}),
      Entrypoint: 'src/main.ts',
      Workdir: `${SCAFFOLD_DIRS.SERVICES}/${options.serviceName}`,
    };
  }

  const db = buildDatabaseBlock(
    options.dbEngine,
    options.name,
    options.databaseDriver ?? 'prisma',
  );
  const databases: NetScriptConfig['Databases'] = db
    ? {
      [db.key]: {
        Enabled: true,
        Persistent: db.block.Persistent ?? false,
        ...(db.block.Engine === 'Mssql' && options.databaseDriver !== 'drizzle'
          ? { ImageTag: '2022-latest' }
          : {}),
        ...db.block,
      },
    }
    : {};
  const primaryDatabase = db?.key;

  const cache = options.cache ? buildCacheBlock(options.cacheBackend) : undefined;
  const caches: NetScriptConfig['Cache'] = cache
    ? {
      [cache.key]: {
        Enabled: true,
        ...cache.block,
      },
    }
    : {};

  const initConfig: NetScriptConfig = {
    Name: options.name,
    Version: SCAFFOLD_DEFAULTS.VERSION,
    ...(primaryDatabase ? { PrimaryDatabase: primaryDatabase } : {}),
    ...(cache ? { PrimaryCache: cache.key } : {}),
    Otel: {
      HttpEndpoint: `http://localhost:${PORT_RANGES.OTEL_COLLECTOR}`,
      Protocol: 'http/protobuf',
    },
    Defaults: {
      Deno: {
        Permissions: ['--allow-net', '--allow-env', '--allow-read', '--allow-sys'],
        WatchMode: false,
      },
    },
    Services: services,
    Apps: {
      [options.appName]: {
        Enabled: true,
        Runtime: 'deno',
        Type: 'app' as const,
        WatchMode: false,
        // No HostPort — see the Services block above (#952).
        RequiresKv: false,
        ...(options.includeExampleService && options.serviceName
          ? { ServiceReferences: [options.serviceName] }
          : {}),
      },
    },
    Plugins: {},
    BackgroundProcessors: {},
    Databases: databases,
    Cache: caches,
    Tools: buildDefaultTools(primaryDatabase, options.databaseDriver ?? 'prisma'),
  };

  // 6. Run helpers generator pipeline → apphost.mts + .helpers/*.mts
  //    configPath is relative to `apphost.mts`'s location — which is inside
  //    `aspire/`, so we need to walk one level up to hit the root
  //    `appsettings.json` written by `scaffoldRoot()`.
  const helpersPipeline = new HelpersGeneratorPipeline(context.templateAdapter);
  const generatedFiles = await helpersPipeline.execute({
    config: initConfig,
    configPath: `../${SCAFFOLD_FILES.APPSETTINGS}`, // '../appsettings.json'
    generateAppHost: true,
    databaseDriver: options.databaseDriver,
  });

  // 7. Write all generated files under aspire/ (apphost.mts + .helpers/*.mts)
  const canonicalFiles = await canonicalizeAspireOutputs(
    targetPath,
    generatedFiles,
    context.formatter,
  );
  for (const file of canonicalFiles) {
    const filePath = join(targetPath, file.path);
    if (await context.scaffolder.writeFile(filePath, file.content, options.force)) {
      filesCreated.push(filePath);
    } else {
      filesSkipped.push(filePath);
    }
  }

  return {
    filesCreated,
    directoriesCreated,
    filesSkipped,
    totalOperations: filesCreated.length + directoriesCreated.length,
    durationMs: performance.now() - start,
  };
}
