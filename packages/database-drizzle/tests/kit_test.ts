import { assert, assertEquals, assertMatch, assertRejects } from '@std/assert';
import { dirname, join } from 'node:path';
import { type KitRequest, runKit } from '../src/control-plane/mod.ts';
import { stage } from '../src/control-plane/stage.ts';
import type { KitRunner } from '../src/ports/kit-runner.ts';

const space = 'orders';
const name = 'first';
const url = 'postgresql://probe:sentinel@localhost:5432/app';
const schema =
  'import { pgSchema, integer } from "drizzle-orm/pg-core"; export const items=pgSchema("orders").table("items",{id:integer()});';
const dialect = 'postgresql';
const hints = [{
  type: 'rename',
  kind: 'table',
  from: [space, 'before'],
  to: [space, 'items'],
}] as const;
const ok = { status: 'ok', dialect } as const;
const generate = {
  operation: 'generate',
  space,
  schema,
  name,
  migrations: {},
  hints,
  fixConflicts: true,
} as const;
const push = { operation: 'push', space, schema, url, live: true } as const;

Deno.test('real offline Kit exports, generates, checks and upgrades one staged schema', async () => {
  const sql = await runKit({ operation: 'exportSql', space, schema });
  assert(sql.status === 'ok', JSON.stringify(sql));
  assertMatch(sql.statements.join(''), /CREATE TABLE "orders"."items"/);
  const request = { operation: 'generate', space, schema, name, migrations: {} } as const;
  const generated = await runKit(request);
  assert(generated.status === 'ok', JSON.stringify(generated));
  const migrations = generated.files;
  assert(Object.keys(migrations).some((file) => file.endsWith('/snapshot.json')));
  assert(Object.keys(migrations).some((file) => file.endsWith('/migration.sql')));
  for (const operation of ['check', 'up'] as const) {
    const result = await runKit({ operation, space, migrations });
    assert(result.status === 'ok', JSON.stringify(result));
    assertEquals(Object.keys(result.files), Object.keys(migrations));
  }
  assertEquals((await runKit({ ...request, migrations })).status, 'no_changes');
  const renamed = {
    ...request,
    schema: schema.replace('"items"', '"after"'),
    migrations,
    name: 'renamed',
  };
  const diff = await runKit(renamed);
  assertEquals(diff, { status: 'missing_hints', unresolved: 1 });
  const decision = await runKit({
    ...renamed,
    hints: [{ type: 'rename', kind: 'table', from: [space, 'items'], to: [space, 'after'] }],
  });
  assert(decision.status === 'ok', JSON.stringify(decision));
  assertMatch(Object.values(decision.files).join('\n'), /RENAME TO "after"/);
});

function record() {
  const calls: string[] = [];
  const roots: string[] = [];
  const inspect = async (path: string) => {
    roots.push(dirname(path));
    assertMatch(await Deno.readTextFile(path), /pg-core.*items/);
  };
  const runner: KitRunner = {
    check: async (options) => {
      const { out, ...args } = options;
      roots.push(dirname(out));
      assertEquals(await Deno.readTextFile(join(out, 'm/1.sql')), 'select 1;');
      assertEquals(args, { dialect });
      calls.push('check');
      return ok;
    },
    up: (options) => {
      const { out, ...args } = options;
      roots.push(dirname(out));
      assertEquals(args, { dialect });
      calls.push('up');
      return Promise.resolve(ok);
    },
    exportSql: async (options) => {
      const { schema: file, ...args } = options;
      await inspect(file);
      assertEquals(args, { dialect });
      calls.push('exportSql');
      return { ...ok, statements: ['A', 'B'] };
    },
    generate: async (options) => {
      const { schema: file, out, ...args } = options;
      await inspect(file);
      assertEquals(args, { dialect, name, hints: [...hints], fixConflicts: true });
      await Deno.writeTextFile(join(out, 'generated.sql'), 'proposal');
      calls.push('generate');
      return ok;
    },
    pull: async (options) => {
      const { out, ...args } = options;
      roots.push(dirname(out));
      assertEquals(args, { dialect, url, schemaFilter: space });
      await Deno.writeTextFile(join(out, 'schema.ts'), 'export const test=1;');
      await Deno.writeTextFile(join(out, 'relations.ts'), "export * from './schema';");
      calls.push('pull');
      return ok;
    },
    push: async (options) => {
      const { schema: file, ...args } = options;
      await inspect(file);
      assertEquals(args, { dialect, url, schemaFilter: space });
      calls.push('push');
      return ok;
    },
  };
  return { runner, calls, roots };
}

Deno.test('every operation maps to isolated SDK arguments and returns proposals after cleanup', async () => {
  const { runner, roots, calls } = record();
  const migrations = { 'm/1.sql': 'select 1;' };
  const requests: KitRequest[] = [
    { operation: 'check', space, migrations },
    { operation: 'up', space, migrations },
    { operation: 'exportSql', space, schema },
    generate,
    { operation: 'pull', space, url, live: true },
    push,
  ];
  for (const request of requests) {
    const outcome = await stage(request, runner);
    assert(outcome.status === 'ok', JSON.stringify(outcome));
    if (request.operation === 'generate') assertEquals(outcome.files['generated.sql'], 'proposal');
    if (request.operation === 'pull') {
      assertEquals(outcome.files['relations.ts'], "export * from './schema.ts';");
    }
    if (request.operation === 'exportSql') assertEquals(outcome.statements, ['A', 'B']);
  }
  assertEquals(calls, requests.map((r) => r.operation));
  assertEquals(new Set(roots).size, 6);
  for (const root of roots) await assertRejects(() => Deno.stat(root), Deno.errors.NotFound);
});

Deno.test('live approval, owned filters, explicit decisions and bounded stage paths precede SDK dispatch', async () => {
  let called = false;
  const forbidden = () => {
    called = true;
    throw new Error('Unexpected invocation');
  };
  const runner = {
    check: forbidden,
    up: forbidden,
    push: forbidden,
    pull: forbidden,
    generate: forbidden,
    exportSql: forbidden,
  };
  const cases = [
    { ...push, space: 'public' },
    { ...push, space: 'pg_catalog' },
    { ...push, space: 'information_schema' },
    { ...push, space: '*' },
    { ...push, space: 'orders,sales' },
    { ...push, live: false },
    { ...push, url: 'http://localhost' },
    { ...push, hints: [] },
    { ...push, hints },
    { ...push, force: true },
    { ...push, tablesFilter: '*' },
    { ...generate, hints: [{ ...hints[0], from: ['other', 'old'] }] },
    { ...generate, hints: [...hints, ...hints] },
    {
      ...generate,
      hints: [{ type: 'confirm_data_loss', kind: 'table', entity: [space, 'items'] }],
    },
    { ...generate, fixConflicts: 'yes' },
    { ...generate, out: '../test' },
    { ...generate, name: '../secret' },
    { ...generate, migrations: { 'Test.sql': '', 'test.sql': '' } },
    { operation: 'pull', space, url },
    { operation: 'check', space, config: 'x' },
    ...[
      '',
      '.',
      '..',
      '../etc',
      '/outside',
      'a//b',
      'a/../../b',
      'a\\b',
      'C:/disk',
      'nul.sql',
      'a/.',
      '..%2f',
      'a\0b',
    ].map((file) => ({ ...generate, migrations: { [file]: 'input' } })),
  ];
  for (const input of cases) {
    assertEquals(await stage(JSON.parse(JSON.stringify(input)), runner), {
      status: 'error',
      code: 'invalid_request',
    });
  }
  assert(!called);
});

Deno.test('refusals redact SDK details, withhold partial files and remove private scratch', async () => {
  const { runner } = record();
  for (const reason of ['throws', 'error', 'missing_hints', 'link']) {
    let root = '';
    const result = await stage(generate, {
      ...runner,
      generate: async ({ out, schema }) => {
        root = dirname(out);
        await Deno.writeTextFile(join(out, 'partial.sql'), url);
        if (reason === 'throws') throw new Error(url);
        if (reason === 'missing_hints') {
          return { status: 'missing_hints', unresolved: [{ message: url }] };
        }
        if (reason === 'link') {
          await Deno.symlink(schema, join(out, 'other.ts'));
          return ok;
        }
        return { status: 'error', error: { sql: url, params: [url], message: url } };
      },
    });
    assert(root);
    await assertRejects(() => Deno.stat(root), Deno.errors.NotFound);
    assertEquals(
      result,
      reason === 'missing_hints'
        ? { status: 'missing_hints', unresolved: 1 }
        : { status: 'error', code: reason === 'link' ? 'staging_failed' : 'kit_failed' },
    );
  }
});

Deno.test('a schema module cannot request another package or local workspace input', async () => {
  const { runner, calls } = record();
  for (const path of ['../schema', 'node:fs', 'drizzle-orm/other', 'another-package']) {
    const literal = JSON.stringify(path);
    for (
      const schemaSource of [
        `import ${literal};`,
        `export * from ${literal};`,
        `import type { A } from ${literal};`,
        `type T = import(${literal}).X;`,
        `const load = () => import(${literal});`,
        `import ext = require(${literal});`,
      ]
    ) {
      const result = await stage({ ...generate, schema: schemaSource }, runner);
      assertEquals(result, { status: 'error', code: 'staging_failed' });
    }
  }
  assertEquals(calls, []);
});

Deno.test('real offline Kit exports, generates, and renames across mysql, mssql, sqlite, and turso', async () => {
  const cases = [
    {
      dialect: 'mysql' as const,
      schema:
        'import { mysqlTable, int } from "drizzle-orm/mysql-core"; export const items=mysqlTable("orders__items",{id:int().primaryKey()});',
      expectCreate: /CREATE TABLE `orders__items`/,
      renamedFrom: ['public', 'orders__items'] as const,
      renamedTo: ['public', 'orders__after'] as const,
      replaceFrom: '"orders__items"',
      replaceTo: '"orders__after"',
    },
    {
      dialect: 'mssql' as const,
      schema:
        'import { mssqlSchema, int } from "drizzle-orm/mssql-core"; export const items=mssqlSchema("orders").table("items",{id:int().primaryKey()});',
      expectCreate: /CREATE TABLE \[orders\]\.\[items\]/,
      renamedFrom: ['orders', 'items'] as const,
      renamedTo: ['orders', 'after'] as const,
      replaceFrom: '"items"',
      replaceTo: '"after"',
    },
    {
      dialect: 'sqlite' as const,
      schema:
        'import { sqliteTable, integer } from "drizzle-orm/sqlite-core"; export const items=sqliteTable("orders__items",{id:integer().primaryKey()});',
      expectCreate: /CREATE TABLE `orders__items`/,
      renamedFrom: ['public', 'orders__items'] as const,
      renamedTo: ['public', 'orders__after'] as const,
      replaceFrom: '"orders__items"',
      replaceTo: '"orders__after"',
    },
    {
      dialect: 'turso' as const,
      schema:
        'import { sqliteTable, integer } from "drizzle-orm/sqlite-core"; export const items=sqliteTable("orders__items",{id:integer().primaryKey()});',
      expectCreate: /CREATE TABLE `orders__items`/,
      renamedFrom: ['public', 'orders__items'] as const,
      renamedTo: ['public', 'orders__after'] as const,
      replaceFrom: '"orders__items"',
      replaceTo: '"orders__after"',
    },
  ];
  for (const c of cases) {
    const exported = await runKit({
      operation: 'exportSql',
      space,
      dialect: c.dialect,
      schema: c.schema,
    });
    assert(exported.status === 'ok', `${c.dialect}: ${JSON.stringify(exported)}`);
    assertMatch(exported.statements.join('\n'), c.expectCreate);
    const req = {
      operation: 'generate' as const,
      space,
      dialect: c.dialect,
      schema: c.schema,
      name,
      migrations: {},
    };
    const generated = await runKit(req);
    assert(generated.status === 'ok', `${c.dialect}: ${JSON.stringify(generated)}`);
    const checked = await runKit({
      operation: 'check',
      space,
      dialect: c.dialect,
      migrations: generated.files,
    });
    assert(checked.status === 'ok', `${c.dialect}: ${JSON.stringify(checked)}`);
    const renamed = {
      ...req,
      schema: c.schema.replace(c.replaceFrom, c.replaceTo),
      migrations: generated.files,
      name: 'renamed',
    };
    const diff = await runKit(renamed);
    assertEquals(diff, { status: 'missing_hints', unresolved: 1 }, c.dialect);
    const applied = await runKit({
      ...renamed,
      hints: [{ type: 'rename', kind: 'table', from: c.renamedFrom, to: c.renamedTo }],
    });
    assert(applied.status === 'ok', `${c.dialect}: ${JSON.stringify(applied)}`);
  }
});

Deno.test('staged live pull/push scopes prefixed dialects with tablesFilter and schema dialects with schemaFilter', async () => {
  const seen: Record<string, unknown>[] = [];
  const runner: KitRunner = {
    check: () => Promise.resolve({ status: 'ok', dialect: 'sqlite' }),
    up: () => Promise.resolve({ status: 'ok', dialect: 'sqlite' }),
    exportSql: () => Promise.resolve({ status: 'ok', dialect: 'sqlite', statements: [] }),
    generate: () => Promise.resolve({ status: 'ok', dialect: 'sqlite' }),
    pull: async (options) => {
      const { out, ...rest } = options;
      seen.push({ op: 'pull', ...rest });
      await Deno.writeTextFile(join(out, 'schema.ts'), 'export const ok = 1;');
      return { status: 'ok', dialect: options.dialect };
    },
    push: (options) => {
      const { schema: _s, ...rest } = options;
      seen.push({ op: 'push', ...rest });
      return Promise.resolve({ status: 'ok', dialect: options.dialect });
    },
  };
  const sqliteSchema =
    'import { sqliteTable, integer } from "drizzle-orm/sqlite-core"; export const t=sqliteTable("orders__t",{id:integer()});';
  const mssqlSchema =
    'import { mssqlSchema, int } from "drizzle-orm/mssql-core"; export const t=mssqlSchema("orders").table("t",{id:int()});';
  const mysqlSchema =
    'import { mysqlTable, int } from "drizzle-orm/mysql-core"; export const t=mysqlTable("orders__t",{id:int()});';

  assertEquals(
    (await stage({
      operation: 'pull',
      space: 'orders',
      dialect: 'mysql',
      live: true,
      url: 'mysql://root:pw@localhost:3306/app',
    }, runner)).status,
    'ok',
  );
  assertEquals(
    (await stage({
      operation: 'push',
      space: 'orders',
      dialect: 'mysql',
      live: true,
      url: 'mysql://root:pw@localhost:3306/app',
      schema: mysqlSchema,
    }, runner)).status,
    'ok',
  );
  assertEquals(
    (await stage({
      operation: 'push',
      space: 'orders',
      dialect: 'mssql',
      live: true,
      url: 'Server=localhost,1433;Database=app;User Id=sa;Password=secret;',
      schema: mssqlSchema,
    }, runner)).status,
    'ok',
  );
  assertEquals(
    (await stage({
      operation: 'pull',
      space: 'orders',
      dialect: 'sqlite',
      live: true,
      url: 'file:./data/app.db',
    }, runner)).status,
    'ok',
  );
  assertEquals(
    (await stage({
      operation: 'push',
      space: 'orders',
      dialect: 'turso',
      live: true,
      url: 'libsql://app-org.turso.io',
      authToken: 'tok_test',
      schema: sqliteSchema,
    }, runner)).status,
    'ok',
  );
  assertEquals(seen, [
    {
      op: 'pull',
      dialect: 'mysql',
      url: 'mysql://root:pw@localhost:3306/app',
      tablesFilter: 'orders__*',
    },
    {
      op: 'push',
      dialect: 'mysql',
      url: 'mysql://root:pw@localhost:3306/app',
      tablesFilter: 'orders__*',
    },
    {
      op: 'push',
      dialect: 'mssql',
      url: 'Server=localhost,1433;Database=app;User Id=sa;Password=secret;',
      schemaFilter: 'orders',
    },
    {
      op: 'pull',
      dialect: 'sqlite',
      url: 'file:./data/app.db',
      tablesFilter: 'orders__*',
    },
    {
      op: 'push',
      dialect: 'turso',
      url: 'libsql://app-org.turso.io',
      authToken: 'tok_test',
      tablesFilter: 'orders__*',
    },
  ]);

  // Reject cross-space hints, mismatched dialect URLs, authToken on non-Turso, and dbo push on MSSQL.
  for (
    const invalid of [
      {
        operation: 'generate',
        space: 'orders',
        dialect: 'sqlite',
        schema: sqliteSchema,
        name: 'bad',
        migrations: {},
        hints: [{
          type: 'rename',
          kind: 'table',
          from: ['public', 'billing__t'],
          to: ['public', 'orders__t'],
        }],
      },
      {
        operation: 'pull',
        space: 'orders',
        dialect: 'mysql',
        live: true,
        url: 'postgresql://u:p@localhost:5432/app',
      },
      {
        operation: 'pull',
        space: 'orders',
        dialect: 'sqlite',
        live: true,
        url: 'https://example.com/db',
      },
      {
        operation: 'pull',
        space: 'orders',
        dialect: 'mysql',
        live: true,
        url: 'mysql://u:p@localhost:3306/app',
        authToken: 'not-allowed',
      },
      {
        operation: 'push',
        space: 'dbo',
        dialect: 'mssql',
        live: true,
        url: 'Server=localhost,1433;Database=app;',
        schema: mssqlSchema,
      },
    ] as KitRequest[]
  ) {
    assertEquals(await stage(invalid, runner), { status: 'error', code: 'invalid_request' });
  }
});
