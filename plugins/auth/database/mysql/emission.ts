/**
 * Authoritative build-time emission specification for the MySQL 8 `ns_auth` space.
 *
 * @module
 */

import type { SpaceEmission } from '@netscript/database-drizzle/control-plane';

const NS_AUTH_MYSQL_INIT_SQL = `
CREATE TABLE IF NOT EXISTS \`ns_auth__auth_users\` (
  \`id\` varchar(191) NOT NULL PRIMARY KEY,
  \`name\` varchar(255) NOT NULL,
  \`email\` varchar(320) NOT NULL UNIQUE,
  \`email_verified\` tinyint(1) NOT NULL DEFAULT 0,
  \`image\` text,
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS \`ns_auth__auth_sessions\` (
  \`id\` varchar(191) NOT NULL PRIMARY KEY,
  \`expires_at\` datetime(3) NOT NULL,
  \`token\` varchar(191) NOT NULL UNIQUE,
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`ip_address\` varchar(255),
  \`user_agent\` text,
  \`user_id\` varchar(191) NOT NULL,
  KEY \`ns_auth__auth_sessions_user_id_idx\` (\`user_id\`),
  CONSTRAINT \`ns_auth__auth_sessions_user_fk\` FOREIGN KEY (\`user_id\`) REFERENCES \`ns_auth__auth_users\`(\`id\`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS \`ns_auth__auth_accounts\` (
  \`id\` varchar(191) NOT NULL PRIMARY KEY,
  \`account_id\` varchar(191) NOT NULL,
  \`provider_id\` varchar(191) NOT NULL,
  \`user_id\` varchar(191) NOT NULL,
  \`access_token\` text,
  \`refresh_token\` text,
  \`id_token\` text,
  \`access_token_expires_at\` datetime(3),
  \`refresh_token_expires_at\` datetime(3),
  \`scope\` text,
  \`password\` text,
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY \`ns_auth__auth_accounts_provider_account\` (\`provider_id\`, \`account_id\`),
  KEY \`ns_auth__auth_accounts_user_id_idx\` (\`user_id\`),
  CONSTRAINT \`ns_auth__auth_accounts_user_fk\` FOREIGN KEY (\`user_id\`) REFERENCES \`ns_auth__auth_users\`(\`id\`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE IF NOT EXISTS \`ns_auth__auth_verifications\` (
  \`id\` varchar(191) NOT NULL PRIMARY KEY,
  \`identifier\` varchar(255) NOT NULL,
  \`value\` text NOT NULL,
  \`expires_at\` datetime(3) NOT NULL,
  \`created_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`updated_at\` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY \`ns_auth__auth_verifications_identifier_idx\` (\`identifier\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

/** Authoritative `emitSpace` specification for `ns_auth` on MySQL 8. */
export const nsAuthMysqlSpaceEmission: SpaceEmission = Object.freeze<SpaceEmission>({
  id: 'ns_auth',
  dialect: 'mysql',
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
  migrations: [{ id: '0001_init', sql: NS_AUTH_MYSQL_INIT_SQL }],
});
