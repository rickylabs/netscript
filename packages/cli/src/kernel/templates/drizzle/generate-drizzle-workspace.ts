/**
 * @module templates/drizzle/generate-drizzle-workspace
 *
 * Tier 1 programmatic generators for multi-engine Drizzle workspaces:
 * `database/registry.ts`, `database/mod.ts`, `database/<engine>/deno.json`,
 * `database/<engine>/mod.ts`, and `database/<engine>/spaces/app/*`.
 */

import { toSnakeCase } from '@std/text';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { resolveNetScriptImports } from '../../adapters/scaffold/import-resolver.ts';
import { SCAFFOLD_APP_CATALOG } from '../../constants/scaffold/scaffold-app-catalog.ts';
import { SCAFFOLD_PACKAGES } from '../../constants/scaffold/scaffold-packages.ts';
import type { DbEngine } from '../../domain/db-engine.ts';
import type { PackageSourceMode } from '../../domain/scaffold/scaffold-options.ts';

export {
  generateDrizzleMigrateScript,
  generateDrizzleSeedScript,
} from './generate-drizzle-scripts.ts';

/** Options for generating `database/<engine>/deno.json`. */
export interface DrizzleDatabaseDenoJsonOptions {
  /** Project name used for scoped package identity. */
  readonly projectName: string;
  /** Config key under `NetScript.Databases` (defaults to `'main'`). */
  readonly configKey: string;
  /** Database engine (defaults to `'postgres'`). */
  readonly engine?: DbEngine;
  /** Import mode (`'jsr'` or `'local'`). */
  readonly importMode: PackageSourceMode;
  /** Depth-adjusted local base path when `importMode === 'local'`. */
  readonly localBase?: string;
  /** Primary space directory (`'app'` for fresh scaffolds, `'public'` for adopted workspaces). */
  readonly spaceDir?: 'app' | 'public';
}

/** Options for generating the starter `app` space bundle. */
export interface DrizzleAppSpaceOptions {
  /** PascalCase domain model name (e.g. `ExampleRecord`). */
  readonly modelName: string;
  /** Database engine (defaults to `'postgres'`). */
  readonly engine?: DbEngine;
}

/** Generated starter `app` space files and table metadata. */
export interface DrizzleAppSpaceBundle {
  readonly tableName: string;
  readonly schemaTs: string;
  readonly dtoTs: string;
  readonly spaceTs: string;
  readonly migrationsTs: string;
  readonly snapshotJson: string;
  readonly initSql: string;
  readonly initDigest: string;
}

const ENGINE_DISPLAY: Readonly<Record<DbEngine, string>> = {
  postgres: 'PostgreSQL 18',
  mysql: 'MySQL 8',
  mssql: 'SQL Server 2022',
  sqlite: 'SQLite',
  turso: 'Turso',
};

const ENGINE_ADAPTER_SPECIFIER: Readonly<Record<DbEngine, string>> = {
  postgres: '@netscript/database-drizzle-postgres',
  mysql: '@netscript/database-drizzle-mysql',
  mssql: '@netscript/database-drizzle-mssql',
  sqlite: '@netscript/database-drizzle-sqlite',
  turso: '@netscript/database-drizzle-turso',
};

/** Derive a safe snake_case SQL table name from a PascalCase model name. */
export function deriveDrizzleTableName(modelName: string): string {
  const snake = toSnakeCase(modelName).replace(/[^a-z0-9_]+/g, '_').replace(
    /^_+|_+$/g,
    '',
  );
  if (!snake) return 'example_records';
  return snake.endsWith('s') ? snake : `${snake}s`;
}

/** Derive a camelCase Drizzle table variable identifier from a PascalCase model name. */
export function deriveDrizzleTableSymbol(modelName: string): string {
  const base = modelName.replace(/[^A-Za-z0-9]/g, '') || 'ExampleRecord';
  const camel = base.charAt(0).toLowerCase() + base.slice(1);
  return camel.endsWith('s') ? camel : `${camel}s`;
}

function buildEngineImports(
  engine: DbEngine,
  resolved: Readonly<Record<string, string>>,
): Record<string, string> {
  switch (engine) {
    case 'postgres':
      return {
        [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_CONNECTION_STRINGS_POSTGRES]: resolved[
          SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_CONNECTION_STRINGS_POSTGRES
        ],
        [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_POSTGRES]:
          resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_POSTGRES],
        [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_POSTGRES_MIGRATIONS]: resolved[
          SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_POSTGRES_MIGRATIONS
        ],
        [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_POSTGRES_EXTENSIONS]: resolved[
          SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_POSTGRES_EXTENSIONS
        ],
        [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_POSTGRES_RLS]:
          resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_POSTGRES_RLS],
        [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_POSTGRES_REALTIME]: resolved[
          SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_POSTGRES_REALTIME
        ],
      };
    case 'mysql':
      return {
        [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_CONNECTION_STRINGS_MYSQL]: resolved[
          SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_CONNECTION_STRINGS_MYSQL
        ],
        [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_MYSQL]:
          resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_MYSQL],
        [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_MYSQL_MIGRATIONS]: resolved[
          SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_MYSQL_MIGRATIONS
        ],
      };
    case 'mssql':
      return {
        [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_CONNECTION_STRINGS_MSSQL]: resolved[
          SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_CONNECTION_STRINGS_MSSQL
        ],
        [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_MSSQL]:
          resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_MSSQL],
        [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_MSSQL_MIGRATIONS]: resolved[
          SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_MSSQL_MIGRATIONS
        ],
      };
    case 'sqlite':
      return {
        [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_SQLITE]:
          resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_SQLITE],
        [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_SQLITE_MIGRATIONS]: resolved[
          SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_SQLITE_MIGRATIONS
        ],
      };
    case 'turso':
      return {
        [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_TURSO]:
          resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_TURSO],
        [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_TURSO_MIGRATIONS]: resolved[
          SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_TURSO_MIGRATIONS
        ],
      };
  }
}

/** Generate `database/<engine>/deno.json` with zero Prisma dependencies and lazy engine isolation. */
export function generateDrizzleDatabaseDenoJson(
  options: DrizzleDatabaseDenoJsonOptions,
): string {
  const resolved = resolveNetScriptImports(
    options.importMode,
    options.localBase,
  );
  const engine = options.engine ?? 'postgres';
  const target = options.configKey;
  const spaceDir = options.spaceDir ?? 'app';

  const config = {
    name: `@${options.projectName}/database-${engine}`,
    version: '0.0.0',
    exports: {
      '.': './mod.ts',
      './dto': `./spaces/${spaceDir}/dto.ts`,
    },
    tasks: {
      check:
        `deno check ./mod.ts ./drizzle.config.ts ./spaces/${spaceDir}/space.ts ./spaces/${spaceDir}/dto.ts ./scripts/migrate.ts ./scripts/seed.ts`,
      'db:plan': `deno run -A ./scripts/migrate.ts --plan --target ${target}`,
      'db:generate': `deno run -A ./scripts/migrate.ts --generate --target ${target}`,
      'db:migrate': `deno run -A ./scripts/migrate.ts --target ${target}`,
      'db:check': `deno run -A ./scripts/migrate.ts --check --target ${target}`,
      'db:status': `deno run -A ./scripts/migrate.ts --status --target ${target}`,
      'db:seed': `deno run -A ./scripts/seed.ts --mode manual --target ${target}`,
      'db:reset': `deno run -A ./scripts/migrate.ts --reset --target ${target}`,
      'db:pull': `deno run -A ./scripts/migrate.ts --pull --target ${target}`,
      'db:doctor': `deno run -A ./scripts/migrate.ts --doctor --target ${target}`,
      'db:dto-emit': `deno run -A ./scripts/migrate.ts --dto-emit --target ${target}`,
      ...(engine === 'turso'
        ? { 'db:sync': `deno run -A ./scripts/migrate.ts --sync --target ${target}` }
        : {}),
    },
    imports: {
      [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE]: resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE],
      [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_CONTRACTS]:
        resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_CONTRACTS],
      [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE]:
        resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE],
      [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_MIGRATIONS]:
        resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_MIGRATIONS],
      [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_CONTROL_PLANE]:
        resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_CONTROL_PLANE],
      ...buildEngineImports(engine, resolved),
      'drizzle-orm': `npm:drizzle-orm@${SCAFFOLD_APP_CATALOG.DRIZZLE_ORM}`,
      zod: `npm:zod@${SCAFFOLD_APP_CATALOG.ZOD}`,
      '@std/path': resolved[SCAFFOLD_PACKAGES.STD_PATH],
    },
    compilerOptions: {
      lib: ['dom', 'deno.ns', 'deno.unstable'],
      strict: true,
    },
  };

  return JSON.stringify(config, null, 2) + '\n';
}

/** Generate `database/registry.ts` composing the configured Drizzle target + spaces. */
export function generateDrizzleDatabaseRegistry(
  configKey: string,
  engine: DbEngine = 'postgres',
): string {
  const label = ENGINE_DISPLAY[engine];
  if (engine === 'turso') {
    return `import {
  appSpace,
  defineDatabase,
  fromAspire,
  turso,
} from './turso/mod.ts';

/** Logical database target key matching \`appsettings.json\`. */
export const primaryTarget = ${JSON.stringify(configKey)} as const;

/** Registered Drizzle ${label} spaces owned by this workspace. */
export const spaces = {
  [primaryTarget]: [appSpace] as const,
} as const;

function resolveTursoTarget() {
  const mode =
    (Deno.env.get('NETSCRIPT_DB_TURSO_MODE') as 'Local' | 'Sync' | 'External' | undefined) ??
      'Local';
  const syncEnvKey = Deno.env.get('NETSCRIPT_DB_SYNC_URL_ENV');
  const authEnvKey = Deno.env.get('NETSCRIPT_DB_AUTH_TOKEN_ENV');
  const syncUrl = (syncEnvKey ? Deno.env.get(syncEnvKey) : undefined) ??
    Deno.env.get('NETSCRIPT_DB_SYNC_URL') ??
    Deno.env.get('TURSO_DATABASE_URL');
  const authToken = (authEnvKey ? Deno.env.get(authEnvKey) : undefined) ??
    Deno.env.get('NETSCRIPT_DB_AUTH_TOKEN') ??
    Deno.env.get('TURSO_AUTH_TOKEN');
  return turso({
    mode,
    connection: fromAspire(primaryTarget),
    ...(mode === 'Sync' && syncUrl
      ? {
        sync: {
          remoteUrl: syncUrl,
          ...(authToken ? { authToken } : {}),
          pullOnConnect: false,
        },
      }
      : {}),
    ...(mode === 'External' && authToken ? { authToken } : {}),
  });
}

/** Lazy ${label} database definition resolved from Aspire or environment variables. */
export const database = defineDatabase({
  targets: {
    [primaryTarget]: resolveTursoTarget(),
  },
  spaces: {
    [primaryTarget]: [appSpace],
  },
});
`;
  }
  return `import {
  appSpace,
  defineDatabase,
  fromAspire,
  ${engine},
} from './${engine}/mod.ts';

/** Logical database target key matching \`appsettings.json\`. */
export const primaryTarget = ${JSON.stringify(configKey)} as const;

/** Registered Drizzle ${label} spaces owned by this workspace. */
export const spaces = {
  [primaryTarget]: [appSpace] as const,
} as const;

/** Lazy ${label} database definition resolved from Aspire or environment variables. */
export const database = defineDatabase({
  targets: {
    [primaryTarget]: ${engine}({
      connection: fromAspire(primaryTarget),
    }),
  },
  spaces: {
    [primaryTarget]: [appSpace],
  },
});
`;
}

/** Generate `database/mod.ts` connecting and exporting the Drizzle handle and app space. */
export function generateDrizzleDatabaseFacadeMod(engine: DbEngine = 'postgres'): string {
  const label = ENGINE_DISPLAY[engine];
  return `import { database, primaryTarget, spaces } from './registry.ts';
import { appSchema, appSpace } from './${engine}/mod.ts';

/** Connected ${label} Drizzle database handle (implements \`DbHealthPort\`). */
export const db = await database.connect();

/** Connected Drizzle handle type for application repositories. */
export type AppDb = typeof db;

/** Close underlying ${label} database connections cleanly. */
export async function close(): Promise<void> {
  await db.close();
}

export { appSchema, appSpace, database, primaryTarget, spaces };
`;
}

/** Generate `database/<engine>/mod.ts` workspace member entrypoint. */
export function generateDrizzleEngineMod(
  configKey: string,
  spaceDir: 'app' | 'public' = 'app',
  engine: DbEngine = 'postgres',
): string {
  const label = ENGINE_DISPLAY[engine];
  const pkg = ENGINE_ADAPTER_SPECIFIER[engine];
  return `export {
  defineDatabase,
  fromAspire,
  ${engine},
} from '${pkg}';
export { appSpace } from './spaces/${spaceDir}/space.ts';
export * as appSchema from './spaces/${spaceDir}/schema.ts';
export * as appDto from './spaces/${spaceDir}/dto.ts';
export { migrations } from './spaces/${spaceDir}/migrations.generated.ts';

/** Primary target key for this ${label} database workspace. */
export const target = ${JSON.stringify(configKey)} as const;
`;
}

/** Build the starter `database/<engine>/spaces/app/*` files with verified SHA-256 digest. */
export async function generateDrizzleAppSpaceBundle(
  options: DrizzleAppSpaceOptions,
): Promise<DrizzleAppSpaceBundle> {
  const engine = options.engine ?? 'postgres';
  const modelName = options.modelName || 'ExampleRecord';
  const baseTableName = deriveDrizzleTableName(modelName);
  const tableSymbol = deriveDrizzleTableSymbol(modelName);
  const prefixed = engine === 'mysql' || engine === 'sqlite' || engine === 'turso';
  const tableName = prefixed ? `app__${baseTableName}` : baseTableName;

  const dtoTs =
    `// Emitted standalone Zod DTOs for the \`app\` space (browser-safe, zero ORM imports).
import { z } from 'zod';

export const ${modelName}Schema = z.strictObject({
  id: z.int(),
  name: z.string().min(1).max(255),
  status: z.string().min(1).max(64),
  createdAt: z.iso.datetime({ precision: 3 }),
});

export type ${modelName}SchemaValue = z.infer<typeof ${modelName}Schema>;

export const ${modelName}CreateInput = z.object({
  name: z.string().min(1).max(255),
  status: z.string().min(1).max(64).optional(),
});

export const ${modelName}UpdateInput = ${modelName}CreateInput.partial();
`;

  let schemaTs: string;
  let initSql: string;
  let spaceTs: string;
  let snapshot: Record<string, unknown>;

  if (engine === 'postgres') {
    schemaTs = `import { pgSchema, serial, timestamp, varchar } from 'drizzle-orm/pg-core';

export const appPgSchema = pgSchema('app');

export const ${tableSymbol} = appPgSchema.table(${JSON.stringify(tableName)}, {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 255 }).notNull(),
  status: varchar('status', { length: 64 }).default('active').notNull(),
  createdAt: timestamp('created_at', { precision: 3, withTimezone: true }).defaultNow().notNull(),
});

export type ${modelName}TableRow = typeof ${tableSymbol}.$inferSelect;
export type New${modelName}TableRow = typeof ${tableSymbol}.$inferInsert;
`;
    initSql = `CREATE SCHEMA IF NOT EXISTS "app";
CREATE TABLE IF NOT EXISTS "app"."${tableName}" (
  "id" serial PRIMARY KEY NOT NULL,
  "name" varchar(255) NOT NULL,
  "status" varchar(64) DEFAULT 'active' NOT NULL,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL
);
`;
    spaceTs = `import { defineDbSpace } from '@netscript/database-drizzle-postgres';
import * as schema from './schema.ts';
import { migrations } from './migrations.generated.ts';

export const appSpace = defineDbSpace('app', {
  schema,
  migrations,
  dependsOn: [],
  rls: { enabled: false },
});
`;
    snapshot = {
      version: 1,
      dialect: 'postgresql',
      space: 'app',
      tables: {
        [tableName]: {
          columns: {
            id: { type: 'integer', notNull: true, primaryKey: true },
            name: { type: 'character varying(255)', notNull: true },
            status: { type: 'character varying(64)', notNull: true, default: "'active'" },
            created_at: { type: 'timestamp(3) with time zone', notNull: true, default: 'now()' },
          },
        },
      },
    };
  } else if (engine === 'mysql') {
    schemaTs = `import { sql } from 'drizzle-orm';
import { datetime, int, mysqlTable, varchar } from 'drizzle-orm/mysql-core';

export const ${tableSymbol} = mysqlTable(${JSON.stringify(tableName)}, {
  id: int('id').autoincrement().primaryKey(),
  name: varchar('name', { length: 255 }).notNull(),
  status: varchar('status', { length: 64 }).default('active').notNull(),
  createdAt: datetime('created_at', { mode: 'date', fsp: 3 }).default(sql\`CURRENT_TIMESTAMP(3)\`).notNull(),
});

export type ${modelName}TableRow = typeof ${tableSymbol}.$inferSelect;
export type New${modelName}TableRow = typeof ${tableSymbol}.$inferInsert;
`;
    initSql = `CREATE TABLE IF NOT EXISTS \`${tableName}\` (
  \`id\` int AUTO_INCREMENT PRIMARY KEY NOT NULL,
  \`name\` varchar(255) NOT NULL,
  \`status\` varchar(64) DEFAULT 'active' NOT NULL,
  \`created_at\` datetime(3) DEFAULT CURRENT_TIMESTAMP(3) NOT NULL
);
`;
    spaceTs = `import { defineDbSpace } from '@netscript/database-drizzle-mysql';
import * as schema from './schema.ts';
import { migrations } from './migrations.generated.ts';

export const appSpace = defineDbSpace('app', {
  schema,
  migrations,
  dependsOn: [],
});
`;
    snapshot = {
      version: 1,
      dialect: 'mysql',
      space: 'app',
      tables: {
        [tableName]: {
          columns: {
            id: { type: 'int', notNull: true, primaryKey: true },
            name: { type: 'varchar(255)', notNull: true },
            status: { type: 'varchar(64)', notNull: true, default: "'active'" },
            created_at: { type: 'datetime(3)', notNull: true, default: 'CURRENT_TIMESTAMP(3)' },
          },
        },
      },
    };
  } else if (engine === 'mssql') {
    schemaTs = `import { sql } from 'drizzle-orm';
import { datetime2, int, mssqlSchema, nvarchar } from 'drizzle-orm/mssql-core';

export const appMssqlSchema = mssqlSchema('app');

export const ${tableSymbol} = appMssqlSchema.table(${JSON.stringify(tableName)}, {
  id: int('id').identity().primaryKey(),
  name: nvarchar('name', { length: 255 }).notNull(),
  status: nvarchar('status', { length: 64 }).default('active').notNull(),
  createdAt: datetime2('created_at', { precision: 3 }).default(sql\`SYSUTCDATETIME()\`).notNull(),
});

export type ${modelName}TableRow = typeof ${tableSymbol}.$inferSelect;
export type New${modelName}TableRow = typeof ${tableSymbol}.$inferInsert;
`;
    initSql =
      `IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = 'app') EXEC('CREATE SCHEMA [app]');
IF OBJECT_ID('[app].[${tableName}]', 'U') IS NULL
CREATE TABLE [app].[${tableName}] (
  [id] int IDENTITY(1,1) PRIMARY KEY NOT NULL,
  [name] nvarchar(255) NOT NULL,
  [status] nvarchar(64) DEFAULT 'active' NOT NULL,
  [created_at] datetime2(3) DEFAULT SYSUTCDATETIME() NOT NULL
);
`;
    spaceTs = `import { defineDbSpace } from '@netscript/database-drizzle-mssql';
import * as schema from './schema.ts';
import { migrations } from './migrations.generated.ts';

export const appSpace = defineDbSpace('app', {
  schema,
  migrations,
  dependsOn: [],
});
`;
    snapshot = {
      version: 1,
      dialect: 'mssql',
      space: 'app',
      tables: {
        [tableName]: {
          columns: {
            id: { type: 'int', notNull: true, primaryKey: true },
            name: { type: 'nvarchar(255)', notNull: true },
            status: { type: 'nvarchar(64)', notNull: true, default: "'active'" },
            created_at: { type: 'datetime2(3)', notNull: true, default: 'SYSUTCDATETIME()' },
          },
        },
      },
    };
  } else {
    const pkg = ENGINE_ADAPTER_SPECIFIER[engine];
    schemaTs = `import { sql } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const ${tableSymbol} = sqliteTable(${JSON.stringify(tableName)}, {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  status: text('status').default('active').notNull(),
  createdAt: text('created_at').default(sql\`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))\`).notNull(),
});

export type ${modelName}TableRow = typeof ${tableSymbol}.$inferSelect;
export type New${modelName}TableRow = typeof ${tableSymbol}.$inferInsert;
`;
    initSql = `CREATE TABLE IF NOT EXISTS "${tableName}" (
  "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  "name" text NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "created_at" text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
`;
    spaceTs = `import { defineDbSpace } from '${pkg}';
import * as schema from './schema.ts';
import { migrations } from './migrations.generated.ts';

export const appSpace = defineDbSpace('app', {
  schema,
  migrations,
  dependsOn: [],
});
`;
    snapshot = {
      version: 1,
      dialect: engine,
      space: 'app',
      tables: {
        [tableName]: {
          columns: {
            id: { type: 'integer', notNull: true, primaryKey: true },
            name: { type: 'text', notNull: true },
            status: { type: 'text', notNull: true, default: "'active'" },
            created_at: {
              type: 'text',
              notNull: true,
              default: "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
            },
          },
        },
      },
    };
  }

  const initDigest = await migrationDigest(initSql);
  const migrationsTs = `// deno-fmt-ignore-file
import type { SpaceMigration } from '@netscript/database-drizzle';

export const migrations: readonly SpaceMigration[] = [
  {
    id: '0001_init',
    sql: ${JSON.stringify(initSql)},
    digest: ${JSON.stringify(initDigest)},
  },
];
`;

  return {
    tableName,
    schemaTs,
    dtoTs,
    spaceTs,
    migrationsTs,
    snapshotJson: JSON.stringify(snapshot, null, 2) + '\n',
    initSql,
    initDigest,
  };
}
