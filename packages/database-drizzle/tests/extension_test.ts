import { assertEquals, assertThrows } from '@std/assert';
import { sql, type SQLWrapper } from 'drizzle-orm';
import { customType, pgSchema } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { defineDbSpace, pgExtension } from '../mod.ts';

Deno.test('one declaration preserves the custom column, helper and DTO without creating extensions', () => {
  const citext = customType<{ data: string }>({ dataType: () => 'citext' });
  const ext = pgExtension('citext', {
    schema: 'extensions',
    version: '1.6',
    columns: { citext },
    helpers: { equal: (column: SQLWrapper, value: string) => sql<boolean>`${column} = ${value}` },
    dto: z.string(),
    kitFilter: ['citext'],
  });
  const users = pgSchema('accounts').table('users', { email: ext.columns.citext() });
  const condition = ext.helpers.equal(users.email, ext.dto.parse('sample'));
  assertEquals(condition.getSQL(), condition);
  assertEquals(ext.generatesCreateExtension, false);
  assertThrows(() => pgExtension('bad-name', { ...ext }));
  assertThrows(() => defineDbSpace('accounts', { schema: { users }, extensions: [ext, ext] }));
  assertThrows(() =>
    defineDbSpace('accounts', { schema: {}, extensions: [ext], dialect: 'mysql' })
  );
});
