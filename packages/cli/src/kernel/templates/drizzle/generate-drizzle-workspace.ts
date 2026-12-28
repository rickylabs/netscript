/**
 * @module templates/drizzle/generate-drizzle-workspace
 *
 * Tier 1 programmatic generators for multi-engine Drizzle workspaces:
 * `database/registry.ts`, `database/mod.ts`, `database/<engine>/deno.json`,
 * `database/<engine>/mod.ts`, `database/<engine>/spaces/registry.generated.ts`,
 * and `database/<engine>/spaces/app/*`.
 */

import { toCamelCase, toPascalCase, toSnakeCase } from '@std/text';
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

/** Entry registered in `database/<engine>/spaces/registry.generated.ts`. */
export interface DrizzleSpaceRegistryEntry {
  /** Logical space identifier and directory name under `spaces/`. */
  readonly spaceId: string;
  /** Module filename inside `spaces/<spaceId>/` (`'space.ts'` or `'space.generated.ts'`). */
  readonly entryFile: 'space.ts' | 'space.generated.ts';
  /** Named export identifier in `entryFile` (`'appSpace'` for primary space, `'space'` for plugins). */
  readonly exportName: 'appSpace' | 'space';
}

/** Configured database target composed into `database/registry.ts`. */
export interface MultiEngineDatabaseTarget {
  /** Config key under `NetScript.Databases`. */
  readonly configKey: string;
  /** Engine backing this target. */
  readonly engine: DbEngine;
  /**
   * Set to `false` when `database/<engine>/mod.ts` does not export `databaseTelemetry`. A project
   * keeps the module that its own release generated.
   */
  readonly telemetry?: false;
}

/** Generated starter `app` space files and table metadata. */
export interface DrizzleAppSpaceBundle {
  readonly tableName: string;
  readonly schemaTs: string;
  readonly dtoTs: string;
  readonly spaceTs: string;
  readonly migrationsTs: string;
  readonly snapshotJson: string;
  readonly kitSnapshotJson: string;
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

const INITIAL_KIT_SNAPSHOT_IDS: Readonly<Record<DbEngine, string>> = {
  postgres: '10000000-0000-4000-8000-000000000001',
  sqlite: '10000000-0000-4000-8000-000000000002',
  turso: '10000000-0000-4000-8000-000000000003',
  mysql: '10000000-0000-4000-8000-000000000004',
  mssql: '10000000-0000-4000-8000-000000000005',
};

const ZERO_SNAPSHOT_ID = '00000000-0000-0000-0000-000000000000';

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

/**
 * Build an authentic Drizzle Kit v1 `0001_init/snapshot.json` baseline matching the
 * starter `app` table so fresh scaffolds report `no_changes` and subsequent schema
 * edits emit clean incremental `ALTER TABLE` statements across all five engines.
 */
export function buildInitialKitSnapshotJson(engine: DbEngine, tableName: string): string {
  const id = INITIAL_KIT_SNAPSHOT_IDS[engine];
  if (engine === 'postgres') {
    return JSON.stringify(
      {
        type: 'base',
        version: '10',
        dialect: 'postgres',
        id,
        prevIds: [ZERO_SNAPSHOT_ID],
        footprints: [
          {
            statementType: 'create_schema',
            statementTarget: ['schema', 'app'],
            writes: ['s|sch|app', 'n|sch|app', 'e|sch|app'],
          },
          {
            statementType: 'create_table',
            statementTarget: ['table', 'app', tableName],
            writes: [
              `s|tbl|app.${tableName}`,
              `n|tbl|app.${tableName}`,
              `e|tbl|app.${tableName}`,
              `n|rel|app.${tableName}`,
              `n|type|app.${tableName}`,
              `n|rel|app.${tableName}_pkey`,
            ],
            reads: ['n|sch|app'],
          },
        ],
        ddl: [
          { name: 'app', entityType: 'schemas' },
          { schema: 'app', name: tableName, isRlsEnabled: false, entityType: 'tables' },
          {
            schema: 'app',
            table: tableName,
            name: 'id',
            type: 'serial',
            typeSchema: null,
            notNull: true,
            dimensions: 0,
            default: null,
            generated: null,
            identity: null,
            entityType: 'columns',
          },
          {
            schema: 'app',
            table: tableName,
            name: 'name',
            type: 'varchar(255)',
            typeSchema: null,
            notNull: true,
            dimensions: 0,
            default: null,
            generated: null,
            identity: null,
            entityType: 'columns',
          },
          {
            schema: 'app',
            table: tableName,
            name: 'status',
            type: 'varchar(64)',
            typeSchema: null,
            notNull: true,
            dimensions: 0,
            default: "'active'",
            generated: null,
            identity: null,
            entityType: 'columns',
          },
          {
            schema: 'app',
            table: tableName,
            name: 'created_at',
            type: 'timestamp(3) with time zone',
            typeSchema: null,
            notNull: true,
            dimensions: 0,
            default: 'now()',
            generated: null,
            identity: null,
            entityType: 'columns',
          },
          {
            schema: 'app',
            table: tableName,
            name: `${tableName}_pkey`,
            columns: ['id'],
            nameExplicit: false,
            entityType: 'pks',
          },
        ],
      },
      null,
      2,
    ) + '\n';
  }

  if (engine === 'mysql') {
    return JSON.stringify(
      {
        version: '6',
        dialect: 'mysql',
        id,
        prevIds: [ZERO_SNAPSHOT_ID],
        ddl: [
          { name: tableName, entityType: 'tables' },
          {
            table: tableName,
            name: 'id',
            type: 'int',
            notNull: true,
            autoIncrement: true,
            default: null,
            onUpdateNow: false,
            onUpdateNowFsp: null,
            charSet: null,
            collation: null,
            generated: null,
            entityType: 'columns',
          },
          {
            table: tableName,
            name: 'name',
            type: 'varchar(255)',
            notNull: true,
            autoIncrement: false,
            default: null,
            onUpdateNow: false,
            onUpdateNowFsp: null,
            charSet: null,
            collation: null,
            generated: null,
            entityType: 'columns',
          },
          {
            table: tableName,
            name: 'status',
            type: 'varchar(64)',
            notNull: true,
            autoIncrement: false,
            default: "'active'",
            onUpdateNow: false,
            onUpdateNowFsp: null,
            charSet: null,
            collation: null,
            generated: null,
            entityType: 'columns',
          },
          {
            table: tableName,
            name: 'created_at',
            type: 'datetime(3)',
            notNull: true,
            autoIncrement: false,
            default: '(CURRENT_TIMESTAMP(3))',
            onUpdateNow: false,
            onUpdateNowFsp: null,
            charSet: null,
            collation: null,
            generated: null,
            entityType: 'columns',
          },
          {
            table: tableName,
            name: 'PRIMARY',
            columns: ['id'],
            entityType: 'pks',
          },
        ],
        renames: [],
      },
      null,
      2,
    ) + '\n';
  }

  if (engine === 'mssql') {
    return JSON.stringify(
      {
        version: '2',
        dialect: 'mssql',
        id,
        prevIds: [ZERO_SNAPSHOT_ID],
        ddl: [
          { name: 'app', entityType: 'schemas' },
          { schema: 'app', name: tableName, entityType: 'tables' },
          {
            schema: 'app',
            table: tableName,
            name: 'id',
            type: 'int',
            notNull: true,
            generated: null,
            identity: { seed: 1, increment: 1 },
            entityType: 'columns',
          },
          {
            schema: 'app',
            table: tableName,
            name: 'name',
            type: 'nvarchar(255)',
            notNull: true,
            generated: null,
            identity: null,
            entityType: 'columns',
          },
          {
            schema: 'app',
            table: tableName,
            name: 'status',
            type: 'nvarchar(64)',
            notNull: true,
            generated: null,
            identity: null,
            entityType: 'columns',
          },
          {
            schema: 'app',
            table: tableName,
            name: 'created_at',
            type: 'datetime2(3)',
            notNull: true,
            generated: null,
            identity: null,
            entityType: 'columns',
          },
          {
            schema: 'app',
            table: tableName,
            name: `${tableName}_pkey`,
            nameExplicit: false,
            columns: ['id'],
            entityType: 'pks',
          },
          {
            schema: 'app',
            table: tableName,
            name: `${tableName}_status_default`,
            column: 'status',
            nameExplicit: false,
            default: "('active')",
            entityType: 'defaults',
          },
          {
            schema: 'app',
            table: tableName,
            name: `${tableName}_created_at_default`,
            column: 'created_at',
            nameExplicit: false,
            default: '(SYSUTCDATETIME())',
            entityType: 'defaults',
          },
        ],
        renames: [],
      },
      null,
      2,
    ) + '\n';
  }

  return JSON.stringify(
    {
      version: '7',
      dialect: 'sqlite',
      id,
      prevIds: [ZERO_SNAPSHOT_ID],
      ddl: [
        { name: tableName, entityType: 'tables' },
        {
          table: tableName,
          name: 'id',
          type: 'integer',
          notNull: false,
          autoincrement: true,
          default: null,
          generated: null,
          entityType: 'columns',
        },
        {
          table: tableName,
          name: 'name',
          type: 'text',
          notNull: true,
          autoincrement: false,
          default: null,
          generated: null,
          entityType: 'columns',
        },
        {
          table: tableName,
          name: 'status',
          type: 'text',
          notNull: true,
          autoincrement: false,
          default: "'active'",
          generated: null,
          entityType: 'columns',
        },
        {
          table: tableName,
          name: 'created_at',
          type: 'text',
          notNull: true,
          autoincrement: false,
          default: "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
          generated: null,
          entityType: 'columns',
        },
        {
          table: tableName,
          name: `${tableName}_pk`,
          columns: ['id'],
          nameExplicit: false,
          entityType: 'pks',
        },
      ],
      renames: [],
    },
    null,
    2,
  ) + '\n';
}

/** Generate `database/<engine>/spaces/registry.generated.ts` composing primary + plugin spaces. */
export function generateDrizzleSpacesRegistry(
  entries: readonly DrizzleSpaceRegistryEntry[],
): string {
  const ordered = [...entries].sort((left, right) => {
    const leftPrimary = left.exportName === 'appSpace' ? 0 : 1;
    const rightPrimary = right.exportName === 'appSpace' ? 0 : 1;
    if (leftPrimary !== rightPrimary) return leftPrimary - rightPrimary;
    return left.spaceId.localeCompare(right.spaceId);
  });

  const imports: string[] = [
    `import type { DbSpaceDescriptor } from '@netscript/database-drizzle';`,
  ];
  const symbols: string[] = [];

  for (const entry of ordered) {
    const alias = entry.exportName === 'appSpace'
      ? 'appSpace'
      : `${toCamelCase(entry.spaceId)}Space`;
    const specifier = `./${entry.spaceId}/${entry.entryFile}`;
    if (entry.exportName === alias) {
      imports.push(`import { ${alias} } from ${JSON.stringify(specifier)};`);
    } else {
      imports.push(`import { ${entry.exportName} as ${alias} } from ${JSON.stringify(specifier)};`);
    }
    symbols.push(alias);
  }

  return `// deno-fmt-ignore-file
// Generated by @netscript/cli. Do not edit manually.
${imports.join('\n')}

export const registeredSpaces: readonly DbSpaceDescriptor[] = [
${symbols.map((symbol) => `  ${symbol},`).join('\n')}
];
`;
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
        `deno check ./mod.ts ./drizzle.config.ts ./spaces/registry.generated.ts ./spaces/${spaceDir}/space.ts ./spaces/${spaceDir}/dto.ts ./scripts/migrate.ts ./scripts/seed.ts`,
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
      [SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_TELEMETRY]:
        resolved[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_TELEMETRY],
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

/** Names under which `database/registry.ts` imports the exports of one engine module. */
interface EngineSymbols {
  readonly target: string;
  readonly fromAspire: string;
  readonly telemetry: string;
  readonly spaces: string;
}

const SOLE_ENGINE = {
  fromAspire: 'fromAspire',
  telemetry: 'databaseTelemetry',
  spaces: 'registeredSpaces',
} as const;

function hasTelemetry(
  targets: readonly MultiEngineDatabaseTarget[],
  engine: DbEngine,
): boolean {
  return !targets.some((target) => target.engine === engine && target.telemetry === false);
}

/** Render the database spans of one target. The engine module can turn them off. */
function renderTelemetry(symbols: EngineSymbols, targetKey: string, indent: string): string {
  return `${indent}telemetry: ${symbols.telemetry}({ target: ${targetKey}, spaces: ${symbols.spaces} }),\n`;
}

/** Render one entry of `defineDatabase({ targets })`. */
function renderTargetEntry(
  target: MultiEngineDatabaseTarget,
  symbols: EngineSymbols,
  telemetry: boolean,
): string {
  const key = JSON.stringify(target.configKey);
  if (target.engine === 'turso') return `    ${key}: resolveTursoTarget(${key}),`;
  return `    ${key}: ${symbols.target}({\n      connection: ${symbols.fromAspire}(${key}),\n${
    telemetry ? renderTelemetry(symbols, key, '      ') : ''
  }    }),`;
}

function renderTursoTargetHelper(symbols: EngineSymbols, telemetry: boolean): string {
  return `function resolveTursoTarget(targetKey: string) {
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
  return ${symbols.target}({
    mode,
    connection: ${symbols.fromAspire}(targetKey),
${telemetry ? renderTelemetry(symbols, 'targetKey', '    ') : ''}    ...(mode === 'Sync' && syncUrl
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
`;
}

/** Generate `database/registry.ts` composing one or more Drizzle targets across single or multiple engines. */
export function generateMultiEngineDatabaseRegistry(
  targets: readonly MultiEngineDatabaseTarget[],
  primaryTarget: string,
): string {
  const effectiveTargets = targets.length > 0
    ? targets
    : [{ configKey: primaryTarget, engine: 'postgres' as const }];
  const engines = [...new Set(effectiveTargets.map((t) => t.engine))];

  if (engines.length === 1) {
    const engine = engines[0]!;
    const label = ENGINE_DISPLAY[engine];
    const symbols: EngineSymbols = { target: engine, ...SOLE_ENGINE };
    const telemetry = hasTelemetry(effectiveTargets, engine);
    const telemetryImport = telemetry ? `\n  ${symbols.telemetry},` : '';
    const exportedSpaces = effectiveTargets.map((t) =>
      `  ${JSON.stringify(t.configKey)}: registeredSpaces,`
    ).join('\n');
    const tursoHelper = engine === 'turso'
      ? `\n${renderTursoTargetHelper(symbols, telemetry)}`
      : '';

    if (effectiveTargets.length === 1) {
      const only = effectiveTargets[0]!;
      const targetEntry = renderTargetEntry(only, symbols, telemetry);
      return `import {
  defineDatabase,${telemetryImport}
  fromAspire,
  ${engine},
  registeredSpaces,
} from './${engine}/mod.ts';

/** Logical database target key matching \`appsettings.json\`. */
export const primaryTarget = ${JSON.stringify(primaryTarget)} as const;

/** Registered Drizzle ${label} spaces owned by this workspace. */
export const spaces = {
${exportedSpaces}
} as const;
${tursoHelper}
/** Lazy ${label} database definition resolved from Aspire or environment variables. */
export const database = defineDatabase({
  targets: {
${targetEntry}
  },
  spaces: {
    ${JSON.stringify(only.configKey)}: [...registeredSpaces],
  },
});

/** Per-target Drizzle database definitions keyed by \`appsettings.json\` target name. */
export const databases = {
  ${JSON.stringify(only.configKey)}: database,
} as const;
`;
    }

    // Multiple targets sharing one engine must each own an independent defineDatabase
    // instance because a single defineDatabase rejects duplicate space ids across targets.
    const targetDefinitions = effectiveTargets.map((t, index) => {
      const targetEntry = renderTargetEntry(t, symbols, telemetry);
      return `const targetDatabase_${index} = defineDatabase({
  targets: {
${targetEntry}
  },
  spaces: {
    ${JSON.stringify(t.configKey)}: [...registeredSpaces],
  },
});`;
    }).join('\n\n');
    const dbMapEntries = effectiveTargets.map((t, index) =>
      `  ${JSON.stringify(t.configKey)}: targetDatabase_${index},`
    ).join('\n');

    return `import {
  defineDatabase,${telemetryImport}
  fromAspire,
  ${engine},
  registeredSpaces,
} from './${engine}/mod.ts';

/** Logical primary database target key matching \`appsettings.json\`. */
export const primaryTarget = ${JSON.stringify(primaryTarget)} as const;

/** Registered Drizzle ${label} spaces keyed by \`appsettings.json\` database target. */
export const spaces = {
${exportedSpaces}
} as const;
${tursoHelper}
${targetDefinitions}

/** Per-target Drizzle database definitions keyed by \`appsettings.json\` target name. */
export const databases = {
${dbMapEntries}
} as const;

/** Primary Drizzle ${label} database definition resolved from Aspire or environment variables. */
export const database = databases[primaryTarget];
`;
  }

  // Heterogeneous multi-engine composition: each configured target owns its own
  // dialect defineDatabase instance so shared space ids never collide across targets.
  const importBlocks: string[] = [];
  let hasTurso = false;

  const symbolsOf = (engine: DbEngine): EngineSymbols => ({
    target: `${engine}Target`,
    fromAspire: `from${toPascalCase(engine)}Aspire`,
    telemetry: `${engine}Telemetry`,
    spaces: `${engine}Spaces`,
  });

  for (const engine of engines) {
    const pascal = toPascalCase(engine);
    if (engine === 'turso') hasTurso = true;
    const telemetryImport = hasTelemetry(effectiveTargets, engine)
      ? `\n  databaseTelemetry as ${engine}Telemetry,`
      : '';
    importBlocks.push(`import {
  defineDatabase as define${pascal}Database,${telemetryImport}
  fromAspire as from${pascal}Aspire,
  ${engine} as ${engine}Target,
  registeredSpaces as ${engine}Spaces,
} from './${engine}/mod.ts';`);
  }

  const targetDefinitions = effectiveTargets.map((t, index) => {
    const pascal = toPascalCase(t.engine);
    const targetEntry = renderTargetEntry(
      t,
      symbolsOf(t.engine),
      hasTelemetry(effectiveTargets, t.engine),
    );
    return `const targetDatabase_${index} = define${pascal}Database({
  targets: {
${targetEntry}
  },
  spaces: {
    ${JSON.stringify(t.configKey)}: [...${t.engine}Spaces],
  },
});`;
  });

  const exportedSpaces = effectiveTargets.map((t) =>
    `  ${JSON.stringify(t.configKey)}: ${t.engine}Spaces,`
  ).join('\n');
  const dbMapEntries = effectiveTargets.map((t, index) =>
    `  ${JSON.stringify(t.configKey)}: targetDatabase_${index},`
  ).join('\n');
  const tursoHelper = hasTurso
    ? `\n${renderTursoTargetHelper(symbolsOf('turso'), hasTelemetry(effectiveTargets, 'turso'))}`
    : '';

  return `${importBlocks.join('\n')}

/** Logical primary database target key matching \`appsettings.json\`. */
export const primaryTarget = ${JSON.stringify(primaryTarget)} as const;

/** Registered Drizzle spaces keyed by \`appsettings.json\` database target. */
export const spaces = {
${exportedSpaces}
} as const;
${tursoHelper}
${targetDefinitions.join('\n\n')}

/** Per-target Drizzle database definitions keyed by \`appsettings.json\` target name. */
export const databases = {
${dbMapEntries}
} as const;

/** Primary Drizzle database definition resolved from Aspire or environment variables. */
export const database = databases[primaryTarget];
`;
}

/** Generate `database/registry.ts` composing the configured Drizzle target + spaces. */
export function generateDrizzleDatabaseRegistry(
  configKey: string,
  engine: DbEngine = 'postgres',
): string {
  return generateMultiEngineDatabaseRegistry([{ configKey, engine }], configKey);
}

/** Generate `database/mod.ts` connecting and exporting the Drizzle handle and app space. */
export function generateDrizzleDatabaseFacadeMod(engine: DbEngine = 'postgres'): string {
  const label = ENGINE_DISPLAY[engine];
  return `import { database, databases, primaryTarget, spaces } from './registry.ts';
import { appSchema, appSpace, registeredSpaces } from './${engine}/mod.ts';

/** Connected ${label} Drizzle database handle (implements \`DbHealthPort\`). */
export const db = await database.connect();

/** Connected Drizzle handle type for application repositories. */
export type AppDb = typeof db;

/** Close underlying ${label} database connections cleanly. */
export async function close(): Promise<void> {
  await db.close();
}

export { appSchema, appSpace, database, databases, primaryTarget, registeredSpaces, spaces };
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
  return `import {
  databaseTelemetry as recordSpans,
  type DatabaseTelemetryOptions,
} from '${SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_DRIZZLE_TELEMETRY}';

export {
  defineDatabase,
  fromAspire,
  ${engine},
} from '${pkg}';
export { appSpace } from './spaces/${spaceDir}/space.ts';
export { registeredSpaces } from './spaces/registry.generated.ts';
export * as appSchema from './spaces/${spaceDir}/schema.ts';
export * as appDto from './spaces/${spaceDir}/dto.ts';
export { migrations } from './spaces/${spaceDir}/migrations.generated.ts';

/** Primary target key for this ${label} database workspace. */
export const target = ${JSON.stringify(configKey)} as const;

/**
 * Record a span and metrics for each query, in development and in production.
 *
 * \`enabled: false\` turns them off. The statement is part of a span only in development, and
 * \`queryText: false\` leaves it out there too.
 */
export function databaseTelemetry(options: DatabaseTelemetryOptions) {
  return recordSpans({ enabled: true, queryText: true, ...options });
}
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
            id: { type: 'integer', notNull: true },
            name: { type: 'character varying(255)', notNull: true },
            status: { type: 'character varying(64)', notNull: true },
            created_at: { type: 'timestamp(3) with time zone', notNull: true },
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
            id: { type: 'int', notNull: true },
            name: { type: 'varchar(255)', notNull: true },
            status: { type: 'varchar(64)', notNull: true },
            created_at: { type: 'datetime(3)', notNull: true },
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
            id: { type: 'int', notNull: true },
            name: { type: 'nvarchar(255)', notNull: true },
            status: { type: 'nvarchar(64)', notNull: true },
            created_at: { type: 'datetime2(3)', notNull: true },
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
            id: { type: 'integer', notNull: true },
            name: { type: 'text', notNull: true },
            status: { type: 'text', notNull: true },
            created_at: { type: 'text', notNull: true },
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
    kitSnapshotJson: buildInitialKitSnapshotJson(engine, tableName),
    initSql,
    initDigest,
  };
}
