import { assertEquals, assertRejects, assertThrows } from '@std/assert';
import { join } from '@std/path';
import { DbError } from '@netscript/database/contracts';
import {
  applyReadOnlyConnectionPosture,
  computePhysicalTargetFingerprint,
  readDrizzleCliContext,
  runDrizzleMigrate,
  runDrizzlePlan,
} from '../../../../kernel/adapters/database/drizzle/control-plane-adapter.ts';
import { DenoFileSystem } from '../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { Scaffolder } from '../../../../kernel/adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../../../../kernel/adapters/scaffold/template-adapter.ts';
import { DatabaseScaffolder } from '../../../../kernel/adapters/database/scaffolder.ts';
import { assertGovernedDbPolicy } from './governed-db-policy.ts';

Deno.test('governed CLI policy enforces deny/confirm/allow under NETSCRIPT_DB_GOVERNED_POLICY=1', () => {
  const governed = { NETSCRIPT_DB_GOVERNED_POLICY: '1' };
  const approved = { NETSCRIPT_DB_GOVERNED_POLICY: '1', NETSCRIPT_DB_GOVERNED_APPROVED: '1' };

  // Interactive mode (unset) does not block CLI commands.
  assertGovernedDbPolicy({ path: ['db', 'reset'], env: {} });
  assertGovernedDbPolicy({ path: ['db', 'migrate'], env: {} });

  // Governed mode allows read-only DB commands.
  assertGovernedDbPolicy({ path: ['db', 'plan'], env: governed });
  assertGovernedDbPolicy({ path: ['db', 'check'], env: governed });
  assertGovernedDbPolicy({ path: ['db', 'sync'], args: ['status'], env: governed });
  assertGovernedDbPolicy({ path: ['plugin', 'db', 'emit'], args: ['--verify'], env: governed });
  assertGovernedDbPolicy({
    path: ['db', 'pull'],
    env: governed,
    stagedReadOnlyPull: true,
  });

  // Governed mode unconditionally denies studio/push/reset/init/introspect and --url overrides.
  for (const denied of [['db', 'studio'], ['db', 'push'], ['db', 'reset'], ['db', 'init']]) {
    assertThrows(
      () => assertGovernedDbPolicy({ path: denied, env: approved }),
      DbError,
    );
  }
  assertThrows(
    () =>
      assertGovernedDbPolicy({
        path: ['db', 'plan'],
        env: governed,
        url: 'postgres://evil:pw@attacker/db',
      }),
    DbError,
  );

  // Confirm-tier commands fail without governed approval; migrate/deploy also require digest+target.
  assertThrows(
    () => assertGovernedDbPolicy({ path: ['db', 'generate'], env: governed }),
    DbError,
  );
  assertThrows(
    () => assertGovernedDbPolicy({ path: ['db', 'migrate'], env: approved }),
    DbError,
  );
  assertThrows(
    () => assertGovernedDbPolicy({ path: ['db', 'deploy'], env: approved }),
    DbError,
  );
  assertGovernedDbPolicy({
    path: ['db', 'deploy'],
    env: approved,
    expectedDigest: 'a'.repeat(64),
    expectedTarget: 'sqlite:///tmp/test.db',
  });
});

Deno.test('physical target fingerprinting strips credentials and read-only posture configures Postgres', () => {
  assertEquals(
    computePhysicalTargetFingerprint(
      'postgres',
      'postgres://admin:supersecret@db.internal:5432/orders?sslmode=require&password=leak',
    ),
    'postgres://db.internal:5432/orders',
  );
  assertEquals(
    computePhysicalTargetFingerprint(
      'mssql',
      'Server=sql.internal,1433;Database=ledger;User Id=sa;Password=TopSecret!;Encrypt=true',
    ),
    'mssql://sql.internal:1433/ledger',
  );
  const roPg = applyReadOnlyConnectionPosture(
    'postgres',
    'postgres://app:pw@db.internal:5432/orders?sslmode=require',
  );
  assertEquals(roPg.includes('default_transaction_read_only%3Don'), true);
});

Deno.test('runDrizzlePlan returns SQL statements + physicalTarget and runDrizzleMigrate enforces expectedDigest/expectedTarget', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'netscript-w8-cli-plan-' });
  try {
    const fs = new DenoFileSystem();
    const tpl = new StringTemplateAdapter(fs);
    const dbScaffolder = new DatabaseScaffolder(new Scaffolder(tpl, fs), fs, tpl);
    await dbScaffolder.scaffold({
      projectName: 'governed-sqlite',
      targetPath: dir,
      engine: 'sqlite',
      driver: 'drizzle',
      configKey: 'main',
      modelName: 'Order',
      importMode: 'jsr',
      overwrite: true,
    });
    const dbFile = join(dir, 'test.db');
    const url = `file:${dbFile}`;
    const workspaceDir = join(dir, 'database', 'sqlite');

    const planned = await runDrizzlePlan({
      target: 'main',
      engine: 'sqlite',
      workspaceDir,
      connectionUrl: url,
      readOnly: true,
    });
    assertEquals(planned.physicalTarget, `sqlite://${dbFile}`);
    assertEquals(planned.statements.length, 1);
    assertEquals(
      planned.statements[0]?.sql.length ? planned.statements[0].sql.length > 0 : false,
      true,
    );

    await assertRejects(
      () =>
        runDrizzleMigrate({
          target: 'main',
          engine: 'sqlite',
          workspaceDir,
          connectionUrl: url,
          expectedDigest: '0'.repeat(64),
          expectedTarget: planned.physicalTarget,
        }),
      DbError,
    );
    await assertRejects(
      () =>
        runDrizzleMigrate({
          target: 'main',
          engine: 'sqlite',
          workspaceDir,
          connectionUrl: url,
          expectedDigest: planned.digest,
          expectedTarget: 'sqlite:///other.db',
        }),
      DbError,
    );

    const applied = await runDrizzleMigrate({
      target: 'main',
      engine: 'sqlite',
      workspaceDir,
      connectionUrl: url,
      expectedDigest: planned.digest,
      expectedTarget: planned.physicalTarget,
    });
    assertEquals(applied.receipt.applied.length, 1);
    assertEquals(applied.physicalTarget, planned.physicalTarget);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('readDrizzleCliContext fails closed on RoleScoped/requireReadOnly without read-only URL', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'netscript-w8-cli-ro-' });
  try {
    await Deno.writeTextFile(
      join(dir, 'appsettings.json'),
      JSON.stringify({
        NetScript: {
          PrimaryDatabase: 'main',
          Databases: {
            main: {
              Driver: 'Drizzle',
              Engine: 'Postgres',
              RoleScoped: true,
            },
          },
        },
      }),
    );
    await assertRejects(
      () => readDrizzleCliContext({ projectRoot: dir, target: 'main', readOnly: true }),
      DbError,
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
