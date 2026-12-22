/**
 * Database hosting configuration schemas and contracts for Aspire `appsettings.json`.
 *
 * @module
 */

import { z } from 'zod';
import { type AspireSchema, type BaseEntry, BaseEntryFields } from './base-config.ts';

const ENV_VAR_NAME_PATTERN = /^[A-Z_][A-Z0-9_]*$/;
const PG_IDENTIFIER_PATTERN = /^[a-z_][a-z0-9_-]{0,62}$/i;

/** Database engine variants supported by Aspire hosting integrations. */
export type DatabaseEngine = 'Postgres' | 'Mssql' | 'Mysql' | 'Sqlite' | 'Turso';

/** Database provisioning mode variants. */
export type DatabaseMode = 'Container' | 'External' | 'Local' | 'Sync';

/** AppHost automatic migration policy for a database target. */
export type DatabaseAutoMigratePolicy = 'on-start' | 'watch' | 'explicit' | 'off';

/** AppHost automatic seed policy for a database target. */
export type DatabaseAutoSeedPolicy = 'on-empty' | 'manual';

/** Optional explicit-start Studio tool configured for a PostgreSQL target. */
export type DatabaseStudioTool = 'pgweb' | 'drizzle-studio' | 'none';

/** Allowlisted PostgreSQL extension entry installed by migrations. */
export interface ApprovedExtensionEntry {
  /** PostgreSQL extension name (for example `pgcrypto` or `vector`). */
  readonly name: string;
  /** Optional exact extension version pin. */
  readonly version?: string;
  /** Optional target schema for extension installation. */
  readonly schema?: string;
}

/** Embedded-replica synchronization policy for Turso `Mode: 'Sync'` targets. */
export interface DatabaseSyncConfig {
  /** Synchronization trigger policy. */
  readonly On: 'start' | 'interval' | 'manual';
  /** Polling interval in seconds when `On` is `'interval'`. */
  readonly IntervalSeconds?: number;
}

/** Database resource entry. */
export interface DatabaseEntry extends BaseEntry {
  /** Database engine. */
  Engine: DatabaseEngine;
  /** Resource provisioning mode. Defaults to container mode for server engines when omitted. */
  Mode?: DatabaseMode;
  /** Optional container image tag. */
  ImageTag?: string;
  /** Database name. */
  DatabaseName?: string;
  /** Persistent data path. */
  DataPath?: string;
  /** TCP port exposed by the database. */
  Port?: number;
  /** Whether the database should use persistent storage. */
  Persistent: boolean;
  /** AppHost automatic migration policy. */
  AutoMigrate?: DatabaseAutoMigratePolicy;
  /** AppHost automatic seed policy (`on-empty` runs idempotently on non-CI/non-prod startups). */
  AutoSeed?: DatabaseAutoSeedPolicy;
  /** PostgreSQL extensions approved for migration-time installation. */
  ApprovedExtensions?: readonly ApprovedExtensionEntry[];
  /** Environment variable holding the remote sync URL for Turso `Mode: 'Sync'`. */
  SyncUrlEnv?: string;
  /** Environment variable holding the auth token for Turso `Mode: 'Sync' | 'External'`. */
  AuthTokenEnv?: string;
  /** Synchronization cadence for Turso embedded replicas (`Mode: 'Sync'`). */
  Sync?: DatabaseSyncConfig;
  /** Count of CDC projections backed by logical replication on PostgreSQL. */
  CdcProjections?: number;
  /** Whether the AppHost wires role-scoped runtime connection strings (`Postgres`, `Mysql`, `Mssql`). */
  RoleScoped?: boolean;
  /** Explicit-start Studio tool override for PostgreSQL targets. */
  Studio?: DatabaseStudioTool;
}

const DatabaseEngineZod = z.enum(['Postgres', 'Mssql', 'Mysql', 'Sqlite', 'Turso']).meta({
  title: 'DatabaseEngine',
  description: 'Supported database engine types',
});
/** Database engine schema. */
export const DatabaseEngineSchema: AspireSchema<DatabaseEngine> = DatabaseEngineZod;

const DatabaseModeZod = z.enum(['Container', 'External', 'Local', 'Sync']).meta({
  title: 'DatabaseMode',
  description: 'Database provisioning mode: Container, External, Local, or Sync',
});
/** Database provisioning mode schema. */
export const DatabaseModeSchema: AspireSchema<DatabaseMode> = DatabaseModeZod;

const DatabaseAutoMigratePolicyZod = z.enum(['on-start', 'watch', 'explicit', 'off']).meta({
  title: 'DatabaseAutoMigratePolicy',
  description: 'AppHost automatic migration policy: on-start, watch, explicit, or off',
});
/** Automatic migration policy schema. */
export const DatabaseAutoMigratePolicySchema: AspireSchema<DatabaseAutoMigratePolicy> =
  DatabaseAutoMigratePolicyZod;

const DatabaseAutoSeedPolicyZod = z.enum(['on-empty', 'manual']).meta({
  title: 'DatabaseAutoSeedPolicy',
  description: 'AppHost automatic seed policy: on-empty or manual',
});
/** Automatic seed policy schema. */
export const DatabaseAutoSeedPolicySchema: AspireSchema<DatabaseAutoSeedPolicy> =
  DatabaseAutoSeedPolicyZod;

const DatabaseStudioToolZod = z.enum(['pgweb', 'drizzle-studio', 'none']).meta({
  title: 'DatabaseStudioTool',
  description: 'Explicit-start Studio tool for PostgreSQL: pgweb, drizzle-studio, or none',
});
/** Studio tool schema. */
export const DatabaseStudioToolSchema: AspireSchema<DatabaseStudioTool> = DatabaseStudioToolZod;

const ApprovedExtensionEntryZod = z.object({
  name: z.string().regex(
    PG_IDENTIFIER_PATTERN,
    'Extension name must be a valid PostgreSQL identifier',
  ),
  version: z.string().min(1).optional(),
  schema: z.string().regex(
    PG_IDENTIFIER_PATTERN,
    'Extension schema must be a valid PostgreSQL identifier',
  ).optional(),
}).meta({
  title: 'ApprovedExtensionEntry',
  description: 'Allowlisted PostgreSQL extension entry',
});
/** Approved PostgreSQL extension entry schema. */
export const ApprovedExtensionEntrySchema: AspireSchema<ApprovedExtensionEntry> =
  ApprovedExtensionEntryZod;

const DatabaseSyncConfigZod = z.object({
  On: z.enum(['start', 'interval', 'manual']),
  IntervalSeconds: z.number().int().positive().optional(),
}).superRefine((sync, ctx) => {
  if (sync.On === 'interval' && sync.IntervalSeconds === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['IntervalSeconds'],
      message: 'Sync.IntervalSeconds is required when Sync.On is "interval".',
    });
  }
  if (sync.On !== 'interval' && sync.IntervalSeconds !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['IntervalSeconds'],
      message: 'Sync.IntervalSeconds is only valid when Sync.On is "interval".',
    });
  }
}).meta({
  title: 'DatabaseSyncConfig',
  description: 'Synchronization policy for Turso embedded replicas',
});
/** Turso sync configuration schema. */
export const DatabaseSyncConfigSchema: AspireSchema<DatabaseSyncConfig> = DatabaseSyncConfigZod;

/** Database entry Zod schema with engine and mode cross-field validation. */
export const DatabaseEntryZod: z.ZodType<DatabaseEntry> = z.object({
  ...BaseEntryFields,
  Engine: DatabaseEngineZod,
  Mode: DatabaseModeZod.optional(),
  ImageTag: z.string().optional(),
  DatabaseName: z.string().optional(),
  DataPath: z.string().optional(),
  Port: z.number().int().positive().optional(),
  Persistent: z.boolean().default(false),
  AutoMigrate: DatabaseAutoMigratePolicyZod.optional(),
  AutoSeed: DatabaseAutoSeedPolicyZod.optional(),
  ApprovedExtensions: z.array(ApprovedExtensionEntryZod).optional(),
  SyncUrlEnv: z.string().regex(
    ENV_VAR_NAME_PATTERN,
    'SyncUrlEnv must be an uppercase environment variable name (e.g. TURSO_DATABASE_URL)',
  ).optional(),
  AuthTokenEnv: z.string().regex(
    ENV_VAR_NAME_PATTERN,
    'AuthTokenEnv must be an uppercase environment variable name (e.g. TURSO_AUTH_TOKEN)',
  ).optional(),
  Sync: DatabaseSyncConfigZod.optional(),
  CdcProjections: z.number().int().nonnegative().optional(),
  RoleScoped: z.boolean().optional(),
  Studio: DatabaseStudioToolZod.optional(),
}).superRefine((entry, ctx) => {
  const effectiveMode: DatabaseMode = entry.Mode ??
    (entry.Engine === 'Turso' || entry.Engine === 'Sqlite' ? 'Local' : 'Container');

  if (entry.Engine === 'Turso' && effectiveMode === 'Container') {
    ctx.addIssue({
      code: 'custom',
      path: ['Mode'],
      message: 'Mode "Container" is not valid for Engine "Turso" (valid: Local, Sync, External).',
    });
  }
  if (effectiveMode === 'Local' && entry.Engine !== 'Sqlite' && entry.Engine !== 'Turso') {
    ctx.addIssue({
      code: 'custom',
      path: ['Mode'],
      message: `Mode "Local" is not valid for Engine "${entry.Engine}" (only Sqlite and Turso).`,
    });
  }
  if (effectiveMode === 'Sync' && entry.Engine !== 'Turso') {
    ctx.addIssue({
      code: 'custom',
      path: ['Mode'],
      message: `Mode "Sync" is only valid for Engine "Turso" (got "${entry.Engine}").`,
    });
  }
  if (entry.Engine !== 'Postgres') {
    for (
      const pgOnlyField of [
        'ApprovedExtensions',
        'CdcProjections',
        'Studio',
      ] as const
    ) {
      if (entry[pgOnlyField] !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [pgOnlyField],
          message: `${pgOnlyField} is only valid for Engine "Postgres" (got "${entry.Engine}").`,
        });
      }
    }
  }
  if (
    entry.RoleScoped !== undefined &&
    entry.Engine !== 'Postgres' &&
    entry.Engine !== 'Mysql' &&
    entry.Engine !== 'Mssql'
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['RoleScoped'],
      message:
        `RoleScoped is only valid for Engine "Postgres", "Mysql", or "Mssql" (got "${entry.Engine}").`,
    });
  }
  if (entry.Engine === 'Turso' && effectiveMode === 'Sync') {
    if (!entry.SyncUrlEnv) {
      ctx.addIssue({
        code: 'custom',
        path: ['SyncUrlEnv'],
        message: 'SyncUrlEnv is required when Engine is "Turso" and Mode is "Sync".',
      });
    }
    if (!entry.AuthTokenEnv) {
      ctx.addIssue({
        code: 'custom',
        path: ['AuthTokenEnv'],
        message: 'AuthTokenEnv is required when Engine is "Turso" and Mode is "Sync".',
      });
    }
  }
  if (entry.SyncUrlEnv !== undefined && !(entry.Engine === 'Turso' && effectiveMode === 'Sync')) {
    ctx.addIssue({
      code: 'custom',
      path: ['SyncUrlEnv'],
      message: 'SyncUrlEnv is only valid when Engine is "Turso" and Mode is "Sync".',
    });
  }
  if (entry.Sync !== undefined && !(entry.Engine === 'Turso' && effectiveMode === 'Sync')) {
    ctx.addIssue({
      code: 'custom',
      path: ['Sync'],
      message: 'Sync is only valid when Engine is "Turso" and Mode is "Sync".',
    });
  }
  if (
    entry.AuthTokenEnv !== undefined &&
    !(entry.Engine === 'Turso' && (effectiveMode === 'Sync' || effectiveMode === 'External'))
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['AuthTokenEnv'],
      message:
        'AuthTokenEnv is only valid when Engine is "Turso" and Mode is "Sync" or "External".',
    });
  }
}).meta({ title: 'DatabaseEntry', description: 'Configuration for a database resource' });

/** Database entry schema. */
export const DatabaseEntrySchema: AspireSchema<DatabaseEntry> = DatabaseEntryZod;
