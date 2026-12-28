import { assertEquals, assertStringIncludes } from '@std/assert';
import { prepareLockedFixture } from '../../../../../../.llm/tools/testing/locked-fixture.ts';
import { checkGeneratedFiles } from '../../../../../../.llm/tools/testing/check-generated-files.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../application/registries/template-registry.ts';
import { generateDenoJson } from '../workspace/deno-json.ts';
import {
  generateDrizzleAppSpaceBundle,
  generateDrizzleDatabaseDenoJson,
  generateDrizzleSpacesRegistry,
} from '../drizzle/generate-drizzle-workspace.ts';
import {
  generateDrizzleMigrateScript,
  generateDrizzleSeedScript,
} from '../drizzle/generate-drizzle-scripts.ts';
import cliMeta from '../../../../deno.json' with { type: 'json' };
import { useLocalWorkspaceImports } from '../../../../tests/support/local-workspace-imports.ts';

await DEFAULT_TEMPLATE_REGISTRY.hydrate();
const sourceRoot = new URL('../../../../../../', import.meta.url).pathname;
const npgsql = 'Host=localhost;Database=app;Username=app;Password=secret;SSL Mode=VerifyFull';
const verifyFullUrl = 'postgres://app:secret@localhost:5432/app?sslmode=verify-full';
const duplicateInputs = [
  'Host=h;SSL Mode=Require;SslMode=Disable',
  'Host=h;hOsT=h',
  'Password="sensitive;""bytes=one";Pwd=sensitive-two',
];

async function withFixture(
  mode: 'local' | 'jsr',
  run: (root: string, database: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: 'netscript-postgres-normalizer-' });
  const database = `${root}/database/postgres`;
  try {
    await Deno.mkdir(`${database}/scripts`, { recursive: true });
    await Deno.mkdir(`${database}/spaces/app`, { recursive: true });
    const rootConfig = JSON.parse(generateDenoJson({
      name: 'fixture',
      appName: 'dashboard',
      workspaceMembers: ['database/postgres'],
      importMode: mode,
      noAspire: true,
      localBase: root,
      dbEngines: ['postgres'],
      databaseDriver: 'drizzle',
    }));
    const databaseConfig = generateDrizzleDatabaseDenoJson({
      projectName: 'fixture',
      configKey: 'main',
      engine: 'postgres',
      importMode: mode,
      localBase: root,
    });
    const appSpace = await generateDrizzleAppSpaceBundle({
      engine: 'postgres',
      modelName: 'User',
    });

    await Deno.writeTextFile(`${root}/deno.json`, JSON.stringify(rootConfig, null, 2));
    await Deno.writeTextFile(`${database}/deno.json`, databaseConfig);
    await Deno.writeTextFile(`${database}/spaces/app/schema.ts`, appSpace.schemaTs);
    await Deno.writeTextFile(`${database}/spaces/app/dto.ts`, appSpace.dtoTs);
    await Deno.writeTextFile(
      `${database}/spaces/app/migrations.generated.ts`,
      appSpace.migrationsTs,
    );
    await Deno.writeTextFile(`${database}/spaces/app/space.ts`, appSpace.spaceTs);
    await Deno.writeTextFile(
      `${database}/spaces/registry.generated.ts`,
      generateDrizzleSpacesRegistry([
        { spaceId: 'app', entryFile: 'space.ts', exportName: 'appSpace' },
      ]),
    );
    await Deno.writeTextFile(
      `${database}/scripts/seed.ts`,
      generateDrizzleSeedScript({
        configKey: 'main',
        modelName: 'User',
        tableName: appSpace.tableName,
        engine: 'postgres',
      }),
    );
    await Deno.writeTextFile(
      `${database}/scripts/migrate.ts`,
      generateDrizzleMigrateScript({
        configKey: 'main',
        engine: 'postgres',
      }),
    );

    if (mode === 'jsr') {
      assertEquals(
        rootConfig.imports['@netscript/config'],
        `jsr:@netscript/config@${cliMeta.version}`,
      );
      const config = JSON.parse(databaseConfig);
      assertEquals(
        config.imports['@netscript/database'],
        `jsr:@netscript/database@${cliMeta.version}`,
      );
      assertEquals(
        config.imports['@netscript/database-drizzle-postgres'],
        `jsr:@netscript/database-drizzle-postgres@${cliMeta.version}`,
      );
    }
    // Resolve monorepo workspace packages locally so the probe exercises the current checkout.
    await useLocalWorkspaceImports(root, sourceRoot);
    await useLocalWorkspaceImports(database, sourceRoot);
    await prepareLockedFixture(
      root,
      [`${database}/scripts/seed.ts`, `${database}/scripts/migrate.ts`],
    );
    await run(root, database);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

async function probe(
  root: string,
  database: string,
  script: string,
  input: string,
  expected: string,
): Promise<void> {
  await Deno.writeTextFile(`${database}/probe.ts`, script);
  const result = await new Deno.Command('deno', {
    args: ['run', '-A', '--config', `${root}/deno.json`, 'probe.ts'],
    cwd: database,
    env: {
      ConnectionStrings__main: input,
      MAIN_URI: input,
      DATABASE_URL: input,
      EXPECTED_URL: expected,
      OTEL_DENO: 'false',
    },
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  assertEquals(result.code, 0, new TextDecoder().decode(result.stderr));
  assertStringIncludes(new TextDecoder().decode(result.stdout), 'generated normalizer: PASS');
}

const drizzleNormalizerProbe = `
import { resolveOwnerConnectionUrl as resolveSeedUrl } from './scripts/seed.ts';
import { resolveOwnerConnectionUrl as resolveMigrateUrl } from './scripts/migrate.ts';

const expected = Deno.env.get('EXPECTED_URL')!;
for (const [label, resolveUrl] of [
  ['seed', resolveSeedUrl],
  ['migrate', resolveMigrateUrl],
] as const) {
  if (expected === 'unsupported-value' || expected === 'duplicate-key') {
    let refused = false;
    try {
      resolveUrl('main');
    } catch (error) {
      if (
        !(error instanceof Error) ||
        error.name !== 'PostgresConnectionStringError' ||
        !('reason' in error) ||
        error.reason !== expected
      ) {
        throw new Error(label + ' did not preserve typed refusal: ' + String(error));
      }
      const diagnostics = error.message + (error.stack ?? '') + JSON.stringify(error);
      if (diagnostics.includes('sensitive') || error.cause !== undefined) {
        throw new Error(label + ' refusal exposed credentials');
      }
      refused = true;
    }
    if (!refused) {
      throw new Error(label + ' accepted invalid connection string');
    }
  } else {
    const resolved = resolveUrl('main');
    if (resolved !== expected) {
      throw new Error(
        label + ' did not preserve TLS or trimming: expected ' + expected + ', got ' + resolved,
      );
    }
  }
}
console.log('generated normalizer: PASS');
`;

for (const mode of ['local', 'jsr'] as const) {
  Deno.test(`Postgres generated Drizzle scripts (${mode}) preserve TLS, trim and typed refusals`, async () => {
    await withFixture(mode, async (root, database) => {
      await probe(root, database, drizzleNormalizerProbe, npgsql, verifyFullUrl);
      await probe(root, database, drizzleNormalizerProbe, `  ${verifyFullUrl}\n`, verifyFullUrl);
      for (const sslmode of ['verify-ca', 'verify-full']) {
        await probe(
          root,
          database,
          drizzleNormalizerProbe,
          'Host=localhost;Port=05432;SSL Mode=' + sslmode,
          'postgres://postgres:@localhost:5432/postgres?sslmode=' + sslmode,
        );
      }
      await probe(
        root,
        database,
        drizzleNormalizerProbe,
        'Host=localhost;SSL Mode=Allow',
        'unsupported-value',
      );
    });
  });

  Deno.test(`Postgres generated Drizzle scripts duplicate refusal (${mode})`, async () => {
    await withFixture(mode, async (root, database) => {
      for (const input of duplicateInputs) {
        await probe(root, database, drizzleNormalizerProbe, input, 'duplicate-key');
      }
    });
  });
}

Deno.test('Postgres generated Drizzle migrate & seed scripts type-check cleanly', async () => {
  await withFixture('local', async (root, database) => {
    const check = await checkGeneratedFiles({
      args: [
        'check',
        '--unstable-kv',
        '--config',
        `${root}/deno.json`,
        'scripts/seed.ts',
        'scripts/migrate.ts',
      ],
      cwd: database,
    });
    assertEquals(check.code, 0, new TextDecoder().decode(check.stderr));
  });
});
