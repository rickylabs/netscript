import {
  assertEquals,
  assertFalse,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from '@std/assert';
import { join } from '@std/path';
import { DbError } from '@netscript/database/contracts';
import { createSqliteMigrationStore } from '@netscript/database-drizzle-sqlite/migrations';
import {
  computeCanonicalArgsDigest,
  createDbFlows,
  createExecuteCommandFlow,
  DbPolicyBoundary,
  DEFAULT_COMMAND_POLICY,
  signCommandApproval,
  SpawnCommandExecutor,
  WorkspaceDbControlPlane,
} from '@netscript/mcp';
import {
  applyReadOnlyConnectionPosture,
  assertNoConflictingTargetFlags,
  computePhysicalTargetFingerprint,
  confineStageDirInsideScratch,
  readDrizzleCliContext,
  runDrizzleMigrate,
  runDrizzlePlan,
} from '../../../../kernel/adapters/database/drizzle/control-plane-adapter.ts';
import { diagnoseDrizzleTarget } from '../../../../kernel/adapters/database/drizzle/role-and-seed-adapter.ts';
import { DenoFileSystem } from '../../../../kernel/adapters/runtime/file-system/deno-file-system.ts';
import { Scaffolder } from '../../../../kernel/adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../../../../kernel/adapters/scaffold/template-adapter.ts';
import { DatabaseScaffolder } from '../../../../kernel/adapters/database/scaffolder.ts';
import { shouldRouteDrizzleToAspire } from './drizzle-cli-runtime.ts';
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

Deno.test('Pass 1 regression: B1 Aspire bypass refusal, B2 stage-dir confinement, B5 target conflict, B7 SQLite read-only', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'netscript-w8-cli-pass1-' });
  try {
    // B1: governed or digest/target/stage/readOnly forces direct even when AppHost is running, and refuses --mode aspire.
    assertEquals(
      await shouldRouteDrizzleToAspire({
        projectRoot: dir,
        verb: 'migrate',
        mode: 'auto',
        governed: true,
        apphostExists: () => Promise.resolve(true),
        probeRunningAppHost: () => Promise.resolve(true),
      }),
      false,
    );
    await assertRejects(
      () =>
        shouldRouteDrizzleToAspire({
          projectRoot: dir,
          verb: 'migrate',
          mode: 'aspire',
          expectedDigest: 'a'.repeat(64),
          apphostExists: () => Promise.resolve(true),
          probeRunningAppHost: () => Promise.resolve(true),
        }),
      DbError,
    );

    // B2: confineStageDirInsideScratch rejects workspace paths, bare scratch root, and symlinks.
    await Deno.mkdir(join(dir, 'database', 'sqlite', 'spaces', 'app'), { recursive: true });
    await Deno.mkdir(join(dir, '.netscript', 'scratch', 'db-pull'), { recursive: true });
    await assertRejects(
      () => confineStageDirInsideScratch(dir, 'database/sqlite/spaces/app'),
      DbError,
    );
    await assertRejects(
      () => confineStageDirInsideScratch(dir, '.netscript/scratch/db-pull'),
      DbError,
    );
    await Deno.symlink(
      join(dir, 'database', 'sqlite', 'spaces', 'app'),
      join(dir, '.netscript', 'scratch', 'db-pull', 'sym_escape'),
    );
    await assertRejects(
      () => confineStageDirInsideScratch(dir, '.netscript/scratch/db-pull/sym_escape'),
      DbError,
    );
    const validStage = await confineStageDirInsideScratch(
      dir,
      '.netscript/scratch/db-pull/stage_valid_01',
    );
    assertStringIncludes(validStage, '.netscript/scratch/db-pull/stage_valid_01');

    // B5: conflicting --db and --target fail closed.
    assertThrows(() => assertNoConflictingTargetFlags('dev', 'prod'), DbError);
    assertEquals(assertNoConflictingTargetFlags('prod', 'prod'), 'prod');

    // B7: SQLite read-only store refuses writes and does NOT create missing DB files.
    const missingDb = join(dir, 'never-created.db');
    await using roStore = createSqliteMigrationStore({
      target: 'main',
      connection: `file:${missingDb}`,
      readOnly: true,
    });
    const missingState = await roStore.inspect('app__');
    assertEquals(missingState.journal.length, 0);
    assertEquals(
      await Deno.stat(missingDb).then(() => true).catch(() => false),
      false,
    );
    await assertRejects(() => roStore.withLock(() => Promise.resolve('nope')), DbError);

    // B7: diagnoseDrizzleTarget(..., { readOnly: true }) does not create missing SQLite DB file.
    const docMissing = await diagnoseDrizzleTarget({
      target: 'main',
      engine: 'sqlite',
      ownerUrl: `file:${missingDb}`,
      readOnly: true,
      roleScopedExpected: false,
      cdcRoleExpected: false,
    });
    assertEquals(docMissing.ok, false);
    assertEquals(
      await Deno.stat(missingDb).then(() => true).catch(() => false),
      false,
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('Real CLI + WorkspaceDbControlPlane end-to-end governed migrate, seed, pull confinement, and AppHost bypass defense', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'netscript-w8-real-e2e-' });
  const dbFile = join(dir, 'app.db');
  const prevConn = Deno.env.get('ConnectionStrings__main');
  const prevPath = Deno.env.get('PATH');
  const secret = 'real-e2e-approval-secret-0123456789';
  const cliEntry = new URL('../../../../../bin/netscript.ts', import.meta.url).pathname;

  try {
    const fs = new DenoFileSystem();
    const tpl = new StringTemplateAdapter(fs);
    const dbScaffolder = new DatabaseScaffolder(new Scaffolder(tpl, fs), fs, tpl);
    await dbScaffolder.scaffold({
      projectName: 'real-governed-sqlite',
      targetPath: dir,
      engine: 'sqlite',
      driver: 'drizzle',
      configKey: 'main',
      modelName: 'Order',
      importMode: 'jsr',
      overwrite: true,
    });
    await Deno.writeTextFile(
      join(dir, 'appsettings.json'),
      JSON.stringify({
        NetScript: {
          PrimaryDatabase: 'main',
          Databases: {
            main: {
              Name: 'main',
              Driver: 'Drizzle',
              Engine: 'Sqlite',
              Mode: 'Local',
              AutoSeed: 'on-empty',
            },
          },
        },
      }),
    );

    const seedMarker = join(dir, 'seed-ran.txt');
    await Deno.mkdir(join(dir, 'database', 'sqlite', 'scripts'), { recursive: true });
    await Deno.writeTextFile(
      join(dir, 'database', 'sqlite', 'scripts', 'seed.ts'),
      `await Deno.writeTextFile(${
        JSON.stringify(seedMarker)
      }, "seeded");\nconsole.log(JSON.stringify({ seeded: true, insertedRows: 1 }));\n`,
    );

    // Plant a fake Aspire AppHost + stub `aspire` on PATH that proves governed execution never routes to Aspire.
    await Deno.mkdir(join(dir, 'aspire'), { recursive: true });
    const apphostFile = join(dir, 'aspire', 'apphost.mts');
    await Deno.writeTextFile(apphostFile, '// stub apphost\n');
    const stubBin = join(dir, 'bin');
    await Deno.mkdir(stubBin, { recursive: true });
    const stubAspire = join(stubBin, 'aspire');
    await Deno.writeTextFile(
      stubAspire,
      `#!/usr/bin/env sh
if [ "$1" = "ps" ]; then
  printf '[{"appHostPath":"%s","pid":99999}]\\n' ${JSON.stringify(apphostFile)}
  exit 0
fi
echo "ASPIRE_ROUTED_UNEXPECTEDLY" >&2
exit 99
`,
    );
    await Deno.chmod(stubAspire, 0o755);

    Deno.env.set('ConnectionStrings__main', `file:${dbFile}`);
    Deno.env.set('PATH', `${stubBin}:${prevPath ?? ''}`);

    const cliCommand = [Deno.execPath(), 'run', '-A', '--unstable-kv', cliEntry];
    const executor = new SpawnCommandExecutor({
      cliCommand,
      mode: 'host',
      version: '0.0.12',
      cwd: dir,
      outputTailBytes: 1_048_576,
    });
    const controlPlane = new WorkspaceDbControlPlane({
      projectRoot: dir,
      executor,
    });
    const boundary = new DbPolicyBoundary({
      approvalSecret: secret,
      approvalEnvironment: 'development',
      projectRoot: dir,
      controlPlane,
    });
    const dbFlows = createDbFlows({ controlPlane, boundary });
    const execFlow = createExecuteCommandFlow(executor, DEFAULT_COMMAND_POLICY, { boundary });

    // 1. db_plan succeeds read-only WITHOUT creating the SQLite file on disk.
    const planRes = await dbFlows.db_plan({ target: 'main' });
    assertEquals(planRes.ok, true, JSON.stringify(planRes));
    const planVal = (planRes as { ok: true; value: { planHash: string; physicalTarget: string } })
      .value;
    assertEquals(planVal.physicalTarget, `sqlite://${dbFile}`);
    assertEquals(
      await Deno.stat(dbFile).then(() => true).catch(() => false),
      false,
    );

    // 2. Approved `execute_command("db migrate")` runs directly (never hits stub Aspire), applies
    //    migrations, and skips implicit AutoSeed during governed migrate.
    const migrateApproval = await signCommandApproval({
      principal: 'ops@example.com',
      physicalTarget: planVal.physicalTarget,
      environment: 'development',
      command: 'db migrate',
      argsDigest: await computeCanonicalArgsDigest(['--db', 'main']),
      artifactKind: 'planHash',
      artifactHash: planVal.planHash,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      nonce: 'real_e2e_migrate_01',
    }, secret);
    const migrateRes = await execFlow({
      command: 'db migrate',
      args: ['--db', 'main'],
      approval: migrateApproval,
    });
    assertEquals(migrateRes.ok, true, JSON.stringify(migrateRes));
    const migrateVal = (migrateRes as { ok: true; value: { exitCode: number; outputTail: string } })
      .value;
    assertEquals(migrateVal.exitCode, 0, migrateVal.outputTail);
    assertFalse(migrateVal.outputTail.includes('ASPIRE_ROUTED_UNEXPECTEDLY'));
    assertEquals(
      await Deno.stat(seedMarker).then(() => true).catch(() => false),
      false,
    );

    // 3. Approved `execute_command("db seed")` binds real URL fingerprint + scripts/seed.ts and succeeds!
    const seedArgsDigest = await computeCanonicalArgsDigest(['--db', 'main']);
    const seedArtifact = await controlPlane.deriveCommandArtifact({
      path: ['db', 'seed'],
      args: ['--db', 'main'],
      argsDigest: seedArgsDigest,
    });
    assertEquals(seedArtifact.physicalTarget, `sqlite://${dbFile}`);
    const seedApproval = await signCommandApproval({
      principal: 'ops@example.com',
      physicalTarget: seedArtifact.physicalTarget,
      environment: 'development',
      command: 'db seed',
      argsDigest: seedArgsDigest,
      artifactKind: 'commandArgsHash',
      artifactHash: seedArtifact.artifactHash,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      nonce: 'real_e2e_seed_01',
    }, secret);
    const seedRes = await execFlow({
      command: 'db seed',
      args: ['--db', 'main'],
      approval: seedApproval,
    });
    assertEquals(seedRes.ok, true, JSON.stringify(seedRes));
    const seedVal = (seedRes as { ok: true; value: { exitCode: number; outputTail: string } })
      .value;
    assertEquals(seedVal.exitCode, 0, seedVal.outputTail);
    assertEquals(await Deno.readTextFile(seedMarker), 'seeded');

    // 4. Direct CLI governed `db pull --read-only --stage-dir database/sqlite/spaces/app` fails closed!
    const schemaPath = join(dir, 'database', 'sqlite', 'spaces', 'app', 'schema.ts');
    const schemaBefore = await Deno.readTextFile(schemaPath);
    const pullEscape = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '-A',
        '--unstable-kv',
        cliEntry,
        'db',
        'pull',
        '--db',
        'main',
        '--project-root',
        dir,
        '--read-only',
        '--stage-dir',
        join(dir, 'database', 'sqlite', 'spaces', 'app'),
      ],
      cwd: dir,
      env: {
        ...Deno.env.toObject(),
        NETSCRIPT_DB_GOVERNED_POLICY: '1',
      },
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(pullEscape.success, false);
    assertEquals(await Deno.readTextFile(schemaPath), schemaBefore);
  } finally {
    if (prevConn === undefined) Deno.env.delete('ConnectionStrings__main');
    else Deno.env.set('ConnectionStrings__main', prevConn);
    if (prevPath === undefined) Deno.env.delete('PATH');
    else Deno.env.set('PATH', prevPath);
    await Deno.remove(dir, { recursive: true });
  }
});
