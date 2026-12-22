/**
 * @module
 *
 * Generator for `.helpers/register-infrastructure.mts` — registers databases
 * and caches with the Aspire SDK builder. Handles engine dispatch, container
 * vs external mode, persistent lifetime, data bind mounts, `.withRepl()`,
 * role-scoped connection strings, automatic migrators, and primary resource
 * resolution.
 */

import type { RegisterInfrastructureOptions } from '../types.ts';
import { fileHeader } from '../_utils.ts';
import { SCAFFOLD_ASPIRE_MODULES } from '../../../../constants/scaffold/scaffold-aspire.ts';
import { TEMPLATE_KEYS } from '../../../../assets/manifest.ts';
import { renderTemplateAssetSync } from '../../../../adapters/templates/template-asset.ts';
import {
  denokvContainerSetup,
  garnetExecutableSetup,
  redisGarnetContainerSetup,
} from './register-infrastructure-cache.ts';
import { buildDatabaseRegistrationBlocks } from './register-infrastructure-database.ts';

/**
 * Generates the register-infrastructure.mts file content.
 *
 * @param options - Database and cache entries from parsed config
 * @returns Generated TypeScript source as a string
 */
export function generateRegisterInfrastructure(
  options: RegisterInfrastructureOptions,
): string {
  const {
    databases,
    caches,
    primaryDatabase,
    primaryCache,
    hasLegacyPrismaStudio = false,
  } = options;
  const cacheEntries = Object.entries(caches);
  const dbResult = buildDatabaseRegistrationBlocks(
    databases,
    hasLegacyPrismaStudio,
  );

  const usesDenoKvContainer = cacheEntries.some(([, entry]) =>
    entry.Engine === 'DenoKv' &&
    !['External', 'Local'].includes(entry.Mode ?? 'Container')
  );
  const usesRespReadiness = cacheEntries.some(([, entry]) =>
    ['Redis', 'Garnet'].includes(entry.Engine) &&
    !['External', 'Local'].includes(entry.Mode ?? 'Container')
  );
  const usesGarnetContainerDataPath = cacheEntries.some(([, entry]) =>
    entry.Engine === 'Garnet' &&
    Boolean(entry.DataPath) &&
    !['External', 'Local', 'Executable'].includes(entry.Mode ?? 'Container')
  );
  const usesCacheEndpointProperty = cacheEntries.some(([, entry]) =>
    !['External', 'Local'].includes(entry.Mode ?? 'Container')
  );
  const usesCacheDataPath = cacheEntries.some(([, entry]) =>
    entry.DataPath !== undefined &&
    !['External', 'Local'].includes(entry.Mode ?? 'Container')
  );

  const sdkValueImports = [
    ...(dbResult.usesContainerLifetime ? ['ContainerLifetime'] : []),
    ...(dbResult.usesDenoNodeModulesDirMode ? ['DenoNodeModulesDirMode'] : []),
    ...(dbResult.usesEndpointProperty || usesCacheEndpointProperty
      ? ['EndpointProperty']
      : []),
    ...(dbResult.usesRefExpr ? ['refExpr'] : []),
  ];

  const compatImports = [
    'type CacheWiring',
    ...(dbResult.usesApplyDenoPermissions ? ['applyDenoPermissions'] : []),
    ...(dbResult.usesListenerReadiness
      ? ['createEndpointListenerReadinessCheck']
      : []),
    ...(dbResult.usesPostgresCredentialReadiness
      ? ['createPostgresCredentialReadinessCheck']
      : []),
    ...(usesRespReadiness ? ['createRespPingCheck'] : []),
    ...(usesGarnetContainerDataPath ? ['ensureContainerDataPath'] : []),
    ...(dbResult.usesEnsureDatabasePassword ? ['ensureDatabasePassword'] : []),
    ...(cacheEntries.some(([, entry]) =>
        entry.Mode === 'Auto' ||
        (entry.Engine === 'Garnet' && entry.Mode === 'Executable')
      )
      ? ['ensureGarnetToolManifest']
      : []),
    ...(usesDenoKvContainer
      ? ['generateAccessToken as _generateAccessToken']
      : []),
    ...(usesGarnetContainerDataPath
      ? ['resolveContainerBindMountRuntimeArgs']
      : []),
    ...(dbResult.usesResolvedDataPath || usesCacheDataPath
      ? ['resolveDataPath']
      : []),
    ...(dbResult.usesResolveWorkspacePath ? ['resolveWorkspacePath'] : []),
    ...(cacheEntries.some(([, entry]) => entry.Mode === 'Auto')
      ? ['shouldUseContainerCache']
      : []),
  ];

  // Build cache registration blocks
  const cacheBlocks: string[] = [];
  for (const [cacheIndex, [name, entry]] of cacheEntries.entries()) {
    const id = `cache_${cacheIndex}`;
    const mode = entry.Mode ?? 'Container';

    // DenoKv Local — in-process Deno.openKv(), no Aspire resource.
    if (entry.Engine === 'DenoKv' && mode === 'Local') {
      cacheBlocks.push(
        `  // cache ${cacheIndex} (DenoKv, Local — in-process Deno.openKv(), no Aspire resource)\n` +
          `  cacheWiring.set(${
            JSON.stringify(name)
          }, { resource: null, reference: null, env: {}, local: true });`,
      );
      continue;
    }

    // External — connection-string resource; consumer wires by reference only.
    if (mode === 'External') {
      cacheBlocks.push(`  // cache ${cacheIndex} (External)
  const ${id} = await builder.addConnectionString(${JSON.stringify(name)});
  caches.set(${JSON.stringify(name)}, ${id});
  cacheWiring.set(${
        JSON.stringify(name)
      }, { resource: ${id}, reference: ${id}, env: {}, local: false });`);
      continue;
    }

    // Auto — environment-aware at apphost runtime (D5/D6).
    if (mode === 'Auto') {
      const container = entry.Engine === 'DenoKv'
        ? denokvContainerSetup(id, name, entry)
        : redisGarnetContainerSetup(id, name, entry);
      const executable = garnetExecutableSetup(id, name, entry);
      const lines: string[] = [];

      lines.push(
        `  // cache ${cacheIndex} (Auto — Docker container; Docker-less Garnet executable)`,
      );
      lines.push(`  let ${id}_wiring: CacheWiring;`);
      lines.push(`  if (shouldUseContainerCache()) {`);
      for (const line of container.lines) lines.push(`  ${line}`);
      lines.push(`    ${id}_wiring = ${container.wiring};`);
      lines.push(`  } else {`);
      for (const line of executable.lines) lines.push(`  ${line}`);
      lines.push(`    ${id}_wiring = ${executable.wiring};`);
      lines.push(`  }`);
      lines.push(`  cacheWiring.set(${JSON.stringify(name)}, ${id}_wiring);`);
      cacheBlocks.push(lines.join('\n'));
      continue;
    }

    // DenoKv Container — Deno KV Connect over HTTP with an access token.
    if (entry.Engine === 'DenoKv') {
      const setup = denokvContainerSetup(id, name, entry);
      cacheBlocks.push([
        `  // cache ${cacheIndex} (DenoKv, Container — Deno KV Connect)`,
        ...setup.lines,
        `  cacheWiring.set(${JSON.stringify(name)}, ${setup.wiring});`,
      ].join('\n'));
      continue;
    }

    // Garnet Executable — Docker-less self-provisioned dotnet tool (#372).
    if (entry.Engine === 'Garnet' && mode === 'Executable') {
      const setup = garnetExecutableSetup(id, name, entry);
      cacheBlocks.push([
        `  // cache ${cacheIndex} (Garnet, Executable — Docker-less dotnet tool)`,
        ...setup.lines,
        `  cacheWiring.set(${JSON.stringify(name)}, ${setup.wiring});`,
      ].join('\n'));
      continue;
    }

    // Redis / Garnet Container — Redis-compatible TCP endpoint.
    const setup = redisGarnetContainerSetup(id, name, entry);
    cacheBlocks.push([
      `  // cache ${cacheIndex} (Container)`,
      ...setup.lines,
      `  cacheWiring.set(${JSON.stringify(name)}, ${setup.wiring});`,
    ].join('\n'));
  }

  const allBlocks = [...dbResult.blocks, ...cacheBlocks];
  const usesBuilder = dbResult.usesIsolatedStart ||
    allBlocks.some((block) => block.includes('builder.'));
  const usesAppHostDir = allBlocks.some((block) =>
    block.includes('appHostDir')
  );
  const usesAwait = dbResult.usesIsolatedStart ||
    allBlocks.some((block) => block.includes('await '));

  const primaryDbLine = primaryDatabase
    ? [
      `  const primaryDatabase = databases.get(${
        JSON.stringify(primaryDatabase)
      }) ?? null;`,
      `  const primaryDatabaseRuntimeConnectionString = databaseRuntimeConnectionStrings.get(${
        JSON.stringify(primaryDatabase)
      }) ?? null;`,
      `  const primaryDatabaseReplicationConnectionString = databaseReplicationConnectionStrings.get(${
        JSON.stringify(primaryDatabase)
      }) ?? null;`,
      `  const primaryDatabaseStartupMigrator = databaseStartupMigrators.get(${
        JSON.stringify(primaryDatabase)
      }) ?? null;`,
    ].join('\n')
    : [
      `  const primaryDatabase = null;`,
      `  const primaryDatabaseRuntimeConnectionString = null;`,
      `  const primaryDatabaseReplicationConnectionString = null;`,
      `  const primaryDatabaseStartupMigrator = null;`,
    ].join('\n');
  const primaryCacheLine = primaryCache
    ? `  const primaryCache = caches.get(${
      JSON.stringify(primaryCache)
    }) ?? null;`
    : `  const primaryCache = null;`;
  const primaryCacheEndpointLine = primaryCache
    ? `  const primaryCacheEndpoint = cacheEndpoints.get(${
      JSON.stringify(primaryCache)
    }) ?? null;`
    : `  const primaryCacheEndpoint = null;`;
  const primaryCacheWiringLine = primaryCache
    ? `  const primaryCacheWiring = cacheWiring.get(${
      JSON.stringify(primaryCache)
    }) ?? null;`
    : `  const primaryCacheWiring = null;`;

  const returnExpression = `{
    databases,
    databaseConnectionStrings,
    databaseRuntimeConnectionStrings,
    databaseReplicationConnectionStrings,
    databaseRoleProvisioningParams,
    databaseStartupMigrators,
    caches,
    cacheEndpoints,
    cacheWiring,
    primaryDatabase,
    primaryDatabaseRuntimeConnectionString,
    primaryDatabaseReplicationConnectionString,
    primaryDatabaseStartupMigrator,
    primaryCache,
    primaryCacheEndpoint,
    primaryCacheWiring,
  }`;

  return renderTemplateAssetSync(
    TEMPLATE_KEYS.generatedAspireHelpersGenerateRegisterInfrastructure1,
    {
      __slot0__: String(fileHeader('register-infrastructure.mts')),
      __slot1__: String(SCAFFOLD_ASPIRE_MODULES.SDK_IMPORT_FROM_HELPERS),
      __slot2__: String(
        sdkValueImports.length > 0
          ? `import { ${
            sdkValueImports.join(', ')
          } } from '${SCAFFOLD_ASPIRE_MODULES.SDK_IMPORT_FROM_HELPERS}';`
          : '',
      ),
      __slot3__: String(
        `import { ${
          compatImports.join(', ')
        } } from '${SCAFFOLD_ASPIRE_MODULES.ASPIRE_COMPAT_IMPORT}';`,
      ),
      __slot4__: String(SCAFFOLD_ASPIRE_MODULES.ASPIRE_COMPAT_IMPORT),
      __slot5__: String(
        dbResult.blocks.length > 0
          ? dbResult.blocks.join('\n\n')
          : '  // No databases configured',
      ),
      __slot6__: String(
        cacheBlocks.length > 0
          ? cacheBlocks.join('\n\n')
          : '  // No caches configured',
      ),
      __slot7__: String(primaryDbLine),
      __slot8__: String(primaryCacheLine),
      __slot9__: String(primaryCacheEndpointLine),
      __slot10__: String(primaryCacheWiringLine),
      __slot11__: String(
        dbResult.usesIsolatedStart
          ? `  const isolatedStart = (await builder.getConfiguration()\n    .getConfigValue('DcpPublisher:RandomizePorts'))?.toLowerCase() === 'true';`
          : '',
      ),
      asyncKeyword: usesAwait ? 'async ' : '',
      builderParam: usesBuilder ? 'builder' : '_builder',
      appHostDirParam: usesAppHostDir ? 'appHostDir' : '_appHostDir',
      returnStatement: usesAwait
        ? `  return ${returnExpression};`
        : `  return Promise.resolve(${returnExpression});`,
    },
  );
}
