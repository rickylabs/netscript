import { assertEquals, assertThrows } from '@std/assert';
import { integer, pgSchema, pgTable } from 'drizzle-orm/pg-core';
import { index, integer as int, sqliteTable } from 'drizzle-orm/sqlite-core';
import { defineDbSpace, orderSpaces } from '../mod.ts';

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
