/**
 * Compile and execute a standalone consumer binary importing `@netscript/database-drizzle-postgres`,
 * `/extensions`, and `/rls` via `deno compile --frozen --cached-only` with minimal permissions,
 * verifying PG 18 version, pgvector/PostGIS/citext extensions, and RLS query execution.
 *
 * Usage:
 *   VERIFY_PG_DSN=postgres://... deno run --allow-all packages/database-drizzle-postgres/tests/verify-compiled.ts
 */
import { assert, assertEquals } from '@std/assert';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));

async function main(): Promise<void> {
  const dsn = Deno.env.get('VERIFY_PG_DSN') ?? Deno.env.get('NETSCRIPT_TEST_POSTGRES_URL');
  if (!dsn) {
    throw new Error('Set VERIFY_PG_DSN or NETSCRIPT_TEST_POSTGRES_URL to run verify-compiled.ts');
  }
  const parsed = new URL(dsn);
  const hostPort = `${parsed.hostname}:${parsed.port || '5432'}`;

  const rootManifest = JSON.parse(await Deno.readTextFile(join(root, 'deno.json')));
  const drizzleVersion = rootManifest.catalog['drizzle-orm'];
  const otelVersion = rootManifest.catalog['@opentelemetry/api'];
  const zodVersion = rootManifest.catalog['zod'];
  const scratch = await Deno.makeTempDir({ prefix: 'ns-w3-compiled-' });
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
            '@netscript/database/connection-strings/postgres': join(
              root,
              'packages/database/connection-strings/postgres.ts',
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
            '@netscript/database-drizzle-postgres': join(
              root,
              'packages/database-drizzle-postgres/mod.ts',
            ),
            '@netscript/database-drizzle-postgres/extensions': join(
              root,
              'packages/database-drizzle-postgres/src/extensions/mod.ts',
            ),
            '@netscript/database-drizzle-postgres/rls': join(
              root,
              'packages/database-drizzle-postgres/src/rls/mod.ts',
            ),
            '@netscript/telemetry/otel': join(root, 'packages/telemetry/otel/mod.ts'),
            '@opentelemetry/api': `npm:@opentelemetry/api@${otelVersion}`,
            'drizzle-orm': `npm:drizzle-orm@${drizzleVersion}`,
            'zod': `npm:zod@${zodVersion}`,
          },
        },
        null,
        2,
      ),
    );
    const entry = join(scratch, 'consumer.ts');
    const binary = join(scratch, 'w3-consumer-bin');
    await Deno.writeTextFile(
      entry,
      `
import { defineAppDatabase, defineDbSpace, postgres } from '@netscript/database-drizzle-postgres';
import { pgVectorExtension, postgisExtension, citextExtension } from '@netscript/database-drizzle-postgres/extensions';
import { TENANT_ROLE_NAME, TENANT_SETTING_KEY, buildPrincipalProvisioningSql } from '@netscript/database-drizzle-postgres/rls';
import { withDbExecutionContext } from '@netscript/database/runtime';
import { sql } from 'drizzle-orm';

const dsn = Deno.env.get('VERIFY_PG_DSN');
if (!dsn) throw new Error('missing VERIFY_PG_DSN');

const adminSpace = defineDbSpace('compiled_admin', {
  schema: {},
  extensions: [pgVectorExtension(), postgisExtension(), citextExtension()],
});

const adminDb = await defineAppDatabase({
  target: postgres({ connection: dsn, max: 1 }),
  space: adminSpace,
}).connect();

const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 8);
const runtimeRole = 'ns_comp_rt_' + suffix;
const runtimePwd = crypto.randomUUID().replaceAll('-', '');
const schemaName = 'ns_comp_' + suffix;
const tenantA = '11111111-1111-4111-8111-111111111111';

let versionNum = 0;
let availableExtensions: string[] = [];
let rlsVerifiedCount = 0;

try {
  await adminDb.spaces.compiled_admin.execute(async (d) => {
    const ver = await d.execute(sql\`SHOW server_version_num\`);
    versionNum = Number((ver.rows[0] as { server_version_num: string }).server_version_num);
    const exts = await d.execute(sql\`SELECT name FROM pg_catalog.pg_available_extensions WHERE name IN ('vector', 'postgis', 'citext') ORDER BY name\`);
    availableExtensions = (exts.rows as { name: string }[]).map((r) => r.name);

    await d.execute(sql.raw(\`CREATE SCHEMA "\${schemaName}"\`));
    await d.execute(sql.raw(\`CREATE TABLE "\${schemaName}".items (tenant_id uuid NOT NULL, label text NOT NULL)\`));
    for (const stmt of buildPrincipalProvisioningSql({
      tenantRuntimeRole: runtimeRole,
      schemas: [schemaName],
      rlsTables: [{ schema: schemaName, table: 'items' }],
      tableGrants: [{ schema: schemaName, table: 'items', privileges: ['SELECT', 'INSERT'] }],
      passwords: { tenantRuntime: runtimePwd },
    })) {
      await d.execute(sql.raw(stmt));
    }
    await d.execute(sql.raw(\`CREATE POLICY ns_tenant_isolation ON "\${schemaName}".items FOR ALL TO "\${TENANT_ROLE_NAME}" USING (tenant_id = pg_catalog.current_setting('\${TENANT_SETTING_KEY}', true)::uuid) WITH CHECK (tenant_id = pg_catalog.current_setting('\${TENANT_SETTING_KEY}', true)::uuid)\`));
    const dbName = decodeURIComponent(new URL(dsn).pathname.replace(/^\\//, '')) || 'postgres';
    await d.execute(sql.raw(\`GRANT CONNECT ON DATABASE "\${dbName}" TO "\${runtimeRole}"\`));
  });

  const rtUrl = new URL(dsn);
  rtUrl.username = runtimeRole;
  rtUrl.password = runtimePwd;
  const rlsSpace = defineDbSpace(schemaName, { schema: {}, rls: { enabled: true } });
  const rlsDb = await defineAppDatabase({
    target: postgres({ connection: rtUrl.toString(), max: 1 }),
    space: rlsSpace,
  }).connect();
  try {
    rlsVerifiedCount = await withDbExecutionContext({ tenantId: tenantA }, () =>
      rlsDb.spaces[schemaName].execute(async (d) => {
        await d.execute(sql.raw(\`INSERT INTO "\${schemaName}".items (tenant_id, label) VALUES ('\${tenantA}'::uuid, 'compiled-ok')\`));
        const rows = await d.execute(sql.raw(\`SELECT label FROM "\${schemaName}".items\`));
        return rows.rows.length;
      })
    );
  } finally {
    await rlsDb.close();
  }

  console.log(JSON.stringify({
    versionNum,
    availableExtensions,
    rlsRole: TENANT_ROLE_NAME,
    rlsSetting: TENANT_SETTING_KEY,
    rlsVerifiedCount,
  }));
} finally {
  await adminDb.spaces.compiled_admin.execute(async (d) => {
    await d.execute(sql.raw(\`DROP SCHEMA IF EXISTS "\${schemaName}" CASCADE\`));
    await d.execute(sql.raw(\`DROP OWNED BY "\${runtimeRole}"\`)).catch(() => {});
    await d.execute(sql.raw(\`DROP ROLE IF EXISTS "\${runtimeRole}"\`)).catch(() => {});
  }).catch(() => {});
  await adminDb.close();
}
`,
    );

    const compile = await new Deno.Command(Deno.execPath(), {
      cwd: root,
      args: [
        'compile',
        '--config',
        consumerConfig,
        '--no-lock',
        '--cached-only',
        '--unstable-kv',
        `--allow-net=${hostPort}`,
        '--allow-env=VERIFY_PG_DSN,DRIZZLE_POSTGRES_CODEGEN_DEBUG,VERCEL,VERCEL_ENV',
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
      env: { VERIFY_PG_DSN: dsn },
    }).output();
    assert(
      run.success,
      `compiled binary execution failed:\n${new TextDecoder().decode(run.stderr)}`,
    );

    const payload = JSON.parse(new TextDecoder().decode(run.stdout).trim()) as {
      versionNum: number;
      availableExtensions: string[];
      rlsRole: string;
      rlsSetting: string;
      rlsVerifiedCount: number;
    };
    assert(payload.versionNum >= 180000 && payload.versionNum < 190000);
    assertEquals(payload.availableExtensions, ['citext', 'postgis', 'vector']);
    assertEquals(payload.rlsRole, 'netscript_app_tenant');
    assertEquals(payload.rlsSetting, 'netscript.tenant_id');
    assertEquals(payload.rlsVerifiedCount, 1);
    console.log(
      JSON.stringify({
        ok: true,
        binaryBytes: stat.size,
        hostPort,
        ...payload,
      }),
    );
  } finally {
    await Deno.remove(scratch, { recursive: true });
  }
}

if (import.meta.main) {
  await main();
}
