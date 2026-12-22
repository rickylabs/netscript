/**
 * @module templates/drizzle/generate-drizzle-non-pg-scripts
 *
 * Tier 1 generators for `scripts/seed.ts` and `scripts/migrate.ts` across
 * MySQL 8, SQL Server 2022, SQLite (`node:sqlite`), and Turso (`Local`/`Sync`/`External`).
 */

import { toKebabCase } from '@std/text';
import type { DbEngine } from '../../domain/db-engine.ts';
import { drizzleTargetEnvKey } from './generate-drizzle-config.ts';

type NonPgEngine = Exclude<DbEngine, 'postgres'>;

const ADAPTER_MOD: Readonly<
  Record<NonPgEngine, {
    readonly pkg: string;
    readonly migPkg: string;
    readonly migFn: string;
  }>
> = {
  mysql: {
    pkg: '@netscript/database-drizzle-mysql',
    migPkg: '@netscript/database-drizzle-mysql/migrations',
    migFn: 'createMysqlMigrationPort',
  },
  mssql: {
    pkg: '@netscript/database-drizzle-mssql',
    migPkg: '@netscript/database-drizzle-mssql/migrations',
    migFn: 'createMssqlMigrationPort',
  },
  sqlite: {
    pkg: '@netscript/database-drizzle-sqlite',
    migPkg: '@netscript/database-drizzle-sqlite/migrations',
    migFn: 'createSqliteMigrationPort',
  },
  turso: {
    pkg: '@netscript/database-drizzle-turso',
    migPkg: '@netscript/database-drizzle-turso/migrations',
    migFn: 'createTursoMigrationPort',
  },
};

/** Generate `database/<engine>/scripts/seed.ts` for MySQL, SQL Server, SQLite, or Turso. */
export function generateNonPgDrizzleSeedScript(options: {
  readonly engine: NonPgEngine;
  readonly configKey: string;
  readonly modelName: string;
  readonly tableName: string;
  readonly spaceDir?: 'app' | 'public';
}): string {
  const { engine } = options;
  const spaceDir = options.spaceDir ?? 'app';
  const envKey = drizzleTargetEnvKey(options.configKey);
  const labelPrefix = toKebabCase(options.modelName).replace(/-/g, ' ');
  const adapter = ADAPTER_MOD[engine];
  const seedTable = engine === 'mssql' ? `[${spaceDir}].[__ns_seeds]` : `${spaceDir}__ns_seeds`;
  const tursoResolverHelper = engine === 'turso'
    ? `
function resolveTursoConfig(connection: string) {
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
    connection,
    ...(mode === 'Sync' && syncUrl
      ? { sync: { remoteUrl: syncUrl, ...(authToken ? { authToken } : {}), pullOnConnect: false } }
      : {}),
    ...(mode === 'External' && authToken ? { authToken } : {}),
  });
}
`
    : '';
  const targetExpr = engine === 'turso'
    ? 'resolveTursoConfig(connection)'
    : `${engine}({ connection })`;

  let bodySql: string;
  if (engine === 'mysql') {
    bodySql = `      await d.execute(sql.raw(\`
        CREATE TABLE IF NOT EXISTS \\\`${seedTable}\\\` (
          \\\`id\\\` varchar(128) PRIMARY KEY NOT NULL,
          \\\`applied_at\\\` datetime(3) DEFAULT CURRENT_TIMESTAMP(3) NOT NULL
        )
      \`));
      const recRes: unknown = await d.execute(sql\`SELECT 1 AS ok FROM \\\`${seedTable}\\\` WHERE \\\`id\\\` = \${SEED_ID} LIMIT 1\`);
      const recRows = Array.isArray(recRes) && Array.isArray(recRes[0]) ? recRes[0] : [];
      if (recRows.length > 0) return { seeded: false, skippedReason: 'already_seeded', insertedRows: 0 } as const;
      if (mode === 'on-empty') {
        const exRes: unknown = await d.execute(sql.raw(\`SELECT 1 AS ok FROM \\\`\${TABLE_NAME}\\\` LIMIT 1\`));
        const exRows = Array.isArray(exRes) && Array.isArray(exRes[0]) ? exRes[0] : [];
        if (exRows.length > 0) return { seeded: false, skippedReason: 'not_empty', insertedRows: 0 } as const;
      }
      for (const sample of samples) {
        await d.execute(sql\`INSERT INTO \${sql.raw('\\\`' + TABLE_NAME + '\\\`')} (\\\`name\\\`, \\\`status\\\`) VALUES (\${sample.name}, \${sample.status})\`);
      }
      await d.execute(sql\`INSERT IGNORE INTO \\\`${seedTable}\\\` (\\\`id\\\`) VALUES (\${SEED_ID})\`);`;
  } else if (engine === 'mssql') {
    bodySql = `      await d.execute(sql.raw(\`
        IF OBJECT_ID('${seedTable}', 'U') IS NULL
        CREATE TABLE ${seedTable} (
          [id] nvarchar(128) PRIMARY KEY NOT NULL,
          [applied_at] datetime2(3) DEFAULT SYSUTCDATETIME() NOT NULL
        )
      \`));
      const recRes = await d.execute(sql\`SELECT TOP 1 1 AS ok FROM ${seedTable} WHERE [id] = \${SEED_ID}\`) as { recordset?: unknown[] };
      if ((recRes.recordset?.length ?? 0) > 0) return { seeded: false, skippedReason: 'already_seeded', insertedRows: 0 } as const;
      if (mode === 'on-empty') {
        const exRes = await d.execute(sql.raw(\`SELECT TOP 1 1 AS ok FROM [\${SCHEMA_NAME}].[\${TABLE_NAME}]\`)) as { recordset?: unknown[] };
        if ((exRes.recordset?.length ?? 0) > 0) return { seeded: false, skippedReason: 'not_empty', insertedRows: 0 } as const;
      }
      for (const sample of samples) {
        await d.execute(sql\`INSERT INTO \${sql.raw('[' + SCHEMA_NAME + '].[' + TABLE_NAME + ']')} ([name], [status]) VALUES (\${sample.name}, \${sample.status})\`);
      }
      await d.execute(sql\`IF NOT EXISTS (SELECT 1 FROM ${seedTable} WHERE [id] = \${SEED_ID}) INSERT INTO ${seedTable} ([id]) VALUES (\${SEED_ID})\`);`;
  } else {
    bodySql = `      await d.run(sql.raw(\`
        CREATE TABLE IF NOT EXISTS "${seedTable}" (
          "id" text PRIMARY KEY NOT NULL,
          "applied_at" text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
        )
      \`));
      const recRows = await d.all(sql\`SELECT 1 AS ok FROM "${seedTable}" WHERE "id" = \${SEED_ID} LIMIT 1\`);
      if (recRows.length > 0) return { seeded: false, skippedReason: 'already_seeded', insertedRows: 0 } as const;
      if (mode === 'on-empty') {
        const exRows = await d.all(sql.raw(\`SELECT 1 AS ok FROM "\${TABLE_NAME}" LIMIT 1\`));
        if (exRows.length > 0) return { seeded: false, skippedReason: 'not_empty', insertedRows: 0 } as const;
      }
      for (const sample of samples) {
        await d.run(sql\`INSERT INTO \${sql.raw('"' + TABLE_NAME + '"')} ("name", "status") VALUES (\${sample.name}, \${sample.status})\`);
      }
      await d.run(sql\`INSERT OR IGNORE INTO "${seedTable}" ("id") VALUES (\${SEED_ID})\`);`;
  }

  return `import { sql } from 'drizzle-orm';
import { defineDatabase, fromAspire, ${engine} } from '${adapter.pkg}';
import { appSpace } from '../spaces/${spaceDir}/space.ts';

const TARGET = Deno.env.get('NETSCRIPT_DB_TARGET') ?? ${JSON.stringify(options.configKey)};
const SEED_ID = '0001_initial_records';
const TABLE_NAME = ${JSON.stringify(options.tableName)};
const SCHEMA_NAME = ${JSON.stringify(spaceDir)};

export interface SeedRunOptions {
  readonly mode?: 'on-empty' | 'manual';
  readonly target?: string;
  readonly connectionUrl?: string;
}

export interface SeedRunResult {
  readonly seeded: boolean;
  readonly skippedReason?: 'ci' | 'production' | 'manual' | 'already_seeded' | 'not_empty';
  readonly insertedRows: number;
}

export function resolveOwnerConnectionUrl(target: string = TARGET): string {
  const direct =
    Deno.env.get(\`ConnectionStrings__\${target}\`) ??
    Deno.env.get(${JSON.stringify(envKey)}) ??
    Deno.env.get('DATABASE_URL');
  return (direct ?? fromAspire(target)()).trim();
}
${tursoResolverHelper}
export async function runSeed(options: SeedRunOptions = {}): Promise<SeedRunResult> {
  const mode = options.mode ??
    (Deno.env.get('NETSCRIPT_DB_AUTO_SEED') === 'on-empty' ? 'on-empty' : 'manual');
  const target = options.target ?? TARGET;

  if (mode === 'on-empty') {
    if (Deno.env.get('CI') === 'true') return { seeded: false, skippedReason: 'ci', insertedRows: 0 };
    if (Deno.env.get('NETSCRIPT_ENV') === 'production') {
      return { seeded: false, skippedReason: 'production', insertedRows: 0 };
    }
  }

  const connection = options.connectionUrl ?? resolveOwnerConnectionUrl(target);
  const handle = await defineDatabase({
    targets: { [target]: ${targetExpr} },
    spaces: { [target]: [appSpace] },
  }).connect();

  try {
    const samples = [
      { name: ${JSON.stringify(`Primary ${labelPrefix}`)}, status: 'active' },
      { name: ${JSON.stringify(`Secondary ${labelPrefix}`)}, status: 'active' },
      { name: ${JSON.stringify(`Archived ${labelPrefix}`)}, status: 'archived' },
    ];
    return await handle.spaces[SCHEMA_NAME].execute(async (d) => {
${bodySql}
      return { seeded: true, insertedRows: samples.length } as const;
    });
  } finally {
    await handle.close();
  }
}

if (import.meta.main) {
  const modeIdx = Deno.args.indexOf('--mode');
  const rawMode = modeIdx >= 0 ? Deno.args[modeIdx + 1] : 'manual';
  const mode = rawMode === 'on-empty' ? 'on-empty' : 'manual';
  console.log(JSON.stringify(await runSeed({ mode })));
}
`;
}

/** Generate `database/<engine>/scripts/migrate.ts` for MySQL, SQL Server, SQLite, or Turso. */
export function generateNonPgDrizzleMigrateScript(options: {
  readonly engine: NonPgEngine;
  readonly configKey: string;
  readonly spaceDir?: 'app' | 'public';
}): string {
  const { engine } = options;
  const spaceDir = options.spaceDir ?? 'app';
  const envKey = drizzleTargetEnvKey(options.configKey);
  const adapter = ADAPTER_MOD[engine];
  const needsSql = engine === 'mysql' || engine === 'mssql';
  const needsDb = engine === 'mysql' || engine === 'mssql' || engine === 'turso';

  const tursoHelpers = engine === 'turso'
    ? `
function resolveTursoMode(): 'Local' | 'Sync' | 'External' {
  const raw = Deno.env.get('NETSCRIPT_DB_TURSO_MODE');
  return raw === 'Sync' || raw === 'External' ? raw : 'Local';
}

function resolveTursoSyncUrl(): string | undefined {
  const envKey = Deno.env.get('NETSCRIPT_DB_SYNC_URL_ENV');
  return (envKey ? Deno.env.get(envKey) : undefined) ??
    Deno.env.get('NETSCRIPT_DB_SYNC_URL') ??
    Deno.env.get('TURSO_DATABASE_URL');
}

function resolveTursoAuthToken(): string | undefined {
  const envKey = Deno.env.get('NETSCRIPT_DB_AUTH_TOKEN_ENV');
  return (envKey ? Deno.env.get(envKey) : undefined) ??
    Deno.env.get('NETSCRIPT_DB_AUTH_TOKEN') ??
    Deno.env.get('TURSO_AUTH_TOKEN');
}
`
    : '';

  const roleProvisionHelper = engine === 'mysql'
    ? `
function mysqlStringLiteral(value: string): string {
  return \`'\${value.replaceAll('\\\\', '\\\\\\\\').replaceAll("'", "''")}'\`;
}

function quoteMysqlGrantDatabase(dbName: string): string {
  return '\`' +
    dbName
      .replaceAll('\\\\', '\\\\\\\\')
      .replaceAll('\`', '\`\`')
      .replaceAll('_', '\\\\_')
      .replaceAll('%', '\\\\%') +
    '\`';
}

async function provisionScopedRoles(target: string, ownerUrl: string): Promise<void> {
  const runtimePassword = Deno.env.get('NETSCRIPT_DB_RUNTIME_PASSWORD');
  const roleScoped = Deno.env.get('NETSCRIPT_DB_ROLE_SCOPED') === 'true' ||
    Boolean(runtimePassword);
  if (!roleScoped) return;
  if (!runtimePassword) {
    throw new DbError('db.policy.denied', { target });
  }
  const runtimeUser = Deno.env.get('NETSCRIPT_DB_RUNTIME_ROLE') ?? 'netscript_app';
  const normalizedUrl = /^mysql:\\/\\//i.test(ownerUrl)
    ? ownerUrl
    : (() => {
      const s = normalizeMysqlConnectionString(ownerUrl);
      const sslParam = s.sslMode ? \`?sslMode=\${encodeURIComponent(s.sslMode)}\` : '';
      return \`mysql://\${encodeURIComponent(s.user)}:\${encodeURIComponent(s.password)}@\${s.host}:\${s.port}/\${encodeURIComponent(s.database)}\${sslParam}\`;
    })();
  const parsedUrl = new URL(normalizedUrl);
  const dbName = decodeURIComponent(parsedUrl.pathname.replace(/^\\//, '')) || 'mysql';
  const adminSpace = defineDbSpace('ns_role_admin', { schema: {}, migrations: [] });
  const handle = await defineDatabase({
    targets: { [target]: mysql({ connection: normalizedUrl, max: 1 }) },
    spaces: { [target]: [adminSpace] },
  }).connect();
  try {
    await handle.spaces.ns_role_admin.execute(async (d) => {
      const userLit = mysqlStringLiteral(runtimeUser);
      const passLit = mysqlStringLiteral(runtimePassword);
      await d.execute(sql.raw(\`CREATE USER IF NOT EXISTS \${userLit}@'%' IDENTIFIED BY \${passLit}\`));
      await d.execute(sql.raw(\`ALTER USER \${userLit}@'%' IDENTIFIED BY \${passLit}\`));
      await d.execute(sql.raw(\`REVOKE ALL PRIVILEGES, GRANT OPTION FROM \${userLit}@'%'\`));
      await d.execute(
        sql.raw(
          \`GRANT SELECT, INSERT, UPDATE, DELETE ON \${quoteMysqlGrantDatabase(dbName)}.* TO \${userLit}@'%'\`,
        ),
      );
    });
  } finally {
    await handle.close();
  }
}
`
    : engine === 'mssql'
    ? `
function quoteMssqlIdent(identifier: string): string {
  return '[' + identifier.replaceAll(']', ']]') + ']';
}

function sqlStringLiteral(value: string): string {
  return \`'\${value.replaceAll("'", "''")}'\`;
}

async function provisionScopedRoles(
  target: string,
  ownerUrl: string,
  schemas: readonly string[],
): Promise<void> {
  const runtimePassword = Deno.env.get('NETSCRIPT_DB_RUNTIME_PASSWORD');
  const roleScoped = Deno.env.get('NETSCRIPT_DB_ROLE_SCOPED') === 'true' ||
    Boolean(runtimePassword);
  if (!roleScoped) return;
  if (!runtimePassword) {
    throw new DbError('db.policy.denied', { target });
  }
  const runtimeUser = Deno.env.get('NETSCRIPT_DB_RUNTIME_ROLE') ?? 'netscript_app';
  const adminSpace = defineDbSpace('ns_role_admin', { schema: {}, migrations: [] });
  const handle = await defineDatabase({
    targets: { [target]: mssql({ connection: ownerUrl, max: 1 }) },
    spaces: { [target]: [adminSpace] },
  }).connect();
  try {
    await handle.spaces.ns_role_admin.execute(async (d) => {
      const userQ = quoteMssqlIdent(runtimeUser);
      const userLit = sqlStringLiteral(runtimeUser);
      const passLit = sqlStringLiteral(runtimePassword);
      await d.execute(
        sql.raw(
          \`IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N\${userLit}) CREATE LOGIN \${userQ} WITH PASSWORD = N\${passLit}, CHECK_POLICY = OFF ELSE ALTER LOGIN \${userQ} WITH PASSWORD = N\${passLit}\`,
        ),
      );
      await d.execute(
        sql.raw(
          \`IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N\${userLit}) CREATE USER \${userQ} FOR LOGIN \${userQ}\`,
        ),
      );
      for (const schemaName of schemas) {
        await d.execute(
          sql.raw(
            \`GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::\${quoteMssqlIdent(schemaName)} TO \${userQ}\`,
          ),
        );
      }
    });
  } finally {
    await handle.close();
  }
}
`
    : '';

  const resetBlock = engine === 'mysql'
    ? `  if (args.has('--reset')) {
    if (Deno.env.get('CI') === 'true' || Deno.env.get('NETSCRIPT_ENV') === 'production') {
      throw new DbError('db.policy.denied', { target });
    }
    const adminSpace = defineDbSpace('ns_reset_admin', { schema: {}, migrations: [] });
    const handle = await defineDatabase({
      targets: { [target]: mysql({ connection: ownerUrl, max: 1 }) },
      spaces: { [target]: [adminSpace] },
    }).connect();
    try {
      await handle.spaces.ns_reset_admin.execute(async (d) => {
        await d.execute(sql.raw('SET FOREIGN_KEY_CHECKS = 0'));
        for (const sp of registeredSpaces) {
          const escapedPrefix = sp.id.replaceAll('\\\\', '\\\\\\\\').replaceAll('%', '\\\\%').replaceAll('_', '\\\\_');
          const likePattern = \`\${escapedPrefix}\\\\_\\\\_%\`;
          const rawResult: unknown = await d.execute(
            sql\`SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE \${likePattern} ESCAPE '\\\\\\\\'\`,
          );
          const rows = Array.isArray(rawResult) && Array.isArray(rawResult[0])
            ? rawResult[0] as Record<string, unknown>[]
            : [];
          for (const row of rows) {
            const name = String(row.table_name ?? row.TABLE_NAME ?? '');
            if (name) await d.execute(sql.raw(\`DROP TABLE IF EXISTS \\\`\${name.replaceAll('\`', '\`\`')}\\\`\`));
          }
        }
        await d.execute(sql.raw('SET FOREIGN_KEY_CHECKS = 1'));
      });
    } finally {
      await handle.close();
    }
  }`
    : engine === 'mssql'
    ? `  if (args.has('--reset')) {
    if (Deno.env.get('CI') === 'true' || Deno.env.get('NETSCRIPT_ENV') === 'production') {
      throw new DbError('db.policy.denied', { target });
    }
    const adminSpace = defineDbSpace('ns_reset_admin', { schema: {}, migrations: [] });
    const handle = await defineDatabase({
      targets: { [target]: mssql({ connection: ownerUrl, max: 1 }) },
      spaces: { [target]: [adminSpace] },
    }).connect();
    try {
      await handle.spaces.ns_reset_admin.execute(async (d) => {
        for (const sp of registeredSpaces) {
          const schemaLit = sp.id.replaceAll("'", "''");
          await d.execute(
            sql.raw(
              \`DECLARE @fkSql NVARCHAR(MAX) = N'';
               SELECT @fkSql += N'ALTER TABLE ' + QUOTENAME(OBJECT_SCHEMA_NAME(fk.parent_object_id)) + N'.' + QUOTENAME(OBJECT_NAME(fk.parent_object_id)) + N' DROP CONSTRAINT ' + QUOTENAME(fk.name) + N';'
               FROM sys.foreign_keys fk
               WHERE OBJECT_SCHEMA_NAME(fk.parent_object_id) = N'\${schemaLit}'
                  OR OBJECT_SCHEMA_NAME(fk.referenced_object_id) = N'\${schemaLit}';
               EXEC sp_executesql @fkSql;
               DECLARE @tblSql NVARCHAR(MAX) = N'';
               SELECT @tblSql += N'DROP TABLE ' + QUOTENAME(s.name) + N'.' + QUOTENAME(t.name) + N';'
               FROM sys.tables t INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
               WHERE s.name = N'\${schemaLit}';
               EXEC sp_executesql @tblSql;\`,
            ),
          );
        }
      });
    } finally {
      await handle.close();
    }
  }`
    : engine === 'turso'
    ? `  if (args.has('--reset')) {
    if (Deno.env.get('CI') === 'true' || Deno.env.get('NETSCRIPT_ENV') === 'production') {
      throw new DbError('db.policy.denied', { target });
    }
    const mode = resolveTursoMode();
    if (mode === 'Sync' || mode === 'External') {
      throw new DbError('db.capability.unsupported', { target });
    }
    const filePath = ownerUrl.replace(/^file:/, '');
    if (filePath !== ':memory:') {
      await Deno.remove(filePath).catch(() => {});
      await Deno.remove(\`\${filePath}-wal\`).catch(() => {});
      await Deno.remove(\`\${filePath}-shm\`).catch(() => {});
    }
  }`
    : `  if (args.has('--reset')) {
    if (Deno.env.get('CI') === 'true' || Deno.env.get('NETSCRIPT_ENV') === 'production') {
      throw new DbError('db.policy.denied', { target });
    }
    const filePath = ownerUrl.replace(/^file:/, '');
    if (filePath !== ':memory:') {
      await Deno.remove(filePath).catch(() => {});
      await Deno.remove(\`\${filePath}-wal\`).catch(() => {});
      await Deno.remove(\`\${filePath}-shm\`).catch(() => {});
    }
  }`;

  const syncBlock = engine === 'turso'
    ? `
  if (args.has('--sync')) {
    const mode = resolveTursoMode();
    if (mode !== 'Sync') {
      throw new DbError('db.capability.unsupported', { target });
    }
    const syncUrl = resolveTursoSyncUrl();
    if (!syncUrl) {
      throw new DbError('db.connection.unavailable', { target });
    }
    const authToken = resolveTursoAuthToken();
    const syncSpace = defineDbSpace('ns_sync', { schema: {}, migrations: [] });
    const handle = await defineDatabase({
      targets: {
        [target]: turso({
          mode: 'Sync',
          connection: ownerUrl,
          sync: { remoteUrl: syncUrl, ...(authToken ? { authToken } : {}), pullOnConnect: false },
        }),
      },
      spaces: { [target]: [syncSpace] },
    }).connect();
    try {
      const syncHandle = handle.syncTargets[target] ?? handle.sync;
      if (!syncHandle) throw new DbError('db.capability.unsupported', { target });
      const action = args.has('--push')
        ? 'push'
        : args.has('--status')
        ? 'status'
        : 'pull';
      if (action === 'pull') await syncHandle.pull();
      else if (action === 'push') await syncHandle.push();
      const status = await syncHandle.status();
      console.log(JSON.stringify({ target, action, status, ok: true }, null, 2));
    } finally {
      await handle.close();
    }
    return;
  }
`
    : '';

  const ensureDirBlock = engine === 'sqlite'
    ? `  if (ownerUrl !== ':memory:' && !ownerUrl.startsWith('file::memory:')) {
    const localFile = ownerUrl.replace(/^file:/, '');
    const parentDir = dirname(localFile);
    if (parentDir && parentDir !== '.') {
      await Deno.mkdir(parentDir, { recursive: true }).catch(() => {});
    }
  }
`
    : engine === 'turso'
    ? `  const tursoMode = resolveTursoMode();
  if (tursoMode !== 'External' && ownerUrl !== ':memory:' && !ownerUrl.startsWith('file::memory:')) {
    const localFile = ownerUrl.replace(/^file:/, '');
    const parentDir = dirname(localFile);
    if (parentDir && parentDir !== '.') {
      await Deno.mkdir(parentDir, { recursive: true }).catch(() => {});
    }
  }
`
    : '';

  const portExpr = engine === 'turso'
    ? `(() => {
    const mode = tursoMode;
    const syncUrl = resolveTursoSyncUrl();
    const authToken = resolveTursoAuthToken();
    return ${adapter.migFn}({
      target,
      mode,
      connection: ownerUrl,
      ...(mode === 'Sync' && syncUrl
        ? { sync: { remoteUrl: syncUrl, ...(authToken ? { authToken } : {}), pullOnConnect: false } }
        : {}),
      ...(mode === 'External' && authToken ? { authToken } : {}),
      spaces: [...registeredSpaces],
    });
  })()`
    : `${adapter.migFn}({ target, connection: ownerUrl, spaces: [...registeredSpaces] })`;

  const roleCall = engine === 'mysql'
    ? '  await provisionScopedRoles(target, ownerUrl);\n'
    : engine === 'mssql'
    ? '  await provisionScopedRoles(target, ownerUrl, registeredSpaces.map((sp) => sp.id));\n'
    : '';

  const coreImport = engine === 'mysql'
    ? `import { getTableConfig, type MySqlTable } from 'drizzle-orm/mysql-core';`
    : engine === 'mssql'
    ? `import { getTableConfig, type MsSqlTable } from 'drizzle-orm/mssql-core';`
    : `import { getTableConfig, type SQLiteTable } from 'drizzle-orm/sqlite-core';`;
  const coreTableType = engine === 'mysql'
    ? 'MySqlTable'
    : engine === 'mssql'
    ? 'MsSqlTable'
    : 'SQLiteTable';

  const normalizeSnapshotTypeHelper = engine === 'mysql'
    ? `function normalizeSnapshotType(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\\s+/g, ' ').replace(/\\s+\\(/g, '(');
  if (cleaned === 'serial') return 'bigint unsigned';
  if (cleaned === 'integer' || cleaned === 'int' || /^int\\(\\d+\\)$/.test(cleaned)) return 'int';
  if (cleaned === 'bigint' || /^bigint\\(\\d+\\)$/.test(cleaned)) return 'bigint';
  if (cleaned === 'smallint' || /^smallint\\(\\d+\\)$/.test(cleaned)) return 'smallint';
  if (cleaned === 'boolean' || cleaned === 'bool' || cleaned === 'tinyint(1)') return 'tinyint(1)';
  const dec = /^(?:decimal|numeric)\\((\\d+)\\s*,\\s*(\\d+)\\)$/.exec(cleaned);
  if (dec) return \`decimal(\${dec[1]},\${dec[2]})\`;
  return cleaned;
}
`
    : engine === 'mssql'
    ? `function normalizeSnapshotType(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\\s+/g, ' ').replace(/\\s+\\(/g, '(');
  if (cleaned === 'integer' || cleaned === 'int') return 'int';
  if (cleaned === 'boolean' || cleaned === 'bit') return 'bit';
  if (cleaned === 'datetime2') return 'datetime2(7)';
  const dec = /^(?:decimal|numeric)\\((\\d+)\\s*,\\s*(\\d+)\\)$/.exec(cleaned);
  if (dec) return \`decimal(\${dec[1]},\${dec[2]})\`;
  return cleaned.replace(/\\(\\s*max\\s*\\)/, '(max)');
}
`
    : `function normalizeSnapshotType(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\\s+/g, ' ').replace(/\\s+\\(/g, '(');
  if (cleaned.includes('int')) return 'integer';
  if (cleaned.includes('char') || cleaned.includes('clob') || cleaned.includes('text')) return 'text';
  if (cleaned.includes('blob')) return 'blob';
  if (cleaned.includes('real') || cleaned.includes('floa') || cleaned.includes('doub')) return 'real';
  return cleaned || 'text';
}
`;

  return `import { dirname, fromFileUrl, join } from '@std/path';
${
    needsSql
      ? "import { isTable, sql } from 'drizzle-orm';\n"
      : "import { isTable } from 'drizzle-orm';\n"
  }${coreImport}
import { DbError } from '@netscript/database/contracts';
${
    engine === 'mysql'
      ? "import { normalizeMysqlConnectionString } from '@netscript/database/connection-strings/mysql';\n"
      : ''
  }import { normalizePull, runKit } from '@netscript/database-drizzle/control-plane';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { ${
    needsDb ? `defineDatabase, defineDbSpace, ${engine}, ` : ''
  }fromAspire } from '${adapter.pkg}';
import { ${adapter.migFn} } from '${adapter.migPkg}';
import { appSpace } from '../spaces/${spaceDir}/space.ts';
import { runSeed } from './seed.ts';

const TARGET = Deno.env.get('NETSCRIPT_DB_TARGET') ?? ${JSON.stringify(options.configKey)};
const WORKSPACE_DIR = dirname(dirname(fromFileUrl(import.meta.url)));
const SPACE_DIR = join(WORKSPACE_DIR, 'spaces', ${JSON.stringify(spaceDir)});

function resolveOwnerConnectionUrl(target: string = TARGET): string {
  const direct =
    Deno.env.get(\`ConnectionStrings__\${target}\`) ??
    Deno.env.get(${JSON.stringify(envKey)}) ??
    Deno.env.get('DATABASE_URL');
  return (direct ?? fromAspire(target)()).trim();
}
${tursoHelpers}${roleProvisionHelper}
${normalizeSnapshotTypeHelper}
function buildSpaceSnapshotJson(): string {
  const entries: Array<[string, { columns: Record<string, { type: string; notNull: boolean }> }]> = [];
  for (const value of Object.values(appSpace.schema)) {
    if (!isTable(value)) continue;
    const cfg = getTableConfig(value as ${coreTableType});
    const pkCols = new Set<string>([
      ...cfg.columns.filter((c) => c.primary).map((c) => c.name),
      ...cfg.primaryKeys.flatMap((pk) => pk.columns.map((c) => c.name)),
    ]);
    const columns: Record<string, { type: string; notNull: boolean }> = {};
    for (const col of cfg.columns) {
      columns[col.name] = {
        type: normalizeSnapshotType(col.getSQLType()),
        notNull: Boolean(col.notNull || pkCols.has(col.name)),
      };
    }
    entries.push([cfg.name, { columns }]);
  }
  entries.sort(([a], [b]) => a.localeCompare(b));
  const tables = Object.fromEntries(entries);
  return \`\${JSON.stringify({ version: 1, dialect: ${
    JSON.stringify(engine)
  }, space: appSpace.id, tables }, null, 2)}\\n\`;
}

async function main(): Promise<void> {
  const args = new Set(Deno.args);
  const targetIdx = Deno.args.indexOf('--target');
  const target = targetIdx >= 0 && Deno.args[targetIdx + 1] ? Deno.args[targetIdx + 1] : TARGET;
  const registeredSpaces = [appSpace] as const;

  if (args.has('--generate')) {
    const schema = await Deno.readTextFile(join(SPACE_DIR, 'schema.ts'));
    const existing: Record<string, string> = {};
    const migrationsRoot = join(SPACE_DIR, 'migrations');
    const walkMigrations = async (dir: string, prefix: string): Promise<void> => {
      try {
        for await (const entry of Deno.readDir(dir)) {
          const rel = prefix ? \`\${prefix}/\${entry.name}\` : entry.name;
          const full = join(dir, entry.name);
          if (entry.isDirectory) {
            await walkMigrations(full, rel);
          } else if (entry.isFile && (entry.name.endsWith('.sql') || entry.name.endsWith('.json'))) {
            existing[rel] = await Deno.readTextFile(full);
          }
        }
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      }
    };
    await walkMigrations(migrationsRoot, '');
    for (const m of appSpace.migrations) {
      if (!(\`\${m.id}/migration.sql\` in existing)) existing[\`\${m.id}/migration.sql\`] = m.sql;
    }
    const nameIdx = Deno.args.indexOf('--name');
    const rawName = (nameIdx >= 0 && Deno.args[nameIdx + 1] ? Deno.args[nameIdx + 1] : 'generated')
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'generated';
    const kitName = (/^[a-z]/.test(rawName) ? rawName : \`m_\${rawName}\`).slice(0, 63);
    const result = await runKit({
      operation: 'generate',
      dialect: ${JSON.stringify(engine)},
      space: appSpace.id,
      name: kitName,
      schema,
      migrations: existing,
    });
    if (result.status === 'ok') {
      const updated = [...appSpace.migrations];
      for (const [relPath, content] of Object.entries(result.files).sort(([a], [b]) => a.localeCompare(b))) {
        const outFile = join(SPACE_DIR, 'migrations', relPath);
        await Deno.mkdir(dirname(outFile), { recursive: true });
        await Deno.writeTextFile(outFile, content);
        if (relPath.endsWith('.sql')) {
          const id = relPath.split('/')[0] || kitName;
          if (!updated.some((m) => m.id === id)) {
            updated.push({ id, sql: content, digest: await migrationDigest(content) });
          }
        }
      }
      const modSrc = \`// deno-fmt-ignore-file\\nimport type { SpaceMigration } from '@netscript/database-drizzle';\\n\\nexport const migrations: readonly SpaceMigration[] = \${JSON.stringify(updated, null, 2)};\\n\`;
      await Deno.writeTextFile(join(SPACE_DIR, 'migrations.generated.ts'), modSrc);
      await Deno.writeTextFile(join(SPACE_DIR, 'snapshot.json'), buildSpaceSnapshotJson());
    } else if (result.status === 'no_changes') {
      const snapPath = join(SPACE_DIR, 'snapshot.json');
      const expectedSnap = buildSpaceSnapshotJson();
      const currentSnap = await Deno.readTextFile(snapPath).catch(() => undefined);
      if (currentSnap !== expectedSnap) {
        await Deno.writeTextFile(snapPath, expectedSnap);
      }
    } else {
      Deno.exitCode = result.status === 'missing_hints' ? 4 : 2;
    }
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (args.has('--dto-emit')) {
    const dtoPath = join(SPACE_DIR, 'dto.ts');
    const dtoSource = await Deno.readTextFile(dtoPath);
    console.log(JSON.stringify({ ok: !dtoSource.includes('drizzle-orm'), file: dtoPath }));
    if (dtoSource.includes('drizzle-orm')) Deno.exitCode = 4;
    return;
  }

  const ownerUrl = resolveOwnerConnectionUrl(target);
${ensureDirBlock}${syncBlock}
  if (args.has('--pull')) {
    const pulled = await runKit({
      operation: 'pull',
      dialect: ${JSON.stringify(engine)},
      live: true,
      url: ownerUrl,
      ${
    engine === 'turso'
      ? '...(resolveTursoAuthToken() ? { authToken: resolveTursoAuthToken() } : {}),'
      : ''
  }
      space: appSpace.id,
    });
    if (pulled.status === 'ok') {
      const files = normalizePull(pulled.files);
      for (const [rel, text] of Object.entries(files)) {
        const outFile = join(SPACE_DIR, 'pulled', rel);
        await Deno.mkdir(dirname(outFile), { recursive: true });
        await Deno.writeTextFile(outFile, text);
      }
      console.log(JSON.stringify({ status: 'ok', files: Object.keys(files) }, null, 2));
    } else {
      Deno.exitCode = pulled.status === 'no_changes' ? 0 : pulled.status === 'missing_hints' ? 4 : 2;
      console.log(JSON.stringify(pulled, null, 2));
    }
    return;
  }

${resetBlock}

  await using port = ${portExpr};

  if (args.has('--plan') || args.has('--status')) {
    console.log(JSON.stringify(await port.plan(target), null, 2));
    return;
  }

  if (args.has('--check')) {
    const report = await port.verifyNoDrift(target);
    console.log(JSON.stringify(report, null, 2));
    if (report.changedSpaces.length > 0) Deno.exitCode = 4;
    return;
  }

  if (args.has('--doctor')) {
    const plan = await port.plan(target);
    const drift = await port.verifyNoDrift(target);
    console.log(JSON.stringify({ target, pending: plan.migrations.length, drift }, null, 2));
    return;
  }

  const plan = await port.plan(target);
  const receipt = await port.apply(plan);
${roleCall}
  let seedResult: unknown = undefined;
  if (Deno.env.get('NETSCRIPT_DB_AUTO_SEED') === 'on-empty') {
    seedResult = await runSeed({ mode: 'on-empty', target, connectionUrl: ownerUrl });
  }

  console.log(JSON.stringify({ target, applied: receipt.applied, seed: seedResult }));
}

if (import.meta.main) {
  await main();
}
`;
}
