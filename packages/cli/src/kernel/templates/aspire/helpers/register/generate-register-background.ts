/**
 * @module
 *
 * Generator for `.helpers/register-background.mts` — registers background
 * processors (workers, sagas, triggers, benchmark) with the Aspire SDK
 * builder via `addExecutable()`.
 *
 * Each processor is registered using the CommunityToolkit beta NuGet's
 * `addExecutable(name, 'deno', workdir, ['run', ...perms, entrypoint])` method.
 * Telemetry-enabled entries receive the full executable OTEL env set via
 * `buildOtelEnvVars`; telemetry-disabled entries (e.g., benchmark) receive
 * explicit opt-out vars instead.
 *
 * Background processors do NOT cross-reference each other, so no two-pass
 * registration is needed.
 */

import { SAGA_PROJECTION_BACKEND_ENV } from '@netscript/plugin-sagas-core/stores/backends';
import type { RegisterBackgroundOptions } from '../types.ts';
import { extractSagaStoreBackend, fileHeader } from '../_utils.ts';
import { SCAFFOLD_ASPIRE_MODULES } from '../../../../constants/scaffold/scaffold-aspire.ts';
import { RESOURCE_DEFAULTS } from '@netscript/aspire/constants';
import { TEMPLATE_KEYS } from '../../../../assets/manifest.ts';
import { renderTemplateAssetSync } from '../../../../adapters/templates/template-asset.ts';
import { withDatabasePermissions } from './database-permissions.ts';
import {
  isExternalDenoEntrypoint,
  renderDenoScriptPathArg,
  renderRegistrationPreamble,
  resolveRegistrationPreambleNeeds,
} from './registration-preamble.ts';
import { hasDenoWatchMode } from './watch-flags.ts';

/**
 * Generates the register-background.mts file content.
 *
 * @param options - Background processor entries, version, and Deno defaults from parsed config
 * @returns Generated TypeScript source as a string
 */
export function generateRegisterBackground(options: RegisterBackgroundOptions): string {
  const {
    processors,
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
  const entries = Object.entries(processors);

  if (entries.length === 0) {
    return renderTemplateAssetSync(TEMPLATE_KEYS.generatedAspireEmptyRegistration, {
      header: fileHeader('register-background.mts'),
      sdk: SCAFFOLD_ASPIRE_MODULES.SDK_IMPORT_FROM_HELPERS,
      compat: SCAFFOLD_ASPIRE_MODULES.ASPIRE_COMPAT_IMPORT,
      functionName: 'registerBackgroundProcessors',
      pluginParameter: '  _plugins: Map<string, DenoResource>,\n',
    });
  }

  const registrationBlocks: string[] = [];

  for (const [processorIndex, [name, entry]] of entries.entries()) {
    const id = `bg_${processorIndex}`;
    const workdir = entry.Workdir ?? '.';
    const entrypoint = entry.Entrypoint ?? `${name}/runtime.ts`;
    const telemetry = entry.Telemetry !== false;
    const watchMode = entry.WatchMode ?? false;
    const entryPermissions = entry.Permissions
      ? withDatabasePermissions(entry.Permissions, databaseEngine, dbPermOptions)
      : undefined;
    const defaultPermissions = entryPermissions
      ? denoDefaults.Permissions
      : withDatabasePermissions(denoDefaults.Permissions, databaseEngine, dbPermOptions);
    const effectivePermissions = entryPermissions ?? defaultPermissions;
    const isWatched = hasDenoWatchMode(watchMode, effectivePermissions);
    const serviceRefs = [
      ...(entry.ServiceReferences ?? []),
    ];
    const pluginRefs = entry.PluginReferences ?? [];

    const lines: string[] = [];
    lines.push(`  // --- processor ${processorIndex} ---`);

    // Skip disabled entries
    lines.push(
      `  if (config.BackgroundProcessors[${JSON.stringify(name)}]?.Enabled !== false) {`,
    );

    // Resolve permissions — background uses --watch (NOT --watch-hmr)
    if (scopedWritePaths.length > 0) {
      lines.push(`    const ${id}_basePerms = resolvePermissions(`);
      if (entryPermissions) {
        lines.push(`      ${JSON.stringify(entryPermissions)},`);
      } else {
        lines.push(`      undefined,`);
      }
      lines.push(`      ${JSON.stringify(defaultPermissions)},`);
      lines.push(`      ${watchMode},`);
      lines.push(`      '${RESOURCE_DEFAULTS.WatchFlag}',`);
      lines.push(`    );`);
      lines.push(
        `    const ${id}_dbWriteFlags = ${
          JSON.stringify([...scopedWritePaths])
        }.map((dir) => \`--allow-write=\${resolveWorkspacePath(appHostDir, dir)}\`);`,
      );
      lines.push(
        `    const ${id}_perms = ${id}_basePerms.includes('--allow-all') || ${id}_basePerms.includes('-A') || ${id}_basePerms.includes('--allow-write') ? ${id}_basePerms : [...${id}_basePerms, ...${id}_dbWriteFlags.filter((flag) => !${id}_basePerms.includes(flag))];`,
      );
    } else {
      lines.push(`    const ${id}_perms = resolvePermissions(`);
      if (entryPermissions) {
        lines.push(`      ${JSON.stringify(entryPermissions)},`);
      } else {
        lines.push(`      undefined,`);
      }
      lines.push(`      ${JSON.stringify(defaultPermissions)},`);
      lines.push(`      ${watchMode},`);
      lines.push(`      '${RESOURCE_DEFAULTS.WatchFlag}',`);
      lines.push(`    );`);
    }

    // Resolve working directory
    lines.push(
      `    const ${id}_workdir = resolveWorkspacePath(appHostDir, ${JSON.stringify(workdir)});`,
    );
    lines.push(
      `    const ${id}_bootstrapModule = new URL('../../services/_shared/plugin-service-context.ts', import.meta.url).href;`,
    );

    // Resolve every declared reference before registering the processor. A
    // declared reference is required configuration, so missing resources and
    // resources without an HTTP endpoint are equally fatal.
    if (serviceRefs.length > 0 || pluginRefs.length > 0) {
      lines.push(``);
      lines.push(`    // Declared reference preflight — fail before processor registration`);
      for (const [index, ref] of serviceRefs.entries()) {
        const endpointId = `ref_service_${processorIndex}_${index}`;
        const message =
          `Background processor configuration error: '${name}' could not resolve service reference '${ref}' HTTP endpoint.`;
        lines.push(
          `    const ${endpointId} = await _services.get(${
            JSON.stringify(ref)
          })?.getEndpoint('http');`,
        );
        lines.push(`    if (!${endpointId}) {`);
        lines.push(`      throw new Error(${JSON.stringify(message)});`);
        lines.push(`    }`);
      }
      for (const [index, ref] of pluginRefs.entries()) {
        const endpointId = `ref_plugin_${processorIndex}_${index}`;
        const message =
          `Background processor configuration error: '${name}' could not resolve plugin reference '${ref}' HTTP endpoint.`;
        lines.push(
          `    const ${endpointId} = await _plugins.get(${
            JSON.stringify(ref)
          })?.getEndpoint('http');`,
        );
        lines.push(`    if (!${endpointId}) {`);
        lines.push(`      throw new Error(${JSON.stringify(message)});`);
        lines.push(`    }`);
      }
    }

    // Register via first-party addDenoApp
    lines.push(
      `    const ${id} = builder.addDenoApp(${JSON.stringify(name)}, ${id}_workdir, ${
        renderDenoScriptPathArg(`${id}_workdir`, entrypoint)
      });`,
    );
    lines.push(
      `    await applyDenoPermissions(${id}, [...installationSecretPermissions(${id}_perms, installationSecretFile), '${RESOURCE_DEFAULTS.UnstableWorkerOptionsFlag}']);`,
    );
    lines.push(
      `    await ${id}.withDenoNodeModulesDir({ mode: DenoNodeModulesDirMode.None });`,
    );
    lines.push(`    await ${id}.withDenoRuntimeArgs(['--minimum-dependency-age=0']);`);
    // KV-backed Deno children share the child /health transport. Capability
    // metadata survives renaming and does not depend on telemetry or plugin kind.
    if (entry.Runtime === 'deno' && entry.RequiresKv) {
      lines.push(``);
      lines.push(`    // Shared background child health endpoint and Aspire probe.`);
      lines.push(`    await ${id}.withHttpEndpoint({ env: 'PORT' });`);
      lines.push(
        `    await ${id}.withHttpHealthCheck({ path: '${RESOURCE_DEFAULTS.AppHealthCheckPath}', endpointName: '${RESOURCE_DEFAULTS.HttpEndpointName}' });`,
      );
    }
    lines.push(
      `    await ${id}.withEnvironment('NETSCRIPT_PLUGIN_SERVICE_BOOTSTRAP_MODULE', ${id}_bootstrapModule);`,
    );
    if (isWatched) {
      lines.push(`    // Lets the child end the Deno watcher when Aspire stops it.`);
      lines.push(`    await ${id}.withEnvironment('NETSCRIPT_WATCH_MODE', 'true');`);
    }
    if (isTriggersBackgroundResource(name, entrypoint)) {
      lines.push(
        `    const ${id}_triggerRegistryModule = new URL('../../.netscript/generated/plugin-triggers/triggers.registry.ts', import.meta.url).href;`,
      );
      lines.push(
        `    await ${id}.withEnvironment('NETSCRIPT_TRIGGER_REGISTRY_MODULE', ${id}_triggerRegistryModule);`,
      );
    }

    const sagaStoreBackend = extractSagaStoreBackend(entry);
    if (sagaStoreBackend) {
      lines.push(
        `    await ${id}.withEnvironment('NETSCRIPT_SAGA_STORE', ${
          JSON.stringify(sagaStoreBackend)
        });`,
      );
    }

    const sagaProjectionBackend = extractSagaStoreBackend(entry, 'Projection');
    if (sagaProjectionBackend) {
      lines.push(
        `    await ${id}.withEnvironment('${SAGA_PROJECTION_BACKEND_ENV}', ${
          JSON.stringify(sagaProjectionBackend)
        });`,
      );
    }

    lines.push(`    if (installationSecretFile) {`);
    lines.push(
      `      await ${id}.withEnvironment('NETSCRIPT_INSTALLATION_SECRET_FILE', installationSecretFile);`,
    );
    lines.push(`    }`);

    // Telemetry env vars
    if (telemetry) {
      lines.push(``);
      lines.push(`    // OTEL telemetry (endpoint-conditional via Aspire AddDenoApp defaults)`);
      lines.push(`    await ${id}.withEnvironment('OTEL_SERVICE_NAME', ${JSON.stringify(name)});`);
      lines.push(
        `    await ${id}.withEnvironment('OTEL_RESOURCE_ATTRIBUTES', \`service.version=\${config.Version}\`);`,
      );
    } else {
      lines.push(``);
      lines.push(`    // Telemetry disabled — opt out explicitly`);
      lines.push(`    await ${id}.withEnvironment('OTEL_DENO', 'false');`);
      lines.push(`    await ${id}.withEnvironment('OTEL_TRACES_SAMPLER', 'always_off');`);
    }

    // Concurrency
    if (entry.ConcurrencyEnvVar && entry.Concurrency) {
      lines.push(``);
      lines.push(`    // Concurrency`);
      lines.push(
        `    await ${id}.withEnvironment(${
          JSON.stringify(entry.ConcurrencyEnvVar)
        }, String(${entry.Concurrency}));`,
      );
    }

    // Infrastructure dependencies
    if (entry.RequiresDb) {
      lines.push(``);
      lines.push(`    // Database dependency`);
      lines.push(`    for (const [key, value] of Object.entries(databaseProviderEnv)) {`);
      lines.push(`      await ${id}.withEnvironment(key, value);`);
      lines.push(`    }`);
      lines.push(
        `    const ${id}_sqliteDatabase = config.PrimaryDatabase ? config.Databases[config.PrimaryDatabase] : undefined;`,
      );
      lines.push(
        `    if (${id}_sqliteDatabase?.Engine === 'Sqlite' && config.PrimaryDatabase) {`,
      );
      lines.push(
        `      const ${id}_sqliteUrl = buildSqliteDatabaseUrl(appHostDir, config.PrimaryDatabase, ${id}_sqliteDatabase.DatabaseName ?? \`\${config.PrimaryDatabase}.db\`, ${id}_sqliteDatabase.DataPath);`,
      );
      lines.push(`      await ${id}.withEnvironment('DATABASE_URL', ${id}_sqliteUrl);`);
      lines.push(`      if (databaseEnvKey) {`);
      lines.push(`        await ${id}.withEnvironment(databaseEnvKey, ${id}_sqliteUrl);`);
      lines.push(`      }`);
      lines.push(
        `      await ${id}.withEnvironment(\`ConnectionStrings__\${config.PrimaryDatabase}\`, ${id}_sqliteUrl);`,
      );
      lines.push(`      if (infrastructure.primaryDatabaseStartupMigrator) {`);
      lines.push(
        `        await ${id}.waitForCompletion(infrastructure.primaryDatabaseStartupMigrator);`,
      );
      lines.push(`      }`);
      lines.push(
        `    } else if (${id}_sqliteDatabase?.Engine === 'Turso' && ${id}_sqliteDatabase.Mode !== 'External' && infrastructure.primaryDatabase && config.PrimaryDatabase) {`,
      );
      lines.push(
        `      await ${id}.withEnvironment('DATABASE_URL', infrastructure.primaryDatabase);`,
      );
      lines.push(`      if (databaseEnvKey) {`);
      lines.push(
        `        await ${id}.withEnvironment(databaseEnvKey, infrastructure.primaryDatabase);`,
      );
      lines.push(`      }`);
      lines.push(
        `      await ${id}.withEnvironment(\`ConnectionStrings__\${config.PrimaryDatabase}\`, infrastructure.primaryDatabase);`,
      );
      lines.push(`      if (infrastructure.primaryDatabaseStartupMigrator) {`);
      lines.push(
        `        await ${id}.waitForCompletion(infrastructure.primaryDatabaseStartupMigrator);`,
      );
      lines.push(`      }`);
      lines.push(`    } else if (infrastructure.primaryDatabase) {`);
      lines.push(
        `      const ${id}_runtimeConn = infrastructure.primaryDatabaseRuntimeConnectionString;`,
      );
      lines.push(`      if (${id}_runtimeConn) {`);
      lines.push(
        `        let ${id}_databaseBinding = ${id}.withEnvironment('DATABASE_URL', ${id}_runtimeConn);`,
      );
      lines.push(`        if (databaseEnvKey) {`);
      lines.push(
        `          ${id}_databaseBinding = ${id}_databaseBinding.withEnvironment(databaseEnvKey, ${id}_runtimeConn);`,
      );
      lines.push(`        }`);
      lines.push(`        if (config.PrimaryDatabase) {`);
      lines.push(
        `          ${id}_databaseBinding = ${id}_databaseBinding.withEnvironment(\`ConnectionStrings__\${config.PrimaryDatabase}\`, ${id}_runtimeConn);`,
      );
      lines.push(`        }`);
      lines.push(`        await ${id}_databaseBinding.waitFor(infrastructure.primaryDatabase);`);
      lines.push(`      } else {`);
      lines.push(
        `        let ${id}_databaseBinding = ${id}.withEnvironment('DATABASE_URL', infrastructure.primaryDatabase);`,
      );
      lines.push(`        if (databaseEnvKey) {`);
      lines.push(
        `          ${id}_databaseBinding = ${id}_databaseBinding.withEnvironment(databaseEnvKey, infrastructure.primaryDatabase);`,
      );
      lines.push(`        }`);
      lines.push(`        if (config.PrimaryDatabase) {`);
      lines.push(
        `          ${id}_databaseBinding = ${id}_databaseBinding.withEnvironment(\`ConnectionStrings__\${config.PrimaryDatabase}\`, infrastructure.primaryDatabase);`,
      );
      lines.push(`        }`);
      lines.push(`        await ${id}_databaseBinding`);
      lines.push(`          .withReference(infrastructure.primaryDatabase)`);
      lines.push(`          .waitFor(infrastructure.primaryDatabase);`);
      lines.push(`      }`);
      lines.push(`      if (infrastructure.primaryDatabaseStartupMigrator) {`);
      lines.push(
        `        await ${id}.waitForCompletion(infrastructure.primaryDatabaseStartupMigrator);`,
      );
      lines.push(`      }`);
      lines.push(`    }`);
    }

    if (entry.RequiresKv) {
      lines.push(``);
      lines.push(`    // KV cache dependency`);
      lines.push(`    await _withCacheReference(${id}, infrastructure.primaryCacheWiring);`);
    }

    // Service references — wired via endpoint env vars (executable→executable)
    if (serviceRefs.length > 0) {
      lines.push(``);
      lines.push(`    // Service references — wired via endpoint env vars`);
      for (const [index, ref] of serviceRefs.entries()) {
        const endpointId = `ref_service_${processorIndex}_${index}`;
        lines.push(
          `    await ${id}.withEnvironment(${
            JSON.stringify(`services__${ref}__http__0`)
          }, ${endpointId});`,
        );
      }
    }

    // Plugin references — wired via endpoint env vars (executable→executable)
    if (pluginRefs.length > 0) {
      lines.push(``);
      lines.push(`    // Plugin references — wired via endpoint env vars`);
      for (const [index, ref] of pluginRefs.entries()) {
        const endpointId = `ref_plugin_${processorIndex}_${index}`;
        lines.push(
          `    await ${id}.withEnvironment(${
            JSON.stringify(`services__${ref}__http__0`)
          }, ${endpointId});`,
        );
      }
    }

    lines.push(``);
    lines.push(`    backgroundProcessors.set(${JSON.stringify(name)}, ${id});`);
    lines.push(`  }`);

    registrationBlocks.push(lines.join('\n'));
  }

  const processorEntries = entries.map(([, entry]) => entry);
  const preambleNeeds = resolveRegistrationPreambleNeeds(
    processorEntries,
    processorEntries.some((entry) => entry.Telemetry !== false),
  );

  return renderTemplateAssetSync(TEMPLATE_KEYS.generatedAspireHelpersGenerateRegisterBackground1, {
    __slot0__: String(fileHeader('register-background.mts')),
    __slot1__: String(SCAFFOLD_ASPIRE_MODULES.SDK_IMPORT_FROM_HELPERS),
    __slot2__: String(SCAFFOLD_ASPIRE_MODULES.ASPIRE_COMPAT_IMPORT),
    __slot3__: String(SCAFFOLD_ASPIRE_MODULES.ASPIRE_COMPAT_IMPORT),
    __slot4__: registrationBlocks.join('\n\n'),
    ...renderRegistrationPreamble(preambleNeeds, {
      sdkModule: SCAFFOLD_ASPIRE_MODULES.SDK_IMPORT_FROM_HELPERS,
      cacheImport: 'withCacheReference as _withCacheReference',
      externalEntrypoint: entries.some(([name, entry]) =>
        isExternalDenoEntrypoint(entry.Entrypoint ?? `${name}/runtime.ts`)
      ),
    }),
  });
}

function isTriggersBackgroundResource(name: string, entrypoint: string): boolean {
  return name === 'triggers' || entrypoint === 'triggers/runtime.ts';
}
