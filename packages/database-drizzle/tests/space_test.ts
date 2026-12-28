import { assertEquals, assertThrows } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { index as pgIndex, integer, pgSchema, pgTable } from 'drizzle-orm/pg-core';
import { index, integer as int, sqliteTable, unique } from 'drizzle-orm/sqlite-core';
import { defineDbSpace, orderSpaces, pgExtension } from '../mod.ts';

Deno.test('forward references require an explicit dependency and a bound target', () => {
  const parent = pgSchema('people').table('users', { id: integer().primaryKey() });
  const child = pgSchema('catalog').table('items', {
    owner: integer().references(() => parent.id),
  });
  const people = defineDbSpace('people', { schema: { parent } });
  const dependsOn = ['people'];
  const catalog = defineDbSpace('catalog', { schema: { child }, dependsOn });
  dependsOn.pop();
  assertEquals(catalog.schema.child.owner.name, 'owner');
  assertEquals(orderSpaces([catalog, people]).map((s) => s.id), ['people', 'catalog']);
  assertThrows(() => orderSpaces([catalog]));
  assertThrows(
    () => orderSpaces([people, defineDbSpace('catalog', { schema: { child } })]),
    TypeError,
    'foreign key',
  );
  assertThrows(() => orderSpaces([people, people]));
  assertThrows(() => defineDbSpace('people', { schema: { child } }), TypeError, 'outside');
  assertThrows(() =>
    orderSpaces([catalog, defineDbSpace('people', { schema: { parent }, dependsOn: ['catalog'] })])
  );
});

Deno.test('only one adopted space owns public', () => {
  const legacy = pgTable('records', { id: integer() });
  assertThrows(() => defineDbSpace('public', { schema: { legacy } }));
  assertThrows(() => defineDbSpace('legacy', { schema: { legacy } }));
  const a = defineDbSpace('legacy', { schema: { legacy }, adoptPublic: true });
  const b = defineDbSpace('other', { schema: {}, adoptPublic: true });
  assertEquals(orderSpaces([a])[0].namespace, 'public');
  assertThrows(() => orderSpaces([a, b]));
  for (const id of ['ns__bad', '../x', '', 'a'.repeat(64), 'pg_shadow', 'information_schema']) {
    assertThrows(() => defineDbSpace(id, { schema: {} }));
  }
});

Deno.test('an adopted space keeps every name that PostgreSQL accepts between quotes', () => {
  const table = (name: string, key = 'Customer_email_key') =>
    pgTable(name, { id: integer('userId') }, (t) => [pgIndex(key).on(t.id)]);
  const adopt = (name: string, key?: string) =>
    defineDbSpace('public', { schema: { t: table(name, key) }, adoptPublic: true });
  for (const name of ['Customer', 'order lines', '_AToB', 'a"b', 'Größe', 'x'.repeat(63)]) {
    assertEquals(orderSpaces([adopt(name)])[0].namespace, 'public');
    assertEquals(adopt('t', name).id, 'public');
  }
  for (const name of ['', 'a\0b', 'x'.repeat(64), 'ö'.repeat(32)]) {
    assertThrows(() => adopt(name), TypeError, '63 bytes');
    assertThrows(() => adopt('t', name), TypeError, '63 bytes');
  }
  const own = pgSchema('shop').table('Customer', { id: integer() });
  assertThrows(() => defineDbSpace('shop', { schema: { own } }), TypeError, 'lower-case');
});

Deno.test('only an adopted space names unmanaged tables, and none of its own', () => {
  const schema = { t: pgTable('Customer', { id: integer() }) };
  const space = defineDbSpace('public', {
    schema,
    adoptPublic: true,
    unmanagedTables: ['spatial_ref_sys', 'Audit Log'],
  });
  assertEquals(orderSpaces([space])[0].unmanagedTables, ['spatial_ref_sys', 'Audit Log']);
  assertThrows(
    () => defineDbSpace('public', { schema, adoptPublic: true, unmanagedTables: ['Customer'] }),
    TypeError,
    'part of the schema',
  );
  assertThrows(
    () => defineDbSpace('shop', { schema: {}, unmanagedTables: ['x'] }),
    TypeError,
    'adopted',
  );
});

Deno.test('prefixed engines enforce physical names, including indexes and triggers', () => {
  const table = (name: string, key: string) =>
    sqliteTable(name, { id: int() }, (t) => [index(key).on(t.id)]);
  const schema = { items: table('store__items', 'store__idx') };
  const space = defineDbSpace('store', { schema, dialect: 'sqlite', triggers: ['store__new'] });
  assertEquals(space.namespace, 'store__');
  assertThrows(() => defineDbSpace('store', { schema, dialect: 'turso', triggers: ['other'] }));
  assertThrows(() => defineDbSpace('store', { schema, dialect: 'postgres' }));
  assertThrows(() =>
    defineDbSpace('store', { schema: { x: table('store__items', 'idx') }, dialect: 'sqlite' })
  );
  assertThrows(() =>
    defineDbSpace('store', { schema: { x: table('items', 'store__idx') }, dialect: 'sqlite' })
  );
});

Deno.test('composition reads descriptor metadata once and returns only validated snapshots', () => {
  const space = defineDbSpace('catalog', { schema: {} });
  const calls = { namespace: 0, dependsOn: 0, views: 0 };
  const input = {
    ...space,
    get namespace() {
      return ++calls.namespace === 1 ? 'catalog' : 'public';
    },
    get dependsOn() {
      return ++calls.dependsOn === 1 ? [] : ['missing'];
    },
    get views() {
      if (++calls.views !== 1) throw new Error('Read views after validation');
      return [];
    },
    toJSON() {
      return 'unvalidated';
    },
  };
  const [result] = orderSpaces([input]);
  assertEquals(result.namespace, 'catalog');
  assertEquals(result.dependsOn, []);
  assertEquals(result.views, []);
  assertEquals(calls, { namespace: 1, dependsOn: 1, views: 1 });
  assertEquals(Object.isFrozen(result), true);
  assertEquals(Object.hasOwn(result, 'toJSON'), false);
  assertThrows(() => orderSpaces([{ ...space, namespace: 'public' }]), TypeError, 'namespace');
});

Deno.test('adoption only exempts public and requires an explicit boolean', () => {
  for (const id of ['pg_catalog', 'pg_shadow', 'information_schema']) {
    assertThrows(() => defineDbSpace(id, { schema: {}, adoptPublic: true }), TypeError, 'Reserved');
  }
  assertEquals(defineDbSpace('public', { schema: {}, adoptPublic: true }).namespace, 'public');
  // @ts-expect-error Verify the boundary for JavaScript callers.
  assertThrows(() => defineDbSpace('public', { schema: {}, adoptPublic: 'false' }), TypeError);
});

Deno.test('invalid schema inputs cannot turn into empty spaces', () => {
  for (const schema of [undefined, null, 42, 'text', [], false]) {
    // @ts-expect-error The runtime must reject malformed untyped metadata.
    assertThrows(() => defineDbSpace('catalog', { schema }), TypeError, 'schema');
  }
});

Deno.test('physical names are validated without coercion', () => {
  let calls = 0;
  const fake = {
    toString() {
      calls++;
      return 'store__valid';
    },
  };
  for (const dialect of ['postgres', 'mssql', 'mysql', 'sqlite', 'turso'] as const) {
    assertThrows(
      // @ts-expect-error Deliberately pass a nonstring physical name.
      () => defineDbSpace('store', { dialect, schema: {}, triggers: [fake] }),
      TypeError,
    );
  }
  assertEquals(calls, 0);
});

Deno.test('choose the smallest available ID after every dependency is satisfied', () => {
  const a = defineDbSpace('a', { schema: {} });
  const b = defineDbSpace('b', { schema: {}, dependsOn: ['a'] });
  const c = defineDbSpace('c', { schema: {} });
  assertEquals(orderSpaces([c, b, a]).map((space) => space.id), ['a', 'b', 'c']);
});

Deno.test('prefixed spaces also validate named unique constraints and unique columns', () => {
  const pair = sqliteTable('store__pair', { left: int(), right: int() }, (t) => [
    unique('outside').on(t.left, t.right),
  ]);
  const item = sqliteTable('store__item', { number: int().unique('outside') });
  for (const table of [pair, item]) {
    assertThrows(
      () => defineDbSpace('store', { dialect: 'sqlite', schema: { table } }),
      TypeError,
      'scoped',
    );
  }
  const good = sqliteTable('store__valid', { number: int().unique('store__number') });
  assertEquals(defineDbSpace('store', { dialect: 'turso', schema: { good } }).namespace, 'store__');
});

Deno.test('space flags and nested options come from one snapshot', () => {
  let adoptionReads = 0;
  let rlsReads = 0;
  const options = {
    schema: {},
    get adoptPublic() {
      return ++adoptionReads === 1;
    },
    get rls() {
      return { enabled: ++rlsReads === 1, extra: true };
    },
    migrations: [{ id: '001', sql: 'select 1', digest: '0'.repeat(64), extra: true }],
  };
  const space = defineDbSpace('legacy', options);
  assertEquals(space.namespace, 'public');
  assertEquals(space.adoptPublic, true);
  assertEquals(space.rls, { enabled: true });
  assertEquals(Object.hasOwn(space.migrations[0], 'extra'), false);
  assertEquals([adoptionReads, rlsReads], [1, 1]);
});

Deno.test('PG-only space policies throw DbError(db.capability.unsupported) on non-PG dialects', () => {
  const ext = pgExtension('citext', {
    schema: 'extensions',
    version: '1.6',
    columns: {},
    helpers: {},
    dto: {},
    kitFilter: ['citext'],
  });
  for (const dialect of ['mysql', 'mssql', 'sqlite', 'turso'] as const) {
    for (
      const options of [
        { schema: {}, dialect, rls: { enabled: true } },
        { schema: {}, dialect, adoptPublic: true },
        { schema: {}, dialect, extensions: [ext] },
      ]
    ) {
      const err = assertThrows(() => defineDbSpace('orders', options), DbError);
      assertEquals(err.code, 'db.capability.unsupported');
      assertEquals(err.space, 'orders');
    }
  }
});
