/**
 * @module
 *
 * Shared option interfaces and result types for the CLI helpers generator.
 * Each generator function receives a narrow slice of the parsed config
 * via these option types — enabling isolated testing and clear contracts.
 */

import type {
  AppEntry,
  BackgroundProcessorEntry,
  CacheEntry,
  DatabaseEntry,
  DenoDefaults,
  NetScriptConfig,
  PluginEntry,
  ServiceEntry,
  ToolEntry,
} from '@netscript/aspire/types';
import type { DatabaseDriver } from '../../../domain/db-engine.ts';

/** A generated file with its relative output path and content. */
export interface GeneratedFile {
  /** Relative path from the output root (e.g., ".helpers/index.mts"). */
  readonly path: string;
  /** Full file content as a string. */
  readonly content: string;
}

/** Top-level options for the helpers generator orchestrator. */
export interface HelpersGeneratorOptions {
  /** Parsed NetScript config (from parseAppSettings). */
  readonly config: NetScriptConfig;
  /** Path to appsettings.json relative to workspace root. */
  readonly configPath?: string;
  /** Whether to generate the apphost.mts entry point (default: true). */
  readonly generateAppHost?: boolean;
  /** Optional explicit driver family override (`'drizzle'` omits `--allow-ffi` on SQLite). */
  readonly databaseDriver?: DatabaseDriver;
}

/** Options for config-schema.mts generation. */
export interface ConfigSchemaOptions {
  readonly services: Record<string, ServiceEntry>;
  readonly apps: Record<string, AppEntry>;
  readonly plugins: Record<string, PluginEntry>;
  readonly backgroundProcessors: Record<string, BackgroundProcessorEntry>;
  readonly databases: Record<string, DatabaseEntry>;
  readonly caches: Record<string, CacheEntry>;
  readonly tools: Record<string, ToolEntry>;
}

/** Options for register-infrastructure.mts generation. */
export interface RegisterInfrastructureOptions {
  readonly databases: Record<string, DatabaseEntry>;
  readonly caches: Record<string, CacheEntry>;
  readonly primaryDatabase?: string;
  readonly primaryCache?: string;
  /** True when legacy `NetScript.Tools['prisma-studio']` is configured, suppressing default PgWeb. */
  readonly hasLegacyPrismaStudio?: boolean;
}

/** Options for db-cli-mode.mts generation. */
export interface DbCliModeOptions {
  readonly databases: Record<string, DatabaseEntry>;
}

/** Options for register-services.mts generation. */
export interface RegisterServicesOptions {
  readonly services: Record<string, ServiceEntry>;
  readonly version: string;
  readonly denoDefaults: DenoDefaults;
  /** Selected primary database engine, used for engine-required runtime permissions. */
  readonly databaseEngine?: DatabaseEntry['Engine'];
  /** Provisioning mode for the primary database (`Local`, `Sync`, `External`, `Container`). */
  readonly databaseMode?: DatabaseEntry['Mode'];
  /** Active database driver family (`'prisma'` vs `'drizzle'`). */
  readonly databaseDriver?: DatabaseDriver;
  /** Scoped write directories required for file-backed SQLite / Turso targets. */
  readonly databaseWritePaths?: readonly string[];
}

/** Options for register-plugins.mts generation. */
export interface RegisterPluginsOptions {
  readonly plugins: Record<string, PluginEntry>;
  readonly version: string;
  readonly denoDefaults: DenoDefaults;
  /** Selected primary database engine, used for engine-required runtime permissions. */
  readonly databaseEngine?: DatabaseEntry['Engine'];
  /** Provisioning mode for the primary database (`Local`, `Sync`, `External`, `Container`). */
  readonly databaseMode?: DatabaseEntry['Mode'];
  /** Active database driver family (`'prisma'` vs `'drizzle'`). */
  readonly databaseDriver?: DatabaseDriver;
  /** Scoped write directories required for file-backed SQLite / Turso targets. */
  readonly databaseWritePaths?: readonly string[];
}

/** Options for register-background.mts generation. */
export interface RegisterBackgroundOptions {
  readonly processors: Record<string, BackgroundProcessorEntry>;
  readonly version: string;
  readonly denoDefaults: DenoDefaults;
  /** Selected primary database engine, used for engine-required runtime permissions. */
  readonly databaseEngine?: DatabaseEntry['Engine'];
  /** Provisioning mode for the primary database (`Local`, `Sync`, `External`, `Container`). */
  readonly databaseMode?: DatabaseEntry['Mode'];
  /** Active database driver family (`'prisma'` vs `'drizzle'`). */
  readonly databaseDriver?: DatabaseDriver;
  /** Scoped write directories required for file-backed SQLite / Turso targets. */
  readonly databaseWritePaths?: readonly string[];
}

/** Options for register-apps.mts generation. */
export interface RegisterAppsOptions {
  readonly apps: Record<string, AppEntry>;
  readonly version: string;
  readonly denoDefaults: DenoDefaults;
}

/** Options for register-tools.mts generation. */
export interface RegisterToolsOptions {
  readonly tools: Record<string, ToolEntry>;
}
