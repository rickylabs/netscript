/**
 * @module cli-e2e/application/gates/drizzle/verify-drizzle-multi-engine
 *
 * Reusable non-PostgreSQL Drizzle runtime verification gates (`N12`):
 * verifies scaffolded workspaces, offline/live `db check`, `db migrate`,
 * `RoleScoped` DML-only provisioning (MySQL & SQL Server), zero-FFI runtime
 * execution (`--deny-ffi`) on SQLite (`node:sqlite`) and Turso `External`,
 * and `db doctor` diagnostics.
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
  runDrizzleMigrate,
} from '../../../../../src/kernel/adapters/database/drizzle/control-plane-adapter.ts';
import {
  diagnoseDrizzleTarget,
  provisionScopedRoles,
} from '../../../../../src/kernel/adapters/database/drizzle/role-and-seed-adapter.ts';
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
 * Prove generated SQLite Drizzle workspace runs migrations, live check, and CRUD/health
 * inside a strict `--deny-ffi` child subprocess using `node:sqlite`.
 */
export async function verifyDrizzleSqliteZeroFfiRuntime(
  projectRoot: string,
): Promise<{ readonly rowCount: number; readonly doctorWarnings: readonly string[] }> {
  await scaffoldMultiEngineDrizzleFixture(projectRoot, 'sqlite', { extraService: true });
  const dbPath = join(projectRoot, '.data', 'main', 'e2e_sqlite.db');
  await Deno.mkdir(dirname(dbPath), { recursive: true });
  const url = `file:${dbPath}`;

  const ctx = await readDrizzleCliContext({ projectRoot, url });
  const migrated = await runDrizzleMigrate({
    target: ctx.target,
    engine: 'sqlite',
    workspaceDir: ctx.workspaceDir,
    connectionUrl: url,
  });
  assertEquals(migrated.receipt.applied.length, 1);

  const liveCheck = await runDrizzleCheck({
    projectRoot,
    target: ctx.target,
    engine: 'sqlite',
    workspaceDir: ctx.workspaceDir,
    live: true,
    connectionUrl: url,
  });
  assertEquals(liveCheck.ok, true);

  // Execute generated workspace CRUD + checkHealth under strict --deny-ffi!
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
      `--allow-write=${dirname(dbPath)}`,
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
 * Prove MySQL 8.4 generated workspace migrates, provisions DML-only `netscript_app` (`B7`),
 * allows runtime DML, denies runtime DDL (`db.policy.denied`), and passes `db doctor`.
 */
export async function verifyDrizzleMysqlRoleScopedRuntime(
  projectRoot: string,
  ownerUrl: string,
  runtimePassword: string,
): Promise<void> {
  await scaffoldMultiEngineDrizzleFixture(projectRoot, 'mysql');
  const ctx = await readDrizzleCliContext({ projectRoot, url: ownerUrl });
  const migrated = await runDrizzleMigrate({
    target: ctx.target,
    engine: 'mysql',
    workspaceDir: ctx.workspaceDir,
    connectionUrl: ownerUrl,
  });
  assert(migrated.schemas.includes('app'));

  await provisionScopedRoles({
    target: ctx.target,
    engine: 'mysql',
    ownerUrl,
    schemas: migrated.schemas,
    runtimePassword,
  });

  const doctor = await diagnoseDrizzleTarget({
    target: ctx.target,
    engine: 'mysql',
    ownerUrl,
    roleScopedExpected: true,
    cdcRoleExpected: false,
  });
  assertEquals(doctor.ok, true);
  assertEquals(doctor.runtimeRolePresent, true);

  // Connect as DML-only `netscript_app` and verify DML succeeds while DDL is denied.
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
}

/**
 * Prove SQL Server 2022 generated workspace migrates, provisions DML-only `netscript_app` (`B7`),
 * allows runtime DML, denies runtime DDL (`db.policy.denied`), and passes `db doctor`.
 */
export async function verifyDrizzleMssqlRoleScopedRuntime(
  projectRoot: string,
  ownerUrl: string,
  runtimePassword: string,
): Promise<void> {
  await scaffoldMultiEngineDrizzleFixture(projectRoot, 'mssql');
  const ctx = await readDrizzleCliContext({ projectRoot, url: ownerUrl });
  const migrated = await runDrizzleMigrate({
    target: ctx.target,
    engine: 'mssql',
    workspaceDir: ctx.workspaceDir,
    connectionUrl: ownerUrl,
  });
  assert(migrated.schemas.includes('app'));

  await provisionScopedRoles({
    target: ctx.target,
    engine: 'mssql',
    ownerUrl,
    schemas: migrated.schemas,
    runtimePassword,
  });

  const doctor = await diagnoseDrizzleTarget({
    target: ctx.target,
    engine: 'mssql',
    ownerUrl,
    roleScopedExpected: true,
    cdcRoleExpected: false,
  });
  assertEquals(doctor.ok, true);
  assertEquals(doctor.runtimeRolePresent, true);

  // Connect as DML-only `netscript_app` and verify DML succeeds while DDL is denied.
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
}
