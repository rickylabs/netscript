/**
 * @module templates/aspire/helpers/generate-register-infrastructure_test
 */

import { assert, assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { describe, it } from '@std/testing/bdd';
import { DbError } from '@netscript/database/contracts';

import { generateRegisterInfrastructure } from '../register/generate-register-infrastructure.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../../../application/registries/template-registry.ts';
import { SCAFFOLD_VERSIONS } from '../../../../constants/scaffold/scaffold-versions.ts';

// `generateRegisterInfrastructure` reads templates synchronously, which requires a
// previously-awaited registry hydration. The tests exercise it directly (outside
// the CLI dispatch path), so hydrate at module load.
await DEFAULT_TEMPLATE_REGISTRY.hydrate();

function countOccurrences(value: string, needle: string): number {
  return value.split(needle).length - 1;
}

function emittedHealthCheckBlock(
  output: string,
  key: string,
  resourceIdentifier: string,
): string {
  const startMarker = `builder.addHealthCheck(${JSON.stringify(key)}, async () => {`;
  const endMarker = `await ${resourceIdentifier}.withHealthCheck(${JSON.stringify(key)});`;
  const start = output.indexOf(startMarker);
  const end = output.indexOf(endMarker, start);
  assert(start >= 0, `missing health-check registration ${key}`);
  assert(end > start, `missing health-check attachment ${key}`);
  return output.slice(start, end + endMarker.length);
}

describe('generateRegisterInfrastructure', () => {
  it('emits live TCP listener checks for every container database engine', () => {
    const fixtures: readonly {
      readonly engine: 'Postgres' | 'Mysql' | 'Mssql';
      readonly name: string;
      readonly kind: string;
    }[] = [
      { engine: 'Postgres', name: 'postgres', kind: 'postgres' },
      { engine: 'Mysql', name: 'mysql', kind: 'mysql' },
      { engine: 'Mssql', name: 'mssql', kind: 'mssql' },
    ];

    for (const fixture of fixtures) {
      const output = generateRegisterInfrastructure({
        databases: {
          [fixture.name]: {
            Enabled: true,
            Engine: fixture.engine,
            Mode: 'Container',
            Persistent: false,
          },
        },
        caches: {},
      });
      const key = `${fixture.name}_listener`;
      const server = 'db_0_server';
      const block = emittedHealthCheckBlock(output, key, server);

      assert(!output.includes('EndpointProperty'));
      assertStringIncludes(output, 'createEndpointListenerReadinessCheck');
      assertStringIncludes(output, '.withRepl()');
      assertStringIncludes(
        block,
        `return await createEndpointListenerReadinessCheck({\n` +
          `      kind: ${JSON.stringify(fixture.kind)},\n` +
          `      endpoint: () => ${server}.getEndpoint('tcp'),\n` +
          `      containerBacked: true,\n` +
          `    })();`,
      );
      assert(!block.includes('await endpoint.host()'));
      assert(!block.includes('await endpoint.port()'));
      assert(!block.toLowerCase().includes('password'));
      assert(!block.toLowerCase().includes('username'));
      assert(!block.includes('db_0_password'));
    }
  });

  it('emits live RESP checks for Redis and every Garnet runtime arm', () => {
    const fixtures: readonly {
      readonly engine: 'Redis' | 'Garnet';
      readonly name: string;
      readonly mode: 'Auto' | 'Container' | 'Executable';
      readonly registrationCount: number;
    }[] = [
      { engine: 'Redis', name: 'redis', mode: 'Container', registrationCount: 1 },
      { engine: 'Garnet', name: 'garnet-container', mode: 'Container', registrationCount: 1 },
      { engine: 'Garnet', name: 'garnet-executable', mode: 'Executable', registrationCount: 1 },
      { engine: 'Garnet', name: 'garnet-auto', mode: 'Auto', registrationCount: 2 },
    ];

    for (const fixture of fixtures) {
      const output = generateRegisterInfrastructure({
        databases: {},
        caches: {
          [fixture.name]: {
            Enabled: true,
            Engine: fixture.engine,
            Mode: fixture.mode,
          },
        },
      });
      const identifier = 'cache_0';
      const key = `${fixture.name}_resp`;
      const block = emittedHealthCheckBlock(output, key, identifier);

      assertStringIncludes(output, 'createRespPingCheck');
      assertEquals(
        countOccurrences(output, `builder.addHealthCheck(${JSON.stringify(key)}, async () => {`),
        fixture.registrationCount,
      );
      assertStringIncludes(block, `const endpoint = await ${identifier}.getEndpoint('tcp');`);
      assertStringIncludes(block, 'const host = await endpoint.host();');
      assertStringIncludes(block, 'const port = await endpoint.port();');
      assertStringIncludes(
        block,
        fixture.mode === 'Executable'
          ? 'return createRespPingCheck({ host, port })();'
          : 'return createRespPingCheck({ host, port, containerBacked: true })();',
      );
      assert(!block.toLowerCase().includes('password'));
      assert(!block.toLowerCase().includes('username'));
    }
  });

  it('does not emit listener checks for SQLite, external resources, or Deno KV', () => {
    const output = generateRegisterInfrastructure({
      databases: {
        sqlite: {
          Enabled: true,
          Engine: 'Sqlite',
          Mode: 'External',
          DatabaseName: 'app.sqlite',
          Persistent: false,
        },
        external: {
          Enabled: true,
          Engine: 'Postgres',
          Mode: 'External',
          Persistent: false,
        },
      },
      caches: {
        'deno-kv': { Enabled: true, Engine: 'DenoKv', Mode: 'Container' },
        'deno-kv-auto': { Enabled: true, Engine: 'DenoKv', Mode: 'Auto' },
        external: { Enabled: true, Engine: 'Redis', Mode: 'External' },
      },
    });

    assert(!output.includes('sqlite_listener'));
    assert(!output.includes('external_listener'));
    assert(!output.includes('.withRepl()'));
    assert(!output.includes('deno-kv_listener'));
    assert(!output.includes('deno-kv_resp'));
    assert(!output.includes('deno-kv-auto_listener'));
    assert(!output.includes('deno-kv-auto_resp'));
    assert(!output.includes('external_resp'));
  });

  it('omits database host ports by default and honors an explicit pin', () => {
    const engines: readonly ('Postgres' | 'Mysql' | 'Mssql')[] = [
      'Postgres',
      'Mysql',
      'Mssql',
    ];
    for (const engine of engines) {
      const unpinned = generateRegisterInfrastructure({
        databases: {
          database: {
            Enabled: true,
            Engine: engine,
            Mode: 'Container',
            Persistent: false,
          },
        },
        caches: {},
      });
      const pinned = generateRegisterInfrastructure({
        databases: {
          database: {
            Enabled: true,
            Engine: engine,
            Mode: 'Container',
            Port: 55_432,
            Persistent: false,
          },
        },
        caches: {},
      });

      assert(!unpinned.includes('port: 55432'));
      assertStringIncludes(pinned, 'port: 55432');
    }
  });

  it('omits Redis-compatible host ports by default and honors explicit pins', () => {
    const unpinned = generateRegisterInfrastructure({
      databases: {},
      caches: {
        redis: { Enabled: true, Engine: 'Redis', Mode: 'Container' },
      },
    });
    const pinned = generateRegisterInfrastructure({
      databases: {},
      caches: {
        garnet: { Enabled: true, Engine: 'Garnet', Mode: 'Executable', Port: 16_379 },
      },
    });

    assert(!unpinned.includes('port: 6379'));
    assertStringIncludes(pinned, 'port: 16379');
    assertStringIncludes(unpinned, 'targetPort: 6379');
    assert(!pinned.includes('targetPort: 6379'));
    assertStringIncludes(pinned, 'EndpointProperty.TargetPort');
  });

  it('uses session lifetime for configured-persistent databases only under isolated starts', () => {
    const output = generateRegisterInfrastructure({
      databases: {
        postgres: {
          Enabled: true,
          Engine: 'Postgres',
          Mode: 'Container',
          Persistent: true,
        },
      },
      caches: {},
      primaryDatabase: 'postgres',
    });

    assertStringIncludes(
      output,
      "getConfigValue('DcpPublisher:RandomizePorts')",
    );
    assertStringIncludes(
      output,
      'isolatedStart ? ContainerLifetime.Session : ContainerLifetime.Persistent',
    );
    assertStringIncludes(
      output,
      'Isolated starts randomize ports, so a configured-persistent container must remain session-scoped.',
    );
  });

  it('registers redis cache containers with endpoint wiring', () => {
    const output = generateRegisterInfrastructure({
      databases: {},
      caches: {
        redis: {
          Enabled: true,
          Engine: 'Redis',
          Mode: 'Container',
          DataPath: '.data/redis',
        },
      },
      primaryCache: 'redis',
    });

    assertStringIncludes(
      output,
      'builder.addContainer("redis", "docker.io/library/redis:8")',
    );
    assertStringIncludes(
      output,
      'cacheEndpoints.set("redis", cache_0_tcpEndpoint);',
    );
    assertStringIncludes(
      output,
      'const primaryCache = caches.get("redis") ?? null;',
    );
  });

  it('registers garnet cache containers with endpoint wiring', () => {
    const output = generateRegisterInfrastructure({
      databases: {},
      caches: {
        garnet: {
          Enabled: true,
          Engine: 'Garnet',
          Mode: 'Container',
          DataPath: '.data/garnet',
        },
      },
      primaryCache: 'garnet',
    });

    assertStringIncludes(
      output,
      'builder.addContainer("garnet", "ghcr.io/microsoft/garnet:2.2.14")',
    );
    assertStringIncludes(
      output,
      'cacheEndpoints.set("garnet", cache_0_tcpEndpoint);',
    );
    assertStringIncludes(
      output,
      'const primaryCacheEndpoint = cacheEndpoints.get("garnet") ?? null;',
    );
    // Garnet container builds Redis-compatible wiring (host:port + provider tag)
    // consumed once via withCacheReference.
    assertStringIncludes(
      output,
      'cache_0_hostPort = cache_0_tcpEndpoint.property(EndpointProperty.HostAndPort)',
    );
    assertStringIncludes(output, 'cacheWiring.set("garnet", {');
    assertStringIncludes(output, 'GARNET_URI: cache_0_hostPort');
    assertStringIncludes(output, 'REDIS_URI: cache_0_hostPort');
    assertStringIncludes(output, 'CACHE_PROVIDER: "garnet"');
    assertStringIncludes(
      output,
      'const primaryCacheWiring = cacheWiring.get("garnet") ?? null;',
    );
  });

  it('pins Garnet 2.2.14 and the same RESP check in Container, Executable, and Auto modes', () => {
    assertEquals(SCAFFOLD_VERSIONS.GARNET_TOOL, '2.2.14');
    for (const Mode of ['Container', 'Executable', 'Auto'] as const) {
      const output = generateRegisterInfrastructure({
        databases: {},
        caches: { garnet: { Enabled: true, Engine: 'Garnet', Mode } },
      });
      if (Mode !== 'Executable') {
        assertStringIncludes(
          output,
          `builder.addContainer("garnet", "ghcr.io/microsoft/garnet:${SCAFFOLD_VERSIONS.GARNET_TOOL}")`,
        );
        assertStringIncludes(output, '.withArgs(["--lua","--lua-transaction-mode"])');
      }
      if (Mode !== 'Container') {
        assertStringIncludes(
          output,
          `ensureGarnetToolManifest(appHostDir, "${SCAFFOLD_VERSIONS.GARNET_TOOL}")`,
        );
        assertStringIncludes(output, 'await args.add("--lua");');
        assertStringIncludes(output, 'await args.add("--lua-transaction-mode");');
      }
      assertEquals(
        countOccurrences(
          output,
          'return createRespPingCheck({ host, port, containerBacked: true })();',
        ) +
          countOccurrences(output, 'return createRespPingCheck({ host, port })();'),
        Mode === 'Auto' ? 2 : 1,
      );
      assert(!output.includes('addGarnet('));
    }
  });

  it('enables transactional Lua for every Auto fallback but excludes Redis container arguments', () => {
    for (const Engine of ['Redis', 'DenoKv'] as const) {
      const output = generateRegisterInfrastructure({
        databases: {},
        caches: { cache: { Enabled: true, Engine, Mode: 'Auto' } },
      });
      assertStringIncludes(output, 'await args.add("--lua");');
      assertStringIncludes(output, 'await args.add("--lua-transaction-mode");');
      assert(!output.includes('.withArgs(["--lua","--lua-transaction-mode"])'));
    }
    const redis = generateRegisterInfrastructure({
      databases: {},
      caches: { cache: { Enabled: true, Engine: 'Redis', Mode: 'Container' } },
    });
    assert(!redis.includes('--lua'));
  });

  it('emits deno-kv Local cache as in-process wiring without an Aspire resource', () => {
    const output = generateRegisterInfrastructure({
      databases: {},
      caches: {
        'deno-kv': {
          Enabled: true,
          Engine: 'DenoKv',
          Mode: 'Local',
          DataPath: 'data/kv',
        },
      },
      primaryCache: 'deno-kv',
    });

    // Local mode: no container, no endpoint — consumers use in-process Deno.openKv().
    assert(!output.includes(`builder.addContainer("deno-kv"`));
    assert(!output.includes(`cacheEndpoints.set('deno-kv'`));
    assertStringIncludes(
      output,
      'cacheWiring.set("deno-kv", { resource: null, reference: null, env: {}, local: true });',
    );
  });

  it('emits deno-kv Container cache as a Deno KV Connect container with an access token', () => {
    const output = generateRegisterInfrastructure({
      databases: {},
      caches: {
        'deno-kv': {
          Enabled: true,
          Engine: 'DenoKv',
          Mode: 'Container',
          DataPath: 'data/kv',
        },
      },
      primaryCache: 'deno-kv',
    });

    assertStringIncludes(output, 'cache_0_token = _generateAccessToken();');
    assertStringIncludes(
      output,
      'builder.addContainer("deno-kv", "ghcr.io/denoland/denokv:0.11.0")',
    );
    assertStringIncludes(
      output,
      "withEndpoint({ name: 'http', targetPort: 4512, scheme: 'http' })",
    );
    assertStringIncludes(output, "withArgs(['--sqlite-path', '/data/denokv.sqlite', 'serve'])");
    assertStringIncludes(output, "withEnvironment('DENO_KV_ACCESS_TOKEN', cache_0_token)");
    assertStringIncludes(output, 'cacheWiring.set("deno-kv", {');
    assertStringIncludes(output, 'DENO_KV_ACCESS_TOKEN: cache_0_token');
    assertStringIncludes(output, "CACHE_PROVIDER: 'denokv'");
    // Explicit scheme-complete URL so auto-detect resolves KV Connect by env key,
    // not only via the name-bound services__kv__http__0 discovery key.
    assertStringIncludes(
      output,
      'cache_0_httpEndpoint.property(EndpointProperty.Url)',
    );
    assertStringIncludes(output, 'DENO_KV_URL: cache_0_httpUrl');
  });

  it('emits garnet Executable cache as a self-provisioned dotnet tool (Docker-less)', () => {
    const output = generateRegisterInfrastructure({
      databases: {},
      caches: {
        garnet: {
          Enabled: true,
          Engine: 'Garnet',
          Mode: 'Executable',
        },
      },
      primaryCache: 'garnet',
    });

    // No container in the executable arm — bare-metal dotnet tool.
    assert(!output.includes('builder.addContainer("garnet"'));
    // Self-provisions the garnet-server tool manifest, then runs it via dotnet.
    assertStringIncludes(
      output,
      'cache_0_workdir = ensureGarnetToolManifest(appHostDir, "2.2.14");',
    );
    assertStringIncludes(
      output,
      "builder.addExecutable(\"garnet\", 'dotnet', cache_0_workdir, ['tool', 'run', 'garnet-server'])",
    );
    assertStringIncludes(
      output,
      "withEndpoint({ name: 'tcp', scheme: 'tcp' })",
    );
    assertStringIncludes(
      output,
      'cache_0_hostPort = cache_0_tcpEndpoint.property(EndpointProperty.HostAndPort)',
    );
    assertStringIncludes(output, 'await cache_0.withArgsCallback(async (context) => {');
    assertStringIncludes(output, 'const args = await context.args();');
    assertStringIncludes(output, "await args.add('--port');");
    assertStringIncludes(
      output,
      'await args.add(cache_0_tcpEndpoint.property(EndpointProperty.TargetPort));',
    );
    assert(!output.includes('targetPort: 6379'));
    assertStringIncludes(output, 'cacheWiring.set("garnet", {');
    assertStringIncludes(output, 'GARNET_URI: cache_0_hostPort');
    assertStringIncludes(output, "CACHE_PROVIDER: 'garnet'");
  });

  it('keeps explicit executable cache Port on the host endpoint only', () => {
    for (const Mode of ['Executable', 'Auto'] as const) {
      const output = generateRegisterInfrastructure({
        databases: {},
        caches: { garnet: { Enabled: true, Engine: 'Garnet', Mode, Port: 6385 } },
      });
      assertStringIncludes(output, "withEndpoint({ port: 6385, name: 'tcp', scheme: 'tcp' })");
      assertStringIncludes(
        output,
        'await args.add(cache_0_tcpEndpoint.property(EndpointProperty.TargetPort));',
      );
      assert(!output.includes("'--port', '6385'"));
      assert(!output.includes('targetPort: 6385'));
    }
  });

  it('honors an explicit ToolVersion pin for the garnet Executable arm', () => {
    const output = generateRegisterInfrastructure({
      databases: {},
      caches: {
        garnet: {
          Enabled: true,
          Engine: 'Garnet',
          Mode: 'Executable',
          ToolVersion: '1.0.61',
        },
      },
      primaryCache: 'garnet',
    });

    assertStringIncludes(
      output,
      'ensureGarnetToolManifest(appHostDir, "1.0.61");',
    );
  });

  it('emits garnet Auto as a runtime Docker probe: Garnet container vs Garnet executable', () => {
    const output = generateRegisterInfrastructure({
      databases: {},
      caches: {
        garnet: {
          Enabled: true,
          Engine: 'Garnet',
          Mode: 'Auto',
        },
      },
      primaryCache: 'garnet',
    });

    // Runtime branch on the container-runtime probe, resolved at apphost start.
    assertStringIncludes(output, 'let cache_0_wiring: CacheWiring;');
    assertStringIncludes(output, 'if (shouldUseContainerCache()) {');
    // Docker present → Redis-compatible Garnet container (default engine kept).
    assertStringIncludes(
      output,
      'builder.addContainer("garnet", "ghcr.io/microsoft/garnet:2.2.14")',
    );
    // Docker absent → self-provisioned Garnet dotnet-tool executable.
    assertStringIncludes(
      output,
      "builder.addExecutable(\"garnet\", 'dotnet', cache_0_workdir, ['tool', 'run', 'garnet-server'])",
    );
    assertStringIncludes(output, "withEndpoint({ name: 'tcp', scheme: 'tcp' })");
    assertStringIncludes(output, "withEndpoint({ name: 'tcp', targetPort: 6379, scheme: 'tcp' })");
    assertStringIncludes(output, 'await cache_0.withArgsCallback(async (context) => {');
    assertStringIncludes(
      output,
      'await args.add(cache_0_tcpEndpoint.property(EndpointProperty.TargetPort));',
    );
    assertStringIncludes(output, 'ensureGarnetToolManifest(appHostDir');
    assertStringIncludes(output, 'cacheWiring.set("garnet", cache_0_wiring);');
    // Both branches speak Redis, so consumer wiring is provider-stable.
    assertStringIncludes(output, "CACHE_PROVIDER: 'garnet'");
  });

  it('emits deno-kv Auto with the DenoKv Connect container as the Docker branch', () => {
    const output = generateRegisterInfrastructure({
      databases: {},
      caches: {
        'deno-kv': {
          Enabled: true,
          Engine: 'DenoKv',
          Mode: 'Auto',
        },
      },
      primaryCache: 'deno-kv',
    });

    assertStringIncludes(output, 'let cache_0_wiring: CacheWiring;');
    assertStringIncludes(output, 'if (shouldUseContainerCache()) {');
    // Docker present → DenoKv Connect container (engine-aware container branch).
    assertStringIncludes(
      output,
      'builder.addContainer("deno-kv", "ghcr.io/denoland/denokv:0.11.0")',
    );
    assertStringIncludes(output, 'cache_0_token = _generateAccessToken();');
    // Docker absent → Garnet executable cross-fallback (D6).
    assertStringIncludes(
      output,
      'builder.addExecutable("deno-kv", \'dotnet\', cache_0_workdir,',
    );
    assertStringIncludes(output, 'cacheWiring.set("deno-kv", cache_0_wiring);');
  });

  it('registers sqlite as a resolved file-backed Aspire resource', () => {
    const output = generateRegisterInfrastructure({
      databases: {
        sqlite: {
          Enabled: true,
          Engine: 'Sqlite',
          Mode: 'External',
          DatabaseName: 'app.sqlite',
          Persistent: false,
        },
      },
      caches: {},
      primaryDatabase: 'sqlite',
    });

    assertStringIncludes(output, 'Sqlite, resolved file-backed resource');
    assertStringIncludes(output, 'builder.addParameter("sqlite", {');
    assertStringIncludes(
      output,
      'value: resolveDataPath(appHostDir, "app.sqlite", "sqlite"),',
    );
    assertStringIncludes(output, 'secret: false,');
    assert(!output.includes("builder.addConnectionString('sqlite')"));
    assertStringIncludes(output, 'databases.set("sqlite", db_0);');
    assert(!output.includes('sqlite_server.addDatabase('));
    assert(!output.includes('const sqlite_server'));
    assert(!output.includes('ContainerLifetime'));
    assert(!output.includes('ensureDatabasePassword'));
    assert(!output.includes('const isolatedStart'));
  });

  it('generates one resolved graph resource per scaffolded backing service', () => {
    const output = generateRegisterInfrastructure({
      databases: {
        sqlite: {
          Enabled: true,
          Engine: 'Sqlite',
          Mode: 'External',
          DatabaseName: 'app.sqlite',
          Persistent: false,
        },
      },
      caches: {
        'deno-kv': {
          Enabled: true,
          Engine: 'DenoKv',
          Mode: 'Container',
          DataPath: 'data/kv',
        },
      },
      primaryDatabase: 'sqlite',
      primaryCache: 'deno-kv',
    });

    assertEquals(countOccurrences(output, 'builder.addParameter("sqlite"'), 1);
    assertEquals(countOccurrences(output, 'builder.addContainer("deno-kv"'), 1);
    assert(!output.includes("builder.addConnectionString('deno-kv')"));
    assertStringIncludes(
      output,
      'cache_0_httpEndpoint.property(EndpointProperty.Url)',
    );
  });

  it('registers SQL Server containers with explicit image, .withRepl(), and complexity-safe persisted password', () => {
    const output = generateRegisterInfrastructure({
      databases: {
        mssql: {
          Enabled: true,
          Engine: 'Mssql',
          Mode: 'Container',
          DatabaseName: 'app-mssql-db',
          Persistent: true,
          ImageTag: '2022-latest',
        },
      },
      caches: {},
      primaryDatabase: 'mssql',
    });

    assert(!output.includes('NetscriptE2e!Sql2026'));
    assertStringIncludes(
      output,
      'const db_0_password_value = ensureDatabasePassword(appHostDir, "mssql", { requireComplexity: true });',
    );
    assertStringIncludes(output, 'builder.addParameter("mssql-password", {');
    assertStringIncludes(output, 'value: db_0_password_value,');
    assertStringIncludes(output, 'secret: true');
    assertStringIncludes(output, 'builder.addSqlServer("mssql", {');
    assertStringIncludes(output, 'password: db_0_password');
    assertStringIncludes(output, ".withImage('mssql/server')");
    assertStringIncludes(output, '.withImageTag("2022-latest")');
    assertStringIncludes(output, ".withEnvironment('ACCEPT_EULA', 'Y')");
    assertStringIncludes(output, ".withEnvironment('SA_PASSWORD', db_0_password_value)");
    assertStringIncludes(output, ".withEnvironment('MSSQL_SA_PASSWORD', db_0_password_value)");
    assertStringIncludes(output, '.withRepl()');
    assertStringIncludes(output, 'db_0_server.addDatabase("app-mssql-db")');
    assertStringIncludes(output, 'databases.set("mssql", db_0);');
  });

  it('persists container database credentials for resident AppHost restarts', () => {
    for (const Engine of ['Postgres', 'Mysql', 'Mssql'] as const) {
      const name = Engine.toLowerCase();
      const output = generateRegisterInfrastructure({
        databases: { [name]: { Enabled: true, Engine, Mode: 'Container', Persistent: true } },
        caches: {},
        primaryDatabase: name,
      });

      assertStringIncludes(output, `builder.addParameter(${JSON.stringify(`${name}-password`)}, {`);
      const expectedCall = Engine === 'Mssql'
        ? `const db_0_password_value = ensureDatabasePassword(appHostDir, ${
          JSON.stringify(name)
        }, { requireComplexity: true });`
        : `const db_0_password_value = ensureDatabasePassword(appHostDir, ${
          JSON.stringify(name)
        });`;
      assertStringIncludes(output, expectedCall);
      assertStringIncludes(output, 'value: db_0_password_value,');
      assertEquals(countOccurrences(output, 'ensureDatabasePassword(appHostDir'), 1);
      const method = Engine === 'Postgres'
        ? 'addPostgres'
        : Engine === 'Mysql'
        ? 'addMySql'
        : 'addSqlServer';
      assertStringIncludes(output, `builder.${method}(${JSON.stringify(name)}, {`);
      assertStringIncludes(output, 'password: db_0_password');
      assertStringIncludes(output, '.withRepl()');
    }
  });

  it('emits an authenticated postgres_auth check beside the container listener check', () => {
    const output = generateRegisterInfrastructure({
      databases: {
        postgres: { Enabled: true, Engine: 'Postgres', Mode: 'Container', Persistent: false },
      },
      caches: {},
      primaryDatabase: 'postgres',
    });
    const registration = 'builder.addHealthCheck("postgres_auth", ' +
      'createPostgresCredentialReadinessCheck({\n' +
      "    endpoint: () => db_0_server.getEndpoint('tcp'),\n" +
      '    password: db_0_password_value,\n' +
      '  }));\n' +
      '  await db_0_server.withHealthCheck("postgres_auth");';

    assertStringIncludes(output, registration);
    assertEquals(countOccurrences(output, 'withHealthCheck("postgres_auth")'), 1);
    assertStringIncludes(output, 'createPostgresCredentialReadinessCheck');
    assert(
      output.indexOf('withHealthCheck("postgres_listener")') < output.indexOf(registration),
      'credential readiness must be registered after the listener check it refines',
    );
    assert(
      output.indexOf('const db_0_password_value') < output.indexOf(registration),
      'the check must reuse the value already given to the secret parameter',
    );
    // Aspire 17.0.0 rejects ReferenceExpression.getValue() inside AppHost callbacks (#1754).
    assert(!output.includes('connectionStringExpression()'));
    assert(!output.includes('.getValue()'));
  });

  it('emits no credential check where this leaf does not own credential readiness', () => {
    const output = generateRegisterInfrastructure({
      databases: {
        mysql: { Enabled: true, Engine: 'Mysql', Mode: 'Container', Persistent: false },
        mssql: { Enabled: true, Engine: 'Mssql', Mode: 'Container', Persistent: false },
        external: { Enabled: true, Engine: 'Postgres', Mode: 'External', Persistent: false },
        sqlite: {
          Enabled: true,
          Engine: 'Sqlite',
          DataPath: '.data/app.sqlite',
          Persistent: false,
        },
      },
      caches: {},
    });

    assert(!output.includes('createPostgresCredentialReadinessCheck'));
    assert(!output.includes('_auth"'));
  });

  it('keeps the Postgres credential out of the generated helper text', () => {
    const output = generateRegisterInfrastructure({
      databases: {
        postgres: { Enabled: true, Engine: 'Postgres', Mode: 'Container', Persistent: true },
      },
      caches: {},
    });
    const postgresBlock = output.slice(
      output.indexOf('// database 0 (Container)'),
      output.indexOf('databases.set("postgres", db_0);'),
    );

    assert(postgresBlock.length > 0);
    for (const line of postgresBlock.split('\n')) {
      if (!/password/i.test(line)) continue;
      assert(
        !/password[^:=]*[:=]\s*['"`]/i.test(line),
        `generated Postgres helper line carries a literal credential: ${line.trim()}`,
      );
    }
  });

  it('suppresses data bind mount under isolatedStart even when Persistent is false', () => {
    const output = generateRegisterInfrastructure({
      databases: {
        main: {
          Enabled: true,
          Engine: 'Postgres',
          Mode: 'Container',
          DataPath: '.data/main',
          Persistent: false,
        },
      },
      caches: {},
      primaryDatabase: 'main',
    });

    assertStringIncludes(output, "getConfigValue('DcpPublisher:RandomizePorts')");
    assertStringIncludes(output, 'let db_0_server_promise = builder.addPostgres("main"');
    assertStringIncludes(output, 'if (!isolatedStart) {');
    assertStringIncludes(
      output,
      '.withDataBindMount(resolveDataPath(appHostDir, ".data/main", "main"));',
    );
    assertStringIncludes(output, 'const db_0_server = await db_0_server_promise;');
  });

  it('emits logical WAL args, explicit-start PgWeb default, and 3-principal RoleScoped refExpr', () => {
    const output = generateRegisterInfrastructure({
      databases: {
        main: {
          Enabled: true,
          Engine: 'Postgres',
          Mode: 'Container',
          DatabaseName: 'shop-db',
          Persistent: true,
          DataPath: '.data/main',
          CdcProjections: 4,
          RoleScoped: true,
          AutoMigrate: 'watch',
          AutoSeed: 'on-empty',
        },
      },
      caches: {},
      primaryDatabase: 'main',
    });

    assertStringIncludes(
      output,
      '.withArgs(["-c","wal_level=logical","-c","max_replication_slots=12","-c","max_wal_senders=12"])',
    );
    assertStringIncludes(
      output,
      '.withPgWeb({ containerName: "main-pgweb", configureContainer: async (pgweb) => { await pgweb.withExplicitStart(); } })',
    );
    assertStringIncludes(output, 'builder.addParameter("main-runtime-password"');
    assertStringIncludes(output, 'builder.addParameter("main-cdc-password"');
    assertStringIncludes(
      output,
      'const db_0_tcpHost = await db_0_tcpEndpoint.property(EndpointProperty.Host);',
    );
    assertStringIncludes(
      output,
      'const db_0_tcpPort = await db_0_tcpEndpoint.property(EndpointProperty.Port);',
    );
    assertStringIncludes(
      output,
      'refExpr`postgresql://netscript_tenant_runtime:${db_0_runtime_password}@${db_0_tcpHost}:${db_0_tcpPort}/shop-db`',
    );
    assertStringIncludes(
      output,
      'refExpr`postgresql://netscript_replication_reader:${db_0_cdc_password}@${db_0_tcpHost}:${db_0_tcpPort}/shop-db`',
    );
    assertStringIncludes(output, 'builder.addDenoApp("db-migrate-main"');
    assertStringIncludes(output, 'builder.addDenoApp("db-watch-main"');
    assertStringIncludes(
      output,
      'await db_0_watch.withReference(db_0).waitForCompletion(db_0_migrate);',
    );
    assertStringIncludes(output, 'withEnvironment(\'NETSCRIPT_DB_AUTO_SEED\', "on-empty")');
    assertStringIncludes(output, "withEnvironment('NETSCRIPT_DB_AUTO_SEED', 'manual')");
  });

  it('handles explicit and off AutoMigrate policies without startup deadlock and suppresses PgWeb on legacy Prisma Studio or Studio=none', () => {
    const explicit = generateRegisterInfrastructure({
      databases: {
        main: {
          Enabled: true,
          Engine: 'Postgres',
          Mode: 'Container',
          Persistent: false,
          AutoMigrate: 'explicit',
          Studio: 'none',
        },
      },
      caches: {},
      primaryDatabase: 'main',
    });
    assertStringIncludes(explicit, 'await db_0_migrate.withExplicitStart();');
    assert(!explicit.includes('databaseStartupMigrators.set("main"'));
    assert(!explicit.includes('.withPgWeb('));

    const legacy = generateRegisterInfrastructure({
      databases: {
        postgres: {
          Enabled: true,
          Engine: 'Postgres',
          Mode: 'Container',
          Persistent: false,
          AutoMigrate: 'off',
        },
      },
      caches: {},
      primaryDatabase: 'postgres',
      hasLegacyPrismaStudio: true,
    });
    assert(!legacy.includes('db-migrate-postgres'));
    assert(!legacy.includes('.withPgWeb('));
  });

  it('emits RoleScoped runtime refExpr for MySQL and SQL Server containers without PgWeb or CDC', () => {
    const mysqlOut = generateRegisterInfrastructure({
      databases: {
        main: {
          Enabled: true,
          Engine: 'Mysql',
          Mode: 'Container',
          DatabaseName: 'shop-db',
          Persistent: true,
          RoleScoped: true,
          AutoMigrate: 'on-start',
        },
      },
      caches: {},
      primaryDatabase: 'main',
    });
    assertStringIncludes(mysqlOut, 'builder.addParameter("main-runtime-password"');
    assertStringIncludes(
      mysqlOut,
      'refExpr`mysql://netscript_app:${db_0_runtime_password}@${db_0_tcpHost}:${db_0_tcpPort}/shop-db?sslMode=required`',
    );
    assert(!mysqlOut.includes('withPgWeb'));
    assert(!mysqlOut.includes('cdc_password'));

    const mssqlOut = generateRegisterInfrastructure({
      databases: {
        main: {
          Enabled: true,
          Engine: 'Mssql',
          Mode: 'Container',
          DatabaseName: 'shop-db',
          Persistent: true,
          RoleScoped: true,
          AutoMigrate: 'on-start',
        },
      },
      caches: {},
      primaryDatabase: 'main',
    });
    assertStringIncludes(
      mssqlOut,
      'ensureDatabasePassword(appHostDir, "main-runtime", { requireComplexity: true })',
    );
    assertStringIncludes(
      mssqlOut,
      'refExpr`Server=${db_0_tcpHost},${db_0_tcpPort};Database=shop-db;User ID=netscript_app;Password=${db_0_runtime_password};Encrypt=true;TrustServerCertificate=true`',
    );
    assertStringIncludes(mssqlOut, '"--allow-sys=hostname,osRelease"');
    assert(!mssqlOut.includes('withPgWeb'));
  });

  it('wires Sqlite and Turso Local/Sync/External AutoMigrate with exact FFI and write-path scoping', () => {
    const sqliteOut = generateRegisterInfrastructure({
      databases: {
        main: {
          Enabled: true,
          Engine: 'Sqlite',
          Mode: 'Local',
          DataPath: '.data/main/app.db',
          Persistent: false,
          AutoMigrate: 'on-start',
        },
      },
      caches: {},
      primaryDatabase: 'main',
    });
    assertStringIncludes(sqliteOut, 'builder.addDenoApp("db-migrate-main"');
    assertStringIncludes(
      sqliteOut,
      '`--allow-write=${resolveWorkspacePath(appHostDir, ".data/main")}`',
    );
    assert(!sqliteOut.includes('--allow-ffi'));

    const tursoSyncOut = generateRegisterInfrastructure({
      databases: {
        edge: {
          Enabled: true,
          Engine: 'Turso',
          Mode: 'Sync',
          DataPath: '.data/edge/replica.db',
          SyncUrlEnv: 'TURSO_DATABASE_URL',
          AuthTokenEnv: 'TURSO_AUTH_TOKEN',
          Persistent: false,
          AutoMigrate: 'on-start',
        },
      },
      caches: {},
      primaryDatabase: 'edge',
    });
    assertStringIncludes(tursoSyncOut, 'builder.addParameter("edge"');
    assertStringIncludes(tursoSyncOut, 'builder.addDenoApp("db-migrate-edge"');
    assertStringIncludes(tursoSyncOut, '--allow-ffi');
    assertStringIncludes(
      tursoSyncOut,
      '`--allow-write=${resolveWorkspacePath(appHostDir, ".data/edge")}`',
    );
    assertStringIncludes(tursoSyncOut, '\'NETSCRIPT_DB_TURSO_MODE\', "Sync"');
    assertStringIncludes(tursoSyncOut, '\'NETSCRIPT_DB_SYNC_URL_ENV\', "TURSO_DATABASE_URL"');
    assertStringIncludes(
      tursoSyncOut,
      'resolveOptionalHostEnv("TURSO_DATABASE_URL", \'TURSO_DATABASE_URL\')',
    );
    assertStringIncludes(tursoSyncOut, '\'NETSCRIPT_DB_AUTH_TOKEN_ENV\', "TURSO_AUTH_TOKEN"');
    assertStringIncludes(
      tursoSyncOut,
      'resolveOptionalHostEnv("TURSO_AUTH_TOKEN", \'TURSO_AUTH_TOKEN\')',
    );

    const tursoExtOut = generateRegisterInfrastructure({
      databases: {
        cloud: {
          Enabled: true,
          Engine: 'Turso',
          Mode: 'External',
          AuthTokenEnv: 'TURSO_AUTH_TOKEN',
          Persistent: false,
          AutoMigrate: 'on-start',
        },
      },
      caches: {},
      primaryDatabase: 'cloud',
    });
    assertStringIncludes(tursoExtOut, 'builder.addConnectionString("cloud")');
    assertStringIncludes(tursoExtOut, 'builder.addDenoApp("db-migrate-cloud"');
    assert(!tursoExtOut.includes('--allow-ffi'));
  });

  it('fails closed with DbError(db.capability.unsupported) on drizzle-studio and Turso Container', () => {
    assertThrows(
      () =>
        generateRegisterInfrastructure({
          databases: {
            main: {
              Enabled: true,
              Engine: 'Postgres',
              Mode: 'Container',
              Persistent: false,
              Studio: 'drizzle-studio',
            },
          },
          caches: {},
        }),
      DbError,
      'db.capability.unsupported',
    );
    assertThrows(
      () =>
        generateRegisterInfrastructure({
          databases: {
            edge: {
              Enabled: true,
              Engine: 'Turso',
              Mode: 'Container',
              Persistent: false,
            },
          },
          caches: {},
        }),
      DbError,
      'db.capability.unsupported',
    );
  });
});
