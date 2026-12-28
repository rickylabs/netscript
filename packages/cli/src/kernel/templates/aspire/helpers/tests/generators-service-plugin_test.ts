/**
 * @module templates/aspire/helpers/generators-service-plugin_test
 */

import { describe, it } from 'jsr:@std/testing@^1/bdd';
import { assertType, type IsExact } from 'jsr:@std/testing@^1/types';
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@^1';
import type { PluginEntry } from '@netscript/aspire/types';
import type { SagaProjectionBackend as HostingSagaProjectionBackend } from '@netscript/aspire/config';
import type { SagaProjectionBackend } from '@netscript/plugin-sagas-core/stores/backends';
import { generateRegisterServices } from '../register/generate-register-services.ts';
import { generateRegisterPlugins } from '../register/generate-register-plugins.ts';
import { generateRegisterBackground } from '../register/generate-register-background.ts';
import { isExternalDenoEntrypoint } from '../register/registration-preamble.ts';
import * as fixtures from './generators-test-support.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../../../application/registries/template-registry.ts';
import { netscriptJsrSpecifier } from '../../../../constants/jsr-specifiers.ts';
import { RESOURCE_DEFAULTS } from '@netscript/aspire/constants';

// These generators read templates synchronously, which requires a previously-
// awaited registry hydration. The tests exercise them directly (outside the CLI
// dispatch path), so hydrate at module load.
await DEFAULT_TEMPLATE_REGISTRY.hydrate();

Deno.test('saga projection hosting and runtime selector types stay equal', () => {
  assertType<IsExact<HostingSagaProjectionBackend, SagaProjectionBackend>>(true);
});

describe('generateRegisterServices', () => {
  const emptyOptions = {
    services: {},
    version: '1.0.0',
    denoDefaults: fixtures.MINIMAL_DENO_DEFAULTS,
  };

  it('should return a non-empty string', () => {
    const output = generateRegisterServices({
      ...emptyOptions,
      services: { users: fixtures.MINIMAL_SERVICE },
    });
    assert(output.length > 0);
  });

  it('should include the standard file header', () => {
    const output = generateRegisterServices(emptyOptions);
    assertStringIncludes(output, fixtures.FILE_HEADER);
    assertStringIncludes(output, 'register-services.mts');
  });

  it('should preserve the asynchronous empty services contract', () => {
    const output = generateRegisterServices(emptyOptions);
    assertStringIncludes(output, 'export function registerServices(');
    assertStringIncludes(output, 'return Promise.resolve(services);');
  });

  it('should import register-services dependencies', () => {
    const output = generateRegisterServices({
      ...emptyOptions,
      services: { users: fixtures.MINIMAL_SERVICE },
    });
    assertStringIncludes(output, 'applyDenoPermissions,');
    assertStringIncludes(output, 'extractPluginReferences,');
    assertStringIncludes(output, 'extractServiceReferences,');
    assertStringIncludes(output, 'resolvePermissions,');
    assertStringIncludes(output, 'resolveWorkspacePath,');
    assertStringIncludes(output, "from './_aspire-compat.mts'");
    assertStringIncludes(
      output,
      "import { DenoNodeModulesDirMode } from '../.aspire/modules/aspire.mts'",
    );
  });

  it('should generate two-pass registration structure', () => {
    const output = generateRegisterServices({
      ...emptyOptions,
      services: { users: fixtures.MINIMAL_SERVICE },
    });
    assertStringIncludes(output, '// --- Pass 1: Create all service resources ---');
    assertStringIncludes(output, 'export async function wireServiceReferences(');
  });

  it('should register services via addDenoApp with correct port and entrypoint', () => {
    const output = generateRegisterServices({
      ...emptyOptions,
      services: { users: fixtures.MINIMAL_SERVICE },
    });
    assertStringIncludes(output, "builder.addDenoApp('users', workdir, 'src/main.ts');");
    assertStringIncludes(
      output,
      'await applyDenoPermissions(resource, installationSecretPermissions(perms, installationSecretFile));',
    );
    assertStringIncludes(
      output,
      'await resource.withDenoNodeModulesDir({ mode: DenoNodeModulesDirMode.None });',
    );
    assertStringIncludes(
      output,
      "await resource.withDenoRuntimeArgs(['--minimum-dependency-age=0']);",
    );
    assertStringIncludes(output, "await resource.withHttpEndpoint({ port: 3000, env: 'PORT' });");
    assertStringIncludes(output, "services.set('users'");
  });

  it('should configure endpoint-conditional OTEL identity for each service without forcing withOtlpExporter', () => {
    const output = generateRegisterServices({
      ...emptyOptions,
      services: { users: fixtures.MINIMAL_SERVICE },
    });
    assertStringIncludes(output, "await resource.withEnvironment('OTEL_SERVICE_NAME', 'users');");
    assertStringIncludes(
      output,
      "await resource.withEnvironment('OTEL_RESOURCE_ATTRIBUTES', `service.version=${config.Version}`);",
    );
    assert(!output.includes('withOtlpExporter'));
    assert(!output.includes('buildOtelEnvVars'));
  });

  it('should register an HTTP health probe after the endpoint for unpinned services', () => {
    const output = generateRegisterServices({
      ...emptyOptions,
      services: { users: fixtures.UNPINNED_SERVICE },
    });

    assertStringIncludes(
      output,
      `await resource.withHttpHealthCheck({ path: '${RESOURCE_DEFAULTS.AppHealthCheckPath}', endpointName: '${RESOURCE_DEFAULTS.HttpEndpointName}' });`,
    );
    assert(
      output.indexOf('.withHttpEndpoint(') < output.indexOf('.withHttpHealthCheck('),
      'service health probe must follow its HTTP endpoint',
    );
  });

  it('should support custom and disabled service health probes', () => {
    const custom = generateRegisterServices({
      ...emptyOptions,
      services: { users: { ...fixtures.UNPINNED_SERVICE, HealthCheckPath: '/ready' } },
    });
    const disabled = generateRegisterServices({
      ...emptyOptions,
      services: { users: { ...fixtures.UNPINNED_SERVICE, HealthCheckPath: false } },
    });

    assertStringIncludes(custom, "path: '/ready'");
    assert(!disabled.includes('withHttpHealthCheck'));
  });

  it('should use --watch-hmr flag for services (HMR-capable)', () => {
    const output = generateRegisterServices({
      ...emptyOptions,
      services: { users: fixtures.MINIMAL_SERVICE },
    });
    assertStringIncludes(output, "'--watch-hmr'");
  });

  it('should set NETSCRIPT_WATCH_MODE for watched services including path-qualified watch flags', () => {
    const watchEnv = "withEnvironment('NETSCRIPT_WATCH_MODE', 'true')";
    const unwatched = generateRegisterServices({
      ...emptyOptions,
      services: { users: fixtures.MINIMAL_SERVICE },
      denoDefaults: { ...fixtures.MINIMAL_DENO_DEFAULTS, WatchMode: false },
    });
    const excludeOnly = generateRegisterServices({
      ...emptyOptions,
      services: {
        users: {
          ...fixtures.MINIMAL_SERVICE,
          Permissions: ['--allow-net', '--watch-exclude=tmp'],
        },
      },
      denoDefaults: { ...fixtures.MINIMAL_DENO_DEFAULTS, WatchMode: false },
    });
    const watchedByDefault = generateRegisterServices({
      ...emptyOptions,
      services: { users: fixtures.MINIMAL_SERVICE },
      denoDefaults: { ...fixtures.MINIMAL_DENO_DEFAULTS, WatchMode: true },
    });
    const watchedByPermission = generateRegisterServices({
      ...emptyOptions,
      services: {
        users: {
          ...fixtures.MINIMAL_SERVICE,
          Permissions: ['--allow-net', '--watch-hmr'],
        },
      },
      denoDefaults: { ...fixtures.MINIMAL_DENO_DEFAULTS, WatchMode: false },
    });
    const watchedByPathQualifiedHmr = generateRegisterServices({
      ...emptyOptions,
      services: {
        users: {
          ...fixtures.MINIMAL_SERVICE,
          Permissions: ['--allow-env', '--allow-net', '--watch-hmr=src'],
        },
      },
      denoDefaults: { ...fixtures.MINIMAL_DENO_DEFAULTS, WatchMode: false },
    });
    const watchedByPathQualifiedWatch = generateRegisterServices({
      ...emptyOptions,
      services: {
        users: {
          ...fixtures.MINIMAL_SERVICE,
          Permissions: ['--allow-env', '--allow-net', '--watch=src'],
        },
      },
      denoDefaults: { ...fixtures.MINIMAL_DENO_DEFAULTS, WatchMode: false },
    });
    assertEquals(unwatched.includes(watchEnv), false);
    assertEquals(excludeOnly.includes(watchEnv), false);
    assertStringIncludes(watchedByDefault, watchEnv);
    assertStringIncludes(watchedByPermission, watchEnv);
    assertStringIncludes(watchedByPathQualifiedHmr, watchEnv);
    assertStringIncludes(watchedByPathQualifiedWatch, watchEnv);
  });

  it('never injects --allow-ffi for Drizzle SQLite or server engines', () => {
    const engines = [undefined, 'Postgres', 'Mysql', 'Mssql', 'Sqlite'] as const;

    for (const databaseEngine of engines) {
      const output = generateRegisterServices({
        ...emptyOptions,
        services: { users: fixtures.MINIMAL_SERVICE },
        databaseEngine,
      });
      const emittedFfiPermissions = output.match(/--allow-ffi/g)?.length ?? 0;

      assertEquals(
        emittedFfiPermissions,
        0,
        `${databaseEngine ?? 'none'} service permission set`,
      );
    }
  });

  it('should preserve explicit service permissions without duplicating FFI', () => {
    const output = generateRegisterServices({
      ...emptyOptions,
      services: {
        users: {
          ...fixtures.MINIMAL_SERVICE,
          Permissions: ['--allow-net', '--allow-ffi'],
        },
      },
      databaseEngine: 'Sqlite',
    });

    assertStringIncludes(output, '["--allow-net","--allow-ffi"]');
    assertEquals(output.match(/--allow-ffi/g)?.length, 1);
  });

  it('keeps non-SQLite service output byte-identical', () => {
    const options = {
      ...emptyOptions,
      services: { users: fixtures.MINIMAL_SERVICE },
    };
    const baseline = generateRegisterServices(options);
    const engines = [undefined, 'Postgres', 'Mysql', 'Mssql'] as const;

    for (const databaseEngine of engines) {
      assertEquals(
        generateRegisterServices({ ...options, databaseEngine }),
        baseline,
        `${databaseEngine ?? 'none'} service output`,
      );
    }
  });

  it('should wire primary database dependency for all services', () => {
    const output = generateRegisterServices({
      ...emptyOptions,
      services: { users: fixtures.MINIMAL_SERVICE },
    });
    assertStringIncludes(output, '// Database dependency');
    assertStringIncludes(output, 'else if (infrastructure.primaryDatabase)');
    assertStringIncludes(
      output,
      "resource.withEnvironment('DATABASE_URL', infrastructure.primaryDatabase)",
    );
    assertStringIncludes(
      output,
      'databaseBinding.withEnvironment(databaseEnvKey, infrastructure.primaryDatabase)',
    );
    assertStringIncludes(output, '.withReference(infrastructure.primaryDatabase)');
    assertStringIncludes(output, '.waitFor(infrastructure.primaryDatabase)');
    assertStringIncludes(output, "sqliteDatabase?.Engine === 'Sqlite'");
    assertStringIncludes(output, 'buildDatabaseProviderEnvVars(config)');
    assertStringIncludes(output, 'Object.entries(databaseProviderEnv)');
    assertStringIncludes(output, 'buildSqliteDatabaseUrl(appHostDir');
    assert(
      output.indexOf("sqliteDatabase?.Engine === 'Sqlite'") <
        output.indexOf('else if (infrastructure.primaryDatabase)'),
      'SQLite must bind by file URL before the server-database Aspire reference branch',
    );
    assert(!output.includes('file:./database/${config.PrimaryDatabase}/'));
  });

  it('should wire service references from the services map', () => {
    const output = generateRegisterServices({
      ...emptyOptions,
      services: {
        users: fixtures.MINIMAL_SERVICE,
        orders: fixtures.SERVICE_WITH_REFS,
      },
    });
    assertStringIncludes(output, 'for (const ref of extractServiceReferences(entry))');
    assertStringIncludes(output, "const endpoint = await services.get(ref)?.getEndpoint('http')");
    assertStringIncludes(output, 'services__${ref}__http__0');
  });

  it('should wire plugin references from the plugins map', () => {
    const output = generateRegisterServices({
      ...emptyOptions,
      services: {
        reporting: fixtures.SERVICE_WITH_PLUGIN_REFS,
      },
    });
    assertStringIncludes(output, 'for (const ref of extractPluginReferences(entry))');
    assertStringIncludes(output, "const endpoint = await plugins.get(ref)?.getEndpoint('http')");
    assertStringIncludes(output, 'services__${ref}__http__0');
  });

  it('should handle empty services', () => {
    const output = generateRegisterServices(emptyOptions);
    assertStringIncludes(output, '// No services configured');
    assertStringIncludes(output, 'export function wireServiceReferences(');
    assertStringIncludes(output, 'return Promise.resolve();');
  });

  it('wraps external service entrypoints via resolveDenoScriptUrl while leaving in-workdir entrypoints raw', () => {
    const relativeOut = generateRegisterServices({
      ...emptyOptions,
      services: { users: fixtures.MINIMAL_SERVICE },
    });
    assert(!relativeOut.includes('resolveDenoScriptUrl'));

    const externalOut = generateRegisterServices({
      ...emptyOptions,
      services: {
        users: {
          ...fixtures.MINIMAL_SERVICE,
          Entrypoint: '/external/services/users/src/main.ts',
        },
      },
    });
    assertStringIncludes(externalOut, 'resolveDenoScriptUrl,');
    assertStringIncludes(
      externalOut,
      'builder.addDenoApp(\'users\', workdir, resolveDenoScriptUrl(workdir, "/external/services/users/src/main.ts"));',
    );
  });
});
// generateRegisterPlugins
// --------------------------------------------------------------------------

describe('generateRegisterPlugins', () => {
  const emptyOptions = {
    plugins: {},
    version: '1.0.0',
    denoDefaults: fixtures.MINIMAL_DENO_DEFAULTS,
  };

  it('should return a non-empty string', () => {
    const output = generateRegisterPlugins({
      ...emptyOptions,
      plugins: { auth: fixtures.MINIMAL_PLUGIN },
    });
    assert(output.length > 0);
  });

  it('should include the standard file header', () => {
    const output = generateRegisterPlugins(emptyOptions);
    assertStringIncludes(output, fixtures.FILE_HEADER);
    assertStringIncludes(output, 'register-plugins.mts');
  });

  it('should export registerPlugins with an asynchronous return contract', () => {
    const output = generateRegisterPlugins(emptyOptions);
    assertStringIncludes(output, 'export function registerPlugins(');
    assertStringIncludes(output, 'Promise<Map<string, DenoResource>>');
  });

  it('should generate two-pass registration structure', () => {
    const output = generateRegisterPlugins({
      ...emptyOptions,
      plugins: { auth: fixtures.MINIMAL_PLUGIN },
    });
    assertStringIncludes(output, '// --- Pass 1: Create all plugin resources ---');
    assertStringIncludes(
      output,
      '// --- Pass 2: Wire plugin\u2192plugin cross-references ---',
    );
  });

  it('should register plugins via addDenoApp with correct port', () => {
    const output = generateRegisterPlugins({
      ...emptyOptions,
      plugins: { auth: fixtures.MINIMAL_PLUGIN },
    });
    assertStringIncludes(output, 'builder.addDenoApp("auth", workdir, "src/main.ts");');
    assertStringIncludes(output, 'await applyDenoPermissions(resource,');
    assertStringIncludes(output, "await resource.withDenoConfig('deno.json');");
    assertStringIncludes(
      output,
      'await resource.withDenoNodeModulesDir({ mode: DenoNodeModulesDirMode.None });',
    );
    assertStringIncludes(
      output,
      "await resource.withDenoRuntimeArgs(['--minimum-dependency-age=0']);",
    );
    assertStringIncludes(output, "'--unstable-no-legacy-abort'");
    assertStringIncludes(output, "await resource.withHttpEndpoint({ port: 4400, env: 'PORT' });");
    assertStringIncludes(
      output,
      "if (perms.some((f) => f === '--watch' || f === '--watch-hmr' || f.startsWith('--watch=') || f.startsWith('--watch-hmr='))) {",
    );
    assertStringIncludes(output, "await resource.withEnvironment('NETSCRIPT_WATCH_MODE', 'true');");
    assertStringIncludes(output, 'plugins.set("auth"');
  });

  it('never injects --allow-ffi for Drizzle SQLite plugin services while preserving explicit FFI', () => {
    const output = generateRegisterPlugins({
      ...emptyOptions,
      plugins: { auth: fixtures.MINIMAL_PLUGIN },
      databaseEngine: 'Sqlite',
    });
    const explicitOutput = generateRegisterPlugins({
      ...emptyOptions,
      plugins: {
        auth: {
          ...fixtures.MINIMAL_PLUGIN,
          Permissions: ['--allow-net', '--allow-ffi'],
        },
      },
      databaseEngine: 'Sqlite',
    });

    assertEquals(output.match(/--allow-ffi/g)?.length ?? 0, 0);
    assertEquals(explicitOutput.match(/--allow-ffi/g)?.length, 1);
  });

  it('keeps non-SQLite plugin output byte-identical', () => {
    const options = {
      ...emptyOptions,
      plugins: { auth: fixtures.MINIMAL_PLUGIN },
    };
    const baseline = generateRegisterPlugins(options);
    const engines = [undefined, 'Postgres', 'Mysql', 'Mssql'] as const;

    for (const databaseEngine of engines) {
      assertEquals(
        generateRegisterPlugins({ ...options, databaseEngine }),
        baseline,
        `${databaseEngine ?? 'none'} plugin output`,
      );
    }
  });

  it('should configure endpoint-conditional OTEL identity for each plugin without forcing withOtlpExporter', () => {
    const output = generateRegisterPlugins({
      ...emptyOptions,
      plugins: { auth: fixtures.MINIMAL_PLUGIN },
    });
    assertStringIncludes(output, 'await resource.withEnvironment(\'OTEL_SERVICE_NAME\', "auth");');
    assertStringIncludes(
      output,
      "await resource.withEnvironment('OTEL_RESOURCE_ATTRIBUTES', `service.version=${config.Version}`);",
    );
    assert(!output.includes('withOtlpExporter'));
    assert(!output.includes('buildOtelEnvVars'));
  });

  it('should register an HTTP health probe after the endpoint for unpinned plugins', () => {
    const output = generateRegisterPlugins({
      ...emptyOptions,
      plugins: { auth: fixtures.UNPINNED_PLUGIN },
    });

    assertStringIncludes(
      output,
      `await resource.withHttpHealthCheck({ path: ${
        JSON.stringify(RESOURCE_DEFAULTS.AppHealthCheckPath)
      }, endpointName: '${RESOURCE_DEFAULTS.HttpEndpointName}' });`,
    );
    assert(
      output.indexOf('.withHttpEndpoint(') < output.indexOf('.withHttpHealthCheck('),
      'plugin health probe must follow its HTTP endpoint',
    );
  });

  it('should support custom and disabled plugin health probes', () => {
    const custom = generateRegisterPlugins({
      ...emptyOptions,
      plugins: { auth: { ...fixtures.UNPINNED_PLUGIN, HealthCheckPath: '/ready' } },
    });
    const disabled = generateRegisterPlugins({
      ...emptyOptions,
      plugins: { auth: { ...fixtures.UNPINNED_PLUGIN, HealthCheckPath: false } },
    });

    assertStringIncludes(custom, 'path: "/ready"');
    assert(!disabled.includes('withHttpHealthCheck'));
  });

  it('should inject configured plugin environment variables', () => {
    const output = generateRegisterPlugins({
      ...emptyOptions,
      plugins: {
        auth: {
          ...fixtures.MINIMAL_PLUGIN,
          Environment: { NETSCRIPT_AUTH_BACKEND: 'kv-oauth', AUTH_SECRET: 'test-secret' },
        },
      },
    });
    assertStringIncludes(
      output,
      'const configuredEnvironment = {"NETSCRIPT_AUTH_BACKEND":"kv-oauth"}',
    );
    assertStringIncludes(output, 'resource.withEnvironment(key, value)');
  });

  it('should wire plugin\u2192plugin references in pass 2', () => {
    const output = generateRegisterPlugins({
      ...emptyOptions,
      plugins: {
        auth: fixtures.MINIMAL_PLUGIN,
        notifications: fixtures.PLUGIN_WITH_REFS,
      },
    });
    assertStringIncludes(
      output,
      '// --- plugin 1: wire PluginReferences via endpoint env vars ---',
    );
    assertStringIncludes(output, 'plugins.get("auth")?.getEndpoint(\'http\')');
    assertStringIncludes(output, 'resource.withEnvironment("services__auth__http__0"');
  });

  it('should wire service references in pass 1 (services already exist)', () => {
    const output = generateRegisterPlugins({
      ...emptyOptions,
      plugins: { notifications: fixtures.PLUGIN_WITH_REFS },
    });
    assertStringIncludes(
      output,
      '// Service references (wired via endpoint env vars',
    );
    assertStringIncludes(output, 'services.get("users")?.getEndpoint(\'http\')');
    assertStringIncludes(output, 'resource.withEnvironment("services__users__http__0"');
  });

  it('should handle RequiresDb dependency', () => {
    const output = generateRegisterPlugins({
      ...emptyOptions,
      plugins: { auth: fixtures.MINIMAL_PLUGIN },
    });
    assertStringIncludes(output, '// Database dependency');
    assertStringIncludes(output, 'infrastructure.primaryDatabase');
    assertStringIncludes(output, "withEnvironment('DATABASE_URL'");
    assertStringIncludes(output, "sqliteDatabase?.Engine === 'Sqlite'");
    assertStringIncludes(output, 'buildDatabaseProviderEnvVars(config)');
    assertStringIncludes(output, 'buildSqliteDatabaseUrl(appHostDir');
    assertStringIncludes(output, 'else if (infrastructure.primaryDatabase)');
    assert(
      output.indexOf("sqliteDatabase?.Engine === 'Sqlite'") <
        output.indexOf('else if (infrastructure.primaryDatabase)'),
      'SQLite plugins must not enter the Aspire reference branch',
    );
    assert(!output.includes('file:./database/${config.PrimaryDatabase}/'));
  });

  it('should handle RequiresKv dependency via the withCacheReference seam', () => {
    const kvPlugin: PluginEntry = { ...fixtures.MINIMAL_PLUGIN, RequiresKv: true };
    const output = generateRegisterPlugins({
      ...emptyOptions,
      plugins: { cache: kvPlugin },
    });
    assertStringIncludes(output, '// KV cache dependency');
    // The cache seam is a single helper call over pre-built wiring — no inline
    // endpoint/env handling leaks into the consumer.
    assertStringIncludes(
      output,
      'await withCacheReference(resource, infrastructure.primaryCacheWiring)',
    );
    assertStringIncludes(output, 'withCacheReference,');
    // EndpointProperty is no longer imported — endpoint resolution moved to the
    // infrastructure wiring layer.
    assertStringIncludes(
      output,
      "import { DenoNodeModulesDirMode } from '../.aspire/modules/aspire.mts'",
    );
  });

  it('should pass saga store backend appsettings to plugin env', () => {
    const sagaPlugin = {
      ...fixtures.MINIMAL_PLUGIN,
      Sagas: { Store: { Backend: 'database' }, Projection: { Backend: 'none' } },
    } as PluginEntry;
    const output = generateRegisterPlugins({
      ...emptyOptions,
      plugins: { 'sagas-api': sagaPlugin },
    });
    assertStringIncludes(
      output,
      'resource.withEnvironment(\'NETSCRIPT_SAGA_STORE\', "database")',
    );
    assertStringIncludes(output, 'resource.withEnvironment(\'NETSCRIPT_SAGA_PROJECTION\', "none")');
  });

  it('should point triggers API at the generated trigger registry module', () => {
    const triggerPlugin: PluginEntry = {
      ...fixtures.MINIMAL_PLUGIN,
      Entrypoint: netscriptJsrSpecifier('plugin-triggers', '/services'),
    };
    const output = generateRegisterPlugins({
      ...emptyOptions,
      plugins: { 'triggers-api': triggerPlugin },
    });
    assertStringIncludes(
      output,
      "new URL('../../.netscript/generated/plugin-triggers/triggers.registry.ts', import.meta.url).href",
    );
    assertStringIncludes(
      output,
      "resource.withEnvironment('NETSCRIPT_TRIGGER_REGISTRY_MODULE', triggerRegistryModule)",
    );
  });

  it('should handle empty plugins', () => {
    const output = generateRegisterPlugins(emptyOptions);
    assertStringIncludes(output, 'Promise.resolve(new Map<string, DenoResource>())');
    assert(!output.includes('builder.addDenoApp('));
    assert(!output.includes('/services'));
  });

  it('classifies external vs in-workdir Deno entrypoints for Aspire 17 addDenoApp', () => {
    for (
      const external of [
        '/home/runner/work/netscript/plugins/workers/services/src/main.ts',
        'C:\\workspace\\plugins\\workers\\services\\src\\main.ts',
        '\\\\server\\share\\plugins\\workers\\main.ts',
        '../outside/main.ts',
        'a/../../outside.ts',
      ]
    ) {
      assertEquals(isExternalDenoEntrypoint(external), true, external);
    }
    for (
      const inWorkdir of [
        'src/main.ts',
        './main.ts',
        'a/../b/main.ts',
        netscriptJsrSpecifier('plugin-workers', '/services'),
        'file:///tmp/main.ts',
        'https://example.com/main.ts',
        '@netscript/plugin-workers/services',
      ]
    ) {
      assertEquals(isExternalDenoEntrypoint(inWorkdir), false, inWorkdir);
    }
  });

  it('wraps external plugin and background entrypoints in resolveDenoScriptUrl while keeping relative and jsr entrypoints unwrapped', () => {
    const jsrPlugin = generateRegisterPlugins({
      ...emptyOptions,
      plugins: {
        'workers-api': {
          ...fixtures.MINIMAL_PLUGIN,
          Entrypoint: netscriptJsrSpecifier('plugin-workers', '/services'),
        },
      },
    });
    assert(!jsrPlugin.includes('resolveDenoScriptUrl'));

    const absPlugin = generateRegisterPlugins({
      ...emptyOptions,
      plugins: {
        'workers-api': {
          ...fixtures.MINIMAL_PLUGIN,
          Entrypoint: '/home/runner/work/netscript/plugins/workers/services/src/main.ts',
        },
        shared: { ...fixtures.MINIMAL_PLUGIN, Entrypoint: '../shared/main.ts' },
      },
    });
    assertStringIncludes(absPlugin, 'resolveDenoScriptUrl,');
    assertStringIncludes(
      absPlugin,
      'builder.addDenoApp("workers-api", workdir, resolveDenoScriptUrl(workdir, "/home/runner/work/netscript/plugins/workers/services/src/main.ts"));',
    );
    assertStringIncludes(
      absPlugin,
      'builder.addDenoApp("shared", workdir, resolveDenoScriptUrl(workdir, "../shared/main.ts"));',
    );

    const bgOut = generateRegisterBackground({
      version: '1.0.0',
      denoDefaults: fixtures.MINIMAL_DENO_DEFAULTS,
      processors: {
        ext: { ...fixtures.MINIMAL_BACKGROUND, Entrypoint: '../external-worker/runtime.ts' },
      },
    });
    assertStringIncludes(bgOut, 'resolveDenoScriptUrl,');
    assertStringIncludes(
      bgOut,
      'builder.addDenoApp("ext", bg_0_workdir, resolveDenoScriptUrl(bg_0_workdir, "../external-worker/runtime.ts"));',
    );
  });
});
// generateRegisterBackground
// --------------------------------------------------------------------------
