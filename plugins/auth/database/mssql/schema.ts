/**
 * SQL Server 2022+ Drizzle schema for the `ns_auth` plugin space.
 *
 * Uses native `mssqlSchema('ns_auth')` schema isolation and `datetime2(3)` UTC timestamps.
 *
 * @module
 */

import { sql } from 'drizzle-orm';
import {
  bit,
  datetime2,
  index,
  type MsSqlColumn,
  type MsSqlSchema,
  mssqlSchema,
  type MsSqlTable,
  nvarchar,
  uniqueIndex,
} from 'drizzle-orm/mssql-core';

const nsAuth: MsSqlSchema<'ns_auth'> = mssqlSchema('ns_auth');

const authUsersTable = nsAuth.table('auth_users', {
  id: nvarchar('id', { length: 191 }).primaryKey(),
  name: nvarchar('name', { length: 255 }).notNull(),
  email: nvarchar('email', { length: 320 }).notNull().unique(),
  emailVerified: bit('email_verified').notNull().default(false),
  image: nvarchar('image', { length: 'max' }),
  createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
  updatedAt: datetime2('updated_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
});

const authSessionsTable = nsAuth.table(
  'auth_sessions',
  {
    id: nvarchar('id', { length: 191 }).primaryKey(),
    expiresAt: datetime2('expires_at', { precision: 3 }).notNull(),
    token: nvarchar('token', { length: 191 }).notNull().unique(),
    createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
    updatedAt: datetime2('updated_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
    ipAddress: nvarchar('ip_address', { length: 255 }),
    userAgent: nvarchar('user_agent', { length: 'max' }),
    userId: nvarchar('user_id', { length: 191 })
      .notNull()
      .references(() => authUsersTable.id, { onDelete: 'cascade' }),
  },
  (table) => [index('auth_sessions_user_id_idx').on(table.userId)],
);

const authAccountsTable = nsAuth.table(
  'auth_accounts',
  {
    id: nvarchar('id', { length: 191 }).primaryKey(),
    accountId: nvarchar('account_id', { length: 191 }).notNull(),
    providerId: nvarchar('provider_id', { length: 191 }).notNull(),
    userId: nvarchar('user_id', { length: 191 })
      .notNull()
      .references(() => authUsersTable.id, { onDelete: 'cascade' }),
    accessToken: nvarchar('access_token', { length: 'max' }),
    refreshToken: nvarchar('refresh_token', { length: 'max' }),
    idToken: nvarchar('id_token', { length: 'max' }),
    accessTokenExpiresAt: datetime2('access_token_expires_at', { precision: 3 }),
    refreshTokenExpiresAt: datetime2('refresh_token_expires_at', { precision: 3 }),
    scope: nvarchar('scope', { length: 'max' }),
    password: nvarchar('password', { length: 'max' }),
    createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
    updatedAt: datetime2('updated_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
  },
  (table) => [
    uniqueIndex('auth_accounts_provider_account').on(table.providerId, table.accountId),
    index('auth_accounts_user_id_idx').on(table.userId),
  ],
);

const authVerificationsTable = nsAuth.table(
  'auth_verifications',
  {
    id: nvarchar('id', { length: 191 }).primaryKey(),
    identifier: nvarchar('identifier', { length: 255 }).notNull(),
    value: nvarchar('value', { length: 'max' }).notNull(),
    expiresAt: datetime2('expires_at', { precision: 3 }).notNull(),
    createdAt: datetime2('created_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
    updatedAt: datetime2('updated_at', { precision: 3 }).notNull().default(sql`SYSUTCDATETIME()`),
  },
  (table) => [index('auth_verifications_identifier_idx').on(table.identifier)],
);

/** Typed Drizzle table shape for `[ns_auth].[auth_users]`. */
export interface AuthUsersTable extends MsSqlTable {
  readonly id: MsSqlColumn;
  readonly name: MsSqlColumn;
  readonly email: MsSqlColumn;
  readonly emailVerified: MsSqlColumn;
  readonly image: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
  readonly updatedAt: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_auth].[auth_sessions]`. */
export interface AuthSessionsTable extends MsSqlTable {
  readonly id: MsSqlColumn;
  readonly expiresAt: MsSqlColumn;
  readonly token: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
  readonly updatedAt: MsSqlColumn;
  readonly ipAddress: MsSqlColumn;
  readonly userAgent: MsSqlColumn;
  readonly userId: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_auth].[auth_accounts]`. */
export interface AuthAccountsTable extends MsSqlTable {
  readonly id: MsSqlColumn;
  readonly accountId: MsSqlColumn;
  readonly providerId: MsSqlColumn;
  readonly userId: MsSqlColumn;
  readonly accessToken: MsSqlColumn;
  readonly refreshToken: MsSqlColumn;
  readonly idToken: MsSqlColumn;
  readonly accessTokenExpiresAt: MsSqlColumn;
  readonly refreshTokenExpiresAt: MsSqlColumn;
  readonly scope: MsSqlColumn;
  readonly password: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
  readonly updatedAt: MsSqlColumn;
}

/** Typed Drizzle table shape for `[ns_auth].[auth_verifications]`. */
export interface AuthVerificationsTable extends MsSqlTable {
  readonly id: MsSqlColumn;
  readonly identifier: MsSqlColumn;
  readonly value: MsSqlColumn;
  readonly expiresAt: MsSqlColumn;
  readonly createdAt: MsSqlColumn;
  readonly updatedAt: MsSqlColumn;
}

/** Better Auth user record stored in `[ns_auth].[auth_users]`. */
export const authUsers: AuthUsersTable = authUsersTable;

/** Better Auth session record stored in `[ns_auth].[auth_sessions]`. */
export const authSessions: AuthSessionsTable = authSessionsTable;

/** Better Auth OAuth / credential account record stored in `[ns_auth].[auth_accounts]`. */
export const authAccounts: AuthAccountsTable = authAccountsTable;

/** Better Auth verification token record stored in `[ns_auth].[auth_verifications]`. */
export const authVerifications: AuthVerificationsTable = authVerificationsTable;
