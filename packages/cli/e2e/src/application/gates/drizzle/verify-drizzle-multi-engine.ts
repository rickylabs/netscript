/**
 * @module cli-e2e/application/gates/drizzle/verify-drizzle-multi-engine
 *
 * Reusable non-PostgreSQL Drizzle runtime verification gates:
 * verifies scaffolded workspaces, generated `scripts/migrate.ts` execution under
 * exact AppHost Deno permission flags and working directory, offline/live
 * `db check` drift detection, `db reset` safety, `RoleScoped` DML-only
 * provisioning (MySQL & SQL Server), zero-FFI runtime execution (`--deny-ffi`)
 * on SQLite (`node:sqlite`) and Turso `External`, Turso `Sync` CLI flags, and
 * `db doctor` diagnostics.
 */

import { assert, assertEquals } from '@std/assert';
import { dirname, join, relative, resolve } from '@std/path';
import { sql } from 'drizzle-orm';
import { DbError } from '@netscript/database/contracts';
import { DenoFileSystem } from '../../../../../src/kernel/adapters/runtime/file-system/deno-file-system.ts';
import { Scaffolder } from '../../../../../src/kernel/adapters/scaffold/scaffolder.ts';
import { StringTemplateAdapter } from '../../../../../src/kernel/adapters/scaffold/template-adapter.ts';
import { DatabaseScaffolder } from '../../../../../src/kernel/adapters/database/scaffolder.ts';
import {
  readDrizzleCliContext,
  runDrizzleCheck,
  runDrizzleReset,
} from '../../../../../src/kernel/adapters/database/drizzle/control-plane-adapter.ts';
import { diagnoseDrizzleTarget } from '../../../../../src/kernel/adapters/database/drizzle/role-and-seed-adapter.ts';
import { generateAppsettings } from '../../../../../src/kernel/templates/aspire/generate-appsettings.ts';
import { generateDenoJson } from '../../../../../src/kernel/templates/workspace/deno-json.ts';
import { DEFAULT_TEMPLATE_REGISTRY } from '../../../../../src/kernel/application/registries/template-registry.ts';
import type { DbEngine } from '../../../../../src/kernel/domain/db-engine.ts';

const REPO_ROOT = resolve(
  dirname(new URL(import.meta.url).pathname),
  '../../../../../../..',
);

/** Scaffold a local-source Drizzle workspace for one non-PostgreSQL engine. */
export async function scaffoldMultiEngineDrizzleFixture(
  projectRoot: string,
  engine: Exclude<DbEngine, 'postgres'>,
  options: { readonly modelName?: string; readonly extraService?: boolean } = {},
): Promise<string> {
  await DEFAULT_TEMPLATE_REGISTRY.hydrate();
  const fs = new DenoFileSystem();
  const tpl = new StringTemplateAdapter(fs);
  const dbScaffolder = new DatabaseScaffolder(new Scaffolder(tpl, fs), fs, tpl);

  const settings = JSON.parse(
    generateAppsettings({
      name: `e2e-${engine}`,
      dbEngine: engine,
      databaseDriver: 'drizzle',
      service: { name: 'orders' },
    }),
  );
  if (options.extraService) {
    settings.NetScript.Services.billing = {
      Runtime: 'deno',
      Entrypoint: 'src/main.ts',
    };
  }
  await fs.writeFile(
    join(projectRoot, 'appsettings.json'),
    `${JSON.stringify(settings, null, 2)}\n`,
  );

  const localBase = relative(projectRoot, REPO_ROOT);
  const rootDenoObj = JSON.parse(
    generateDenoJson({
      name: `e2e-${engine}`,
      appName: `e2e-${engine}`,
      workspaceMembers: [`database/${engine}`],
      dbEngines: [engine],
      databaseDriver: 'drizzle',
      importMode: 'local',
      localBase,
      noAspire: true,
    }),
  ) as Record<string, unknown>;
  // Local-mode monorepo imports resolve `"catalog:"` entries against the active root catalog.
  const monorepoDeno = JSON.parse(await Deno.readTextFile(join(REPO_ROOT, 'deno.json'))) as {
    catalog?: Record<string, string>;
  };
  rootDenoObj.catalog = {
    ...(monorepoDeno.catalog ?? {}),
    ...((rootDenoObj.catalog as Record<string, string> | undefined) ?? {}),
  };
  // `@netscript/telemetry` has this dependency in its `package.json`, which a file outside of the
  // workspace does not read.
  rootDenoObj.imports = {
    ...((rootDenoObj.imports as Record<string, string> | undefined) ?? {}),
    '@opentelemetry/api': `npm:@opentelemetry/api@${monorepoDeno.catalog?.['@opentelemetry/api']}`,
  };
  await fs.writeFile(
    join(projectRoot, 'deno.json'),
    `${JSON.stringify(rootDenoObj, null, 2)}\n`,
  );

  const result = await dbScaffolder.scaffold({
    projectName: `e2e-${engine}`,
    targetPath: projectRoot,
    engine,
    driver: 'drizzle',
    configKey: 'main',
    modelName: options.modelName ?? 'Order',
    importMode: 'local',
    localBase,
    overwrite: true,
  });
  return result.workspaceDir;
}

/**
 * Execute the generated `database/<engine>/scripts/migrate.ts` from
 * `cwd = database/<engine>` using the exact Aspire AppHost permission set
 * (absolute `--allow-write`, explicit `--allow-ffi` or `--deny-ffi`).
 */
export async function runGeneratedDrizzleMigrator(options: {
  readonly projectRoot: string;
  readonly engine: Exclude<DbEngine, 'postgres'>;
  readonly env: Readonly<Record<string, string>>;
  readonly extraArgs?: readonly string[];
  readonly allowWriteDirs?: readonly string[];
  readonly allowFfi?: boolean;
}): Promise<{
  readonly success: boolean;
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}> {
  const workdir = join(options.projectRoot, 'database', options.engine);
  const writeFlags = [
    join(options.projectRoot, '.netscript'),
    ...(options.allowWriteDirs ?? []),
  ].map((dir) => `--allow-write=${resolve(dir)}`);

  const args = [
    'run',
    '--config',
    join(workdir, 'deno.json'),
    '--no-lock',
    '--allow-read',
    '--allow-env',
    '--allow-net',
    ...(options.engine === 'mssql' ? ['--allow-sys=hostname,osRelease'] : []),
    options.allowFfi ? '--allow-ffi' : '--deny-ffi',
    ...writeFlags,
    'scripts/migrate.ts',
    ...(options.extraArgs ?? []),
  ];

  // Clear CI/NETSCRIPT_ENV only when not explicitly supplied so --reset works cleanly in CI.
  const baseEnv = Deno.env.toObject();
  delete baseEnv.CI;
  delete baseEnv.NETSCRIPT_ENV;

  const out = await new Deno.Command(Deno.execPath(), {
    cwd: workdir,
    args,
    clearEnv: true,
    env: { ...baseEnv, ...options.env },
    stdout: 'piped',
    stderr: 'piped',
  }).output();

  return {
    success: out.success,
    code: out.code,
    stdout: new TextDecoder().decode(out.stdout).trim(),
    stderr: new TextDecoder().decode(out.stderr).trim(),
  };
}

/**
 * Prove generated SQLite Drizzle workspace runs its generated `scripts/migrate.ts`
 * from `cwd = database/sqlite` under `--deny-ffi` and absolute `--allow-write`,
 * auto-creates parent directories, detects live catalog drift (`exitCode: 4`),
 * resets cleanly, runs CRUD/health under `--deny-ffi`, and reports multi-writer
 * `db doctor` advisory warnings.
 */
export async function verifyDrizzleSqliteZeroFfiRuntime(
  projectRoot: string,
): Promise<{ readonly rowCount: number; readonly doctorWarnings: readonly string[] }> {
  await scaffoldMultiEngineDrizzleFixture(projectRoot, 'sqlite', { extraService: true });
  const dataDir = join(projectRoot, '.data', 'main');
  // Deliberately omit pre-creating `.data/main/nested` to verify auto-creation under absolute --allow-write.
  const dbPath = join(dataDir, 'nested', 'e2e_sqlite.db');
  const url = `file:${dbPath}`;

  const migOut = await runGeneratedDrizzleMigrator({
    projectRoot,
    engine: 'sqlite',
    allowFfi: false,
    allowWriteDirs: [dataDir],
    env: {
      DATABASE_URL: url,
      NETSCRIPT_DB_TARGET: 'main',
      NETSCRIPT_DB_AUTO_SEED: 'manual',
    },
  });
  assert(
    migOut.success,
    `Generated SQLite scripts/migrate.ts failed (${migOut.code}): ${migOut.stderr}`,
  );

  const ctx = await readDrizzleCliContext({ projectRoot, url });
  const liveCheck = await runDrizzleCheck({
    projectRoot,
    target: ctx.target,
    engine: 'sqlite',
    workspaceDir: ctx.workspaceDir,
    live: true,
    connectionUrl: url,
  });
  assertEquals(liveCheck.ok, true);
  assertEquals(liveCheck.exitCode, 0);

  // Execute generated workspace CRUD + checkHealth under strict --deny-ffi + absolute --allow-write.
  const probeScript = join(projectRoot, '_verify_zero_ffi.ts');
  await Deno.writeTextFile(
    probeScript,
    `import { appSchema, appSpace, defineDatabase, sqlite } from ${
      JSON.stringify(join(projectRoot, 'database', 'sqlite', 'mod.ts'))
    };
const handle = await defineDatabase({
  targets: { main: sqlite({ connection: ${JSON.stringify(url)} }) },
  spaces: { main: [appSpace] },
}).connect();
try {
  const health = await handle.checkHealth();
  if (!health.healthy) throw new Error('unhealthy');
  await handle.spaces.app.execute(async (d) => {
    await d.insert(appSchema.orders).values({ name: 'zero-ffi-order', status: 'active' });
  });
  const rows = await handle.spaces.app.execute((d) => d.select().from(appSchema.orders));
  console.log(JSON.stringify({ ok: true, rowCount: rows.length }));
} finally {
  await handle.close();
}
`,
  );

  const out = await new Deno.Command(Deno.execPath(), {
    args: [
      'run',
      '--config',
      join(projectRoot, 'database', 'sqlite', 'deno.json'),
      '--no-lock',
      '--deny-ffi',
      '--allow-read',
      `--allow-write=${dataDir}`,
      '--allow-env',
      probeScript,
    ],
    cwd: projectRoot,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const stdout = new TextDecoder().decode(out.stdout).trim();
  const stderr = new TextDecoder().decode(out.stderr).trim();
  assert(out.success, `SQLite --deny-ffi runtime failed (${out.code}): ${stderr}`);
  const parsed = JSON.parse(stdout.split(/\r?\n/).at(-1) ?? '{}') as {
    ok?: boolean;
    rowCount?: number;
  };
  assertEquals(parsed.ok, true);
  assertEquals(parsed.rowCount, 1);

  // Out-of-band DDL drift must be caught by live db check (exitCode 4).
  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(dbPath);
  try {
    raw.exec('ALTER TABLE "app__orders" ADD COLUMN "drift_col" text');
  } finally {
    raw.close();
  }
  const drifted = await runDrizzleCheck({
    projectRoot,
    target: ctx.target,
    engine: 'sqlite',
    workspaceDir: ctx.workspaceDir,
    live: true,
    connectionUrl: url,
  });
  assertEquals(drifted.ok, false);
  assertEquals(drifted.exitCode, 4);
  assertEquals(drifted.changedSpaces, ['app']);

  // Reset via generated migrator restores clean state.
  const resetOut = await runGeneratedDrizzleMigrator({
    projectRoot,
    engine: 'sqlite',
    allowFfi: false,
    allowWriteDirs: [dataDir],
    extraArgs: ['--reset'],
    env: {
      DATABASE_URL: url,
      NETSCRIPT_DB_TARGET: 'main',
      NETSCRIPT_DB_AUTO_SEED: 'manual',
    },
  });
  assert(
    resetOut.success,
    `Generated SQLite --reset failed (${resetOut.code}): ${resetOut.stderr}`,
  );

  const cleanAfterReset = await runDrizzleCheck({
    projectRoot,
    target: ctx.target,
    engine: 'sqlite',
    workspaceDir: ctx.workspaceDir,
    live: true,
    connectionUrl: url,
  });
  assertEquals(cleanAfterReset.ok, true);

  const doctor = await diagnoseDrizzleTarget({
    target: ctx.target,
    engine: 'sqlite',
    mode: 'Local',
    writerCount: ctx.writerCount,
    ownerUrl: url,
    roleScopedExpected: false,
    cdcRoleExpected: false,
  });
  assertEquals(doctor.ok, true);
  assert((doctor.warnings?.length ?? 0) >= 1, 'expected multi-writer Local advisory warning');
  return { rowCount: parsed.rowCount ?? 0, doctorWarnings: doctor.warnings ?? [] };
}

/**
 * Prove MySQL 8.4 generated `scripts/migrate.ts` runs migrations AND provisions
 * DML-only `netscript_app` with special-character passwords (`\` and `'`),
 * allows runtime DML, denies runtime DDL (`db.policy.denied`), parses real MySQL
 * server version in `db doctor`, detects live catalog drift (`exitCode: 4`), and
 * escapes `_` safely during `db reset` without dropping sibling `appX__keep`.
 */
export async function verifyDrizzleMysqlRoleScopedRuntime(
  projectRoot: string,
  ownerUrl: string,
  runtimePassword: string,
): Promise<void> {
  await scaffoldMultiEngineDrizzleFixture(projectRoot, 'mysql');
  const migOut = await runGeneratedDrizzleMigrator({
    projectRoot,
    engine: 'mysql',
    allowFfi: false,
    env: {
      DATABASE_URL: ownerUrl,
      NETSCRIPT_DB_TARGET: 'main',
      NETSCRIPT_DB_AUTO_SEED: 'manual',
      NETSCRIPT_DB_ROLE_SCOPED: 'true',
      NETSCRIPT_DB_RUNTIME_PASSWORD: runtimePassword,
    },
  });
  assert(
    migOut.success,
    `Generated MySQL scripts/migrate.ts failed (${migOut.code}): ${migOut.stderr}`,
  );

  const ctx = await readDrizzleCliContext({ projectRoot, url: ownerUrl });
  const doctor = await diagnoseDrizzleTarget({
    target: ctx.target,
    engine: 'mysql',
    ownerUrl,
    roleScopedExpected: true,
    cdcRoleExpected: false,
  });
  assertEquals(doctor.ok, true);
  assertEquals(doctor.runtimeRolePresent, true);
  assert(
    doctor.serverVersionNum >= 80400,
    `expected real MySQL 8.4+ serverVersionNum from SELECT VERSION(), got ${doctor.serverVersionNum}`,
  );

  // Live db check passes immediately after generated migrator runs.
  const cleanCheck = await runDrizzleCheck({
    projectRoot,
    target: ctx.target,
    engine: 'mysql',
    workspaceDir: ctx.workspaceDir,
    live: true,
    connectionUrl: ownerUrl,
  });
  assertEquals(cleanCheck.ok, true);
  assertEquals(cleanCheck.exitCode, 0);

  // Connect as DML-only `netscript_app` (provisioned by generated migrate.ts) and verify DML vs DDL.
  const { defineDatabase, defineDbSpace, mysql } = await import(
    '@netscript/database-drizzle-mysql'
  );
  const parsed = new URL(ownerUrl);
  parsed.username = 'netscript_app';
  parsed.password = runtimePassword;
  if (
    !parsed.searchParams.has('sslMode') &&
    !parsed.searchParams.has('ssl-mode') &&
    !parsed.searchParams.has('ssl')
  ) {
    parsed.searchParams.set('sslMode', 'required');
  }
  const runtimeSpace = defineDbSpace('app', { schema: {}, migrations: [] });
  const rtHandle = await defineDatabase({
    targets: { main: mysql({ connection: parsed.toString(), max: 1 }) },
    spaces: { main: [runtimeSpace] },
  }).connect();
  try {
    await rtHandle.spaces.app.execute(async (d) => {
      await d.execute(
        sql.raw(
          `INSERT INTO \`app__orders\` (\`name\`, \`status\`) VALUES ('scoped-ok', 'active')`,
        ),
      );
      const rawResult: unknown = await d.execute(
        sql.raw(`SELECT \`name\` FROM \`app__orders\` WHERE \`name\` = 'scoped-ok'`),
      );
      const rows = Array.isArray(rawResult) && Array.isArray(rawResult[0]) ? rawResult[0] : [];
      assertEquals(rows.length, 1);
    });

    let ddlCode: string | undefined;
    try {
      await rtHandle.spaces.app.execute(async (d) => {
        await d.execute(sql.raw('CREATE TABLE `app__forbidden_ddl` (`id` int PRIMARY KEY)'));
      });
    } catch (error) {
      if (error instanceof DbError) ddlCode = error.code;
      else throw error;
    }
    assertEquals(ddlCode, 'db.policy.denied');
  } finally {
    await rtHandle.close();
  }

  // Out-of-band DDL drift detection + escaped LIKE reset safety (must NOT drop `appX__keep`).
  const ownerHandle = await defineDatabase({
    targets: { main: mysql({ connection: ownerUrl, max: 1 }) },
    spaces: { main: [runtimeSpace] },
  }).connect();
  try {
    await ownerHandle.spaces.app.execute(async (d) => {
      await d.execute(sql.raw('ALTER TABLE `app__orders` ADD COLUMN `drift_col` varchar(32) NULL'));
      await d.execute(sql.raw('CREATE TABLE `appX__keep` (`id` int PRIMARY KEY)'));
    });

    const drifted = await runDrizzleCheck({
      projectRoot,
      target: ctx.target,
      engine: 'mysql',
      workspaceDir: ctx.workspaceDir,
      live: true,
      connectionUrl: ownerUrl,
    });
    assertEquals(drifted.ok, false);
    assertEquals(drifted.exitCode, 4);
    assertEquals(drifted.changedSpaces, ['app']);

    await runDrizzleReset({
      target: ctx.target,
      engine: 'mysql',
      workspaceDir: ctx.workspaceDir,
      connectionUrl: ownerUrl,
    });

    const cleanAfterReset = await runDrizzleCheck({
      projectRoot,
      target: ctx.target,
      engine: 'mysql',
      workspaceDir: ctx.workspaceDir,
      live: true,
      connectionUrl: ownerUrl,
    });
    assertEquals(cleanAfterReset.ok, true);

    await ownerHandle.spaces.app.execute(async (d) => {
      const keepRes: unknown = await d.execute(
        sql.raw(
          "SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'appX__keep'",
        ),
      );
      const keepRows = Array.isArray(keepRes) && Array.isArray(keepRes[0]) ? keepRes[0] : [];
      assertEquals(keepRows.length, 1, 'escaped MySQL db reset must not drop sibling appX__keep');
    });
  } finally {
    await ownerHandle.close();
  }
}

/**
 * Prove SQL Server 2022 generated `scripts/migrate.ts` runs migrations AND
 * provisions DML-only `netscript_app`, allows runtime DML, denies runtime DDL
 * (`db.policy.denied`), passes `db doctor`, detects live catalog drift
 * (`exitCode: 4`), and drops FK-constrained tables cleanly during `db reset`.
 */
export async function verifyDrizzleMssqlRoleScopedRuntime(
  projectRoot: string,
  ownerUrl: string,
  runtimePassword: string,
): Promise<void> {
  await scaffoldMultiEngineDrizzleFixture(projectRoot, 'mssql');
  const migOut = await runGeneratedDrizzleMigrator({
    projectRoot,
    engine: 'mssql',
    allowFfi: false,
    env: {
      DATABASE_URL: ownerUrl,
      NETSCRIPT_DB_TARGET: 'main',
      NETSCRIPT_DB_AUTO_SEED: 'manual',
      NETSCRIPT_DB_ROLE_SCOPED: 'true',
      NETSCRIPT_DB_RUNTIME_PASSWORD: runtimePassword,
    },
  });
  assert(
    migOut.success,
    `Generated MSSQL scripts/migrate.ts failed (${migOut.code}): ${migOut.stderr}`,
  );

  const ctx = await readDrizzleCliContext({ projectRoot, url: ownerUrl });
  const doctor = await diagnoseDrizzleTarget({
    target: ctx.target,
    engine: 'mssql',
    ownerUrl,
    roleScopedExpected: true,
    cdcRoleExpected: false,
  });
  assertEquals(doctor.ok, true);
  assertEquals(doctor.runtimeRolePresent, true);

  const cleanCheck = await runDrizzleCheck({
    projectRoot,
    target: ctx.target,
    engine: 'mssql',
    workspaceDir: ctx.workspaceDir,
    live: true,
    connectionUrl: ownerUrl,
  });
  assertEquals(cleanCheck.ok, true);
  assertEquals(cleanCheck.exitCode, 0);

  // Connect as DML-only `netscript_app` (provisioned by generated migrate.ts) and verify DML vs DDL.
  const { defineDatabase, defineDbSpace, mssql } = await import(
    '@netscript/database-drizzle-mssql'
  );
  const runtimeConn = ownerUrl
    .replace(/(?:User\s+Id|UID)\s*=\s*[^;]+/i, 'User Id=netscript_app')
    .replace(/(?:Password|Pwd)\s*=\s*[^;]+/i, `Password=${runtimePassword}`);
  const runtimeSpace = defineDbSpace('app', { schema: {}, migrations: [] });
  const rtHandle = await defineDatabase({
    targets: { main: mssql({ connection: runtimeConn, max: 1 }) },
    spaces: { main: [runtimeSpace] },
  }).connect();
  try {
    await rtHandle.spaces.app.execute(async (d) => {
      await d.execute(
        sql.raw(`INSERT INTO [app].[orders] ([name], [status]) VALUES (N'scoped-ok', N'active')`),
      );
      const res = await d.execute(
        sql.raw(`SELECT [name] FROM [app].[orders] WHERE [name] = N'scoped-ok'`),
      ) as { recordset?: { name: string }[] };
      assertEquals(res.recordset?.length, 1);
    });

    let ddlCode: string | undefined;
    try {
      await rtHandle.spaces.app.execute(async (d) => {
        await d.execute(sql.raw('CREATE TABLE [app].[forbidden_ddl] ([id] int PRIMARY KEY)'));
      });
    } catch (error) {
      if (error instanceof DbError) ddlCode = error.code;
      else throw error;
    }
    assertEquals(ddlCode, 'db.policy.denied');
  } finally {
    await rtHandle.close();
  }

  // Live catalog drift detection + FK-safe MSSQL db reset.
  const ownerHandle = await defineDatabase({
    targets: { main: mssql({ connection: ownerUrl, max: 1 }) },
    spaces: { main: [runtimeSpace] },
  }).connect();
  try {
    await ownerHandle.spaces.app.execute(async (d) => {
      await d.execute(sql.raw('ALTER TABLE [app].[orders] ADD [drift_col] nvarchar(32) NULL'));
      await d.execute(
        sql.raw(
          'CREATE TABLE [app].[order_items] ([id] int IDENTITY(1,1) PRIMARY KEY, [order_id] int NOT NULL REFERENCES [app].[orders]([id]))',
        ),
      );
    });

    const drifted = await runDrizzleCheck({
      projectRoot,
      target: ctx.target,
      engine: 'mssql',
      workspaceDir: ctx.workspaceDir,
      live: true,
      connectionUrl: ownerUrl,
    });
    assertEquals(drifted.ok, false);
    assertEquals(drifted.exitCode, 4);
    assertEquals(drifted.changedSpaces, ['app']);

    await runDrizzleReset({
      target: ctx.target,
      engine: 'mssql',
      workspaceDir: ctx.workspaceDir,
      connectionUrl: ownerUrl,
    });

    const cleanAfterReset = await runDrizzleCheck({
      projectRoot,
      target: ctx.target,
      engine: 'mssql',
      workspaceDir: ctx.workspaceDir,
      live: true,
      connectionUrl: ownerUrl,
    });
    assertEquals(cleanAfterReset.ok, true);
  } finally {
    await ownerHandle.close();
  }
}

/**
 * Prove generated Turso `scripts/migrate.ts` runs from `cwd = database/turso`
 * under exact AppHost permissions (`--allow-ffi` + absolute `--allow-write`),
 * auto-creates parent directories, supports live drift checks on `Local`, and
 * wires `--sync --status` + fail-closed `--reset` on `Sync`.
 */
export async function verifyDrizzleTursoGeneratedMigrator(options: {
  readonly projectRoot: string;
  readonly mode: 'Local' | 'Sync';
  readonly syncUrl?: string;
}): Promise<void> {
  await scaffoldMultiEngineDrizzleFixture(options.projectRoot, 'turso');
  const dataDir = join(options.projectRoot, '.data', 'main');
  const dbPath = join(dataDir, 'nested', `turso_${options.mode.toLowerCase()}.db`);
  const url = `file:${dbPath}`;

  const env: Record<string, string> = {
    DATABASE_URL: url,
    NETSCRIPT_DB_TARGET: 'main',
    NETSCRIPT_DB_AUTO_SEED: 'manual',
    NETSCRIPT_DB_TURSO_MODE: options.mode,
    ...(options.syncUrl ? { NETSCRIPT_DB_SYNC_URL: options.syncUrl } : {}),
  };

  const migOut = await runGeneratedDrizzleMigrator({
    projectRoot: options.projectRoot,
    engine: 'turso',
    allowFfi: true,
    allowWriteDirs: [dataDir],
    env,
  });
  assert(
    migOut.success,
    `Generated Turso (${options.mode}) scripts/migrate.ts failed (${migOut.code}): ${migOut.stderr}`,
  );

  if (options.mode === 'Local') {
    const ctx = await readDrizzleCliContext({ projectRoot: options.projectRoot, url });
    const clean = await runDrizzleCheck({
      projectRoot: options.projectRoot,
      target: ctx.target,
      engine: 'turso',
      workspaceDir: ctx.workspaceDir,
      live: true,
      connectionUrl: url,
    });
    assertEquals(clean.ok, true);

    const { DatabaseSync } = await import('node:sqlite');
    const raw = new DatabaseSync(dbPath);
    try {
      raw.exec('ALTER TABLE "app__orders" ADD COLUMN "drift_col" text');
    } finally {
      raw.close();
    }
    const drifted = await runDrizzleCheck({
      projectRoot: options.projectRoot,
      target: ctx.target,
      engine: 'turso',
      workspaceDir: ctx.workspaceDir,
      live: true,
      connectionUrl: url,
    });
    assertEquals(drifted.ok, false);
    assertEquals(drifted.exitCode, 4);
    assertEquals(drifted.changedSpaces, ['app']);
  } else {
    // Sync mode: verify generated `scripts/migrate.ts --sync --status` succeeds and `--reset` fails closed.
    const statusOut = await runGeneratedDrizzleMigrator({
      projectRoot: options.projectRoot,
      engine: 'turso',
      allowFfi: true,
      allowWriteDirs: [dataDir],
      extraArgs: ['--sync', '--status'],
      env,
    });
    assert(
      statusOut.success,
      `Generated Turso Sync --sync --status failed (${statusOut.code}): ${statusOut.stderr}`,
    );
    const parsed = JSON.parse(statusOut.stdout) as { ok?: boolean; action?: string };
    assertEquals(parsed.ok, true);
    assertEquals(parsed.action, 'status');

    const resetOut = await runGeneratedDrizzleMigrator({
      projectRoot: options.projectRoot,
      engine: 'turso',
      allowFfi: true,
      allowWriteDirs: [dataDir],
      extraArgs: ['--reset'],
      env,
    });
    assertEquals(resetOut.success, false, 'Turso Sync --reset must fail closed');
    assert(
      resetOut.stderr.includes('db.capability.unsupported'),
      `expected db.capability.unsupported on Turso Sync --reset, got: ${resetOut.stderr}`,
    );
  }
}
