/**
 * Authoritative build-time emission specification for the SQL Server 2022 `ns_auth` space.
 *
 * @module
 */

import type { SpaceEmission } from '@netscript/database-drizzle/control-plane';

const NS_AUTH_MSSQL_INIT_SQL = `
IF SCHEMA_ID(N'ns_auth') IS NULL EXEC(N'CREATE SCHEMA [ns_auth]');
IF OBJECT_ID(N'[ns_auth].[auth_users]', N'U') IS NULL
CREATE TABLE [ns_auth].[auth_users] (
  [id] nvarchar(191) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [name] nvarchar(255) NOT NULL,
  [email] nvarchar(320) COLLATE Latin1_General_100_BIN2 NOT NULL UNIQUE,
  [email_verified] bit NOT NULL CONSTRAINT [DF_ns_auth_users_verified] DEFAULT 0,
  [image] nvarchar(max) NULL,
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_auth_users_created] DEFAULT SYSUTCDATETIME(),
  [updated_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_auth_users_updated] DEFAULT SYSUTCDATETIME()
);
IF OBJECT_ID(N'[ns_auth].[auth_sessions]', N'U') IS NULL
CREATE TABLE [ns_auth].[auth_sessions] (
  [id] nvarchar(191) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [expires_at] datetime2(3) NOT NULL,
  [token] nvarchar(191) COLLATE Latin1_General_100_BIN2 NOT NULL UNIQUE,
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_auth_sessions_created] DEFAULT SYSUTCDATETIME(),
  [updated_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_auth_sessions_updated] DEFAULT SYSUTCDATETIME(),
  [ip_address] nvarchar(255) NULL,
  [user_agent] nvarchar(max) NULL,
  [user_id] nvarchar(191) COLLATE Latin1_General_100_BIN2 NOT NULL,
  CONSTRAINT [FK_ns_auth_sessions_user] FOREIGN KEY ([user_id]) REFERENCES [ns_auth].[auth_users]([id]) ON DELETE CASCADE
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'auth_sessions_user_id_idx' AND object_id = OBJECT_ID(N'[ns_auth].[auth_sessions]'))
CREATE INDEX [auth_sessions_user_id_idx] ON [ns_auth].[auth_sessions] ([user_id]);
IF OBJECT_ID(N'[ns_auth].[auth_accounts]', N'U') IS NULL
CREATE TABLE [ns_auth].[auth_accounts] (
  [id] nvarchar(191) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [account_id] nvarchar(191) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [provider_id] nvarchar(191) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [user_id] nvarchar(191) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [access_token] nvarchar(max) NULL,
  [refresh_token] nvarchar(max) NULL,
  [id_token] nvarchar(max) NULL,
  [access_token_expires_at] datetime2(3) NULL,
  [refresh_token_expires_at] datetime2(3) NULL,
  [scope] nvarchar(max) NULL,
  [password] nvarchar(max) NULL,
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_auth_accounts_created] DEFAULT SYSUTCDATETIME(),
  [updated_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_auth_accounts_updated] DEFAULT SYSUTCDATETIME(),
  CONSTRAINT [FK_ns_auth_accounts_user] FOREIGN KEY ([user_id]) REFERENCES [ns_auth].[auth_users]([id]) ON DELETE CASCADE
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'auth_accounts_provider_account' AND object_id = OBJECT_ID(N'[ns_auth].[auth_accounts]'))
CREATE UNIQUE INDEX [auth_accounts_provider_account] ON [ns_auth].[auth_accounts] ([provider_id], [account_id]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'auth_accounts_user_id_idx' AND object_id = OBJECT_ID(N'[ns_auth].[auth_accounts]'))
CREATE INDEX [auth_accounts_user_id_idx] ON [ns_auth].[auth_accounts] ([user_id]);
IF OBJECT_ID(N'[ns_auth].[auth_verifications]', N'U') IS NULL
CREATE TABLE [ns_auth].[auth_verifications] (
  [id] nvarchar(191) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
  [identifier] nvarchar(255) COLLATE Latin1_General_100_BIN2 NOT NULL,
  [value] nvarchar(max) NOT NULL,
  [expires_at] datetime2(3) NOT NULL,
  [created_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_auth_verif_created] DEFAULT SYSUTCDATETIME(),
  [updated_at] datetime2(3) NOT NULL CONSTRAINT [DF_ns_auth_verif_updated] DEFAULT SYSUTCDATETIME()
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'auth_verifications_identifier_idx' AND object_id = OBJECT_ID(N'[ns_auth].[auth_verifications]'))
CREATE INDEX [auth_verifications_identifier_idx] ON [ns_auth].[auth_verifications] ([identifier]);
`;

/** Authoritative `emitSpace` specification for `ns_auth` on SQL Server 2022+. */
export const nsAuthMssqlSpaceEmission: SpaceEmission = Object.freeze<SpaceEmission>({
  id: 'ns_auth',
  dialect: 'mssql',
  dependsOn: [],
  rls: false,
  entities: {
    AuthUser: {
      id: { kind: 'string', min: 1, max: 191 },
      name: { kind: 'string', min: 1, max: 255 },
      email: { kind: 'string', min: 1, max: 320 },
      emailVerified: { kind: 'boolean' },
      image: { kind: 'string', min: 0, max: 4096, nullable: true },
      createdAt: { kind: 'timestamp' },
      updatedAt: { kind: 'timestamp' },
    },
    AuthSession: {
      id: { kind: 'string', min: 1, max: 191 },
      expiresAt: { kind: 'timestamp' },
      token: { kind: 'string', min: 1, max: 191 },
      createdAt: { kind: 'timestamp' },
      updatedAt: { kind: 'timestamp' },
      ipAddress: { kind: 'string', min: 0, max: 255, nullable: true },
      userAgent: { kind: 'string', min: 0, max: 4096, nullable: true },
      userId: { kind: 'string', min: 1, max: 191 },
    },
    AuthAccount: {
      id: { kind: 'string', min: 1, max: 191 },
      accountId: { kind: 'string', min: 1, max: 191 },
      providerId: { kind: 'string', min: 1, max: 191 },
      userId: { kind: 'string', min: 1, max: 191 },
      scope: { kind: 'string', min: 0, max: 2048, nullable: true },
      createdAt: { kind: 'timestamp' },
      updatedAt: { kind: 'timestamp' },
    },
    AuthVerification: {
      id: { kind: 'string', min: 1, max: 191 },
      identifier: { kind: 'string', min: 1, max: 255 },
      value: { kind: 'string', min: 1, max: 4096 },
      expiresAt: { kind: 'timestamp' },
      createdAt: { kind: 'timestamp' },
      updatedAt: { kind: 'timestamp' },
    },
  },
  migrations: [{ id: '0001_init', sql: NS_AUTH_MSSQL_INIT_SQL }],
});
