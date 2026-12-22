/**
 * @module templates/drizzle/generate-drizzle-workspace
 *
 * Tier 1 programmatic generators for a PostgreSQL 18 Drizzle workspace:
 * `database/registry.ts`, `database/mod.ts`, `database/postgres/deno.json`,
 * `database/postgres/mod.ts`, and `database/postgres/spaces/app/*`.
 */

import { toSnakeCase } from '@std/text';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { resolveNetScriptImports } from '../../adapters/scaffold/import-resolver.ts';
import { SCAFFOLD_APP_CATALOG } from '../../constants/scaffold/scaffold-app-catalog.ts';
import { SCAFFOLD_PACKAGES } from '../../constants/scaffold/scaffold-packages.ts';
import { SCAFFOLD_VERSIONS } from '../../constants/scaffold/scaffold-versions.ts';
import type { PackageSourceMode } from '../../domain/scaffold/scaffold-options.ts';

export {
  generateDrizzleMigrateScript,
  generateDrizzleSeedScript,
} from './generate-drizzle-scripts.ts';

/** Options for generating `database/postgres/deno.json` for Drizzle PG 18. */
export interface DrizzleDatabaseDenoJsonOptions {
  /** Project name used for scoped package identity. */
  readonly projectName: string;
  /** Config key under `NetScript.Databases` (defaults to `'main'`). */
  readonly configKey: string;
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

/** Derive a safe snake_case PostgreSQL table name from a PascalCase model name. */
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

/** Generate `database/postgres/deno.json` with zero Prisma dependencies. */
export function generateDrizzleDatabaseDenoJson(
  options: DrizzleDatabaseDenoJsonOptions,
): string {
  const resolved = resolveNetScriptImports(
    options.importMode,
    options.localBase,
  );
  const target = options.configKey;
  const spaceDir = options.spaceDir ?? 'app';

  const config = {
    name: `@${options.projectName}/database-postgres`,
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
    },
    imports: {
      [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE]: resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE],
      [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_CONTRACTS]:
        resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_CONTRACTS],
      [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_CONNECTION_STRINGS_POSTGRES]: resolved[
        SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_CONNECTION_STRINGS_POSTGRES
      ],
      [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE]:
        resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE],
      [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_MIGRATIONS]:
        resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_MIGRATIONS],
      [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_CONTROL_PLANE]:
        resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_CONTROL_PLANE],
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
      'drizzle-orm': `npm:drizzle-orm@${SCAFFOLD_VERSIONS.APPHOST_DRIZZLE_ORM}`,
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

/** Generate `database/registry.ts` composing PostgreSQL 18 target + spaces. */
export function generateDrizzleDatabaseRegistry(configKey: string): string {
  return `import {
  appSpace,
  defineDatabase,
  fromAspire,
  postgres,
} from './postgres/mod.ts';

/** Logical database target key matching \`appsettings.json\`. */
export const primaryTarget = ${JSON.stringify(configKey)} as const;

/** Registered Drizzle PostgreSQL 18 spaces owned by this workspace. */
export const spaces = {
  [primaryTarget]: [appSpace] as const,
} as const;

/** Lazy PostgreSQL 18 database definition resolved from Aspire or environment variables. */
export const database = defineDatabase({
  targets: {
    [primaryTarget]: postgres({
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
export function generateDrizzleDatabaseFacadeMod(): string {
  return `import { database, primaryTarget, spaces } from './registry.ts';
import { appSchema, appSpace } from './postgres/mod.ts';

/** Connected PostgreSQL 18 Drizzle database handle (implements \`DbHealthPort\`). */
export const db = await database.connect();

/** Connected Drizzle handle type for application repositories. */
export type AppDb = typeof db;

/** Close underlying PostgreSQL 18 connection pools cleanly. */
export async function close(): Promise<void> {
  await db.close();
}

export { appSchema, appSpace, database, primaryTarget, spaces };
`;
}

/** Generate `database/postgres/mod.ts` workspace member entrypoint. */
export function generateDrizzleEngineMod(
  configKey: string,
  spaceDir: 'app' | 'public' = 'app',
): string {
  return `export {
  defineDatabase,
  fromAspire,
  postgres,
} from '@netscript/database-drizzle-postgres';
export { appSpace } from './spaces/${spaceDir}/space.ts';
export * as appSchema from './spaces/${spaceDir}/schema.ts';
export * as appDto from './spaces/${spaceDir}/dto.ts';
export { migrations } from './spaces/${spaceDir}/migrations.generated.ts';

/** Primary target key for this PostgreSQL 18 database workspace. */
export const target = ${JSON.stringify(configKey)} as const;
`;
}

/** Build the starter `database/postgres/spaces/app/*` files with verified SHA-256 digest. */
export async function generateDrizzleAppSpaceBundle(
  options: DrizzleAppSpaceOptions,
): Promise<DrizzleAppSpaceBundle> {
  const modelName = options.modelName || 'ExampleRecord';
  const tableName = deriveDrizzleTableName(modelName);
  const tableSymbol = deriveDrizzleTableSymbol(modelName);

  const schemaTs = `import { pgSchema, serial, timestamp, varchar } from 'drizzle-orm/pg-core';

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

  const initSql = `CREATE SCHEMA IF NOT EXISTS "app";
CREATE TABLE IF NOT EXISTS "app"."${tableName}" (
  "id" serial PRIMARY KEY NOT NULL,
  "name" varchar(255) NOT NULL,
  "status" varchar(64) DEFAULT 'active' NOT NULL,
  "created_at" timestamptz(3) DEFAULT now() NOT NULL
);
`;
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

  const spaceTs = `import { defineDbSpace } from '@netscript/database-drizzle-postgres';
import * as schema from './schema.ts';
import { migrations } from './migrations.generated.ts';

export const appSpace = defineDbSpace('app', {
  schema,
  migrations,
  dependsOn: [],
  rls: { enabled: false },
});
`;

  const snapshot = {
    version: 1,
    dialect: 'postgresql',
    space: 'app',
    tables: {
      [tableName]: {
        columns: {
          id: { type: 'integer', notNull: true, primaryKey: true },
          name: { type: 'character varying(255)', notNull: true },
          status: {
            type: 'character varying(64)',
            notNull: true,
            default: "'active'",
          },
          created_at: {
            type: 'timestamp(3) with time zone',
            notNull: true,
            default: 'now()',
          },
        },
      },
    },
  };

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
