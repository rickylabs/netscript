import {
  assert,
  assertEquals,
  assertMatch,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from '@std/assert';
import { walk } from '@std/fs';
import { fromFileUrl, join, relative } from '@std/path';
import { DatabaseSync } from 'node:sqlite';
import { runKit } from '@netscript/database-drizzle/control-plane';
import { StarterRegistry } from '../../../kernel/application/registries/starter-registry.ts';
import { netscriptJsrSpecifier } from '../../../kernel/constants/jsr-specifiers.ts';
import { ScaffoldValidationError } from '../../../kernel/domain/errors.ts';
import type { InitOptions } from '../../../kernel/domain/scaffold/scaffold-options.ts';
import {
  ANALYTICS_STARTER,
  applyStarter,
  ASSISTANT_STARTER,
  FINANCE_STARTER,
  SHOP_STARTER,
} from '../../../kernel/domain/scaffold/starters.ts';
import { inspectDrizzleWorkspace } from '../../../kernel/adapters/database/drizzle/db-check-fast-path.ts';

const repository = fromFileUrl(new URL('../../../../../../', import.meta.url));
const defaults: InitOptions = {
  name: 'my-shop',
  importMode: 'local',
  force: false,
  ci: true,
  yes: true,
  dryRun: false,
  noGit: true,
  noAspire: false,
};

// The app checks CSS and SVG files that the workspace TypeScript check does not visit.
async function checkAppFormat(project: string) {
  const result = await new Deno.Command(Deno.execPath(), {
    cwd: join(project, 'apps/portal'),
    args: ['fmt', '--check', '.'],
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  const report = decode(result.stdout) + decode(result.stderr);
  assert(
    result.success,
    report.split('\n').filter((line) => /^(from |error)/.test(line)).join('\n') ||
      report.slice(-500),
  );
}

async function netscript(entrypoint: string, ...args: string[]): Promise<string> {
  const result = await new Deno.Command(Deno.execPath(), {
    args: ['run', '-A', `packages/cli/bin/${entrypoint}`, 'init', ...args],
    cwd: repository,
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const output = new TextDecoder().decode(result.stdout);
  assertEquals(result.code, 0, output + new TextDecoder().decode(result.stderr));
  return output;
}

async function runProjectCli(projectRoot: string, ...args: string[]): Promise<string> {
  const result = await new Deno.Command(Deno.execPath(), {
    args: ['run', '-A', join(repository, 'packages/cli/bin/netscript-dev.ts'), ...args],
    cwd: projectRoot,
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const output = new TextDecoder().decode(result.stdout);
  assertEquals(result.code, 0, output + new TextDecoder().decode(result.stderr));
  return output;
}

/** Run the tests that the service of a starter brings, as the owner of the project does. */
async function testService(directory: string): Promise<void> {
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: ['test', '-A', '--no-check', '--no-lock', 'src/'],
    cwd: directory,
    env: { NO_COLOR: '1' },
  }).output();
  const report = new TextDecoder().decode(stdout) + new TextDecoder().decode(stderr);
  assertEquals(code, 0, report);
  assertMatch(report, /\b[1-9]\d* passed/);
}

/** The pages and answers of a web app outside one of its folders. */
async function routesOutside(folder: string, routes: string): Promise<string[]> {
  const open: string[] = [];
  for await (const { path } of walk(routes, { includeDirs: false, skip: [/\(\w+\)/] })) {
    const page = relative(routes, path).replaceAll('\\', '/');
    if (!page.startsWith(`${folder}/`)) open.push(page);
  }
  return open.sort();
}

/** Assert zero legacy Prisma files exist inside the starter's database or service folders. */
async function assertNoPrismaStarterFiles(projectRoot: string): Promise<void> {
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

interface ExtractedTableMeta {
  readonly name: string;
  readonly schema?: string;
  readonly columns: readonly {
    readonly name: string;
    readonly sqlType: string;
    readonly notNull: boolean;
    readonly primary: boolean;
    readonly isUnique: boolean;
  }[];
  readonly primaryKeyCols: readonly string[];
  readonly indexes: readonly string[];
  readonly foreignKeys: readonly string[];
}

async function extractTableConfigs(
  projectRoot: string,
  engine: 'sqlite' | 'postgres',
): Promise<readonly ExtractedTableMeta[]> {
  const script = engine === 'postgres'
    ? `
      import { is } from 'drizzle-orm';
      import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
      import * as schema from './spaces/app/schema.ts';
      const tables = Object.values(schema)
        .filter((v) => is(v, PgTable))
        .map((t) => {
          const cfg = getTableConfig(t);
          const pkCols = cfg.primaryKeys.length > 0
            ? cfg.primaryKeys.flatMap((pk) => pk.columns.map((c) => c.name))
            : cfg.columns.filter((c) => c.primary).map((c) => c.name);
          const indexes = [
            ...cfg.columns.filter((c) => c.isUnique).map((c) => 'U:' + c.name),
            ...cfg.uniqueConstraints.map((u) => 'U:' + u.columns.map((c) => c.name).join(',')),
            ...cfg.indexes.map((idx) =>
              (idx.config.unique ? 'U:' : 'I:') +
              idx.config.columns.map((c) => ('name' in c ? c.name : '')).join(',')
            ),
          ].sort();
          const foreignKeys = cfg.foreignKeys.map((fk) => {
            const ref = fk.reference();
            const target = getTableConfig(ref.foreignTable).name;
            const onDelete = (fk.onDelete ?? 'no action').toUpperCase();
            return ref.columns.map((c) => c.name).join(',') + '->' + target + '(' +
              ref.foreignColumns.map((c) => c.name).join(',') + '):' + onDelete;
          }).sort();
          return {
            name: cfg.name,
            schema: cfg.schema,
            columns: cfg.columns.map((c) => ({
              name: c.name,
              sqlType: c.getSQLType(),
              notNull: c.notNull,
              primary: c.primary,
              isUnique: c.isUnique,
            })),
            primaryKeyCols: pkCols,
            indexes,
            foreignKeys,
          };
        });
      console.log(JSON.stringify(tables));
    `
    : `
      import { is } from 'drizzle-orm';
      import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
      import * as schema from './spaces/app/schema.ts';
      const tables = Object.values(schema)
        .filter((v) => is(v, SQLiteTable))
        .map((t) => {
          const cfg = getTableConfig(t);
          const pkCols = cfg.primaryKeys.length > 0
            ? cfg.primaryKeys.flatMap((pk) => pk.columns.map((c) => c.name))
            : cfg.columns.filter((c) => c.primary).map((c) => c.name);
          const indexes = [
            ...cfg.columns.filter((c) => c.isUnique).map((c) => 'U:' + c.name),
            ...cfg.uniqueConstraints.map((u) => 'U:' + u.columns.map((c) => c.name).join(',')),
            ...cfg.indexes.map((idx) =>
              (idx.config.unique ? 'U:' : 'I:') +
              idx.config.columns.map((c) => ('name' in c ? c.name : '')).join(',')
            ),
          ].sort();
          const foreignKeys = cfg.foreignKeys.map((fk) => {
            const ref = fk.reference();
            const target = getTableConfig(ref.foreignTable).name;
            const onDelete = (fk.onDelete ?? 'no action').toUpperCase();
            return ref.columns.map((c) => c.name).join(',') + '->' + target + '(' +
              ref.foreignColumns.map((c) => c.name).join(',') + '):' + onDelete;
          }).sort();
          return {
            name: cfg.name,
            columns: cfg.columns.map((c) => ({
              name: c.name,
              sqlType: c.getSQLType(),
              notNull: c.notNull,
              primary: c.primary,
              isUnique: c.isUnique,
            })),
            primaryKeyCols: pkCols,
            indexes,
            foreignKeys,
          };
        });
      console.log(JSON.stringify(tables));
    `;
  const result = await new Deno.Command(Deno.execPath(), {
    args: ['eval', '--no-lock', script],
    cwd: join(projectRoot, 'database', engine),
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const stdout = new TextDecoder().decode(result.stdout);
  const stderr = new TextDecoder().decode(result.stderr);
  assertEquals(result.code, 0, stdout + stderr);
  return JSON.parse(stdout.trim()) as ExtractedTableMeta[];
}

/**
 * Verify Drizzle Kit reports `no_changes` on unmodified `schema.ts` and, on SQLite,
 * verify exact table/column/PK/unique/index/FK parity between `getTableConfig` and the
 * live migrated SQLite database.
 */
async function verifyStarterSchemaParity(
  projectRoot: string,
  engine: 'sqlite' | 'postgres',
  expectedTableCount: number,
): Promise<void> {
  const spaceDir = join(projectRoot, 'database', engine, 'spaces', 'app');
  const [schemaSource, initSql, kitSnapshot] = await Promise.all([
    Deno.readTextFile(join(spaceDir, 'schema.ts')),
    Deno.readTextFile(join(spaceDir, 'migrations', '0001_init', 'migration.sql')),
    Deno.readTextFile(join(spaceDir, 'migrations', '0001_init', 'snapshot.json')),
  ]);

  const offline = await inspectDrizzleWorkspace({ projectRoot });
  assertEquals(offline.ok, true, JSON.stringify(offline.findings, null, 2));
  assertEquals(offline.findings.length, 0);

  const kitCheck = await runKit({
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
  assertEquals(kitCheck.status, 'no_changes', JSON.stringify(kitCheck));

  const tables = await extractTableConfigs(projectRoot, engine);
  assertEquals(tables.length, expectedTableCount);

  if (engine === 'postgres') {
    for (const cfg of tables) {
      assertEquals(cfg.schema, 'app');
      assert(cfg.columns.length > 0, `Table ${cfg.name} must have columns`);
    }
    return;
  }

  await runProjectCli(projectRoot, 'db', 'migrate');
  await runProjectCli(projectRoot, 'db', 'check', '--live');

  const appsettings = JSON.parse(await Deno.readTextFile(join(projectRoot, 'appsettings.json')));
  const dbPath = join(projectRoot, appsettings.NetScript.Databases.main.DataPath);
  const sqlite = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const liveTables = (sqlite.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'app\\_\\_%' ESCAPE '\\' AND name <> 'app__ns_migrations' ORDER BY name`,
    ).all() as { name: string }[]).map((r) => r.name);
    assertEquals(
      liveTables,
      tables.map((t) => t.name).sort(),
      'Migrated SQLite tables must match Drizzle schema tables exactly',
    );

    for (const cfg of tables) {
      const colInfos = sqlite.prepare(`PRAGMA table_info("${cfg.name}")`).all() as {
        name: string;
        type: string;
        notnull: number;
        pk: number;
      }[];
      const byName = new Map(colInfos.map((c) => [c.name, c]));
      assertEquals(colInfos.length, cfg.columns.length, `Column count mismatch on ${cfg.name}`);

      const livePkCols = colInfos.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) =>
        c.name
      );
      assertEquals(livePkCols, [...cfg.primaryKeyCols], `Primary key mismatch on ${cfg.name}`);

      for (const col of cfg.columns) {
        const live = byName.get(col.name);
        assert(live, `Missing column ${cfg.name}.${col.name}`);
        assertEquals(
          live.type.toUpperCase(),
          col.sqlType.toUpperCase(),
          `Type mismatch on ${cfg.name}.${col.name}`,
        );
        const liveNotNull = live.notnull === 1 || live.pk > 0;
        assertEquals(
          liveNotNull,
          col.notNull || col.primary || cfg.primaryKeyCols.includes(col.name),
          `notNull mismatch on ${cfg.name}.${col.name}`,
        );
      }

      const indexList = sqlite.prepare(`PRAGMA index_list("${cfg.name}")`).all() as {
        name: string;
        unique: number;
        origin: string;
      }[];
      const liveIndexes = indexList
        .filter((idx) => idx.origin !== 'pk')
        .map((idx) => {
          const cols = (sqlite.prepare(`PRAGMA index_info("${idx.name}")`).all() as {
            seqno: number;
            name: string;
          }[]).sort((a, b) => a.seqno - b.seqno).map((c) => c.name);
          return `${idx.unique ? 'U' : 'I'}:${cols.join(',')}`;
        })
        .sort();
      assertEquals(liveIndexes, [...cfg.indexes], `Index mismatch on ${cfg.name}`);

      const fkRows = sqlite.prepare(`PRAGMA foreign_key_list("${cfg.name}")`).all() as {
        id: number;
        seq: number;
        table: string;
        from: string;
        to: string;
        on_delete: string;
      }[];
      const liveFks = Map.groupBy(fkRows, (r) => r.id).values().map((group) => {
        const sorted = group.toSorted((a, b) => a.seq - b.seq);
        const target = sorted[0]!;
        return `${sorted.map((r) => r.from).join(',')}->${target.table}(${
          sorted.map((r) => r.to).join(',')
        }):${target.on_delete.toUpperCase()}`;
      }).toArray().sort();
      assertEquals(liveFks, [...cfg.foreignKeys], `Foreign key mismatch on ${cfg.name}`);
    }
  } finally {
    sqlite.close();
  }
}

Deno.test('a starter fixes its service, database, and Drizzle driver and rejects other choices', () => {
  const options = applyStarter(SHOP_STARTER, defaults);
  assertEquals(
    [
      options.serviceName,
      options.modelName,
      options.dbEngine,
      options.databaseDriver,
      options.includeExampleService,
    ],
    ['shop', 'Order', 'sqlite', 'drizzle', true],
  );
  assertEquals(
    applyStarter(SHOP_STARTER, { ...defaults, dbEngine: 'postgres' }).dbEngine,
    'postgres',
  );
  for (
    const [invalid, message] of [
      [{ noAspire: true }, 'Remove --no-aspire'],
      [
        { databaseDriver: 'prisma' as unknown as 'drizzle' },
        'uses Drizzle. Remove --database-driver prisma.',
      ],
      [{ dbEngine: 'none' }, '--db sqlite or --db postgres'],
      [{ dbEngine: 'mysql' }, '--db sqlite or --db postgres'],
      [{ serviceName: 'orders' }, 'uses the service "shop"'],
      [{ modelName: 'Invoice' }, 'with the model "Order"'],
    ] as const
  ) {
    assertThrows(
      () => applyStarter(SHOP_STARTER, { ...defaults, ...invalid }),
      ScaffoldValidationError,
      message,
    );
  }
});

Deno.test('the registry resolves current and earlier starter names', () => {
  const starters = new StarterRegistry();
  assertEquals(starters.require('shop'), SHOP_STARTER);
  assertEquals(starters.require('showcase'), SHOP_STARTER);
  assertEquals(starters.require('analytics'), ANALYTICS_STARTER);
  assertEquals(starters.require('assistant'), ASSISTANT_STARTER);
  assertEquals(starters.require('finance'), FINANCE_STARTER);
  assertEquals(starters.get('northwind'), undefined);
  const names = starters.entries().flatMap(([key, { id, aliases }]) => {
    assertEquals(key, id);
    return [id, ...aliases];
  });
  assertEquals(new Set(names).size, names.length, 'A name must select one starter');
});

Deno.test('init --list-starters prints the registry without creating a project', async () => {
  const [text, json] = await Promise.all([
    netscript('netscript.ts', '--list-starters'),
    netscript('netscript.ts', '--list-starters', '--json'),
  ]);
  assertStringIncludes(text, `Shop: ${SHOP_STARTER.description}`);
  assertEquals(JSON.parse(json), {
    command: 'init',
    starters: [SHOP_STARTER, ASSISTANT_STARTER, ANALYTICS_STARTER, FINANCE_STARTER].map((
      { id, aliases, name, description, databases },
    ) => ({ id, aliases, name, description, databases })),
  });
});

Deno.test('published starters import charts from the same release as the CLI', async () => {
  const parent = join(repository, '.llm/tmp', `charts-${crypto.randomUUID()}`);
  try {
    await netscript(
      'netscript.ts',
      'reports',
      '--from',
      'analytics',
      '--path',
      parent,
      '--yes',
      '--ci',
      '--no-git',
    );
    const config = JSON.parse(await Deno.readTextFile(join(parent, 'reports/deno.json')));
    assertEquals(config.imports['@netscript/charts'], netscriptJsrSpecifier('charts'));
  } finally {
    await Deno.remove(parent, { recursive: true });
  }
});

Deno.test('init creates the complete Drizzle shop under its current and earlier name, with parity and db generate', async () => {
  const parent = join(repository, '.llm/tmp', `starter-${crypto.randomUUID()}`);
  try {
    const [shop, earlier] = await Promise.all(['shop', 'showcase'].map(async (from) => {
      const path = join(parent, from);
      const args = ['--from', from, '--app-name', 'portal', '--path', path, '--ci', '--yes'];
      if (from === 'showcase') args.push('--preset', 'cupertino');
      await netscript('netscript-dev.ts', 'my-shop', ...args, '--no-git');
      const target = join(path, 'my-shop');
      return {
        target,
        tasks: JSON.parse(await Deno.readTextFile(join(target, 'deno.json'))).tasks,
      };
    }));
    await checkAppFormat(shop.target);
    await assertNoPrismaStarterFiles(shop.target);
    const read = (path: string) => Deno.readTextFile(join(shop.target, path));
    assert(shop.tasks.setup, 'The documented setup task must exist');
    assert(shop.tasks.netscript, 'The documented CLI task must exist');
    assertEquals(earlier.tasks, { ...shop.tasks, 'showcase:setup': 'deno task setup' });

    // Every page of the back office is behind the middleware that asks for a sign-in.
    assertEquals(await routesOutside('admin', join(shop.target, 'apps/portal/routes')), [
      '_app.tsx',
      '_layout.tsx',
      'api/assistant/chat.ts',
      'api/assistant/chat/[sessionId].ts',
      'api/assistant/mcp.ts',
      'cart.tsx',
      'checkout.tsx',
      'health.tsx',
      'inbox.tsx',
      'index.tsx',
      'no-access.tsx',
      'orders/[token].tsx',
      'orders/index.tsx',
      'products/[slug].tsx',
      'products/index.tsx',
      'sign-in.tsx',
      'sign-out.ts',
    ]);
    assertStringIncludes(
      await read('apps/portal/routes/admin/_middleware.ts'),
      'if (!account.seller)',
    );
    const activity = '`/shop/sellers/${sellerId}/activity`';
    assertStringIncludes(await read('services/shop/src/adapters/record-activity.ts'), activity);
    assertStringIncludes(
      await read('apps/portal/lib/scaffold-plugin-capabilities.ts'),
      activity,
    );
    const order = await read('apps/portal/routes/admin/orders/[id].tsx');
    assertStringIncludes(order, 'OrderFulfilment');
    const sales = await read('apps/portal/islands/SalesCharts.tsx');
    assertStringIncludes(sales, '@netscript/charts/over-time');
    // A chart's form and curve would override the settings from the builder.
    assertStringIncludes(sales, "suggest={sales ? 'area' : 'bars'}");
    assert(!/\b(form|curve|settings)=/.test(sales));
    assertStringIncludes(await read('apps/portal/routes/admin/index.tsx'), "suggest='bar'");
    // A waffle or ring needs its own height, even in the compact sales report.
    const shopCss = await read('apps/portal/assets/shop.css');
    assertStringIncludes(shopCss, "[data-chart='share'][data-form='bar'] [data-part='whole']");
    assert(!shopCss.includes("[data-chart='share'] [data-part='whole']"));
    assertStringIncludes(await read('apps/portal/client.ts'), 'reports.css');
    assertStringIncludes(
      await read('apps/portal/routes/_app.tsx'),
      '@layer theme, base, ns-chart,',
    );
    const styles = await read('apps/portal/assets/styles.css');
    const exports = await read('apps/portal/components/ui/mod.ts');
    for (const part of ['facts', 'price', 'product-card', 'quantity']) {
      assertStringIncludes(exports, `from './${part}.tsx'`);
      assertStringIncludes(styles, `@import './ui/${part}.css'`);
      await Deno.stat(join(shop.target, 'apps/portal/components/ui', `${part}.tsx`));
      await Deno.stat(join(shop.target, 'apps/portal/assets/ui', `${part}.css`));
    }
    const cart = await read('apps/portal/routes/cart.tsx');
    assertStringIncludes(cart, "mode='submit'");
    assertStringIncludes(cart, 'min={0}');
    assertStringIncludes(cart, 'max={line.available}');
    const filters = await read('apps/portal/islands/CatalogueFilters.tsx');
    assertStringIncludes(filters, 'f-client-nav={false}');
    assertStringIncludes(filters, "defaultValue={query.search ?? ''}");
    assertStringIncludes(filters, 'defaultValue={query.sort}');
    const catalogue = await read('apps/portal/routes/products/index.tsx');
    assertStringIncludes(catalogue, 'key={listAddress(query, { page: query.page })}');
    const product = await read('apps/portal/routes/products/[slug].tsx');
    assertStringIncludes(product, 'key={selected.id}');
    assertStringIncludes(product, 'label={`${product.name}, ${selected.name}`}');
    for (const path of ['routes/examples', 'routes/partials', 'routes/records', 'WEB-LAYER.md']) {
      await assertRejects(() => Deno.stat(join(shop.target, 'apps/portal', path)));
    }
    assertStringIncludes(await read('README.md'), 'Run `deno task setup`');

    // Engine-specific Drizzle helper & sign-in assertions.
    const sqliteHelper = await read('services/shop/src/adapters/drizzle-db.ts');
    assertStringIncludes(sqliteHelper, "LIKE ${`%${escapeLike(term)}%`} ESCAPE '\\\\'");
    assert(!sqliteHelper.includes('ILIKE'));
    assert(!sqliteHelper.includes('d.execute('));
    const sqliteSignIn = await read('services/shop/src/adapters/sign-in.ts');
    assertStringIncludes(sqliteSignIn, 'space: database.spaces.app');
    assert(!sqliteSignIn.includes('modelName'));
    assert(!sqliteSignIn.includes('PrismaClient'));

    await netscript(
      'netscript-dev.ts',
      'pg-shop',
      '--from',
      'shop',
      '--db',
      'postgres',
      '--path',
      parent,
      '--ci',
      '--yes',
      '--no-git',
    );
    const pgRoot = join(parent, 'pg-shop');
    await assertNoPrismaStarterFiles(pgRoot);
    const pgHelper = await Deno.readTextFile(
      join(pgRoot, 'services/shop/src/adapters/drizzle-db.ts'),
    );
    assertStringIncludes(pgHelper, 'ILIKE');
    assertStringIncludes(pgHelper, 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const pgSteps = await Deno.readTextFile(join(pgRoot, 'starter/steps.ts'));
    assertStringIncludes(pgSteps, 'ConnectionStrings__main');
    assert(!pgSteps.includes("'postgres' === 'postgres'"));

    const setup = await read('starter/setup.ts');
    for (const plugin of ['workers', 'sagas', 'triggers', 'streams']) {
      assertStringIncludes(setup, `'${plugin}'`);
    }
    const vite = await read('apps/portal/vite.config.ts');
    assertStringIncludes(vite, "const host = env.NETSCRIPT_VITE_HOST ?? '127.0.0.1';");
    assertStringIncludes(vite, "'import.meta.env.NETSCRIPT_VITE_HOST': JSON.stringify(host)");
    assert(!vite.includes('0.0.0.0'));
    assert(!setup.includes("'auth'"));
    assertStringIncludes(await read('contracts/versions/v1/mod.ts'), 'shop: ShopV1');

    // Verify full Drizzle schema parity & no_changes on both SQLite (live migrated) and Postgres.
    await verifyStarterSchemaParity(shop.target, 'sqlite', 14);
    await verifyStarterSchemaParity(pgRoot, 'postgres', 14);

    // Verify incremental `edit schema.ts -> db generate -> db migrate -> db check --live` workflow.
    const schemaPath = join(shop.target, 'database/sqlite/spaces/app/schema.ts');
    const origSchema = await Deno.readTextFile(schemaPath);
    const updatedSchema = origSchema.replace(
      "currency: text('currency').notNull(),",
      "currency: text('currency').notNull(),\n  note: text('note'),",
    );
    assert(updatedSchema !== origSchema);
    await Deno.writeTextFile(schemaPath, updatedSchema);
    await runProjectCli(shop.target, 'db', 'generate', '--name', 'add_note');
    await runProjectCli(shop.target, 'db', 'migrate');
    await runProjectCli(shop.target, 'db', 'check');
    await runProjectCli(shop.target, 'db', 'check', '--live');

    // Verify generated workspace `deno task db:generate` refreshes snapshot.json on SQLite + recovers stale snapshots.
    const secondSchema = updatedSchema.replace(
      "note: text('note'),",
      "note: text('note'),\n  secondNote: text('second_note'),",
    );
    await Deno.writeTextFile(schemaPath, secondSchema);
    const sqliteDbGen = await new Deno.Command(Deno.execPath(), {
      args: ['task', 'db:generate', '--name', 'add_second_note'],
      cwd: join(shop.target, 'database/sqlite'),
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      sqliteDbGen.code,
      0,
      `sqlite deno task db:generate failed: ${new TextDecoder().decode(sqliteDbGen.stderr)}`,
    );
    const sqliteSnapPath = join(shop.target, 'database/sqlite/spaces/app/snapshot.json');
    assertStringIncludes(await Deno.readTextFile(sqliteSnapPath), '"second_note"');
    await runProjectCli(shop.target, 'db', 'migrate');
    await runProjectCli(shop.target, 'db', 'check');
    await runProjectCli(shop.target, 'db', 'check', '--live');

    // Stale snapshot recovery on `no_changes` via generated `deno task db:generate`.
    await Deno.writeTextFile(
      sqliteSnapPath,
      JSON.stringify({ version: 1, dialect: 'sqlite', space: 'app', tables: {} }),
    );
    const sqliteRecover = await new Deno.Command(Deno.execPath(), {
      args: ['task', 'db:generate', '--name', 'recover_snap'],
      cwd: join(shop.target, 'database/sqlite'),
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      sqliteRecover.code,
      0,
      `sqlite stale snapshot recovery failed: ${new TextDecoder().decode(sqliteRecover.stderr)}`,
    );
    assertStringIncludes(await Deno.readTextFile(sqliteSnapPath), '"second_note"');
    await runProjectCli(shop.target, 'db', 'check');

    // Verify generated workspace `deno task db:generate` refreshes snapshot.json on PostgreSQL + CLI `no_changes` recovery.
    const pgSchemaPath = join(pgRoot, 'database/postgres/spaces/app/schema.ts');
    const origPgSchema = await Deno.readTextFile(pgSchemaPath);
    await Deno.writeTextFile(
      pgSchemaPath,
      origPgSchema.replace(
        "currency: text('currency').notNull(),",
        "currency: text('currency').notNull(),\n  pgNote: text('pg_note'),",
      ),
    );
    const pgDbGen = await new Deno.Command(Deno.execPath(), {
      args: ['task', 'db:generate', '--name', 'add_pg_note'],
      cwd: join(pgRoot, 'database/postgres'),
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(
      pgDbGen.code,
      0,
      `postgres deno task db:generate failed: ${new TextDecoder().decode(pgDbGen.stderr)}`,
    );
    const pgSnapPath = join(pgRoot, 'database/postgres/spaces/app/snapshot.json');
    assertStringIncludes(await Deno.readTextFile(pgSnapPath), '"pg_note"');
    await runProjectCli(pgRoot, 'db', 'check');
    await Deno.writeTextFile(
      pgSnapPath,
      JSON.stringify({ version: 1, dialect: 'postgresql', space: 'app', tables: {} }),
    );
    await runProjectCli(pgRoot, 'db', 'generate', '--name', 'recover_pg_snap');
    assertStringIncludes(await Deno.readTextFile(pgSnapPath), '"pg_note"');
    await runProjectCli(pgRoot, 'db', 'check');

    const shopAppsettings = JSON.parse(await read('appsettings.json'));
    const sqliteDb = new DatabaseSync(
      join(shop.target, shopAppsettings.NetScript.Databases.main.DataPath),
      { readOnly: true },
    );
    try {
      const cols = sqliteDb.prepare('PRAGMA table_info("app__sellers")').all() as {
        name: string;
      }[];
      assert(
        cols.some((c) => c.name === 'note'),
        'Expected generated column `note` on app__sellers',
      );
      assert(
        cols.some((c) => c.name === 'second_note'),
        'Expected generated column `second_note` on app__sellers',
      );
    } finally {
      sqliteDb.close();
    }

    await testService(join(shop.target, 'services/shop'));

    assertStringIncludes(await read('apps/portal/routes/_layout.tsx'), '>Forma</span>');
    assertStringIncludes(await read('apps/portal/routes/admin/index.tsx'), 'Overview | my-shop');
    assertStringIncludes(await read('apps/portal/static/pictures/studio.svg'), 'data:image/jpeg');
    assertEquals(
      JSON.parse(await read('apps/portal/components.json')).settings.primary,
      '#a33b19',
    );
    assertEquals(JSON.parse(await read('apps/portal/tokens.config.json')).preset, 'studio-utility');
    assertEquals(
      JSON.parse(
        await Deno.readTextFile(
          join(earlier.target, 'apps/portal/tokens.config.json'),
        ),
      ).preset,
      'cupertino',
    );
    const sampleName = /northwind/i;
    const leftovers: string[] = [];
    const skip = [/[\\/]node_modules$/, /[\\/]my-shop[\\/](?:packages|plugins)$/, /[\\/]\.data$/];
    for await (const entry of walk(shop.target, { includeDirs: false, skip })) {
      const path = relative(shop.target, entry.path);
      if (
        /northwind|showcase/i.test(path) || sampleName.test(await Deno.readTextFile(entry.path))
      ) {
        leftovers.push(path);
      }
    }
    assertEquals(leftovers, []);
  } finally {
    await Deno.remove(parent, { recursive: true }).catch(() => {});
  }
});

Deno.test('init creates the complete Drizzle analytics app for both databases with schema parity', async () => {
  const parent = join(repository, '.llm/tmp', `starter-${crypto.randomUUID()}`);
  try {
    await Promise.all(['sqlite', 'postgres'].map((engine) => {
      const args = ['--from', 'analytics', '--app-name', 'portal', '--db', engine];
      return netscript(
        'netscript-dev.ts',
        engine,
        ...args,
        ...['--path', parent, '--ci', '--yes', '--no-git'],
      );
    }));
    await checkAppFormat(join(parent, 'sqlite'));
    const read = (path: string) => Deno.readTextFile(join(parent, path));
    for (const engine of ['sqlite', 'postgres'] as const) {
      await assertNoPrismaStarterFiles(join(parent, engine));
      const source = `${engine}/services/analytics/src/adapters`;
      assertStringIncludes(await read(`${source}/sign-in.ts`), 'space: database.spaces.app');
      const helper = await read(`${source}/drizzle-db.ts`);
      assertEquals(helper.includes('REPEATABLE READ'), engine === 'postgres');
      assertEquals(helper.includes('d.execute('), engine === 'postgres');
      await verifyStarterSchemaParity(join(parent, engine), engine, 16);
    }

    assertEquals(
      JSON.parse(await read('sqlite/apps/portal/components.json')).settings.primary,
      '#4542c6',
    );
    assertEquals(
      JSON.parse(await read('sqlite/apps/portal/tokens.config.json')).preset,
      'studio-ledger',
    );
    assertStringIncludes(
      await read('sqlite/apps/portal/routes/(_components)/workspace-frame.tsx'),
      '>Relay</span>',
    );
    assertStringIncludes(await read('sqlite/apps/portal/islands/TrafficCharts.tsx'), 'setCompare');
    const app = 'sqlite/apps/portal';
    for (
      const [file, count] of [
        ['routes/(_components)/ranked-list.tsx', 1],
        ['islands/LiveReport.tsx', 2],
        ['routes/workspaces/[workspace]/sites/[site]/events.tsx', 1],
      ] as const
    ) {
      assertEquals((await read(`${app}/${file}`)).split("layout='row'").length - 1, count);
    }
    assertEquals(await routesOutside('workspaces', join(parent, 'sqlite/apps/portal/routes')), [
      '_app.tsx',
      '_layout.tsx',
      'api/collect.ts',
      'health.tsx',
      'inbox.tsx',
      'index.ts',
      'sign-in.tsx',
      'sign-out.ts',
    ]);
    assertStringIncludes(await read('sqlite/README.md'), 'Run `deno task setup`');
    assertStringIncludes(await read('sqlite/apps/portal/vite.config.ts'), "?? '127.0.0.1';");

    const setup = await read('sqlite/starter/setup.ts');
    const resources = join(parent, 'sqlite/starter/resources');
    for await (const { path } of walk(resources, { includeDirs: false })) {
      assertStringIncludes(setup, `'${relative(resources, path).replaceAll('\\', '/')}'`);
    }
    await testService(join(parent, 'sqlite/services/analytics'));
  } finally {
    await Deno.remove(parent, { recursive: true }).catch(() => {});
  }
});

Deno.test('init creates the complete Drizzle assistant app for both databases with schema parity', async () => {
  const parent = join(repository, '.llm/tmp', `starter-${crypto.randomUUID()}`);
  try {
    await Promise.all(['sqlite', 'postgres'].map((engine) => {
      const args = ['--from', 'assistant', '--app-name', 'portal', '--db', engine];
      return netscript(
        'netscript-dev.ts',
        engine,
        ...args,
        ...['--path', parent, '--ci', '--yes', '--no-git'],
      );
    }));
    await checkAppFormat(join(parent, 'sqlite'));
    const read = (path: string) => Deno.readTextFile(join(parent, path));
    for (const engine of ['sqlite', 'postgres'] as const) {
      await assertNoPrismaStarterFiles(join(parent, engine));
      const source = `${engine}/services/assistant/src/adapters`;
      assertStringIncludes(await read(`${source}/sign-in.ts`), 'space: database.spaces.app');
      const helper = await read(`${source}/drizzle-db.ts`);
      assertEquals(helper.includes('ILIKE'), engine === 'postgres');
      await verifyStarterSchemaParity(join(parent, engine), engine, 10);
    }

    assertEquals(
      JSON.parse(await read('sqlite/apps/portal/components.json')).settings.primary,
      '#08705b',
    );
    assertEquals(
      JSON.parse(await read('sqlite/apps/portal/tokens.config.json')).preset,
      'studio-cloud',
    );
    assertStringIncludes(
      await read('sqlite/apps/portal/routes/(_components)/workspace-frame.tsx'),
      '>Cove</span>',
    );
    assertStringIncludes(await read('sqlite/apps/portal/static/cove.svg'), '<svg');
    assertEquals(await routesOutside('(signed-in)', join(parent, 'sqlite/apps/portal/routes')), [
      '_app.tsx',
      '_layout.tsx',
      'health.tsx',
      'inbox.tsx',
      'index.ts',
      'sign-in.tsx',
      'sign-out.ts',
    ]);
    assertStringIncludes(await read('sqlite/README.md'), 'Run `deno task setup`');
    assertStringIncludes(await read('sqlite/apps/portal/vite.config.ts'), "?? '127.0.0.1';");

    const setup = await read('sqlite/starter/setup.ts');
    const resources = join(parent, 'sqlite/starter/resources');
    for await (const { path } of walk(resources, { includeDirs: false })) {
      assertStringIncludes(setup, `'${relative(resources, path).replaceAll('\\', '/')}'`);
    }
    await testService(join(parent, 'sqlite/services/assistant'));
  } finally {
    await Deno.remove(parent, { recursive: true }).catch(() => {});
  }
});

Deno.test('a dry run plans the example service and the starter and writes nothing', async () => {
  const parent = join(repository, '.llm/tmp', `dry-run-${crypto.randomUUID()}`);
  const choices = [
    ['--service', '--db', 'sqlite'],
    ['--from', 'shop'],
    ['--from', 'assistant'],
    ['--from', 'analytics'],
    ['--from', 'finance'],
  ];
  const plans = choices.map(async (flags, i) => {
    const args = [...flags, '--path', parent, '--yes', '--dry-run', '--json'];
    const plan = JSON.parse(await netscript('netscript.ts', `planned-${i}`, ...args));
    assertEquals(plan.project.dryRun, true);
    assertEquals(plan.project.database, 'sqlite');
    return plan;
  });
  const [service, ...starters] = await Promise.all(plans);
  assert(service.totals.filesCreated > 200, `${service.totals.filesCreated} files planned`);
  for (const starter of starters) {
    assert(starter.totals.filesCreated > service.totals.filesCreated);
    assert(starter.nextSteps.includes('deno task setup'));
  }
  await assertRejects(() => Deno.stat(parent), Deno.errors.NotFound);
});
