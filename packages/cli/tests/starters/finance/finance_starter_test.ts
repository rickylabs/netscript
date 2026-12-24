/** End-to-end scaffold, 20-table Drizzle schema parity, DB trigger/CHECK, and service unit tests for `--from finance`. */
import { assert, assertEquals, assertMatch, assertStringIncludes, assertThrows } from '@std/assert';
import { walk } from '@std/fs';
import { basename, fromFileUrl, join, relative } from '@std/path';
import { DatabaseSync } from 'node:sqlite';
import { runKit } from '@netscript/database-drizzle/control-plane';
import { inspectDrizzleWorkspace } from '../../../src/kernel/adapters/database/drizzle/db-check-fast-path.ts';

const repository = fromFileUrl(new URL('../../../../../', import.meta.url));

async function runCli(cwd: string, ...args: string[]): Promise<string> {
  const result = await new Deno.Command(Deno.execPath(), {
    args: ['run', '-A', join(repository, 'packages/cli/bin/netscript-dev.ts'), ...args],
    cwd,
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const output = new TextDecoder().decode(result.stdout);
  assertEquals(result.code, 0, output + new TextDecoder().decode(result.stderr));
  return output;
}

async function assertNoPrismaFiles(projectRoot: string): Promise<void> {
  for (const dir of ['database', 'services']) {
    const hits: string[] = [];
    for await (
      const entry of walk(join(projectRoot, dir), {
        includeDirs: false,
        skip: [/[\\/]node_modules$/],
      })
    ) {
      const rel = relative(projectRoot, entry.path);
      if (/prisma/i.test(rel)) hits.push(rel);
    }
    assertEquals(hits, [], `Unexpected Prisma files under ${dir}/: ${hits.join(', ')}`);
  }
}

async function countTables(projectRoot: string, engine: 'sqlite' | 'postgres'): Promise<string[]> {
  const script = engine === 'postgres'
    ? `
      import { is } from 'drizzle-orm';
      import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
      import * as schema from './spaces/app/schema.ts';
      console.log(JSON.stringify(Object.values(schema).filter((v) => is(v, PgTable)).map((t) => getTableConfig(t).name).sort()));
    `
    : `
      import { is } from 'drizzle-orm';
      import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
      import * as schema from './spaces/app/schema.ts';
      console.log(JSON.stringify(Object.values(schema).filter((v) => is(v, SQLiteTable)).map((t) => getTableConfig(t).name).sort()));
    `;
  const result = await new Deno.Command(Deno.execPath(), {
    args: ['eval', '--no-lock', script],
    cwd: join(projectRoot, 'database', engine),
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const stdout = new TextDecoder().decode(result.stdout);
  assertEquals(result.code, 0, stdout + new TextDecoder().decode(result.stderr));
  return JSON.parse(stdout.trim()) as string[];
}

Deno.test('init --from finance scaffolds SQLite & PostgreSQL with 20-table parity, DB guards, and passing service tests', async () => {
  const parent = join(repository, '.llm/tmp', `finance-${crypto.randomUUID()}`);
  try {
    await Promise.all(['sqlite', 'postgres'].map((engine) =>
      runCli(
        repository,
        'init',
        `fin-${engine}`,
        '--from',
        'finance',
        '--app-name',
        'portal',
        '--db',
        engine,
        '--path',
        parent,
        '--ci',
        '--yes',
        '--no-git',
      )
    ));

    const sqliteRoot = join(parent, 'fin-sqlite');
    const pgRoot = join(parent, 'fin-postgres');

    for (const [engine, root] of [['sqlite', sqliteRoot], ['postgres', pgRoot]] as const) {
      await assertNoPrismaFiles(root);
      const offline = await inspectDrizzleWorkspace({ projectRoot: root });
      assertEquals(offline.ok, true, JSON.stringify(offline.findings, null, 2));
      assertEquals(offline.findings.length, 0);

      const spaceDir = join(root, 'database', engine, 'spaces', 'app');
      const [schemaSource, initSql, kitSnapshot] = await Promise.all([
        Deno.readTextFile(join(spaceDir, 'schema.ts')),
        Deno.readTextFile(join(spaceDir, 'migrations', '0001_init', 'migration.sql')),
        Deno.readTextFile(join(spaceDir, 'migrations', '0001_init', 'snapshot.json')),
      ]);
      const kit = await runKit({
        operation: 'generate',
        dialect: engine,
        space: 'app',
        name: 'parity_noop',
        schema: schemaSource,
        migrations: {
          '0001_init/migration.sql': initSql,
          '0001_init/snapshot.json': kitSnapshot,
        },
      });
      assertEquals(kit.status, 'no_changes', JSON.stringify(kit));

      const tables = await countTables(root, engine);
      assertEquals(tables.length, 20, `${engine} expected 20 tables, got ${tables.length}`);
    }

    // Verify theme preset & 1 MiB body limit.
    assertEquals(
      JSON.parse(await Deno.readTextFile(join(sqliteRoot, 'apps/portal/components.json'))).settings
        .primary,
      '#0f624c',
    );
    assertEquals(
      JSON.parse(await Deno.readTextFile(join(sqliteRoot, 'apps/portal/tokens.config.json')))
        .preset,
      'studio-cloud',
    );
    assertStringIncludes(
      await Deno.readTextFile(join(sqliteRoot, 'services/finance/src/service.ts')),
      '1024 * 1024',
    );

    // Live SQLite migrate, check, audit_logs immutability triggers, and expenses self-approval CHECK constraint.
    await runCli(sqliteRoot, 'db', 'migrate');
    await runCli(sqliteRoot, 'db', 'check', '--live');

    const appsettings = JSON.parse(await Deno.readTextFile(join(sqliteRoot, 'appsettings.json')));
    const dbPath = join(sqliteRoot, appsettings.NetScript.Databases.main.DataPath);
    const sqlite = new DatabaseSync(dbPath);
    try {
      sqlite.exec('PRAGMA foreign_keys = ON;');
      const triggers = (sqlite.prepare(
        `SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'app__audit_logs' ORDER BY name`,
      ).all() as { name: string }[]).map((r) => r.name);
      assertEquals(triggers, [
        'app__audit_logs_no_delete',
        'app__audit_logs_no_replace',
        'app__audit_logs_no_update',
      ]);

      sqlite.prepare(
        `INSERT INTO app__audit_logs (occurred_at, actor_user_id, actor_name, actor_email, action, entity_type, entity_id, summary, details_json)
         VALUES (1700000000000, 'u1', 'Nora', 'owner@example.com', 'test.init', 'org', '1', 'Initial', '{}')`,
      ).run();
      assertThrows(
        () => sqlite.prepare(`UPDATE app__audit_logs SET summary = 'Tampered' WHERE id = 1`).run(),
        Error,
        'immutable',
      );
      assertThrows(
        () => sqlite.prepare(`DELETE FROM app__audit_logs WHERE id = 1`).run(),
        Error,
        'immutable',
      );
      assertThrows(
        () =>
          sqlite.prepare(
            `INSERT OR REPLACE INTO app__audit_logs (id, occurred_at, actor_user_id, actor_name, actor_email, action, entity_type, entity_id, summary, details_json)
             VALUES (1, 1700000000000, 'u1', 'Nora', 'owner@example.com', 'test.tamper', 'org', '1', 'Replaced', '{}')`,
          ).run(),
        Error,
        'immutable',
      );

      // Verify DB-level CHECK constraint blocks self-approval even on raw SQL!
      sqlite.prepare(
        `INSERT INTO app__auth_users (id, name, email, email_verified, created_at, updated_at)
         VALUES ('u-self', 'Self Check', 'self-check@acme.example', 1, 1700000000000, 1700000000000)`,
      ).run();
      assertThrows(
        () =>
          sqlite.prepare(
            `INSERT INTO app__expenses (title, category, merchant, amount_cents, currency, status, incurred_on, submitted_by_id, decided_by_id, created_at, updated_at)
             VALUES ('Self meal', 'Meals', 'Cafe', 5000, 'USD', 'approved', '2026-04-10', 'u-self', 'u-self', 1700000000000, 1700000000000)`,
          ).run(),
        Error,
        'CHECK constraint failed',
      );
    } finally {
      sqlite.close();
    }

    // Verify static Starter Check (Rule 3): theme-only --ns-* finance.css, zero hardcoded colors/fonts, @netscript/charts only.
    const financeCss = await Deno.readTextFile(join(sqliteRoot, 'apps/portal/assets/finance.css'));
    assert(
      !/#[0-9a-f]{3,8}\b/i.test(financeCss),
      'finance.css must not contain hardcoded hex colors',
    );
    assert(
      !/\b(?:rgb|rgba|hsl|hsla)\s*\(/i.test(financeCss),
      'finance.css must not contain hardcoded rgb/hsl colors',
    );
    for (const match of financeCss.matchAll(/font-family:\s*([^;]+);/gi)) {
      assert(
        match[1]!.trim().startsWith('var(--ns-'),
        `finance.css must use only --ns-* font tokens, found: ${match[0]}`,
      );
    }
    // The app draws no chart by itself. Its logo is the only drawing in its own files.
    const drawings: string[] = [];
    const portal = join(sqliteRoot, 'apps/portal');
    for await (
      const { path } of walk(portal, { exts: ['.tsx'], skip: [/node_modules|[\\/]ui[\\/]/] })
    ) {
      if (/<(?:svg|canvas)\b/i.test(await Deno.readTextFile(path))) drawings.push(basename(path));
    }
    assertEquals(drawings, ['workspace-frame.tsx'], 'a chart must come from @netscript/charts');
    for (
      const file of [
        'islands/CashFlowChart.tsx',
        'routes/(_components)/overview-charts.tsx',
        'routes/(_components)/open-invoices.tsx',
      ]
    ) {
      const source = await Deno.readTextFile(join(portal, file));
      assertStringIncludes(source, "from '@netscript/charts");
    }

    // Verify every file under starter/resources/ is copied by starter/setup.ts.
    const setupSource = await Deno.readTextFile(join(sqliteRoot, 'starter/setup.ts'));
    const resourcesRoot = join(sqliteRoot, 'starter/resources');
    for await (const { path } of walk(resourcesRoot, { includeDirs: false })) {
      assertStringIncludes(
        setupSource,
        `'${relative(resourcesRoot, path).replaceAll('\\', '/')}'`,
      );
    }

    // Verify app CSS/SVG/TSX formatting via deno fmt --check . inside apps/portal.
    const appFmt = await new Deno.Command(Deno.execPath(), {
      cwd: join(sqliteRoot, 'apps/portal'),
      args: ['fmt', '--check', '.'],
      stdin: 'null',
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      appFmt.code,
      0,
      new TextDecoder().decode(appFmt.stdout) + new TextDecoder().decode(appFmt.stderr),
    );

    // Strict type-check on generated finance service, seed, AND Fresh web app.
    const checkService = await new Deno.Command(Deno.execPath(), {
      args: [
        'check',
        '--no-lock',
        'services/finance/src/main.ts',
        'database/sqlite/scripts/seed.ts',
        'apps/portal/main.ts',
        'apps/portal/router.ts',
      ],
      cwd: sqliteRoot,
      stdin: 'null',
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      checkService.code,
      0,
      new TextDecoder().decode(checkService.stdout) + new TextDecoder().decode(checkService.stderr),
    );

    // Materialize the generated project's lockfile after starter imports (normally performed by `deno task setup`) and run the production Vite build.
    const installApp = await new Deno.Command(Deno.execPath(), {
      args: ['install', '--frozen=false'],
      cwd: sqliteRoot,
      stdin: 'null',
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      installApp.code,
      0,
      new TextDecoder().decode(installApp.stdout) + new TextDecoder().decode(installApp.stderr),
    );

    const appBuild = await new Deno.Command(Deno.execPath(), {
      args: ['task', 'build'],
      cwd: join(sqliteRoot, 'apps/portal'),
      stdin: 'null',
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      appBuild.code,
      0,
      new TextDecoder().decode(appBuild.stdout) + new TextDecoder().decode(appBuild.stderr),
    );

    // Run the full generated finance service unit & access test suite.
    const testService = await new Deno.Command(Deno.execPath(), {
      args: ['test', '-A', '--no-check', '--no-lock', 'src/'],
      cwd: join(sqliteRoot, 'services/finance'),
      env: { NO_COLOR: '1' },
      stdin: 'null',
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    const report = new TextDecoder().decode(testService.stdout) +
      new TextDecoder().decode(testService.stderr);
    assertEquals(testService.code, 0, report);
    assertMatch(report, /\b[1-9]\d* passed/);

    // Verify incremental `edit schema.ts -> db generate -> db migrate -> db check --live`.
    const schemaPath = join(sqliteRoot, 'database/sqlite/spaces/app/schema.ts');
    const orig = await Deno.readTextFile(schemaPath);
    const updated = orig.replace(
      "reportingCurrency: text('reporting_currency').notNull().default('USD'),",
      "reportingCurrency: text('reporting_currency').notNull().default('USD'),\n  fiscalYearStartMonth: integer('fiscal_year_start_month').notNull().default(1),",
    );
    assert(updated !== orig);
    await Deno.writeTextFile(schemaPath, updated);
    await runCli(sqliteRoot, 'db', 'generate', '--name', 'add_fiscal_month');
    await runCli(sqliteRoot, 'db', 'migrate');
    await runCli(sqliteRoot, 'db', 'check', '--live');

    // Verify zero `northwind` leftovers.
    const leftovers: string[] = [];
    for await (
      const entry of walk(sqliteRoot, {
        includeDirs: false,
        skip: [/[\\/]node_modules$/, /[\\/]fin-sqlite[\\/](?:packages|plugins)$/, /[\\/]\.data$/],
      })
    ) {
      const rel = relative(sqliteRoot, entry.path);
      if (/northwind/i.test(rel) || /northwind/i.test(await Deno.readTextFile(entry.path))) {
        leftovers.push(rel);
      }
    }
    assertEquals(leftovers, []);
  } finally {
    await Deno.remove(parent, { recursive: true }).catch(() => {});
  }
});
