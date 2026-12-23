import { sql } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
export { and, eq, isNull, lte } from 'drizzle-orm';

export const members = sqliteTable('app__members', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  status: text('status').default('active').notNull(),
  createdAt: text('created_at').default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`).notNull(),
  email: text('email').default('').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .default(new Date(0))
    .notNull()
    .$defaultFn(() => new Date()),
});

export const invitations = sqliteTable('app__invitations', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  email: text('email').notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
  expiredAt: integer('expired_at', { mode: 'timestamp_ms' }),
  bounceReason: text('bounce_reason'),
});
