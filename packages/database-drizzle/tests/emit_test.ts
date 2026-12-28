import { assert, assertEquals, assertRejects } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emitSpace, type SpaceEmission, verifyEmission } from '../src/control-plane/mod.ts';
import { migrationDigest } from '../src/migrations/mod.ts';

const sql = "SELECT '` \u0024{example} </script>';\r\nSELECT 2;";
const entry = { id: '0001_init', sql };
const input = {
  id: 'sales',
  dependsOn: ['users', 'catalog'],
  rls: true,
  bindings: true,
  entities: {
    Order: {
      amount: { kind: 'decimal', precision: 9, scale: 2 },
      created: { kind: 'timestamp' },
      payload: { kind: 'object', fields: { expiry: { kind: 'date' } } },
    },
    Item: { id: { kind: 'integer' }, due: { kind: 'date', optional: true, nullable: true } },
  },
  migrations: [entry],
} as const satisfies SpaceEmission;

Deno.test('emission is canonical, detects drift in all files and captures input before hashing', async () => {
  const mutable = structuredClone({ ...input, migrations: [{ ...entry, sql }] });
  const pending = emitSpace(mutable);
  mutable.migrations[0].sql = 'edited';
  const files = await pending;
  assertEquals(
    files,
    await emitSpace({
      ...input,
      dependsOn: ['catalog', 'users'],
      entities: { Item: input.entities.Item, Order: input.entities.Order },
      migrations: [{ ...entry, sql: sql.replaceAll('\r\n', '\n') }],
    }),
  );
  assertEquals(files['dto.ts'].match(/^import .*$/gm), ["import { z } from 'zod';"]);
  assert(!files['migrations.generated.ts'].includes('</script>'));
  await verifyEmission(input, files);
  for (const [key, text] of Object.entries(files)) {
    await assertRejects(
      () => verifyEmission(input, { ...files, [key]: text + ' ' }),
      Error,
      'differs',
    );
  }
  await assertRejects(() => verifyEmission(input, JSON.parse('{}')));
  await assertRejects(() => verifyEmission(input, { ...files, ...{ 'extra.ts': 'x' } }));
});

Deno.test('invalid identifiers, reserved spaces and malformed or duplicate migrations fail before emission', async () => {
  const cases: SpaceEmission[] = [
    { ...input, id: 'pg_catalog' },
    { ...input, id: 'bad;' },
    { ...input, dependsOn: ['sales'] },
    { ...input, entities: { 'Unsafe;': input.entities.Item } },
    { ...input, entities: {} },
    { ...input, migrations: [entry, entry] },
    { ...input, migrations: [{ id: '../', sql }] },
    ...['-- empty', 'BEGIN;', 'SELECT $$incomplete'].map((sql) => ({
      ...input,
      migrations: [{ ...entry, sql }],
    })),
  ];
  for (const item of cases) await assertRejects(() => emitSpace(item));
});

Deno.test('isolated consumer imports structural types, schema and digests without any SQL assets', async () => {
  const files = await emitSpace(input);
  const cwd = await Deno.makeTempDir();
  try {
    for (const [file, text] of Object.entries(files)) {
      await Deno.writeTextFile(join(cwd, file), text);
    }
    await Deno.writeTextFile(join(cwd, 'schema.ts'), "export const marker: string='sales';");
    await Deno.writeTextFile(
      join(cwd, 'bindings.ts'),
      'export const extensions: []=[]; export const views: []=[];',
    );
    await Deno.writeTextFile(
      join(cwd, 'consumer.ts'),
      [
        "import {space, type ItemRow, type OrderRow, type OrderDto} from './space.generated.ts';",
        "import { OrderSchema } from './dto.ts';",
        "const date = '2026-12-20T01:02:03.000Z';",
        "const dto:OrderDto = OrderSchema.parse({amount:'1.20',created:date,payload:{expiry:'2026-12-31'}});",
        'const row:OrderRow={...dto,created:new Date(date)};',
        'const item:ItemRow={id:2,due:null};',
        'const marker:string=space.schema.marker;',
        'Deno.stdout.writeSync(new TextEncoder().encode(JSON.stringify({marker,dto,created:row.created,item,id:space.id,rls:space.rls,dependencies:space.dependsOn,steps:space.migrations})));',
      ].join('\n'),
    );
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    const run = await new Deno.Command(Deno.execPath(), {
      cwd,
      args: [
        'run',
        '--config',
        join(root, 'packages/database-drizzle/deno.json'),
        '--lock',
        join(root, 'deno.lock'),
        '--frozen',
        '--cached-only',
        '--check',
        '--unstable-kv',
        'consumer.ts',
      ],
    }).output();
    assert(run.success, new TextDecoder().decode(run.stderr));
    const observed = JSON.parse(new TextDecoder().decode(run.stdout));
    assertEquals(observed, {
      marker: 'sales',
      dto: {
        amount: '1.20',
        created: '2026-12-20T01:02:03.000Z',
        payload: { expiry: '2026-12-31' },
      },
      created: '2026-12-20T01:02:03.000Z',
      item: { id: 2, due: null },
      id: 'sales',
      rls: { enabled: true },
      dependencies: ['catalog', 'users'],
      steps: [{ ...entry, sql: sql.replaceAll('\r\n', '\n'), digest: await migrationDigest(sql) }],
    });
  } finally {
    await Deno.remove(cwd, { recursive: true });
  }
});

Deno.test('non-PG emission emits dialect, supports dialect SQL, and refuses rls: true', async () => {
  const triggerSql = 'CREATE TABLE orders__items (id INTEGER PRIMARY KEY);\n' +
    'CREATE TRIGGER orders__items_trg AFTER INSERT ON orders__items BEGIN SELECT 1; END;';
  for (const dialect of ['mysql', 'mssql', 'sqlite', 'turso'] as const) {
    const emitted = await emitSpace({
      id: 'orders',
      dialect,
      bindings: true,
      entities: { Item: { id: { kind: 'integer' } } },
      migrations: [{
        id: '0001_init',
        sql: dialect === 'sqlite' || dialect === 'turso' ? triggerSql : 'SELECT 1;',
      }],
    });
    assert(emitted['space.generated.ts'].includes(`dialect: "${dialect}"`));
    assert(emitted['space.generated.ts'].includes("import { views } from './bindings.ts';"));
    assert(!emitted['space.generated.ts'].includes('extensions'));
    assert(!emitted['space.generated.ts'].includes('rls:'));
    await verifyEmission(
      {
        id: 'orders',
        dialect,
        bindings: true,
        entities: { Item: { id: { kind: 'integer' } } },
        migrations: [{
          id: '0001_init',
          sql: dialect === 'sqlite' || dialect === 'turso' ? triggerSql : 'SELECT 1;',
        }],
      },
      emitted,
    );
    const err = await assertRejects(
      () =>
        emitSpace({
          id: 'orders',
          dialect,
          rls: true,
          entities: { Item: { id: { kind: 'integer' } } },
          migrations: [],
        }),
      DbError,
    );
    assertEquals(err.code, 'db.capability.unsupported');
  }
});
