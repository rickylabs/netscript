/**
 * MySQL 8.0/8.4 Drizzle schema for the `ns_auth` plugin space.
 *
 * Uses space-prefixed tables (`ns_auth__*`) and `datetime(3)` UTC timestamps.
 *
 * @module
 */

import {
  boolean,
  datetime,
  index,
  type MySqlColumn,
  type MySqlTable,
  mysqlTable,
  text,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core';

const authUsersTable = mysqlTable('ns_auth__auth_users', {
  id: varchar('id', { length: 191 }).primaryKey(),
  name: varchar('name', { length: 255 }).notNull(),
  email: varchar('email', { length: 320 }).notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: datetime('created_at', { fsp: 3 }).notNull().default(new Date(0)),
  updatedAt: datetime('updated_at', { fsp: 3 }).notNull().default(new Date(0)),
});

const authSessionsTable = mysqlTable(
  'ns_auth__auth_sessions',
  {
    id: varchar('id', { length: 191 }).primaryKey(),
    expiresAt: datetime('expires_at', { fsp: 3 }).notNull(),
    token: varchar('token', { length: 191 }).notNull().unique(),
    createdAt: datetime('created_at', { fsp: 3 }).notNull().default(new Date(0)),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull().default(new Date(0)),
    ipAddress: varchar('ip_address', { length: 255 }),
    userAgent: text('user_agent'),
    userId: varchar('user_id', { length: 191 })
      .notNull()
      .references(() => authUsersTable.id, { onDelete: 'cascade' }),
  },
  (table) => [index('ns_auth__auth_sessions_user_id_idx').on(table.userId)],
);

const authAccountsTable = mysqlTable(
  'ns_auth__auth_accounts',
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
    accessTokenExpiresAt: datetime('access_token_expires_at', { fsp: 3 }),
    refreshTokenExpiresAt: datetime('refresh_token_expires_at', { fsp: 3 }),
    scope: text('scope'),
    password: text('password'),
    createdAt: datetime('created_at', { fsp: 3 }).notNull().default(new Date(0)),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull().default(new Date(0)),
  },
  (table) => [
    uniqueIndex('ns_auth__auth_accounts_provider_account').on(table.providerId, table.accountId),
    index('ns_auth__auth_accounts_user_id_idx').on(table.userId),
  ],
);

const authVerificationsTable = mysqlTable(
  'ns_auth__auth_verifications',
  {
    id: varchar('id', { length: 191 }).primaryKey(),
    identifier: varchar('identifier', { length: 255 }).notNull(),
    value: text('value').notNull(),
    expiresAt: datetime('expires_at', { fsp: 3 }).notNull(),
    createdAt: datetime('created_at', { fsp: 3 }).notNull().default(new Date(0)),
    updatedAt: datetime('updated_at', { fsp: 3 }).notNull().default(new Date(0)),
  },
  (table) => [index('ns_auth__auth_verifications_identifier_idx').on(table.identifier)],
);

/** Typed Drizzle table shape for `ns_auth__auth_users`. */
export interface AuthUsersTable extends MySqlTable {
  readonly id: MySqlColumn;
  readonly name: MySqlColumn;
  readonly email: MySqlColumn;
  readonly emailVerified: MySqlColumn;
  readonly image: MySqlColumn;
  readonly createdAt: MySqlColumn;
  readonly updatedAt: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_auth__auth_sessions`. */
export interface AuthSessionsTable extends MySqlTable {
  readonly id: MySqlColumn;
  readonly expiresAt: MySqlColumn;
  readonly token: MySqlColumn;
  readonly createdAt: MySqlColumn;
  readonly updatedAt: MySqlColumn;
  readonly ipAddress: MySqlColumn;
  readonly userAgent: MySqlColumn;
  readonly userId: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_auth__auth_accounts`. */
export interface AuthAccountsTable extends MySqlTable {
  readonly id: MySqlColumn;
  readonly accountId: MySqlColumn;
  readonly providerId: MySqlColumn;
  readonly userId: MySqlColumn;
  readonly accessToken: MySqlColumn;
  readonly refreshToken: MySqlColumn;
  readonly idToken: MySqlColumn;
  readonly accessTokenExpiresAt: MySqlColumn;
  readonly refreshTokenExpiresAt: MySqlColumn;
  readonly scope: MySqlColumn;
  readonly password: MySqlColumn;
  readonly createdAt: MySqlColumn;
  readonly updatedAt: MySqlColumn;
}

/** Typed Drizzle table shape for `ns_auth__auth_verifications`. */
export interface AuthVerificationsTable extends MySqlTable {
  readonly id: MySqlColumn;
  readonly identifier: MySqlColumn;
  readonly value: MySqlColumn;
  readonly expiresAt: MySqlColumn;
  readonly createdAt: MySqlColumn;
  readonly updatedAt: MySqlColumn;
}

/** Better Auth user record stored in `ns_auth__auth_users`. */
export const authUsers: AuthUsersTable = authUsersTable;

/** Better Auth session record stored in `ns_auth__auth_sessions`. */
export const authSessions: AuthSessionsTable = authSessionsTable;

/** Better Auth OAuth / credential account record stored in `ns_auth__auth_accounts`. */
export const authAccounts: AuthAccountsTable = authAccountsTable;

/** Better Auth verification token record stored in `ns_auth__auth_verifications`. */
export const authVerifications: AuthVerificationsTable = authVerificationsTable;
