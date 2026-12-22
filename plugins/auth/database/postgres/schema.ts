/**
 * PostgreSQL 18 Drizzle schema for the `ns_auth` plugin space.
 *
 * @module
 */

import {
  boolean,
  index,
  type PgColumn,
  type PgSchema,
  pgSchema,
  type PgTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

const nsAuth: PgSchema<'ns_auth'> = pgSchema('ns_auth');

const authUsersTable = nsAuth.table('auth_users', {
  id: varchar('id', { length: 191 }).primaryKey(),
  name: varchar('name', { length: 255 }).notNull(),
  email: varchar('email', { length: 320 }).notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
});

const authSessionsTable = nsAuth.table(
  'auth_sessions',
  {
    id: varchar('id', { length: 191 }).primaryKey(),
    expiresAt: timestamp('expires_at', { withTimezone: true, precision: 3 }).notNull(),
    token: varchar('token', { length: 191 }).notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    ipAddress: varchar('ip_address', { length: 255 }),
    userAgent: text('user_agent'),
    userId: varchar('user_id', { length: 191 })
      .notNull()
      .references(() => authUsersTable.id, { onDelete: 'cascade' }),
  },
  (table) => [index('auth_sessions_user_id_idx').on(table.userId)],
);

const authAccountsTable = nsAuth.table(
  'auth_accounts',
  {
    id: varchar('id', { length: 191 }).primaryKey(),
    accountId: varchar('account_id', { length: 191 }).notNull(),
    providerId: varchar('provider_id', { length: 191 }).notNull(),
    userId: varchar('user_id', { length: 191 })
      .notNull()
      .references(() => authUsersTable.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', {
      withTimezone: true,
      precision: 3,
    }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', {
      withTimezone: true,
      precision: 3,
    }),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('auth_accounts_provider_account').on(table.providerId, table.accountId),
    index('auth_accounts_user_id_idx').on(table.userId),
  ],
);

const authVerificationsTable = nsAuth.table(
  'auth_verifications',
  {
    id: varchar('id', { length: 191 }).primaryKey(),
    identifier: varchar('identifier', { length: 255 }).notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, precision: 3 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (table) => [index('auth_verifications_identifier_idx').on(table.identifier)],
);

/** Typed Drizzle table shape for `ns_auth.auth_users`. */
export interface AuthUsersTable extends PgTable {
  readonly id: PgColumn;
  readonly name: PgColumn;
  readonly email: PgColumn;
  readonly emailVerified: PgColumn;
  readonly image: PgColumn;
  readonly createdAt: PgColumn;
  readonly updatedAt: PgColumn;
}

/** Typed Drizzle table shape for `ns_auth.auth_sessions`. */
export interface AuthSessionsTable extends PgTable {
  readonly id: PgColumn;
  readonly expiresAt: PgColumn;
  readonly token: PgColumn;
  readonly createdAt: PgColumn;
  readonly updatedAt: PgColumn;
  readonly ipAddress: PgColumn;
  readonly userAgent: PgColumn;
  readonly userId: PgColumn;
}

/** Typed Drizzle table shape for `ns_auth.auth_accounts`. */
export interface AuthAccountsTable extends PgTable {
  readonly id: PgColumn;
  readonly accountId: PgColumn;
  readonly providerId: PgColumn;
  readonly userId: PgColumn;
  readonly accessToken: PgColumn;
  readonly refreshToken: PgColumn;
  readonly idToken: PgColumn;
  readonly accessTokenExpiresAt: PgColumn;
  readonly refreshTokenExpiresAt: PgColumn;
  readonly scope: PgColumn;
  readonly password: PgColumn;
  readonly createdAt: PgColumn;
  readonly updatedAt: PgColumn;
}

/** Typed Drizzle table shape for `ns_auth.auth_verifications`. */
export interface AuthVerificationsTable extends PgTable {
  readonly id: PgColumn;
  readonly identifier: PgColumn;
  readonly value: PgColumn;
  readonly expiresAt: PgColumn;
  readonly createdAt: PgColumn;
  readonly updatedAt: PgColumn;
}

/** Better Auth user record stored in `ns_auth.auth_users`. */
export const authUsers: AuthUsersTable = authUsersTable;

/** Better Auth session record stored in `ns_auth.auth_sessions`. */
export const authSessions: AuthSessionsTable = authSessionsTable;

/** Better Auth OAuth / credential account record stored in `ns_auth.auth_accounts`. */
export const authAccounts: AuthAccountsTable = authAccountsTable;

/** Better Auth verification token record stored in `ns_auth.auth_verifications`. */
export const authVerifications: AuthVerificationsTable = authVerificationsTable;
