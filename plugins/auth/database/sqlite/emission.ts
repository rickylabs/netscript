/**
 * Authoritative build-time emission specification for the SQLite and Turso `ns_auth` space.
 *
 * @module
 */

import type { SpaceEmission } from '@netscript/database-drizzle/control-plane';

const NS_AUTH_SQLITE_INIT_SQL = `
CREATE TABLE IF NOT EXISTS "ns_auth__auth_users" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "email" text NOT NULL UNIQUE,
  "email_verified" integer NOT NULL DEFAULT 0,
  "image" text,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL
);
CREATE TABLE IF NOT EXISTS "ns_auth__auth_sessions" (
  "id" text PRIMARY KEY NOT NULL,
  "expires_at" integer NOT NULL,
  "token" text NOT NULL UNIQUE,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL,
  "ip_address" text,
  "user_agent" text,
  "user_id" text NOT NULL REFERENCES "ns_auth__auth_users"("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "ns_auth__auth_sessions_user_id_idx" ON "ns_auth__auth_sessions" ("user_id");
CREATE TABLE IF NOT EXISTS "ns_auth__auth_accounts" (
  "id" text PRIMARY KEY NOT NULL,
  "account_id" text NOT NULL,
  "provider_id" text NOT NULL,
  "user_id" text NOT NULL REFERENCES "ns_auth__auth_users"("id") ON DELETE CASCADE,
  "access_token" text,
  "refresh_token" text,
  "id_token" text,
  "access_token_expires_at" integer,
  "refresh_token_expires_at" integer,
  "scope" text,
  "password" text,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "ns_auth__auth_accounts_provider_account" ON "ns_auth__auth_accounts" ("provider_id", "account_id");
CREATE INDEX IF NOT EXISTS "ns_auth__auth_accounts_user_id_idx" ON "ns_auth__auth_accounts" ("user_id");
CREATE TABLE IF NOT EXISTS "ns_auth__auth_verifications" (
  "id" text PRIMARY KEY NOT NULL,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expires_at" integer NOT NULL,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL
);
CREATE INDEX IF NOT EXISTS "ns_auth__auth_verifications_identifier_idx" ON "ns_auth__auth_verifications" ("identifier");
`;

/** Authoritative `emitSpace` specification for `ns_auth` on SQLite and Turso. */
export const nsAuthSqliteSpaceEmission: SpaceEmission = Object.freeze<SpaceEmission>({
  id: 'ns_auth',
  dialect: 'sqlite',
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
  migrations: [{ id: '0001_init', sql: NS_AUTH_SQLITE_INIT_SQL }],
});
