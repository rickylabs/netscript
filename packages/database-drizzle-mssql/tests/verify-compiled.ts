/**
 * Compile and execute a standalone zero-FFI consumer binary importing
 * `@netscript/database-drizzle-mssql` via `deno compile`, verifying live TCP/TLS
 * connectivity to SQL Server 2022, schema query execution, and fail-closed RQBv2 refusal.
 *
 * Usage:
 *   VERIFY_MSSQL_DSN="Server=..." deno run --allow-all packages/database-drizzle-mssql/tests/verify-compiled.ts
 */
import { assert, assertEquals } from '@std/assert';
import { lookup } from 'node:dns/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMssqlConnection } from '../src/domain/capabilities.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));

async function main(): Promise<void> {
  const dsn = Deno.env.get('VERIFY_MSSQL_DSN') ?? Deno.env.get('NETSCRIPT_TEST_MSSQL_URL');
  if (!dsn) {
    throw new Error('Set VERIFY_MSSQL_DSN or NETSCRIPT_TEST_MSSQL_URL to run verify-compiled.ts');
  }
  const settings = parseMssqlConnection(dsn, 'compiled');
  // Node `dns.lookup` (`getaddrinfo`) checks `--allow-net=<host>` without port, while
  // TCP socket connect checks `<ip>:<port>` / `<host>:<port>`.
  const netHosts = new Set<string>([settings.server, `${settings.server}:${settings.port}`]);
  try {
    for (const entry of await lookup(settings.server, { all: true })) {
      const host = entry.family === 6 ? `[${entry.address}]` : entry.address;
      netHosts.add(`${host}:${settings.port}`);
    }
  } catch {
    // Host is already an IP or non-resolvable.
  }
  const hostPort = Array.from(netHosts).join(',');

  const rootManifest = JSON.parse(await Deno.readTextFile(join(root, 'deno.json')));
  const drizzleVersion = rootManifest.catalog['drizzle-orm'];
  const mssqlVersion = rootManifest.catalog['mssql'];
  const otelVersion = rootManifest.catalog['@opentelemetry/api'];
  const zodVersion = rootManifest.catalog['zod'];
  const scratch = await Deno.makeTempDir({ prefix: 'ns-w7-mssql-compiled-' });
  try {
    const consumerConfig = join(scratch, 'deno.json');
    await Deno.writeTextFile(
      consumerConfig,
      JSON.stringify(
        {
          catalog: rootManifest.catalog,
          imports: {
            '@netscript/database/contracts': join(root, 'packages/database/src/contracts/mod.ts'),
            '@netscript/database/ports': join(root, 'packages/database/ports/mod.ts'),
            '@netscript/database/runtime': join(root, 'packages/database/src/runtime/mod.ts'),
            '@netscript/database/connection-strings/mssql': join(
              root,
              'packages/database/connection-strings/mssql.ts',
            ),
            '@netscript/database-drizzle': join(root, 'packages/database-drizzle/mod.ts'),
            '@netscript/database-drizzle/hooks': join(
              root,
              'packages/database-drizzle/src/hooks/mod.ts',
            ),
            '@netscript/database-drizzle/telemetry': join(
              root,
              'packages/database-drizzle/src/telemetry/mod.ts',
            ),
            '@netscript/database-drizzle/migrations': join(
              root,
              'packages/database-drizzle/src/migrations/mod.ts',
            ),
            '@netscript/database-drizzle-mssql': join(
              root,
              'packages/database-drizzle-mssql/mod.ts',
            ),
            '@netscript/telemetry/otel': join(root, 'packages/telemetry/otel/mod.ts'),
            '@opentelemetry/api': `npm:@opentelemetry/api@${otelVersion}`,
            'drizzle-orm': `npm:drizzle-orm@${drizzleVersion}`,
            'mssql': `npm:mssql@${mssqlVersion}`,
            'zod': `npm:zod@${zodVersion}`,
          },
        },
        null,
        2,
      ),
    );
    const entry = join(scratch, 'consumer.ts');
    const binary = join(scratch, 'w7-mssql-consumer-bin');
    await Deno.writeTextFile(
      entry,
      `
import { defineAppDatabase, defineDbSpace, mssql } from '@netscript/database-drizzle-mssql';
import { DbError } from '@netscript/database/contracts';
import { sql } from 'drizzle-orm';

const dsn = Deno.env.get('VERIFY_MSSQL_DSN');
if (!dsn) throw new Error('missing VERIFY_MSSQL_DSN');

const space = defineDbSpace('compiled_probe', { schema: {} });
await using db = await defineAppDatabase({
  target: mssql({ connection: dsn, max: 2 }),
  space,
}).connect();

const health = await db.checkHealth();
let rqbRefusedCode = '';
const serverVersion = await db.spaces.compiled_probe.execute(async (d) => {
  try {
    void Reflect.get(d, 'query');
  } catch (err) {
    if (err instanceof DbError) rqbRefusedCode = err.code;
  }
  const res = await d.execute(sql\`SELECT CAST(SERVERPROPERTY('ProductMajorVersion') AS INT) AS major_ver\`);
  return Number((res.recordset[0] as { major_ver: number }).major_ver);
});

console.log(JSON.stringify({ healthy: health.healthy, serverVersion, rqbRefusedCode }));
`,
    );

    const compile = await new Deno.Command(Deno.execPath(), {
      cwd: root,
      args: [
        'compile',
        '--config',
        consumerConfig,
        '--no-lock',
        '--no-prompt',
        '--unstable-kv',
        `--allow-net=${hostPort}`,
        '--allow-read',
        '--allow-env',
        '--allow-sys=hostname,osRelease',
        '--deny-ffi',
        '--output',
        binary,
        entry,
      ],
    }).output();
    assert(
      compile.success,
      `deno compile failed:\n${new TextDecoder().decode(compile.stderr)}`,
    );

    const stat = await Deno.stat(binary);
    assert(stat.size > 0, 'compiled binary is empty');

    const run = await new Deno.Command(binary, {
      env: { VERIFY_MSSQL_DSN: dsn },
    }).output();
    assert(
      run.success,
      `compiled binary execution failed:\n${new TextDecoder().decode(run.stderr)}`,
    );

    const payload = JSON.parse(new TextDecoder().decode(run.stdout).trim()) as {
      healthy: boolean;
      serverVersion: number;
      rqbRefusedCode: string;
    };
    assertEquals(payload.healthy, true);
    assert(
      payload.serverVersion >= 16,
      `expected SQL Server 2022+ (major >= 16), got ${payload.serverVersion}`,
    );
    assertEquals(payload.rqbRefusedCode, 'db.capability.unsupported');
    console.log(JSON.stringify({ ok: true, binaryBytes: stat.size, hostPort, ...payload }));
  } finally {
    await Deno.remove(scratch, { recursive: true });
  }
}

if (import.meta.main) {
  await main();
}
