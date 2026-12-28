import { assertEquals, assertThrows } from '@std/assert';
import { integer, pgSchema } from 'drizzle-orm/pg-core';
import { integer as sqliteInteger, sqliteTable, sqliteView } from 'drizzle-orm/sqlite-core';
import { z } from 'zod';
import { defineDbSpace, defineView, orderSpaces } from '../mod.ts';

const catalog = pgSchema('catalog');
const items = catalog.table('items', { id: integer().primaryKey() });
const projection = {
  dto: z.object({ id: z.int() }),
  sources: [{ space: 'catalog', table: 'items' }],
  scope: 'public',
} as const;
Deno.test('regular PostgreSQL views require invoker rights and declared sources', () => {
  const binding = catalog.view('list').with({ securityInvoker: true }).as((q) =>
    q.select().from(items)
  );
  const view = defineView(binding, projection);
  const space = defineDbSpace('catalog', { schema: { items, binding }, views: [view] });
  assertEquals(orderSpaces([space])[0].views.length, 1);
  assertEquals(view.dto.parse({ id: 2 }).id, 2);
  assertThrows(() => defineDbSpace('catalog', { schema: { items, binding } }));
  const unsafe = catalog.view('bypass').as((q) => q.select().from(items));
  assertThrows(
    () => defineDbSpace('catalog', { schema: { items }, views: [defineView(unsafe, projection)] }),
    TypeError,
    'invoker',
  );
  assertThrows(
    () => orderSpaces([defineDbSpace('catalog', { schema: {}, views: [view] })]),
    TypeError,
    'source',
  );
});

Deno.test('existing projections and protected materialized views have explicit policy', () => {
  const ext = catalog.view('external', { id: integer() }).existing();
  const existing = defineView(ext, { ...projection, securityInvoker: true, existing: true });
  const mv = catalog.materializedView('total').as((q) => q.select().from(items));
  const policy = {
    ...projection,
    scope: 'cross-tenant',
    materialized: { uniqueIndex: 'total_key' },
  } as const;
  assertThrows(() => defineView(mv, { ...policy, tenantRead: true }));
  assertThrows(() => defineView(mv, { ...policy, materialized: { uniqueIndex: '' } }));
  const views = [existing, defineView(mv, policy)];
  assertEquals(defineDbSpace('catalog', { schema: { items }, views }).views.length, 2);
  assertThrows(() =>
    defineDbSpace('catalog', { schema: { items }, views: [defineView(mv, projection)] })
  );
});

Deno.test('view scopes and source names are validated before registration', () => {
  const binding = catalog.view('list_validated').with({ securityInvoker: true }).as((q) =>
    q.select().from(items)
  );
  assertThrows(
    // @ts-expect-error Exercise a JavaScript caller with an unknown scope.
    () => defineView(binding, { ...projection, scope: 'admin', tenantRead: true }),
    TypeError,
  );
  for (
    const table of ['', 'items\0', 'a'.repeat(64), {
      toString: () => 'items',
    }]
  ) {
    assertThrows(
      // @ts-expect-error Non-string input is also a runtime error.
      () => defineView(binding, { ...projection, sources: [{ space: 'catalog', table }] }),
      TypeError,
    );
  }
  for (const table of ['items; DROP TABLE x', 'bad.name', 'Items']) {
    const view = defineView(binding, { ...projection, sources: [{ space: 'catalog', table }] });
    assertThrows(
      () => defineDbSpace('catalog', { schema: { items }, views: [view] }),
      TypeError,
    );
  }
});

Deno.test('only declared view metadata survives and accessors are read once', () => {
  const mv = catalog.materializedView('totals').as((q) => q.select().from(items));
  let reads = 0;
  const options = {
    ...projection,
    tenantRead: true,
    get scope(): 'public' | 'cross-tenant' {
      return ++reads === 1 ? 'public' : 'cross-tenant';
    },
    toJSON() {
      return 'unexpected';
    },
    ['__proto__']: {},
    stale: true,
    materialized: { uniqueIndex: 'totals_key', stale: true },
  };
  const view = defineView(mv, options);
  assertEquals(reads, 1);
  assertEquals(view.scope, 'public');
  for (const key of ['toJSON', '__proto__', 'stale']) assertEquals(Object.hasOwn(view, key), false);
  assertEquals(view.materialized, { uniqueIndex: 'totals_key' });
});

Deno.test('a SQLite view may refer to a prefixed source on its own space', () => {
  const table = sqliteTable('store__items', { id: sqliteInteger().primaryKey() });
  const binding = sqliteView('store__list').as((q) => q.select().from(table));
  const view = defineView(binding, {
    ...projection,
    sources: [{ space: 'store', table: 'store__items' }],
  });
  const space = defineDbSpace('store', {
    dialect: 'sqlite',
    schema: { table, binding },
    views: [view],
  });
  assertEquals(orderSpaces([space])[0].views[0].sources[0].table, 'store__items');
});
