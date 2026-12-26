/**
 * @module
 *
 * Generator for `.helpers/register-plugins.mts` — registers plugin resources
 * with the Aspire SDK builder using a two-pass approach to resolve
 * plugin→plugin forward references.
 *
 * **Pass 1:** Create ALL plugin resources via `addExecutable()` with resolved
 * permissions, working directory, HTTP endpoint, executable-mode OTEL
 * telemetry, infrastructure dependencies, and service references
 * via endpoint env vars (services already exist from a previous phase).
 *
 * **Pass 2:** Wire `PluginReferences` (plugin→plugin) via endpoint env vars
 * (`getEndpoint('http')` + `withEnvironment()`) — all plugins now exist in
 * the map, so forward references are safe.
 *
 * Plugins support HMR via `--watch-hmr` (unlike apps and background
 * processors which use `--watch`).
 */

import { SAGA_PROJECTION_BACKEND_ENV } from '@netscript/plugin-sagas-core/stores/backends';
import type { RegisterPluginsOptions } from '../types.ts';
import { extractSagaStoreBackend, fileHeader } from '../_utils.ts';
import { SCAFFOLD_ASPIRE_MODULES } from '../../../../constants/scaffold/scaffold-aspire.ts';
import { RESOURCE_DEFAULTS } from '@netscript/aspire/constants';
import { TEMPLATE_KEYS } from '../../../../assets/manifest.ts';
import { renderTemplateAssetSync } from '../../../../adapters/templates/template-asset.ts';
import { withDatabasePermissions } from './database-permissions.ts';
import { renderHttpEndpointCall } from './render-http-endpoint.ts';
import {
  partitionDeclaredEnvironment,
  renderDeclaredEnvironmentLines,
} from './resolve-resource-environment.ts';
import {
  isExternalDenoEntrypoint,
  renderDenoScriptPathArg,
  renderRegistrationPreamble,
  resolveRegistrationPreambleNeeds,
} from './registration-preamble.ts';
import { renderPermsHasWatchExpr } from './watch-flags.ts';

const DENO_NO_LEGACY_ABORT_FLAG = '--unstable-no-legacy-abort';

/**
 * Generates the `register-plugins.mts` file content.
 *
 * Produces a two-pass registration function that first creates every plugin
 * resource (with infrastructure deps and service references), then wires
 * plugin→plugin cross-references in a second pass.
 *
 * @param options - Plugin entries, version, and Deno defaults from parsed config
 * @returns Generated TypeScript source as a string
 */
export function generateRegisterPlugins(options: RegisterPluginsOptions): string {
  const {
    plugins,
    version: _version,
    denoDefaults,
    databaseEngine,
    databaseMode,
    databaseDriver,
    databaseWritePaths,
  } = options;
  const dbPermOptions = databaseMode !== undefined || databaseDriver !== undefined
    ? { mode: databaseMode, driver: databaseDriver }
    : undefined;
  const scopedWritePaths = databaseWritePaths ?? [];
  const entries = Object.entries(plugins);

  if (entries.length === 0) {
    return renderTemplateAssetSync(TEMPLATE_KEYS.generatedAspireEmptyRegistration, {
      header: fileHeader('register-plugins.mts'),
      sdk: SCAFFOLD_ASPIRE_MODULES.SDK_IMPORT_FROM_HELPERS,
      compat: SCAFFOLD_ASPIRE_MODULES.ASPIRE_COMPAT_IMPORT,
      functionName: 'registerPlugins',
      pluginParameter: '',
    });
  }

  // --- Pass 1 blocks: create all plugin resources ---
  const pass1Blocks: string[] = [];

  for (const [pluginIndex, [name, entry]] of entries.entries()) {
    const workdir = entry.Workdir ?? '.';
    if (entry.Entrypoint === undefined) {
      throw new Error(`Plugin appsettings entry "${name}" is missing Entrypoint.`);
    }
    const entrypoint = entry.Entrypoint;
    const entryPermissions = entry.Permissions
      ? withDatabasePermissions(entry.Permissions, databaseEngine, dbPermOptions)
      : undefined;
    const defaultPermissions = entryPermissions
      ? denoDefaults.Permissions
      : withDatabasePermissions(denoDefaults.Permissions, databaseEngine, dbPermOptions);

    const lines: string[] = [];
    lines.push(`  // --- plugin ${pluginIndex} ---`);
    lines.push(`  {`);

    // Resolve permissions — plugins use --watch-hmr
    if (scopedWritePaths.length > 0) {
      lines.push(`    const basePerms = resolvePermissions(`);
      if (entryPermissions) {
        lines.push(`      ${JSON.stringify(entryPermissions)},`);
      } else {
        lines.push(`      undefined,`);
      }
      lines.push(`      ${JSON.stringify(defaultPermissions)},`);
      lines.push(`      config.Defaults.Deno.WatchMode,`);
      lines.push(`      '${RESOURCE_DEFAULTS.WatchHmrFlag}',`);
      lines.push(`    );`);
      lines.push(
        `    const dbWriteFlags = ${
          JSON.stringify([...scopedWritePaths])
        }.map((dir) => \`--allow-write=\${resolveWorkspacePath(appHostDir, dir)}\`);`,
      );
      lines.push(
        `    const perms = basePerms.includes('--allow-all') || basePerms.includes('-A') || basePerms.includes('--allow-write') ? basePerms : [...basePerms, ...dbWriteFlags.filter((flag) => !basePerms.includes(flag))];`,
      );
    } else {
      lines.push(`    const perms = resolvePermissions(`);
      if (entryPermissions) {
        lines.push(`      ${JSON.stringify(entryPermissions)},`);
      } else {
        lines.push(`      undefined,`);
      }
      lines.push(`      ${JSON.stringify(defaultPermissions)},`);
      lines.push(`      config.Defaults.Deno.WatchMode,`);
      lines.push(`      '${RESOURCE_DEFAULTS.WatchHmrFlag}',`);
      lines.push(`    );`);
    }

    // Resolve working directory
    lines.push(
      `    const workdir = resolveWorkspacePath(appHostDir, ${JSON.stringify(workdir)});`,
    );
    lines.push(
      `    const bootstrapModule = new URL('../../services/_shared/plugin-service-context.ts', import.meta.url).href;`,
    );

    const directories = entry.DataDirectories ?? {};
    const { refused } = partitionDeclaredEnvironment({ Environment: directories });
    if (refused.length > 0) {
      throw new Error(
        `DataDirectories cannot bind reserved environment keys: ${refused.join(', ')}`,
      );
    }
    if (Object.keys(directories).length > 0) {
      lines.push(
        `    const dataDirectories: Record<string, string> = ${JSON.stringify(directories)};`,
      );
      lines.push(`    for (const [key, path] of Object.entries(dataDirectories)) {`);
      lines.push(`      const absolutePath = resolve(workdir, path);`);
      lines.push(`      mkdirSync(absolutePath, { recursive: true });`);
      lines.push(`      dataDirectories[key] = absolutePath;`);
      lines.push(`    }`);
    }

    // Register via first-party addDenoApp with Deno runtime flags and HTTP endpoint
    lines.push(
      `    const resource = builder.addDenoApp(${JSON.stringify(name)}, workdir, ${
        renderDenoScriptPathArg('workdir', entrypoint)
      });`,
    );
    const policyRoot = ['workers-api', 'sagas-api', 'triggers-api', 'streams'].includes(name)
      ? ", resolveWorkspacePath(appHostDir, '.')"
      : '';
    lines.push(
      `    await applyDenoPermissions(resource, [...installationSecretPermissions(perms, installationSecretFile${policyRoot}), '${DENO_NO_LEGACY_ABORT_FLAG}']);`,
    );
    lines.push(`    await resource.withDenoConfig('deno.json');`);
    lines.push(
      `    await resource.withDenoNodeModulesDir({ mode: DenoNodeModulesDirMode.None });`,
    );
    lines.push(`    await resource.withDenoRuntimeArgs(['--minimum-dependency-age=0']);`);
    lines.push(`    await resource.${renderHttpEndpointCall(entry)};`);

    if (entry.HealthCheckPath !== false) {
      const healthCheckPath = entry.HealthCheckPath ?? RESOURCE_DEFAULTS.AppHealthCheckPath;
      lines.push(``);
      lines.push(`    // HTTP health probe — a listening socket alone is not "healthy".`);
      lines.push(
        `    await resource.withHttpHealthCheck({ path: ${
          JSON.stringify(healthCheckPath)
        }, endpointName: '${RESOURCE_DEFAULTS.HttpEndpointName}' });`,
      );
    }

    lines.push(
      `    await resource.withEnvironment('NETSCRIPT_PLUGIN_SERVICE_BOOTSTRAP_MODULE', bootstrapModule);`,
    );
    // Declared environment — same resolver, same shape, same precedence as
    // service resources (see resolve-resource-environment.ts).
    lines.push(...renderDeclaredEnvironmentLines(entry));
    if (Object.keys(directories).length > 0) {
      lines.push(`    for (const [key, path] of Object.entries(dataDirectories)) {`);
      lines.push(`      await resource.withEnvironment(key, path);`);
      lines.push(`    }`);
    }
    if (isTriggersApiResource(name, entrypoint)) {
      lines.push(
        `    const triggerRegistryModule = new URL('../../.netscript/generated/plugin-triggers/triggers.registry.ts', import.meta.url).href;`,
      );
      lines.push(
        `    await resource.withEnvironment('NETSCRIPT_TRIGGER_REGISTRY_MODULE', triggerRegistryModule);`,
      );
    }

    const sagaStoreBackend = extractSagaStoreBackend(entry);
    if (sagaStoreBackend) {
      lines.push(
        `    await resource.withEnvironment('NETSCRIPT_SAGA_STORE', ${
          JSON.stringify(sagaStoreBackend)
        });`,
      );
    }

    const sagaProjectionBackend = extractSagaStoreBackend(entry, 'Projection');
    if (sagaProjectionBackend) {
      lines.push(
        `    await resource.withEnvironment('${SAGA_PROJECTION_BACKEND_ENV}', ${
          JSON.stringify(sagaProjectionBackend)
        });`,
      );
    }

    lines.push(`    if (installationSecretFile) {`);
    lines.push(
      `      await resource.withEnvironment('NETSCRIPT_INSTALLATION_SECRET_FILE', installationSecretFile);`,
    );
    lines.push(`    }`);
    lines.push(`    if (${renderPermsHasWatchExpr('perms')}) {`);
    lines.push(`      // Lets the plugin service end the Deno watcher when Aspire stops it.`);
    lines.push(`      await resource.withEnvironment('NETSCRIPT_WATCH_MODE', 'true');`);
    lines.push(`    }`);

    // OTEL telemetry (endpoint-conditional via Aspire AddDenoApp defaults)
    lines.push(``);
    lines.push(`    // OTEL telemetry (endpoint-conditional via Aspire AddDenoApp defaults)`);
    lines.push(`    await resource.withEnvironment('OTEL_SERVICE_NAME', ${JSON.stringify(name)});`);
    lines.push(
      "    await resource.withEnvironment('OTEL_RESOURCE_ATTRIBUTES', `service.version=${config.Version}`);",
    );

    // Database dependency
    if (entry.RequiresDb) {
      lines.push(``);
      lines.push(`    // Database dependency`);
      lines.push(`    for (const [key, value] of Object.entries(databaseProviderEnv)) {`);
      lines.push(`      await resource.withEnvironment(key, value);`);
      lines.push(`    }`);
      lines.push(
        `    const sqliteDatabase = config.PrimaryDatabase ? config.Databases[config.PrimaryDatabase] : undefined;`,
      );
      lines.push(`    if (sqliteDatabase?.Engine === 'Sqlite' && config.PrimaryDatabase) {`);
      lines.push(
        `      const sqliteUrl = buildSqliteDatabaseUrl(appHostDir, config.PrimaryDatabase, sqliteDatabase.DatabaseName ?? \`\${config.PrimaryDatabase}.db\`, sqliteDatabase.DataPath);`,
      );
      lines.push(`      await resource.withEnvironment('DATABASE_URL', sqliteUrl);`);
      lines.push(`      if (databaseEnvKey) {`);
      lines.push(`        await resource.withEnvironment(databaseEnvKey, sqliteUrl);`);
      lines.push(`      }`);
      lines.push(
        `      await resource.withEnvironment(\`ConnectionStrings__\${config.PrimaryDatabase}\`, sqliteUrl);`,
      );
      lines.push(`      if (infrastructure.primaryDatabaseStartupMigrator) {`);
      lines.push(
        `        await resource.waitForCompletion(infrastructure.primaryDatabaseStartupMigrator);`,
      );
      lines.push(`      }`);
      lines.push(
        `    } else if (sqliteDatabase?.Engine === 'Turso' && sqliteDatabase.Mode !== 'External' && infrastructure.primaryDatabase && config.PrimaryDatabase) {`,
      );
      lines.push(
        `      await resource.withEnvironment('DATABASE_URL', infrastructure.primaryDatabase);`,
      );
      lines.push(`      if (databaseEnvKey) {`);
      lines.push(
        `        await resource.withEnvironment(databaseEnvKey, infrastructure.primaryDatabase);`,
      );
      lines.push(`      }`);
      lines.push(
        `      await resource.withEnvironment(\`ConnectionStrings__\${config.PrimaryDatabase}\`, infrastructure.primaryDatabase);`,
      );
      lines.push(`      if (infrastructure.primaryDatabaseStartupMigrator) {`);
      lines.push(
        `        await resource.waitForCompletion(infrastructure.primaryDatabaseStartupMigrator);`,
      );
      lines.push(`      }`);
      lines.push(`    } else if (infrastructure.primaryDatabase) {`);
      const roleConnExpr = name === 'streams'
        ? 'infrastructure.primaryDatabaseReplicationConnectionString ?? infrastructure.primaryDatabaseRuntimeConnectionString'
        : 'infrastructure.primaryDatabaseRuntimeConnectionString';
      lines.push(`      const roleConn = ${roleConnExpr};`);
      lines.push(`      if (roleConn) {`);
      lines.push(
        `        let databaseBinding = resource.withEnvironment('DATABASE_URL', roleConn);`,
      );
      lines.push(`        if (databaseEnvKey) {`);
      lines.push(
        `          databaseBinding = databaseBinding.withEnvironment(databaseEnvKey, roleConn);`,
      );
      lines.push(`        }`);
      lines.push(`        if (config.PrimaryDatabase) {`);
      lines.push(
        `          databaseBinding = databaseBinding.withEnvironment(\`ConnectionStrings__\${config.PrimaryDatabase}\`, roleConn);`,
      );
      lines.push(`        }`);
      lines.push(`        await databaseBinding.waitFor(infrastructure.primaryDatabase);`);
      lines.push(`      } else {`);
      lines.push(
        `        let databaseBinding = resource.withEnvironment('DATABASE_URL', infrastructure.primaryDatabase);`,
      );
      lines.push(`        if (databaseEnvKey) {`);
      lines.push(
        `          databaseBinding = databaseBinding.withEnvironment(databaseEnvKey, infrastructure.primaryDatabase);`,
      );
      lines.push(`        }`);
      lines.push(`        if (config.PrimaryDatabase) {`);
      lines.push(
        `          databaseBinding = databaseBinding.withEnvironment(\`ConnectionStrings__\${config.PrimaryDatabase}\`, infrastructure.primaryDatabase);`,
      );
      lines.push(`        }`);
      lines.push(`        await databaseBinding`);
      lines.push(`          .withReference(infrastructure.primaryDatabase)`);
      lines.push(`          .waitFor(infrastructure.primaryDatabase);`);
      lines.push(`      }`);
      lines.push(`      if (infrastructure.primaryDatabaseStartupMigrator) {`);
      lines.push(
        `        await resource.waitForCompletion(infrastructure.primaryDatabaseStartupMigrator);`,
      );
      lines.push(`      }`);
      lines.push(`    }`);
    }

    // KV cache dependency — single seam over the primary shared cache.
    if (entry.RequiresKv) {
      lines.push(``);
      lines.push(`    // KV cache dependency`);
      lines.push(`    await withCacheReference(resource, infrastructure.primaryCacheWiring);`);
    }

    // Service references — wired via endpoint env vars in Pass 1 (services already exist)
    const serviceRefs = entry.ServiceReferences ?? [];
    if (serviceRefs.length > 0) {
      lines.push(``);
      lines.push(
        `    // Service references (wired via endpoint env vars — services already exist)`,
      );
      for (const [refIndex, ref] of serviceRefs.entries()) {
        const refId = `plugin_service_${pluginIndex}_${refIndex}`;
        lines.push(`    {`);
        lines.push(
          `      const ${refId}Endpoint = await _services.get(${
            JSON.stringify(ref)
          })?.getEndpoint('http');`,
        );
        lines.push(`      if (${refId}Endpoint) {`);
        lines.push(
          `        await resource.withEnvironment(${
            JSON.stringify(`services__${ref}__http__0`)
          }, ${refId}Endpoint);`,
        );
        lines.push(`      }`);
        lines.push(`    }`);
      }
    }

    lines.push(``);
    lines.push(`    plugins.set(${JSON.stringify(name)}, resource);`);
    lines.push(`  }`);

    pass1Blocks.push(lines.join('\n'));
  }

  // --- Pass 2 blocks: wire plugin→plugin cross-references ---
  const pass2Blocks: string[] = [];

  for (const [pluginIndex, [name, entry]] of entries.entries()) {
    const pluginRefs = entry.PluginReferences ?? [];
    if (pluginRefs.length === 0) continue;

    const lines: string[] = [];
    lines.push(`  // --- plugin ${pluginIndex}: wire PluginReferences via endpoint env vars ---`);
    lines.push(`  {`);
    lines.push(`    const resource = plugins.get(${JSON.stringify(name)});`);
    lines.push(`    if (resource) {`);

    for (const [refIndex, ref] of pluginRefs.entries()) {
      const refId = `plugin_plugin_${pluginIndex}_${refIndex}`;
      lines.push(`      {`);
      lines.push(
        `        const ${refId}Endpoint = await plugins.get(${
          JSON.stringify(ref)
        })?.getEndpoint('http');`,
      );
      lines.push(`        if (${refId}Endpoint) {`);
      lines.push(
        `          await resource.withEnvironment(${
          JSON.stringify(`services__${ref}__http__0`)
        }, ${refId}Endpoint);`,
      );
      lines.push(`        }`);
      lines.push(`      }`);
    }

    lines.push(`    }`);
    lines.push(`  }`);

    pass2Blocks.push(lines.join('\n'));
  }

  // --- Build the complete file content ---
  const aspireImport = SCAFFOLD_ASPIRE_MODULES.SDK_IMPORT_FROM_HELPERS;
  const aspirePackage = SCAFFOLD_ASPIRE_MODULES.ASPIRE_COMPAT_IMPORT;

  const pass2Body = pass2Blocks.length > 0
    ? pass2Blocks.join('\n\n')
    : '  // No plugin→plugin cross-references to wire.';

  // Every Pass 1 block wires OTEL unconditionally; database and cache wiring
  // follow the entry's declared requirements.
  const preambleNeeds = resolveRegistrationPreambleNeeds(
    entries.map(([, entry]) => entry),
    true,
  );

  return renderTemplateAssetSync(TEMPLATE_KEYS.generatedAspireHelpersGenerateRegisterPlugins1, {
    dataDirectoryImports: entries.some(([, entry]) =>
        Object.keys(entry.DataDirectories ?? {}).length
      )
      ? "import { mkdirSync } from 'node:fs';\nimport { resolve } from 'node:path';\n"
      : '',
    __slot0__: String(fileHeader('register-plugins.mts')),
    __slot1__: String(aspireImport),
    __slot2__: String(aspirePackage),
    __slot3__: String(aspirePackage),
    __slot4__: pass1Blocks.join('\n\n'),
    __slot5__: String(pass2Body),
    ...renderRegistrationPreamble(preambleNeeds, {
      sdkModule: aspireImport,
      cacheImport: 'withCacheReference',
      externalEntrypoint: entries.some(([, entry]) =>
        entry.Entrypoint !== undefined && isExternalDenoEntrypoint(entry.Entrypoint)
      ),
    }),
  });
}

function isTriggersApiResource(name: string, entrypoint: string): boolean {
  return name === 'triggers-api' || entrypoint.includes('plugin-triggers');
}
