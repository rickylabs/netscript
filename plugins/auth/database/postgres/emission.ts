/**
 * Authoritative build-time emission specification for the PostgreSQL 18 `ns_auth` space.
 *
 * Passed to `emitSpace(...)` to generate `dto.ts`, `migrations.generated.ts`, and
 * `space.generated.ts`, and verified in tests via `verifyEmission(...)`.
 *
 * @module
 */

import type { SpaceEmission } from '@netscript/database-drizzle/control-plane';

const NS_AUTH_INIT_SQL = `
CREATE SCHEMA IF NOT EXISTS "ns_auth";
CREATE TABLE IF NOT EXISTS "ns_auth"."auth_users" (
  "id" varchar(191) PRIMARY KEY NOT NULL,
  "name" varchar(255) NOT NULL,
  "email" varchar(320) NOT NULL UNIQUE,
  "email_verified" boolean DEFAULT false NOT NULL,
  "image" text,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "ns_auth"."auth_sessions" (
  "id" varchar(191) PRIMARY KEY NOT NULL,
  "expires_at" timestamptz(3) NOT NULL,
  "token" varchar(191) NOT NULL UNIQUE,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL,
  "ip_address" varchar(255),
  "user_agent" text,
  "user_id" varchar(191) NOT NULL REFERENCES "ns_auth"."auth_users"("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "auth_sessions_user_id_idx" ON "ns_auth"."auth_sessions" ("user_id");
CREATE TABLE IF NOT EXISTS "ns_auth"."auth_accounts" (
  "id" varchar(191) PRIMARY KEY NOT NULL,
  "account_id" varchar(191) NOT NULL,
  "provider_id" varchar(191) NOT NULL,
  "user_id" varchar(191) NOT NULL REFERENCES "ns_auth"."auth_users"("id") ON DELETE CASCADE,
  "access_token" text,
  "refresh_token" text,
  "id_token" text,
  "access_token_expires_at" timestamptz(3),
  "refresh_token_expires_at" timestamptz(3),
  "scope" text,
  "password" text,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "auth_accounts_provider_account" ON "ns_auth"."auth_accounts" ("provider_id", "account_id");
CREATE INDEX IF NOT EXISTS "auth_accounts_user_id_idx" ON "ns_auth"."auth_accounts" ("user_id");
CREATE TABLE IF NOT EXISTS "ns_auth"."auth_verifications" (
  "id" varchar(191) PRIMARY KEY NOT NULL,
  "identifier" varchar(255) NOT NULL,
  "value" text NOT NULL,
  "expires_at" timestamptz(3) NOT NULL,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL,
  "updated_at" timestamptz(3) DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "auth_verifications_identifier_idx" ON "ns_auth"."auth_verifications" ("identifier");
`;

/** Authoritative W2 `emitSpace` specification for `ns_auth` on PostgreSQL 18. */
export const nsAuthSpaceEmission: SpaceEmission = Object.freeze<SpaceEmission>({
  id: 'ns_auth',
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
  migrations: [{ id: '0001_init', sql: NS_AUTH_INIT_SQL }],
});
