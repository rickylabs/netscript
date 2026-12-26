/**
 * @module templates/aspire/helpers/generators-background-app_test
 */

import { describe, it } from 'jsr:@std/testing@^1/bdd';
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@^1';
import type { BackgroundProcessorEntry } from '@netscript/aspire/types';
import { RESOURCE_DEFAULTS } from '@netscript/aspire/constants';
import { generateRegisterBackground } from '../register/generate-register-background.ts';
import { generateRegisterApps } from '../register/generate-register-apps.ts';
import * as fixtures from './generators-test-support.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../../../application/registries/template-registry.ts';

// These generators read templates synchronously, which requires a previously-
// awaited registry hydration. The tests exercise them directly (outside the CLI
// dispatch path), so hydrate at module load.
await DEFAULT_TEMPLATE_REGISTRY.hydrate();

describe('generateRegisterBackground', () => {
  const emptyOptions = {
    processors: {},
    version: '1.0.0',
    denoDefaults: fixtures.MINIMAL_DENO_DEFAULTS,
  };

  it('should return a non-empty string', () => {
    const output = generateRegisterBackground({
      ...emptyOptions,
      processors: { workers: fixtures.MINIMAL_BACKGROUND },
    });
    assert(output.length > 0);
  });

  it('should include the standard file header', () => {
    const output = generateRegisterBackground(emptyOptions);
    assertStringIncludes(output, fixtures.FILE_HEADER);
    assertStringIncludes(output, 'register-background.mts');
  });

  it('should export registerBackgroundProcessors async function', () => {
    const output = generateRegisterBackground(emptyOptions);
    assertStringIncludes(output, 'export function registerBackgroundProcessors(');
    assertStringIncludes(output, 'Promise<Map<string, DenoResource>>');
  });

  it('should import applyDenoPermissions and resolvePermissions', () => {
    const output = generateRegisterBackground({
      ...emptyOptions,
      processors: { workers: fixtures.MINIMAL_BACKGROUND },
    });
    assertStringIncludes(output, 'applyDenoPermissions,');
    assertStringIncludes(output, 'resolvePermissions,');
    assertStringIncludes(output, 'resolveWorkspacePath,');
  });

  it('should register processors via addDenoApp', () => {
    const output = generateRegisterBackground({
      ...emptyOptions,
      processors: { workers: fixtures.MINIMAL_BACKGROUND },
    });
    assertStringIncludes(output, 'builder.addDenoApp("workers", bg_0_workdir,');
    assertStringIncludes(output, "await bg_0.withDenoRuntimeArgs(['--minimum-dependency-age=0']);");
    assertStringIncludes(
      output,
      'await bg_0.withDenoNodeModulesDir({ mode: DenoNodeModulesDirMode.None });',
    );
    assertStringIncludes(output, 'backgroundProcessors.set("workers"');
  });

  it('never injects --allow-ffi for Drizzle SQLite background processors while preserving explicit FFI', () => {
    const output = generateRegisterBackground({
      ...emptyOptions,
      processors: { workers: fixtures.MINIMAL_BACKGROUND },
      databaseEngine: 'Sqlite',
    });
    const explicitOutput = generateRegisterBackground({
      ...emptyOptions,
      processors: {
        workers: {
          ...fixtures.MINIMAL_BACKGROUND,
          Permissions: ['--allow-net', '--allow-ffi'],
        },
      },
      databaseEngine: 'Sqlite',
    });

    assertEquals(output.match(/--allow-ffi/g)?.length ?? 0, 0);
    assertEquals(explicitOutput.match(/--allow-ffi/g)?.length, 1);
  });

  it('keeps non-SQLite background output byte-identical', () => {
    const options = {
      ...emptyOptions,
      processors: { workers: fixtures.MINIMAL_BACKGROUND },
    };
    const baseline = generateRegisterBackground(options);
    const engines = [undefined, 'Postgres', 'Mysql', 'Mssql'] as const;

    for (const databaseEngine of engines) {
      assertEquals(
        generateRegisterBackground({ ...options, databaseEngine }),
        baseline,
        `${databaseEngine ?? 'none'} background output`,
      );
    }
  });

  it('should use --watch flag (not --watch-hmr) for background processors', () => {
    const output = generateRegisterBackground({
      ...emptyOptions,
      processors: { workers: fixtures.MINIMAL_BACKGROUND },
    });
    assertStringIncludes(output, "'--watch'");
  });

  it('should tell watched processors (including permission-only and path-qualified watch flags) to end the Deno watcher on stop', () => {
    const watchEnvironment = "withEnvironment('NETSCRIPT_WATCH_MODE', 'true')";
    const generate = (WatchMode: boolean, Permissions?: string[]) =>
      generateRegisterBackground({
        ...emptyOptions,
        processors: {
          workers: {
            ...fixtures.MINIMAL_BACKGROUND,
            WatchMode,
            ...(Permissions ? { Permissions } : {}),
          },
        },
      });
    assertStringIncludes(generate(true), watchEnvironment);
    assertEquals(generate(false).includes(watchEnvironment), false);
    assertEquals(
      generate(false, ['--allow-env', '--watch-exclude=tmp']).includes(watchEnvironment),
      false,
    );
    assertStringIncludes(generate(false, ['--allow-env', '--watch']), watchEnvironment);
    assertStringIncludes(generate(false, ['--allow-env', '--watch=src']), watchEnvironment);
    assertStringIncludes(generate(false, ['--allow-env', '--watch-hmr=src']), watchEnvironment);
  });

  it('should enable Deno worker options for background processors', () => {
    const output = generateRegisterBackground({
      ...emptyOptions,
      processors: { workers: fixtures.MINIMAL_BACKGROUND },
    });
    assertStringIncludes(output, "'--unstable-worker-options'");
  });

  it('should include enabled gate for each processor', () => {
    const output = generateRegisterBackground({
      ...emptyOptions,
      processors: { workers: fixtures.MINIMAL_BACKGROUND },
    });
    assertStringIncludes(
      output,
      'config.BackgroundProcessors["workers"]?.Enabled !== false',
    );
  });

  it('should include endpoint-conditional OTEL identity when telemetry is enabled', () => {
    const output = generateRegisterBackground({
      ...emptyOptions,
      processors: { workers: fixtures.MINIMAL_BACKGROUND },
    });
    assertStringIncludes(output, 'await bg_0.withEnvironment(\'OTEL_SERVICE_NAME\', "workers");');
    assertStringIncludes(
      output,
      "await bg_0.withEnvironment('OTEL_RESOURCE_ATTRIBUTES', `service.version=${config.Version}`);",
    );
    assert(!output.includes('withOtlpExporter'));
  });

  it('should opt out of telemetry when disabled', () => {
    const output = generateRegisterBackground({
      ...emptyOptions,
      processors: { benchmark: fixtures.BACKGROUND_NO_TELEMETRY },
    });
    assertStringIncludes(output, '// Telemetry disabled \u2014 opt out explicitly');
    assertStringIncludes(
      output,
      "bg_0.withEnvironment('OTEL_DENO', 'false')",
    );
    assertStringIncludes(
      output,
      "bg_0.withEnvironment('OTEL_TRACES_SAMPLER', 'always_off')",
    );
  });

  it('should include concurrency env var when configured', () => {
    const output = generateRegisterBackground({
      ...emptyOptions,
      processors: { workers: fixtures.BACKGROUND_WITH_CONCURRENCY },
    });
    assertStringIncludes(
      output,
      'bg_0.withEnvironment("WORKERS_CONCURRENCY", String(4))',
    );
  });

  it('should include database dependency when RequiresDb is true', () => {
    const output = generateRegisterBackground({
      ...emptyOptions,
      processors: { workers: fixtures.BACKGROUND_WITH_CONCURRENCY },
    });
    assertStringIncludes(output, '// Database dependency');
    assertStringIncludes(output, 'infrastructure.primaryDatabase');
    assertStringIncludes(output, "withEnvironment('DATABASE_URL'");
    assertStringIncludes(output, "bg_0_sqliteDatabase?.Engine === 'Sqlite'");
    assertStringIncludes(output, 'buildDatabaseProviderEnvVars(config)');
    assertStringIncludes(output, 'buildSqliteDatabaseUrl(appHostDir');
    assertStringIncludes(output, 'else if (infrastructure.primaryDatabase)');
    assert(
      output.indexOf("bg_0_sqliteDatabase?.Engine === 'Sqlite'") <
        output.indexOf('else if (infrastructure.primaryDatabase)'),
      'SQLite background resources must not enter the Aspire reference branch',
    );
    assert(!output.includes('file:./database/${config.PrimaryDatabase}/'));
  });

  it('should include KV cache dependency when RequiresKv is true', () => {
    const kvProcessor: BackgroundProcessorEntry = {
      ...fixtures.MINIMAL_BACKGROUND,
      RequiresKv: true,
    };
    const output = generateRegisterBackground({
      ...emptyOptions,
      processors: { triggers: kvProcessor },
    });
    assertStringIncludes(output, '// KV cache dependency');
    // Single seam over the pre-built primary-cache wiring.
    assertStringIncludes(
      output,
      'await _withCacheReference(bg_0, infrastructure.primaryCacheWiring)',
    );
    assertStringIncludes(output, 'withCacheReference,');
    // EndpointProperty no longer imported — endpoint resolution moved to wiring.
    assertStringIncludes(
      output,
      "import { DenoNodeModulesDirMode } from '../.aspire/modules/aspire.mts'",
    );
  });

  it('uses the typed service map parameter for background service references', () => {
    const output = generateRegisterBackground({
      ...emptyOptions,
      processors: {
        workers: {
          ...fixtures.MINIMAL_BACKGROUND,
          ServiceReferences: ['users'],
        },
      },
    });

    assertStringIncludes(output, '_services: Map<string, DenoResource>');
    assertStringIncludes(output, '_services.get("users")?.getEndpoint(\'http\')');
    assert(!output.includes(" services.get('users')"));
  });

  it('should pass saga store backend appsettings to background env', () => {
    const sagaProcessor = {
      ...fixtures.MINIMAL_BACKGROUND,
      Sagas: { Store: { Backend: 'database' }, Projection: { Backend: 'none' } },
    } as BackgroundProcessorEntry;
    const output = generateRegisterBackground({
      ...emptyOptions,
      processors: { sagas: sagaProcessor },
    });
    assertStringIncludes(
      output,
      'bg_0.withEnvironment(\'NETSCRIPT_SAGA_STORE\', "database")',
    );
    assertStringIncludes(output, 'bg_0.withEnvironment(\'NETSCRIPT_SAGA_PROJECTION\', "none")');
  });

  it('should register the KV-backed child health endpoint and probe', () => {
    const sagaProcessor = {
      ...fixtures.MINIMAL_BACKGROUND,
      Entrypoint: 'sagas/runtime.ts',
      RequiresKv: true,
      Sagas: { Store: { Backend: 'kv' } },
    } as BackgroundProcessorEntry;
    const output = generateRegisterBackground({
      ...emptyOptions,
      processors: { sagas: sagaProcessor },
    });

    assertStringIncludes(output, "await bg_0.withHttpEndpoint({ env: 'PORT' })");
    assertStringIncludes(
      output,
      `await bg_0.withHttpHealthCheck({ path: '${RESOURCE_DEFAULTS.AppHealthCheckPath}', endpointName: '${RESOURCE_DEFAULTS.HttpEndpointName}' })`,
    );
    assert(
      output.indexOf('.withHttpEndpoint(') < output.indexOf('.withHttpHealthCheck('),
      'health probe must be registered after the saga endpoint it derives its base address from',
    );
  });

  it('should point triggers background at the generated trigger registry module', () => {
    const triggerProcessor: BackgroundProcessorEntry = {
      ...fixtures.MINIMAL_BACKGROUND,
      Entrypoint: 'triggers/runtime.ts',
    };
    const output = generateRegisterBackground({
      ...emptyOptions,
      processors: { triggers: triggerProcessor },
    });
    assertStringIncludes(
      output,
      "new URL('../../.netscript/generated/plugin-triggers/triggers.registry.ts', import.meta.url).href",
    );
    assertStringIncludes(
      output,
      "bg_0.withEnvironment('NETSCRIPT_TRIGGER_REGISTRY_MODULE', bg_0_triggerRegistryModule)",
    );
  });

  it('should handle empty processors', () => {
    const output = generateRegisterBackground(emptyOptions);
    assertStringIncludes(output, 'Promise.resolve(new Map<string, DenoResource>())');
  });
});
// generateRegisterApps
// --------------------------------------------------------------------------

describe('generateRegisterApps', () => {
  const emptyOptions = {
    apps: {},
    version: '1.0.0',
    denoDefaults: fixtures.MINIMAL_DENO_DEFAULTS,
  };

  it('should return a non-empty string', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: { frontend: fixtures.MINIMAL_APP },
    });
    assert(output.length > 0);
  });

  it('should include the standard file header', () => {
    const output = generateRegisterApps(emptyOptions);
    assertStringIncludes(output, fixtures.FILE_HEADER);
    assertStringIncludes(output, 'register-apps.mts');
  });

  it('should export registerApps async function', () => {
    const output = generateRegisterApps(emptyOptions);
    assertStringIncludes(output, 'export async function registerApps(');
  });

  it('should import buildViteEnvVarName from _aspire-compat only when web apps exist', () => {
    const empty = generateRegisterApps(emptyOptions);
    assert(!empty.includes('buildViteEnvVarName'));
    const populated = generateRegisterApps({
      ...emptyOptions,
      apps: { frontend: fixtures.MINIMAL_APP },
    });
    assertStringIncludes(populated, 'buildViteEnvVarName,');
    assertStringIncludes(populated, "from './_aspire-compat.mts'");
  });

  it('defaults to development and sets production mode for the explicit start task only', () => {
    const dev = generateRegisterApps({ ...emptyOptions, apps: { web: fixtures.MINIMAL_APP } });
    const production = generateRegisterApps({
      ...emptyOptions,
      apps: { web: { ...fixtures.MINIMAL_APP, TaskName: 'start' } },
    });
    assertStringIncludes(dev, '.withDenoTask("dev")');
    assert(!dev.includes(".withEnvironment('MODE', 'production')"));
    assertStringIncludes(production, '.withDenoTask("start")');
    assertStringIncludes(production, ".withEnvironment('MODE', 'production')");
  });

  it('should register app type via addDenoApp and withDenoTask with non-empty scriptPath', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: { frontend: fixtures.MINIMAL_APP },
    });
    assertStringIncludes(output, 'builder.addDenoApp("frontend", app_0_workdir, \'main.ts\');');
    assertStringIncludes(output, 'await app_0.withDenoTask("dev");');
    assert(!output.includes('--minimum-dependency-age=0'));
    assertStringIncludes(output, 'apps.set("frontend"');
  });

  it('should include enabled gate for each app', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: { frontend: fixtures.MINIMAL_APP },
    });
    assertStringIncludes(
      output,
      'config.Apps["frontend"]?.Enabled !== false',
    );
  });

  it('should configure endpoint-conditional OTEL identity for all app types without forcing withOtlpExporter', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: { frontend: fixtures.MINIMAL_APP },
    });
    assertStringIncludes(output, 'await app_0.withEnvironment(\'OTEL_SERVICE_NAME\', "frontend");');
    assertStringIncludes(
      output,
      "await app_0.withEnvironment('OTEL_RESOURCE_ATTRIBUTES', `service.version=${config.Version}`);",
    );
    assert(!output.includes('withOtlpExporter'));
    assert(!output.includes('buildOtelEnvVars'));
  });

  it('should include HTTP endpoint when port is configured', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: { frontend: fixtures.MINIMAL_APP },
    });
    assertStringIncludes(output, ".withHttpEndpoint({ port: 8000, env: 'PORT' })");
  });

  it('should enable browser logs and BrowserOrigins CORS after endpoint binding for app resources', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: { frontend: fixtures.MINIMAL_APP },
    });

    assertStringIncludes(output, 'await app_0.withBrowserLogs();');
    assertStringIncludes(output, 'property(EndpointProperty.BrowserOrigins)');
    assert(
      output.indexOf('app_0.withHttpEndpoint(') < output.indexOf('app_0.withBrowserLogs()'),
      'browser logs must be registered after the HTTP endpoint they browse',
    );
  });

  it('should use withDenoTask for app registration', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: { frontend: fixtures.MINIMAL_APP },
    });
    assertStringIncludes(output, 'await app_0.withDenoTask("dev");');
  });

  it('should include VITE service-discovery injection for service references', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: { dashboard: fixtures.APP_WITH_REFS },
    });
    assertStringIncludes(output, '// VITE service-discovery injection');
    assertStringIncludes(output, 'config.Apps["dashboard"]?.ServiceReferences ?? []');
    assertStringIncludes(output, 'config.Apps["dashboard"]?.PluginReferences ?? []');
    assertStringIncludes(output, 'buildViteEnvVarName(ref)');
    assertStringIncludes(output, 'services__${ref}__http__0');
  });

  it('should register desktop only when explicitly enabled', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: { dashboard: fixtures.DESKTOP_APP },
    });

    assertStringIncludes(output, '// --- app 0 ---');
    assertStringIncludes(output, 'config.Apps["dashboard"]?.Enabled === true');
  });

  it('should make desktop launch wait for the Fresh build resource', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: { dashboard: fixtures.DESKTOP_APP },
    });
    const buildDeclaration =
      'const app_0_build = builder.addDenoApp("dashboard-build", app_0_workdir, \'main.ts\');';
    const buildTask = 'await app_0_build.withDenoTask("build");';
    const windowDeclaration =
      'const app_0 = builder.addDenoApp("dashboard", app_0_workdir, \'main.ts\');';
    const windowTask = 'await app_0.withDenoTask("desktop:predev");';
    const windowArgs = "await app_0.withDenoScriptArgs(['--backend', 'cef']);";
    const buildDependency = 'await app_0.waitForCompletion(app_0_build);';

    assertStringIncludes(output, buildDeclaration);
    assertStringIncludes(output, buildTask);
    assertStringIncludes(output, windowDeclaration);
    assertStringIncludes(output, windowTask);
    assertStringIncludes(output, windowArgs);
    assertStringIncludes(output, buildDependency);
    assert(output.indexOf(buildDeclaration) < output.indexOf(windowDeclaration));
    assert(output.indexOf(windowDeclaration) < output.indexOf(buildDependency));
    assert(!output.includes("['task', 'desktop:predev', '--', '--backend', 'cef']"));
  });

  it('should apply desktop build and predev task defaults', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: {
        dashboard: {
          ...fixtures.DESKTOP_APP,
          Prebuild: undefined,
          TaskName: undefined,
        },
      },
    });

    assertStringIncludes(output, 'await app_0_build.withDenoTask("build");');
    assertStringIncludes(output, 'await app_0.withDenoTask("desktop:predev");');
    assertStringIncludes(output, "await app_0.withDenoScriptArgs(['--backend', 'cef']);");
  });

  it('should inject server-side discovery without an Aspire HTTP endpoint for desktop', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: { dashboard: fixtures.DESKTOP_APP },
    });

    assertStringIncludes(output, '// Server-side service-discovery injection');
    assertStringIncludes(output, "getResourceEndpoint(_services.get(ref), 'http')");
    assertStringIncludes(output, 'app_0.withEnvironment(`services__${ref}__http__0`, endpoint)');
    assertStringIncludes(output, "getResourceEndpoint(_plugins.get(ref), 'http')");
    assertStringIncludes(
      output,
      'app_0.withEnvironment(`services__${ref}__http__0`, endpoint)',
    );
    assert(!output.includes('buildViteEnvVarName('));
    assert(!output.includes('app_0.withHttpEndpoint('));
    assert(!output.includes("port: 8999, env: 'PORT'"));
  });

  it('should annotate app type in comment', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: { frontend: fixtures.MINIMAL_APP },
    });
    assertStringIncludes(output, '// --- app 0 ---');
  });

  // Regression guard for #954: without a registered health check Aspire treats a
  // merely-running process as healthy, so an app failing every request during SSR
  // still reported `Healthy`. The probe must be emitted, and must be emitted after
  // the endpoint whose base address it resolves against.
  it('should register an HTTP health probe for app resources', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: { frontend: fixtures.UNPINNED_APP },
    });
    assertStringIncludes(
      output,
      `await app_0.withHttpHealthCheck({ path: ${
        JSON.stringify(RESOURCE_DEFAULTS.AppHealthCheckPath)
      }, endpointName: '${RESOURCE_DEFAULTS.HttpEndpointName}' });`,
    );
    assert(
      output.indexOf('.withHttpEndpoint(') < output.indexOf('.withHttpHealthCheck('),
      'health probe must be registered after the HTTP endpoint it derives its base address from',
    );
  });

  it('should probe a custom path when HealthCheckPath is configured', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: {
        frontend: { ...fixtures.MINIMAL_APP, HealthCheckPath: '/_status' },
      },
    });
    assertStringIncludes(output, 'path: "/_status"');
    assert(!output.includes(`path: ${JSON.stringify(RESOURCE_DEFAULTS.AppHealthCheckPath)}`));
  });

  it('should omit the health probe when HealthCheckPath is false', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: { frontend: { ...fixtures.MINIMAL_APP, HealthCheckPath: false } },
    });
    assert(!output.includes('withHttpHealthCheck'));
  });

  it('should register a health probe for every endpoint-bearing executable', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: {
        shell: fixtures.TAURI_APP,
        desktop: fixtures.DESKTOP_APP,
        chores: fixtures.TASK_APP,
      },
    });
    assertStringIncludes(output, 'await app_0.withHttpHealthCheck(');
    assertStringIncludes(output, 'await app_2.withHttpHealthCheck(');
    assert(!output.includes('await app_1.withHttpHealthCheck('));
  });

  it('should not register a health probe for an endpoint-less task', () => {
    const output = generateRegisterApps({
      ...emptyOptions,
      apps: { chores: fixtures.UNPINNED_TASK_APP },
    });
    assert(!output.includes('withHttpHealthCheck'));
    assert(!output.includes('withBrowserLogs'));
  });

  it('should handle empty apps', () => {
    const output = generateRegisterApps(emptyOptions);
    assertStringIncludes(output, '// No apps configured');
  });
});
// generateRegisterTools
// --------------------------------------------------------------------------
