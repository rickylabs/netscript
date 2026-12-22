/**
 * @module templates/aspire/generate-appsettings
 *
 * Tier 1 generator for `appsettings.json`.
 *
 * Produces the initial NetScript infrastructure config compatible with
 * the `@netscript/aspire` `parseAppSettings()` schema. Every section
 * (`Services`, `Databases`, `Apps`, `PrimaryDatabase`) is driven by
 * options — nothing is hardcoded per engine or per service.
 */

import { PORT_RANGES } from '../../constants/port-ranges.ts';
import { SCAFFOLD_DEFAULTS } from '../../constants/scaffold/scaffold-defaults.ts';
import { deriveDefaultAppName } from '../../domain/scaffold/app-name.ts';
import type { CacheBackendChoice } from '../../domain/cache-backend.ts';
import type { DatabaseDriver, DbEngineChoice } from '../../domain/db-engine.ts';

const MSSQL_SA_PASSWORD = 'NetscriptE2e!Sql2026';

/** Example service wiring for `generateAppsettings()`. */
export interface AppsettingsServiceOption {
  /** Service key in `NetScriptConfig.Services`. */
  readonly name: string;
  /**
   * Aspire host port to pin. Omit — the default — so Aspire allocates the host
   * and target ports and `aspire start --isolated` can run two workspaces at
   * once.
   */
  readonly hostPort?: number;
}

/** Options for generating `appsettings.json`. */
export interface AppsettingsOptions {
  /** Project name (required by NetScript config schema). */
  readonly name?: string;
  /** Application name. Defaults to the project-derived `<name>-web` identity. */
  readonly appName?: string;
  /**
   * Aspire host port to pin for the app. Omit — the default — so Aspire
   * allocates it.
   */
  readonly appPort?: number;
  /** OTEL collector endpoint port. Defaults to PORT_RANGES.OTEL_COLLECTOR. */
  readonly otelPort?: number;
  /** Aspire dashboard port. Defaults to PORT_RANGES.ASPIRE_DASHBOARD. */
  readonly dashboardPort?: number;
  /** Database engine to register. `'none'` omits the Databases block. */
  readonly dbEngine?: DbEngineChoice;
  /** Database driver family (`'prisma'` default; `'drizzle'` for PostgreSQL 18). */
  readonly databaseDriver?: DatabaseDriver;
  /** Whether to register a shared cache resource. */
  readonly cache?: boolean;
  /** Shared cache backend to register. */
  readonly cacheBackend?: CacheBackendChoice;
  /** Optional example service to register. */
  readonly service?: AppsettingsServiceOption;
}

/** JSON shape of a Databases entry. */
export interface DatabaseBlock {
  readonly Enabled?: boolean;
  readonly Engine: 'Postgres' | 'Mysql' | 'Mssql' | 'Sqlite' | 'Turso';
  readonly Mode?: 'Container' | 'External' | 'Local' | 'Sync';
  readonly DatabaseName?: string;
  readonly Persistent?: boolean;
  readonly DataPath?: string;
  readonly AutoMigrate?: 'on-start' | 'watch' | 'explicit' | 'off';
  readonly AutoSeed?: 'on-empty' | 'manual';
  readonly RoleScoped?: boolean;
}

interface ToolBlock {
  readonly Enabled: boolean;
  readonly TaskName: string;
  readonly Database: string;
  readonly Description: string;
}

/** JSON shape of a Cache entry. */
export interface CacheBlock {
  readonly Engine: 'Redis' | 'Garnet' | 'DenoKv';
  readonly Mode: 'Local' | 'Container' | 'External';
  readonly DataPath?: string;
  readonly Port?: number;
}

/**
 * Derive an Aspire-safe container database resource name from a project name.
 *
 * Aspire's resource-name validator (`PostgresServerResource._addDatabaseInternal`,
 * likewise for MySql) accepts only `[A-Za-z0-9-]` — no underscores, no dots.
 * This helper kebab-cases the project name, strips leading/trailing dashes,
 * falls back to `'app'` for empty input, and appends a `-db` suffix.
 *
 * Must be used anywhere the scaffold emits `DatabaseName` for a container
 * engine (appsettings.json AND the helpers-generator config in pipeline.ts),
 * otherwise the two code paths drift and the AppHost throws at startup.
 *
 * @param projectName - Raw project name from `--name` / interactive prompt.
 * @param suffix - Optional database key/engine suffix for multi-engine projects.
 * @returns Kebab-cased resource name, e.g. `aspire_full` → `aspire-full-db` or
 *   `aspire_full` + `mysql` → `aspire-full-mysql-db`.
 */
export function deriveContainerDbResourceName(
  projectName: string,
  suffix?: string,
): string {
  const kebab = projectName
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'app';
  const safeSuffix = suffix
    ?.toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return safeSuffix ? `${kebab}-${safeSuffix}-db` : `${kebab}-db`;
}

/**
 * Derive a SQLite-safe file name from a project name. SQLite's DatabaseName
 * is a file path, not an Aspire resource name, so it's exempt from the
 * kebab-only validator and may use underscores.
 *
 * @param projectName - Raw project name from `--name` / interactive prompt.
 * @returns File name with `.db` suffix, e.g. `my app` → `my_app.db`.
 */
export function deriveSqliteDbFileName(projectName: string): string {
  const safe = projectName.replace(/[^a-z0-9]/gi, '_').toLowerCase();
  return `${safe}.db`;
}

/**
 * Build the `Databases` section and `PrimaryDatabase` key for a chosen
 * engine. Returns a key, block, and primary-key so the caller can splat
 * them into the NetScript config.
 *
 * SQLite lives outside Aspire's managed container integrations, so the
 * helpers generator emits `addConnectionString()` for it rather than
 * `addSqlite()`. The appsettings block is otherwise shaped the same as
 * the container engines.
 *
 * @param engine - Choice from the interactive prompt / `--db` flag.
 * @param projectName - Project name used to derive `DatabaseName`.
 * @returns `undefined` when `engine === 'none'`; otherwise a `{ key, block }`.
 */
export function buildDatabaseBlock(
  engine: DbEngineChoice,
  projectName: string,
  driver: DatabaseDriver = 'prisma',
): { readonly key: string; readonly block: DatabaseBlock } | undefined {
  if (engine === 'none') return undefined;
  // Container engines use the kebab-safe name. SQLite is
  // exempt because its DatabaseName is a file path, not an Aspire resource
  // name. See `deriveContainerDbResourceName` for the validator contract.
  const kebabDbName = deriveContainerDbResourceName(projectName);
  const sqliteDbFile = deriveSqliteDbFileName(projectName);
  switch (engine) {
    case 'postgres':
      if (driver === 'drizzle') {
        return {
          key: 'main',
          block: {
            Enabled: true,
            Engine: 'Postgres',
            Mode: 'Container',
            DatabaseName: kebabDbName,
            Persistent: true,
            DataPath: '.data/main',
            AutoMigrate: 'on-start',
            AutoSeed: 'on-empty',
            RoleScoped: true,
          },
        };
      }
      return {
        key: 'postgres',
        block: {
          Engine: 'Postgres',
          Mode: 'Container',
          DatabaseName: kebabDbName,
          Persistent: true,
          DataPath: '.data/postgres',
        },
      };
    case 'mysql':
      if (driver === 'drizzle') {
        return {
          key: 'main',
          block: {
            Enabled: true,
            Engine: 'Mysql',
            Mode: 'Container',
            DatabaseName: kebabDbName,
            Persistent: true,
            DataPath: '.data/main',
            AutoMigrate: 'on-start',
            AutoSeed: 'on-empty',
            RoleScoped: true,
          },
        };
      }
      return {
        key: 'mysql',
        block: {
          Engine: 'Mysql',
          Mode: 'Container',
          DatabaseName: kebabDbName,
          Persistent: true,
          DataPath: '.data/mysql',
        },
      };
    case 'mssql':
      if (driver === 'drizzle') {
        return {
          key: 'main',
          block: {
            Enabled: true,
            Engine: 'Mssql',
            Mode: 'Container',
            DatabaseName: kebabDbName,
            Persistent: true,
            AutoMigrate: 'on-start',
            AutoSeed: 'on-empty',
            RoleScoped: true,
          },
        };
      }
      return {
        key: 'mssql',
        block: {
          Engine: 'Mssql',
          Mode: 'Container',
          DatabaseName: kebabDbName,
          Persistent: true,
        },
      };
    case 'sqlite':
      if (driver === 'drizzle') {
        return {
          key: 'main',
          block: {
            Enabled: true,
            Engine: 'Sqlite',
            Mode: 'Local',
            DatabaseName: sqliteDbFile,
            DataPath: `.data/main/${sqliteDbFile}`,
            AutoMigrate: 'on-start',
            AutoSeed: 'on-empty',
          },
        };
      }
      return {
        key: 'sqlite',
        block: {
          Engine: 'Sqlite',
          DatabaseName: sqliteDbFile,
        },
      };
    case 'turso':
      return {
        key: 'main',
        block: {
          Enabled: true,
          Engine: 'Turso',
          Mode: 'Local',
          DatabaseName: sqliteDbFile,
          DataPath: `.data/main/${sqliteDbFile}`,
          AutoMigrate: 'on-start',
          AutoSeed: 'on-empty',
        },
      };
  }
}

/**
 * Build default development tools for a scaffolded project.
 *
 * When a database is present, enable Prisma Studio by default so the TS
 * AppHost emits the same Prisma UI resource the main repo exposes.
 *
 * @param primaryDatabase - Primary database key, when configured.
 * @returns Tool map compatible with `NetScript.Tools`.
 */
export function buildDefaultTools(
  primaryDatabase?: string,
  driver: DatabaseDriver = 'prisma',
): Record<string, ToolBlock> {
  if (!primaryDatabase || driver === 'drizzle') {
    return {};
  }

  return {
    'prisma-studio': {
      Enabled: true,
      TaskName: 'db:studio',
      Database: primaryDatabase,
      Description: 'Prisma Studio for database management',
    },
  };
}

/**
 * Build the `Cache` section and `PrimaryCache` key for a chosen backend.
 *
 * The generated keys reuse the existing env-contract convention:
 * `CACHE_PROVIDER`, `CACHE_MODE`, provider-specific `REDIS_URI`/`GARNET_URI`,
 * and `DENO_KV_PATH` for file-backed Deno KV.
 *
 * @param backend - Cache backend selected by `--cache-backend`.
 * @returns Cache config key and block.
 */
export function buildCacheBlock(
  backend: CacheBackendChoice,
): { readonly key: string; readonly block: CacheBlock } {
  switch (backend) {
    case 'redis':
      return {
        key: 'redis',
        block: {
          Engine: 'Redis',
          Mode: 'Container',
          DataPath: '.data/redis',
        },
      };
    case 'garnet':
      return {
        key: 'garnet',
        block: {
          Engine: 'Garnet',
          Mode: 'Container',
          DataPath: '.data/garnet',
        },
      };
    case 'deno-kv':
      return {
        key: 'deno-kv',
        block: {
          Engine: 'DenoKv',
          Mode: 'Container',
          DataPath: 'data/kv',
        },
      };
  }
}

/**
 * Generate the contents of `appsettings.json`.
 *
 * Produces a config compatible with `@netscript/aspire` `parseAppSettings()`.
 *
 * @param options - Database engine, optional example service, port overrides.
 * @returns Serialized JSON string with trailing newline.
 */
export function generateAppsettings(options?: AppsettingsOptions): string {
  const name = options?.name ?? 'my-app';
  const appName = options?.appName ?? deriveDefaultAppName(name);
  const appPort = options?.appPort;
  const otelPort = options?.otelPort ?? PORT_RANGES.OTEL_COLLECTOR;
  const dbEngine = options?.dbEngine ?? SCAFFOLD_DEFAULTS.DB_ENGINE;
  const databaseDriver = options?.databaseDriver ?? 'prisma';
  const cacheEnabled = options?.cache ?? SCAFFOLD_DEFAULTS.CACHE_ENABLED;
  const cacheBackend = options?.cacheBackend ?? SCAFFOLD_DEFAULTS.CACHE_BACKEND;

  const db = buildDatabaseBlock(dbEngine, name, databaseDriver);
  const cache = cacheEnabled ? buildCacheBlock(cacheBackend) : undefined;

  const services: Record<string, unknown> = {};
  if (options?.service) {
    services[options.service.name] = {
      Runtime: 'deno',
      ...(options.service.hostPort ? { HostPort: options.service.hostPort } : {}),
      Entrypoint: 'src/main.ts',
    };
  }

  const netScriptConfig: Record<string, unknown> = {
    Name: name,
    Version: '1.0.0',
    Otel: {
      HttpEndpoint: `http://localhost:${otelPort}`,
      Protocol: 'http/protobuf',
    },
  };

  if (db) {
    netScriptConfig.PrimaryDatabase = db.key;
  }
  if (cache) {
    netScriptConfig.PrimaryCache = cache.key;
  }

  Object.assign(netScriptConfig, {
    Databases: db ? { [db.key]: db.block } : {},
    Cache: cache ? { [cache.key]: cache.block } : {},
    Services: services,
    Plugins: {},
    BackgroundProcessors: {},
    Apps: {
      [appName]: {
        Runtime: 'deno',
        Type: 'app',
        ...(appPort ? { HostPort: appPort } : {}),
        ...(options?.service ? { ServiceReferences: [options.service.name] } : {}),
      },
    },
    Tools: buildDefaultTools(db?.key, databaseDriver),
  });

  const parameters = db?.block.Engine === 'Mssql'
    ? { [`${db.key}-password`]: MSSQL_SA_PASSWORD }
    : undefined;
  const config = parameters
    ? { Parameters: parameters, NetScript: netScriptConfig }
    : { NetScript: netScriptConfig };
  return JSON.stringify(config, null, 2) + '\n';
}
