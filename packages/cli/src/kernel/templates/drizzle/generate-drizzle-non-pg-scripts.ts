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
  const targetExpr = engine === 'turso'
    ? `turso({ mode: (Deno.env.get('NETSCRIPT_DB_TURSO_MODE') as 'Local' | 'Sync' | 'External' | undefined) ?? 'Local', connection })`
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
  const portExpr = engine === 'turso'
    ? `${adapter.migFn}({ target, mode: (Deno.env.get('NETSCRIPT_DB_TURSO_MODE') as 'Local' | 'Sync' | 'External' | undefined) ?? 'Local', connection: ownerUrl, spaces: [...registeredSpaces] })`
    : `${adapter.migFn}({ target, connection: ownerUrl, spaces: [...registeredSpaces] })`;

  return `import { dirname, fromFileUrl, join } from '@std/path';
import { normalizePull, runKit } from '@netscript/database-drizzle/control-plane';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { fromAspire } from '${adapter.pkg}';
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

async function main(): Promise<void> {
  const args = new Set(Deno.args);
  const targetIdx = Deno.args.indexOf('--target');
  const target = targetIdx >= 0 && Deno.args[targetIdx + 1] ? Deno.args[targetIdx + 1] : TARGET;
  const registeredSpaces = [appSpace] as const;

  if (args.has('--generate')) {
    const schema = await Deno.readTextFile(join(SPACE_DIR, 'schema.ts'));
    const existing: Record<string, string> = {};
    for (const m of appSpace.migrations) existing[\`\${m.id}/migration.sql\`] = m.sql;
    const nextNum = String(appSpace.migrations.length + 1).padStart(4, '0');
    const result = await runKit({
      operation: 'generate',
      dialect: ${JSON.stringify(engine)},
      space: appSpace.id,
      name: \`\${nextNum}_generated\`,
      schema,
      migrations: existing,
    });
    if (result.status === 'ok') {
      const sqlEntries = Object.entries(result.files).filter(([k]) => k.endsWith('.sql')).sort();
      const updated = [...appSpace.migrations];
      for (const [relPath, content] of sqlEntries) {
        const id = relPath.split('/')[0] || \`\${nextNum}_generated\`;
        if (!updated.some((m) => m.id === id)) {
          updated.push({ id, sql: content, digest: await migrationDigest(content) });
        }
        const outFile = join(SPACE_DIR, 'migrations', relPath);
        await Deno.mkdir(dirname(outFile), { recursive: true });
        await Deno.writeTextFile(outFile, content);
      }
      const modSrc = \`// deno-fmt-ignore-file\\nimport type { SpaceMigration } from '@netscript/database-drizzle';\\n\\nexport const migrations: readonly SpaceMigration[] = \${JSON.stringify(updated, null, 2)};\\n\`;
      await Deno.writeTextFile(join(SPACE_DIR, 'migrations.generated.ts'), modSrc);
    } else if (result.status !== 'no_changes') {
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

  if (args.has('--pull')) {
    const pulled = await runKit({
      operation: 'pull',
      dialect: ${JSON.stringify(engine)},
      live: true,
      url: ownerUrl,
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
