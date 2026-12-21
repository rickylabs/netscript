import { assertEquals, assertThrows } from '@std/assert';
import { integer, pgSchema } from 'drizzle-orm/pg-core';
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
