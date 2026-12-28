import { assertEquals, assertMatch, assertNotEquals, assertThrows } from '@std/assert';
import {
  integer,
  jsonb,
  PgDialect,
  pgSchema,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { type CursorOptions, cursorPage } from '../src/dto/mod.ts';

const dialect = new PgDialect();
const items = pgTable('items', {
  id: integer().primaryKey(),
  rank: integer().notNull(),
  label: text().notNull(),
  serial: text().unique().notNull(),
  misc: text(),
  data: jsonb().notNull(),
  at: timestamp('created_at', { precision: 3, withTimezone: true }).notNull(),
});
const spec: CursorOptions = { columns: [items.rank, items.id], direction: 'desc', limit: 2 };

Deno.test('tied rows use an exclusive parameterized tuple in both directions', () => {
  for (const direction of ['asc', 'desc'] as const) {
    const first = cursorPage({ ...spec, direction });
    assertEquals(first.where, undefined);
    assertEquals(first.limit, 2);
    assertEquals(
      first.orderBy.map((sql) => dialect.sqlToQuery(sql).sql),
      ['rank', 'id'].map((name) => `"items"."${name}" ${direction}`),
    );
    const cursor = first.next([22, 11]);
    assertMatch(cursor, /^[\w-]+$/);
    assertNotEquals(cursor, first.next([22, 12]));
    const next = cursorPage({ ...spec, direction, cursor, limit: 1 });
    const query = dialect.sqlToQuery(next.where!);
    assertEquals(
      query.sql,
      `("items"."rank", "items"."id") ${direction === 'desc' ? '<' : '>'} ($1, $2)`,
    );
    assertEquals(query.params, [22, 11]);
    assertEquals(next.limit, 1);
  }
});

Deno.test('UTF-8, timestamps and UUIDs survive column-specific driver binding', () => {
  const label = "鈴木 '50% 😀";
  const stamp = new Date('2026-02-03T04:05:06.789Z');
  const args = { ...spec, columns: [items.label, items.at, items.id] };
  const token = cursorPage(args).next([label, stamp, 0]);
  const query = dialect.sqlToQuery(cursorPage({ ...args, cursor: token }).where!);
  assertEquals(query.sql, '("items"."label", "items"."created_at", "items"."id") < ($1, $2, $3)');
  assertEquals(query.params, [label, stamp.toISOString(), 0]);
  const table = pgTable('uuids', { id: uuid().primaryKey() });
  const key = { ...spec, columns: [table.id] };
  assertThrows(() => cursorPage(key).next(['invalid']), TypeError);
  const id = '10db9359-e0ab-489d-8582-4153799480b3';
  const cursor = cursorPage(key).next([id]);
  assertEquals(dialect.sqlToQuery(cursorPage({ ...key, cursor }).where!).params, [id]);
});

Deno.test('composite keys require all key fields and millisecond ordering matches Date precision', () => {
  const t = pgSchema('orders').table('orders', {
    id: integer().notNull(),
    tenant: integer().notNull(),
    at: timestamp().notNull(),
  }, (t) => [primaryKey({ columns: [t.tenant, t.id] })]);
  assertThrows(() => cursorPage({ ...spec, columns: [t.at, t.id] }), TypeError);
  const args = { ...spec, columns: [t.at, t.tenant, t.id] };
  const first = cursorPage(args);
  const cursor = first.next([new Date(0), 1, 1]);
  const where = cursorPage({ ...args, cursor }).where!;
  assertMatch(dialect.sqlToQuery(where).sql, /^\(date_trunc\('milliseconds', /);
  assertMatch(dialect.sqlToQuery(first.orderBy[0]).sql, /^date_trunc\('milliseconds', .*\) desc$/);
});

Deno.test('invalid orders and page sizes fail before the first request', () => {
  const other = pgTable('other', { id: integer().primaryKey() });
  for (
    const columns of [
      [],
      [items.rank],
      [items.id, items.rank],
      [items.misc, items.id],
      [items.id, items.id],
      [items.rank, other.id],
      [items.data, items.id],
    ]
  ) {
    assertThrows(() => cursorPage({ ...spec, columns }), TypeError);
  }
  for (const limit of [0, -1, 1.1, 1001, NaN, Infinity]) {
    assertThrows(() => cursorPage({ ...spec, limit }), TypeError);
  }
  assertThrows(() => cursorPage({ ...spec, direction: 'other' as 'asc' }), TypeError);
  const page = cursorPage({ ...spec, columns: [items.serial] });
  for (const v of ['\0', 'x'.repeat(4096), '\uD800', null, 8]) {
    assertThrows(() => page.next([v]), TypeError);
  }
});

Deno.test('cursor reads reject noncanonical, malformed, oversized or mismatched tokens', () => {
  const first = cursorPage(spec);
  const cursor = first.next([4, 5]);
  const [version, order] = JSON.parse(atob(cursor.replaceAll('-', '+').replaceAll('_', '/')));
  const wrap = (data: unknown) =>
    btoa(JSON.stringify(data)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  for (
    const values of [[1], [1, 2, 3], [1, null], [null, 2], [1, '2'], [1, 1.5], [2 ** 31, 1], [
      [1],
      2,
    ]]
  ) {
    assertThrows(() => first.next(values), TypeError);
    assertThrows(() => cursorPage({ ...spec, cursor: wrap([version, order, values]) }), TypeError);
  }
  for (
    const token of [
      '',
      cursor + '=',
      cursor + ' ',
      cursor.slice(1),
      'a'.repeat(4097),
      '_w',
      wrap({}),
      wrap([version + 1, order, [4, 5]]),
      wrap([version, order, [4, 5], true]),
    ]
  ) {
    assertThrows(() => cursorPage({ ...spec, cursor: token }), TypeError);
  }
  const other = pgSchema('archive').table('items', {
    rank: integer().notNull(),
    id: integer().primaryKey(),
  });
  assertThrows(() => cursorPage({ ...spec, cursor, direction: 'asc' }), TypeError);
  assertThrows(() => cursorPage({ ...spec, cursor, columns: [other.rank, other.id] }), TypeError);
  assertThrows(() => cursorPage({ ...spec, cursor, columns: [items.label, items.id] }), TypeError);
});
