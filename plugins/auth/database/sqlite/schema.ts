/**
 * SQLite and Turso Drizzle schema for the `ns_auth` plugin space.
 *
 * Uses space-prefixed tables (`ns_auth__*`), integer epoch-millisecond timestamps
 * (`mode: 'timestamp_ms'`), and integer booleans (`mode: 'boolean'`).
 *
 * @module
 */

import {
  index,
  integer,
  type SQLiteColumn,
  type SQLiteTable,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

const authUsersTable = sqliteTable('ns_auth__auth_users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text('image'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
});

const authSessionsTable = sqliteTable(
  'ns_auth__auth_sessions',
  {
    id: text('id').primaryKey(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    token: text('token').notNull().unique(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => authUsersTable.id, { onDelete: 'cascade' }),
  },
  (table) => [index('ns_auth__auth_sessions_user_id_idx').on(table.userId)],
);

const authAccountsTable = sqliteTable(
  'ns_auth__auth_accounts',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => authUsersTable.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
    refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
    scope: text('scope'),
    password: text('password'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    uniqueIndex('ns_auth__auth_accounts_provider_account').on(table.providerId, table.accountId),
    index('ns_auth__auth_accounts_user_id_idx').on(table.userId),
  ],
);

const authVerificationsTable = sqliteTable(
  'ns_auth__auth_verifications',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('ns_auth__auth_verifications_identifier_idx').on(table.identifier)],
);

/** Typed Drizzle table shape for `ns_auth__auth_users`. */
export interface AuthUsersTable extends SQLiteTable {
  readonly id: SQLiteColumn;
  readonly name: SQLiteColumn;
  readonly email: SQLiteColumn;
  readonly emailVerified: SQLiteColumn;
  readonly image: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly updatedAt: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_auth__auth_sessions`. */
export interface AuthSessionsTable extends SQLiteTable {
  readonly id: SQLiteColumn;
  readonly expiresAt: SQLiteColumn;
  readonly token: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly updatedAt: SQLiteColumn;
  readonly ipAddress: SQLiteColumn;
  readonly userAgent: SQLiteColumn;
  readonly userId: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_auth__auth_accounts`. */
export interface AuthAccountsTable extends SQLiteTable {
  readonly id: SQLiteColumn;
  readonly accountId: SQLiteColumn;
  readonly providerId: SQLiteColumn;
  readonly userId: SQLiteColumn;
  readonly accessToken: SQLiteColumn;
  readonly refreshToken: SQLiteColumn;
  readonly idToken: SQLiteColumn;
  readonly accessTokenExpiresAt: SQLiteColumn;
  readonly refreshTokenExpiresAt: SQLiteColumn;
  readonly scope: SQLiteColumn;
  readonly password: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly updatedAt: SQLiteColumn;
}

/** Typed Drizzle table shape for `ns_auth__auth_verifications`. */
export interface AuthVerificationsTable extends SQLiteTable {
  readonly id: SQLiteColumn;
  readonly identifier: SQLiteColumn;
  readonly value: SQLiteColumn;
  readonly expiresAt: SQLiteColumn;
  readonly createdAt: SQLiteColumn;
  readonly updatedAt: SQLiteColumn;
}

/** Better Auth user record stored in `ns_auth__auth_users`. */
export const authUsers: AuthUsersTable = authUsersTable;

/** Better Auth session record stored in `ns_auth__auth_sessions`. */
export const authSessions: AuthSessionsTable = authSessionsTable;

/** Better Auth OAuth / credential account record stored in `ns_auth__auth_accounts`. */
export const authAccounts: AuthAccountsTable = authAccountsTable;

/** Better Auth verification token record stored in `ns_auth__auth_verifications`. */
export const authVerifications: AuthVerificationsTable = authVerificationsTable;
