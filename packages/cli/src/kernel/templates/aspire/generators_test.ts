/**
 * @module templates/aspire/generators_test
 *
 * Unit tests for Aspire Tier 1 generators.
 */

import { describe, it } from 'jsr:@std/testing@^1/bdd';
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@^1';
import { generateGlobalJson } from './generate-global-json.ts';
import { generateAspireConfig } from './generate-aspire-config.ts';
import { generateAppsettings } from './generate-appsettings.ts';
import { SCAFFOLD_VERSIONS } from '../../constants/scaffold/scaffold-versions.ts';

// ============================================================================
// generateGlobalJson
// ============================================================================

describe('generateGlobalJson', () => {
  it('should produce valid JSON with SDK version', () => {
    const output = generateGlobalJson();
    const config = JSON.parse(output);
    assertEquals(config.sdk.version, SCAFFOLD_VERSIONS.DOTNET_SDK);
  });

  it('should set rollForward to latestMinor', () => {
    const config = JSON.parse(generateGlobalJson());
    assertEquals(config.sdk.rollForward, 'latestMinor');
  });

  it('should allow prereleases', () => {
    const config = JSON.parse(generateGlobalJson());
    assertEquals(config.sdk.allowPrerelease, true);
  });

  it('should accept custom SDK version', () => {
    const output = generateGlobalJson({ sdkVersion: '9.0.0' });
    const config = JSON.parse(output);
    assertEquals(config.sdk.version, '9.0.0');
  });

  it('should end with trailing newline', () => {
    assert(generateGlobalJson().endsWith('\n'));
  });

  it('keeps the root and sdk key ordering stable', () => {
    const config = JSON.parse(generateGlobalJson());

    assertEquals(Object.keys(config), ['sdk']);
    assertEquals(Object.keys(config.sdk), [
      'version',
      'rollForward',
      'allowPrerelease',
    ]);
  });
});

// ============================================================================
// generateAspireConfig
// ============================================================================

describe('generateAspireConfig', () => {
  it('should produce valid JSON with appHostPath', () => {
    const output = generateAspireConfig();
    const config = JSON.parse(output);
    assertEquals(config.appHostPath, 'aspire/apphost.mts');
  });

  it('should accept custom appHostPath', () => {
    const output = generateAspireConfig({ appHostPath: 'infra/Host' });
    const config = JSON.parse(output);
    assertEquals(config.appHostPath, 'infra/Host');
  });

  it('should end with trailing newline', () => {
    assert(generateAspireConfig().endsWith('\n'));
  });

  it('keeps the minimal config shape stable', () => {
    const config = JSON.parse(generateAspireConfig());

    assertEquals(Object.keys(config), ['appHostPath']);
  });
});

// ============================================================================
// generateAppsettings
// ============================================================================

describe('generateAppsettings', () => {
  it('should produce valid JSON with NetScript config root', () => {
    const config = JSON.parse(generateAppsettings());
    assert(config.NetScript, 'top-level NetScript key');
    assertEquals(typeof config.NetScript.Name, 'string');
    assert(config.NetScript.Otel, 'NetScript.Otel block');
    assert(config.NetScript.Apps, 'NetScript.Apps block');
  });

  it('should include OTEL endpoint under NetScript.Otel', () => {
    const config = JSON.parse(generateAppsettings());
    assertStringIncludes(config.NetScript.Otel.HttpEndpoint, 'localhost');
  });

  it('should accept custom appPort and otelPort', () => {
    const config = JSON.parse(
      generateAppsettings({
        appName: 'dashboard',
        appPort: 9000,
        otelPort: 9001,
      }),
    );
    assertEquals(config.NetScript.Apps.dashboard.HostPort, 9000);
    assertStringIncludes(config.NetScript.Otel.HttpEndpoint, '9001');
  });

  it('should pin no app host port by default', () => {
    const config = JSON.parse(generateAppsettings({ appName: 'dashboard' }));
    assertEquals(config.NetScript.Apps.dashboard.HostPort, undefined);
    assertEquals(config.NetScript.Apps.dashboard.Port, undefined);
  });

  it('should omit Databases/PrimaryDatabase when dbEngine is none', () => {
    const config = JSON.parse(generateAppsettings({ dbEngine: 'none' }));
    assertEquals(config.NetScript.Databases, {});
    assertEquals(config.NetScript.PrimaryDatabase, undefined);
  });

  it('defaults shared cache to garnet', () => {
    const config = JSON.parse(generateAppsettings());

    assertEquals(config.NetScript.PrimaryCache, 'garnet');
    assertEquals(config.NetScript.Cache.garnet.Engine, 'Garnet');
    assertEquals(config.NetScript.Cache.garnet.Mode, 'Container');
    assertEquals(config.NetScript.Cache.garnet.DataPath, '.data/garnet');
  });

  it('emits redis cache appsettings when selected', () => {
    const config = JSON.parse(generateAppsettings({ cacheBackend: 'redis' }));

    assertEquals(config.NetScript.PrimaryCache, 'redis');
    assertEquals(config.NetScript.Cache.redis.Engine, 'Redis');
    assertEquals(config.NetScript.Cache.redis.Mode, 'Container');
    assertEquals(config.NetScript.Cache.redis.DataPath, '.data/redis');
  });

  it('can omit shared cache emission', () => {
    const config = JSON.parse(generateAppsettings({ cache: false }));

    assertEquals(config.NetScript.PrimaryCache, undefined);
    assertEquals(config.NetScript.Cache, {});
  });

  it('emits garnet cache appsettings when selected', () => {
    const config = JSON.parse(generateAppsettings({ cacheBackend: 'garnet' }));

    assertEquals(config.NetScript.PrimaryCache, 'garnet');
    assertEquals(config.NetScript.Cache.garnet.Engine, 'Garnet');
    assertEquals(config.NetScript.Cache.garnet.DataPath, '.data/garnet');
  });

  it('emits deno-kv cache appsettings when selected', () => {
    const config = JSON.parse(generateAppsettings({ cacheBackend: 'deno-kv' }));

    assertEquals(config.NetScript.PrimaryCache, 'deno-kv');
    assertEquals(config.NetScript.Cache['deno-kv'].Engine, 'DenoKv');
    assertEquals(config.NetScript.Cache['deno-kv'].Mode, 'Container');
    assertEquals(config.NetScript.Cache['deno-kv'].DataPath, 'data/kv');
  });

  it('should register Postgres engine when dbEngine is postgres', () => {
    const config = JSON.parse(
      generateAppsettings({ name: 'alpha-app', dbEngine: 'postgres' }),
    );
    assertEquals(config.NetScript.PrimaryDatabase, 'main');
    assertEquals(config.NetScript.Databases.main.Engine, 'Postgres');
    assertEquals(config.NetScript.Databases.main.Mode, 'Container');
    assertEquals(config.NetScript.Databases.main.Persistent, true);
    assertEquals(config.NetScript.Databases.main.DataPath, '.data/main');
    assertEquals(config.NetScript.Databases.main.AutoMigrate, 'on-start');
    assertEquals(config.NetScript.Databases.main.AutoSeed, 'on-empty');
    assertEquals(config.NetScript.Databases.main.RoleScoped, true);
    assertEquals(config.NetScript.Tools, {});
  });

  it('should register Sqlite engine with Local mode and DataPath', () => {
    const config = JSON.parse(
      generateAppsettings({ name: 'alpha-app', dbEngine: 'sqlite' }),
    );
    assertEquals(config.NetScript.PrimaryDatabase, 'main');
    assertEquals(config.NetScript.Databases.main.Engine, 'Sqlite');
    assertEquals(config.NetScript.Databases.main.Mode, 'Local');
    assertEquals(config.NetScript.Databases.main.DataPath, '.data/main/alpha_app.db');
  });

  it('should register MSSQL engine with matching Aspire password parameter', () => {
    const config = JSON.parse(
      generateAppsettings({ name: 'alpha-app', dbEngine: 'mssql' }),
    );
    assertEquals(config.Parameters['main-password'], 'NetscriptE2e!Sql2026');
    assertEquals(config.NetScript.PrimaryDatabase, 'main');
    assertEquals(config.NetScript.Databases.main.Engine, 'Mssql');
    assertEquals(config.NetScript.Databases.main.Mode, 'Container');
    assertEquals(config.NetScript.Databases.main.Persistent, true);
  });

  it('should include example service when provided, pinning no host port', () => {
    const config = JSON.parse(
      generateAppsettings({
        name: 'alpha-app',
        service: { name: 'users' },
      }),
    );
    assertEquals(config.NetScript.Services.users.HostPort, undefined);
    assertEquals(config.NetScript.Services.users.Port, undefined);
    assertEquals(config.NetScript.Services.users.Runtime, 'deno');
    assertEquals(config.NetScript.Services.users.Entrypoint, 'src/main.ts');
  });

  it('should pin the host port a caller explicitly requests', () => {
    const config = JSON.parse(
      generateAppsettings({
        name: 'alpha-app',
        service: { name: 'users', hostPort: 3005 },
      }),
    );
    assertEquals(config.NetScript.Services.users.HostPort, 3005);
  });

  it('should produce an empty Services block when no service provided', () => {
    const config = JSON.parse(generateAppsettings());
    assertEquals(config.NetScript.Services, {});
  });

  it('should omit Prisma Studio when no database is configured', () => {
    const config = JSON.parse(generateAppsettings({ dbEngine: 'none' }));
    assertEquals(config.NetScript.Tools, {});
  });

  it('should end with trailing newline', () => {
    assert(generateAppsettings().endsWith('\n'));
  });

  it('keeps the default NetScript key ordering stable', () => {
    const config = JSON.parse(generateAppsettings());

    assertEquals(Object.keys(config), ['NetScript']);
    assertEquals(Object.keys(config.NetScript), [
      'Name',
      'Version',
      'Otel',
      'PrimaryCache',
      'Databases',
      'Cache',
      'Services',
      'Plugins',
      'BackgroundProcessors',
      'Apps',
      'Tools',
    ]);
    assertEquals(Object.keys(config.NetScript.Apps), ['my-app-web']);
  });

  it('keeps service + postgres sections structurally stable', () => {
    const config = JSON.parse(generateAppsettings({
      name: 'alpha-app',
      appName: 'dashboard',
      service: { name: 'users' },
      dbEngine: 'postgres',
    }));

    assertEquals(Object.keys(config.NetScript), [
      'Name',
      'Version',
      'Otel',
      'PrimaryDatabase',
      'PrimaryCache',
      'Databases',
      'Cache',
      'Services',
      'Plugins',
      'BackgroundProcessors',
      'Apps',
      'Tools',
    ]);
    assertEquals(Object.keys(config.NetScript.Databases.main), [
      'Enabled',
      'Engine',
      'Mode',
      'DatabaseName',
      'Persistent',
      'DataPath',
      'AutoMigrate',
      'AutoSeed',
      'RoleScoped',
    ]);
    assertEquals(Object.keys(config.NetScript.Services), ['users']);
    assertEquals(Object.keys(config.NetScript.Apps), ['dashboard']);
    assertEquals(config.NetScript.Tools, {});
  });
});
