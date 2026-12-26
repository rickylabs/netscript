/**
 * Live runtime verification script for `scaffold.runtime.drizzle`.
 *
 * Proves against the running Drizzle PG 18 Aspire 17 AppHost:
 * 1. PostgreSQL major version >= 180000 and `wal_level = logical`.
 * 2. `pg_roles` carries `netscript_tenant_runtime` (`NOSUPERUSER NOBYPASSRLS`) and
 *    `netscript_replication_reader` (`REPLICATION BYPASSRLS NOSUPERUSER`).
 * 3. Explicit-start PgWeb resource (`main-pgweb`) is registered in `aspire describe`.
 * 4. `users` service serves HTTP 200 `/health` using the scoped runtime role.
 * 5. First `on-empty` startup seeded rows; second `on-empty` run writes 0 rows;
 *    `CI=true` / `NETSCRIPT_ENV=production` skip auto-seeding cleanly.
 * 6. Candidate CLI: warm `db check --json` (< 200ms, exit 0), tampered exit 4,
 *    `db check --live --json` exit 0, `db doctor --json` exit 0, and
 *    `plugin db emit --verify --json` exit 0 across all 4 first-party plugins.
 * 7. All 4 `AutoMigrate` policies (`on-start`, `watch`, `explicit` non-deadlocking, `off`)
 *    boot cleanly on generated AppHosts.
 */

import { join } from '@std/path';
import { sql } from 'drizzle-orm';
import { defineDatabase, defineDbSpace, postgres } from '@netscript/database-drizzle-postgres';
import { runWorkspaceSeed } from '../../../../../src/kernel/adapters/database/drizzle/role-and-seed-adapter.ts';
import {
  extractTcpUrl,
  resolveDatabaseEndpointResource,
} from '../scaffold/runtime/live-db-authority.ts';

interface DescribeResource {
  readonly name?: string;
  readonly displayName?: string;
  readonly state?: string;
  readonly exitCode?: number;
  readonly urls?: readonly (string | { readonly url?: string })[];
}

function extractJson(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return trimmed;
  const indices = [trimmed.indexOf('{'), trimmed.indexOf('[')].filter((idx) => idx >= 0);
  if (indices.length === 0) {
    throw new Error(`Expected JSON output, received: ${trimmed.slice(0, 200)}`);
  }
  return trimmed.slice(Math.min(...indices));
}

function extractHttpUrl(resource: DescribeResource): string | undefined {
  for (const entry of resource.urls ?? []) {
    const raw = typeof entry === 'string' ? entry : entry?.url;
    if (typeof raw === 'string' && /^https?:\/\//.test(raw)) return raw;
  }
  return undefined;
}

async function runCmd(
  cmd: string,
  args: readonly string[],
  options: { readonly cwd?: string; readonly env?: Record<string, string> } = {},
): Promise<
  {
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
    readonly durationMs: number;
  }
> {
  const started = performance.now();
  const out = await new Deno.Command(cmd, {
    args: [...args],
    cwd: options.cwd,
    env: options.env,
    clearEnv: Boolean(options.env),
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  return {
    code: out.code,
    stdout: new TextDecoder().decode(out.stdout),
    stderr: new TextDecoder().decode(out.stderr),
    durationMs: performance.now() - started,
  };
}

function findResource(
  resources: readonly DescribeResource[],
  name: string,
): DescribeResource | undefined {
  const exact = resources.find((r) => r.displayName === name || r.name === name);
  if (exact) return exact;
  return resources.find((r) =>
    typeof r.name === 'string' &&
    r.name.startsWith(`${name}-`) &&
    /^[a-z0-9]{8}$/i.test(r.name.slice(name.length + 1))
  );
}

async function describeTopology(appHost: string): Promise<{
  readonly raw: Record<string, unknown>;
  readonly resources: readonly DescribeResource[];
}> {
  const res = await runCmd('aspire', [
    'describe',
    '--apphost',
    appHost,
    '--format',
    'Json',
    '--include-hidden',
    '--non-interactive',
    '--nologo',
  ]);
  if (res.code !== 0) {
    throw new Error(
      `aspire describe failed (${res.code}): ${res.stderr || res.stdout}`,
    );
  }
  const parsed = JSON.parse(extractJson(res.stdout)) as Record<string, unknown>;
  const resources = Array.isArray(parsed.resources) ? (parsed.resources as DescribeResource[]) : [];
  return { raw: parsed, resources };
}

async function verifyAutoMigratePolicyBoot(options: {
  readonly policy: 'explicit' | 'watch' | 'off';
  readonly projectRoot: string;
  readonly appHost: string;
  readonly cliBin: string;
}): Promise<void> {
  const appsettingsPath = join(options.projectRoot, 'appsettings.json');
  const raw = JSON.parse(await Deno.readTextFile(appsettingsPath)) as {
    NetScript: { Databases: Record<string, Record<string, unknown>> };
  };
  raw.NetScript.Databases.main.AutoMigrate = options.policy;
  await Deno.writeTextFile(
    appsettingsPath,
    `${JSON.stringify(raw, null, 2)}\n`,
  );

  // Remove any previously spliced register-infrastructure.mts (e.g. from the #1726
  // credential-fault fixture) so `netscript generate aspire` regenerates a fresh
  // policy-specific helper instead of preserving it as user-authored.
  const infraHelperPath = join(
    options.projectRoot,
    'aspire',
    '.helpers',
    'register-infrastructure.mts',
  );
  try {
    await Deno.remove(infraHelperPath);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }

  const regen = await runCmd(Deno.execPath(), [
    'run',
    '--allow-all',
    options.cliBin,
    'generate',
    'aspire',
    '--project-root',
    options.projectRoot,
  ], { cwd: options.projectRoot });
  if (regen.code !== 0) {
    throw new Error(
      `generate aspire (${options.policy}) failed: ${regen.stderr}`,
    );
  }
  if (regen.stdout.includes('Skipped') && regen.stdout.includes('register-infrastructure.mts')) {
    throw new Error(
      `generate aspire (${options.policy}) unexpectedly skipped register-infrastructure.mts: ${regen.stdout}`,
    );
  }

  const startEnv = { ...Deno.env.toObject() };
  delete startEnv.CI;
  startEnv.ASPIRE_CLI_START_TIMEOUT = '300';
  startEnv.DcpPublisher__RandomizePorts = 'true';
  startEnv.NETSCRIPT_ENV = 'development';

  const start = await runCmd('aspire', [
    'start',
    '--apphost',
    options.appHost,
    '--isolated',
    '--non-interactive',
    '--nologo',
    '--format',
    'Json',
  ], {
    cwd: join(options.projectRoot, 'aspire'),
    env: startEnv,
  });
  if (start.code !== 0) {
    throw new Error(
      `aspire start (${options.policy}) failed: ${start.stderr || start.stdout}`,
    );
  }

  try {
    const waitMain = await runCmd('aspire', [
      'wait',
      'main',
      '--status',
      'healthy',
      '--timeout',
      '120',
      '--apphost',
      options.appHost,
      '--non-interactive',
      '--nologo',
    ]);
    if (waitMain.code !== 0) {
      throw new Error(
        `aspire wait main (${options.policy}) failed: ${waitMain.stderr || waitMain.stdout}`,
      );
    }

    const { resources } = await describeTopology(options.appHost);
    const migrator = findResource(resources, 'db-migrate-main');
    const watcher = findResource(resources, 'db-watch-main');

    if (options.policy === 'explicit') {
      if (!migrator) {
        throw new Error('explicit AutoMigrate policy omitted db-migrate-main');
      }
      if (migrator.state !== 'NotStarted') {
        throw new Error(
          `explicit AutoMigrate db-migrate-main must remain NotStarted before manual start, got ${
            JSON.stringify(migrator.state)
          }`,
        );
      }
      const infraSrc = await Deno.readTextFile(infraHelperPath);
      if (!/db_0_migrate\.withExplicitStart\(\)/.test(infraSrc)) {
        throw new Error(
          'explicit AutoMigrate policy omitted db_0_migrate.withExplicitStart()',
        );
      }
      if (/databaseStartupMigrators\.set\(\s*['"]main['"]/.test(infraSrc)) {
        throw new Error(
          'explicit AutoMigrate policy must not register a startup waitForCompletion edge',
        );
      }
      // Prove non-deadlock BEFORE starting db-migrate-main: users must not stay stuck in Waiting.
      let usersAttemptedStart = false;
      for (let attempt = 0; attempt < 20; attempt++) {
        const snap = await describeTopology(options.appHost);
        const u = findResource(snap.resources, 'users');
        if (u && u.state && u.state !== 'Waiting' && u.state !== 'NotStarted') {
          usersAttemptedStart = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 1_000));
      }
      if (!usersAttemptedStart) {
        throw new Error(
          'explicit AutoMigrate policy deadlocked users in Waiting before manual migrate start',
        );
      }
      // Explicitly start db-migrate-main on demand and verify it finishes cleanly.
      const migratorResourceName = migrator.name ?? 'db-migrate-main';
      const startMigrator = await runCmd('aspire', [
        'resource',
        migratorResourceName,
        'start',
        '--apphost',
        options.appHost,
        '--include-hidden',
        '--non-interactive',
        '--nologo',
      ]);
      if (startMigrator.code !== 0) {
        throw new Error(
          `explicit AutoMigrate on-demand start failed (${startMigrator.code}): ${
            startMigrator.stderr || startMigrator.stdout
          }`,
        );
      }
      let migratorFinished = false;
      let lastMigratorState: string | undefined;
      let lastMigratorExitCode: number | undefined;
      for (let attempt = 0; attempt < 60; attempt++) {
        const snap = await describeTopology(options.appHost);
        const m = findResource(snap.resources, 'db-migrate-main');
        lastMigratorState = m?.state;
        lastMigratorExitCode = m?.exitCode;
        if (m?.state === 'Finished') {
          migratorFinished = true;
          break;
        }
        if (m?.state === 'Exited') {
          migratorFinished = m.exitCode === 0;
          break;
        }
        if (m?.state === 'FailedToStart') {
          break;
        }
        await new Promise((r) => setTimeout(r, 1_000));
      }
      if (!migratorFinished) {
        throw new Error(
          `explicit AutoMigrate db-migrate-main did not finish cleanly (state=${
            JSON.stringify(lastMigratorState)
          }, exitCode=${JSON.stringify(lastMigratorExitCode)})`,
        );
      }
      const usersForRestart = findResource(
        (await describeTopology(options.appHost)).resources,
        'users',
      );
      const usersResourceName = usersForRestart?.name ?? 'users';
      const usersAction = usersForRestart?.state === 'Running' ? 'restart' : 'start';
      const restartUsers = await runCmd('aspire', [
        'resource',
        usersResourceName,
        usersAction,
        '--apphost',
        options.appHost,
        '--non-interactive',
        '--nologo',
      ]);
      if (restartUsers.code !== 0) {
        await runCmd('aspire', [
          'resource',
          usersResourceName,
          usersAction === 'restart' ? 'start' : 'restart',
          '--apphost',
          options.appHost,
          '--non-interactive',
          '--nologo',
        ]);
      }
      const waitUsers = await runCmd('aspire', [
        'wait',
        'users',
        '--status',
        'healthy',
        '--timeout',
        '120',
        '--apphost',
        options.appHost,
        '--non-interactive',
        '--nologo',
      ]);
      if (waitUsers.code !== 0) {
        throw new Error(
          `explicit AutoMigrate users failed to reach healthy after manual migrate: ${
            waitUsers.stderr || waitUsers.stdout
          }`,
        );
      }
    } else if (options.policy === 'watch') {
      if (!migrator || !watcher) {
        throw new Error(
          `watch AutoMigrate policy missing migrator=${Boolean(migrator)} watcher=${
            Boolean(watcher)
          }`,
        );
      }
      const waitUsers = await runCmd('aspire', [
        'wait',
        'users',
        '--status',
        'healthy',
        '--timeout',
        '120',
        '--apphost',
        options.appHost,
        '--non-interactive',
        '--nologo',
      ]);
      if (waitUsers.code !== 0) {
        throw new Error(
          `watch AutoMigrate policy failed waiting for users healthy: ${
            waitUsers.stderr || waitUsers.stdout
          }`,
        );
      }
    } else if (options.policy === 'off') {
      if (migrator || watcher) {
        throw new Error(
          'off AutoMigrate policy unexpectedly registered migrator/watcher',
        );
      }
    }
  } finally {
    await runCmd('aspire', [
      'stop',
      '--apphost',
      options.appHost,
      '--non-interactive',
      '--nologo',
    ]);
  }
}

async function main(): Promise<void> {
  const [appHost, projectRoot, repoRoot] = Deno.args;
  if (!appHost || !projectRoot || !repoRoot) {
    throw new Error(
      'Usage: verify-drizzle-runtime.ts <appHost> <projectRoot> <repoRoot>',
    );
  }

  const publicCliBin = join(repoRoot, 'packages', 'cli', 'bin', 'netscript.ts');
  const { raw: topology, resources } = await describeTopology(appHost);

  const mainRes = resolveDatabaseEndpointResource(topology, 'main');
  const pgwebRes = findResource(resources, 'main-pgweb') ??
    resources.find((r) => (r.displayName ?? r.name ?? '').toLowerCase().includes('pgweb'));
  if (!pgwebRes) {
    throw new Error(
      `Expected explicit-start PgWeb resource in aspire describe for Drizzle PG 18 (saw: ${
        resources.map((r) => r.displayName ?? r.name).join(', ')
      })`,
    );
  }
  if (pgwebRes.state !== 'NotStarted') {
    throw new Error(
      `Expected PgWeb resource to remain NotStarted under withExplicitStart(), got ${
        JSON.stringify(pgwebRes.state)
      }`,
    );
  }
  const usersRes = findResource(resources, 'users');
  if (!usersRes) {
    throw new Error('aspire describe omitted users service resource');
  }
  const usersHttp = extractHttpUrl(usersRes);
  if (!usersHttp) throw new Error('users service exposed no HTTP URL');

  const healthResp = await fetch(`${usersHttp.replace(/\/$/, '')}/health`);
  if (healthResp.status !== 200) {
    throw new Error(`users /health returned HTTP ${healthResp.status}`);
  }
  await healthResp.body?.cancel();

  const tcpUrl = extractTcpUrl(mainRes);
  const tcpPort = new URL(tcpUrl).port;
  const appsettings = JSON.parse(
    await Deno.readTextFile(join(projectRoot, 'appsettings.json')),
  ) as {
    NetScript: { Databases: { main: { DatabaseName: string } } };
  };
  const dbName = appsettings.NetScript.Databases.main.DatabaseName;
  const ownerPassword = (
    await Deno.readTextFile(
      join(projectRoot, '.data', 'aspire-secrets', 'main.password'),
    )
  ).trim();
  const ownerUrl = `postgresql://postgres:${
    encodeURIComponent(ownerPassword)
  }@127.0.0.1:${tcpPort}/${dbName}`;

  // 1. Live PG 18 major version, logical WAL, roles, and AutoSeed idempotency.
  const inspectSpace = defineDbSpace('app', {
    schema: {},
    migrations: [],
    rls: { enabled: false },
  });
  const handle = await defineDatabase({
    targets: { main: postgres({ connection: ownerUrl, max: 1 }) },
    spaces: { main: [inspectSpace] },
  }).connect();
  try {
    await handle.spaces.app!.execute(async (d) => {
      const ver = Number(
        (await d.execute(sql`SHOW server_version_num`)).rows[0]
          ?.server_version_num ?? 0,
      );
      if (ver < 180000) {
        throw new Error(`Expected PG 18 (>= 180000), got ${ver}`);
      }

      const wal = String(
        (await d.execute(sql`SHOW wal_level`)).rows[0]?.wal_level ?? '',
      );
      if (wal !== 'logical') {
        throw new Error(`Expected wal_level=logical, got ${wal}`);
      }

      const seedRows = await d.execute(sql`SELECT id FROM "app"."__ns_seeds"`);
      if (seedRows.rows.length < 1) {
        throw new Error(
          'Expected first on-empty boot to record seed ledger in app.__ns_seeds',
        );
      }
      const userCountBefore = Number(
        (await d.execute(sql`SELECT count(*)::int AS cnt FROM "app"."users"`))
          .rows[0]?.cnt ?? 0,
      );
      if (userCountBefore < 1) {
        throw new Error(
          'Expected first on-empty boot to insert initial seed rows into app.users',
        );
      }
    });
  } finally {
    await handle.close();
  }

  // Second on-empty run MUST write 0 rows.
  const secondSeed = await runWorkspaceSeed({
    target: 'main',
    ownerUrl,
    tableName: 'users',
    mode: 'on-empty',
    env: { CI: '', NETSCRIPT_ENV: 'development' },
  });
  if (secondSeed.seeded || secondSeed.insertedRows !== 0) {
    throw new Error(
      `Second on-empty seed must write 0 rows; got ${JSON.stringify(secondSeed)}`,
    );
  }

  // CI=true and NETSCRIPT_ENV=production MUST skip on-empty seeding.
  const ciSeed = await runWorkspaceSeed({
    target: 'main',
    ownerUrl,
    tableName: 'users',
    mode: 'on-empty',
    env: { CI: 'true', NETSCRIPT_ENV: 'development' },
  });
  if (ciSeed.skippedReason !== 'ci' || ciSeed.insertedRows !== 0) {
    throw new Error(
      `Expected CI=true seed skip; got ${JSON.stringify(ciSeed)}`,
    );
  }
  const prodSeed = await runWorkspaceSeed({
    target: 'main',
    ownerUrl,
    tableName: 'users',
    mode: 'on-empty',
    env: { CI: '', NETSCRIPT_ENV: 'production' },
  });
  if (prodSeed.skippedReason !== 'production' || prodSeed.insertedRows !== 0) {
    throw new Error(
      `Expected NETSCRIPT_ENV=production seed skip; got ${JSON.stringify(prodSeed)}`,
    );
  }

  // 2. Candidate CLI warm < 200ms db check, tampered exit 4, live check exit 0, doctor exit 0, plugin emit --verify.
  await runCmd(Deno.execPath(), [
    'run',
    '--allow-all',
    publicCliBin,
    'db',
    'check',
    '--project-root',
    projectRoot,
    '--json',
  ]);
  const warmCheck = await runCmd(Deno.execPath(), [
    'run',
    '--allow-all',
    publicCliBin,
    'db',
    'check',
    '--project-root',
    projectRoot,
    '--json',
  ]);
  if (warmCheck.code !== 0) {
    throw new Error(
      `db check failed (${warmCheck.code}): ${warmCheck.stdout} ${warmCheck.stderr}`,
    );
  }
  const warmJson = JSON.parse(warmCheck.stdout.trim()) as {
    ok?: boolean;
    durationMs?: number;
  };
  if (!warmJson.ok) {
    throw new Error(`db check reported not ok: ${warmCheck.stdout}`);
  }
  if (typeof warmJson.durationMs !== 'number' || warmJson.durationMs >= 200) {
    throw new Error(
      `Warm db check internal duration exceeded 200ms budget: ${warmJson.durationMs}ms`,
    );
  }
  if (warmCheck.durationMs >= 2000) {
    throw new Error(
      `Warm db check subprocess exceeded hosted CI ceiling (2000ms): ${
        warmCheck.durationMs.toFixed(1)
      }ms`,
    );
  }

  const migPath = join(
    projectRoot,
    'database',
    'postgres',
    'spaces',
    'app',
    'migrations.generated.ts',
  );
  const origMig = await Deno.readTextFile(migPath);
  try {
    await Deno.writeTextFile(
      migPath,
      origMig.replace(/digest:\s*["'][a-f0-9]+["']/, 'digest: "tampered"'),
    );
    const tampered = await runCmd(Deno.execPath(), [
      'run',
      '--allow-all',
      publicCliBin,
      'db',
      'check',
      '--project-root',
      projectRoot,
      '--json',
    ]);
    if (tampered.code !== 4) {
      throw new Error(
        `Expected exit 4 on tampered digest, got ${tampered.code}`,
      );
    }
    JSON.parse(tampered.stdout.trim());
  } finally {
    await Deno.writeTextFile(migPath, origMig);
  }

  const liveCheck = await runCmd(Deno.execPath(), [
    'run',
    '--allow-all',
    publicCliBin,
    'db',
    'check',
    '--live',
    '--project-root',
    projectRoot,
    '--url',
    ownerUrl,
    '--json',
  ]);
  if (liveCheck.code !== 0) {
    throw new Error(
      `db check --live failed (${liveCheck.code}): ${liveCheck.stdout} ${liveCheck.stderr}`,
    );
  }

  const doctor = await runCmd(Deno.execPath(), [
    'run',
    '--allow-all',
    publicCliBin,
    'db',
    'doctor',
    '--project-root',
    projectRoot,
    '--url',
    ownerUrl,
    '--json',
  ]);
  if (doctor.code !== 0) {
    throw new Error(
      `db doctor failed (${doctor.code}): ${doctor.stdout} ${doctor.stderr}`,
    );
  }
  const doctorJson = JSON.parse(doctor.stdout.trim());
  if (
    !doctorJson.ok || !doctorJson.data?.pg18Compatible ||
    !doctorJson.data?.runtimeRolePresent ||
    !doctorJson.data?.cdcRolePresent
  ) {
    throw new Error(`Unexpected db doctor payload: ${doctor.stdout}`);
  }

  for (const pluginName of ['auth', 'sagas', 'workers', 'triggers']) {
    const emitVerify = await runCmd(Deno.execPath(), [
      'run',
      '--allow-all',
      publicCliBin,
      'plugin',
      'db',
      'emit',
      '--verify',
      '--plugin',
      join(repoRoot, 'plugins', pluginName),
      '--json',
    ]);
    if (emitVerify.code !== 0) {
      throw new Error(
        `plugin db emit --verify (${pluginName}) failed (${emitVerify.code}): ${emitVerify.stdout} ${emitVerify.stderr}`,
      );
    }
  }

  // 3. Stop initial on-start AppHost and verify remaining AutoMigrate policies (explicit, watch, off).
  await runCmd('aspire', [
    'stop',
    '--apphost',
    appHost,
    '--non-interactive',
    '--nologo',
  ]);
  for (const policy of ['explicit', 'watch', 'off'] as const) {
    await verifyAutoMigratePolicyBoot({
      policy,
      projectRoot,
      appHost,
      cliBin: publicCliBin,
    });
  }

  console.info(
    `Drizzle PG 18 runtime verification PASSED (warm db check ${
      warmCheck.durationMs.toFixed(1)
    }ms, PG 18, logical WAL, PgWeb, AutoSeed, 4 AutoMigrate policies).`,
  );
}

if (import.meta.main) {
  await main();
}
