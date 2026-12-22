/**
 * @module templates/drizzle/generate-drizzle-scripts
 *
 * Tier 1 generators for `database/postgres/scripts/migrate.ts` and
 * `database/postgres/scripts/seed.ts` in PostgreSQL 18 Drizzle workspaces.
 */

import { toKebabCase } from '@std/text';
import type { DbEngine } from '../../domain/db-engine.ts';
import { drizzleTargetEnvKey } from './generate-drizzle-config.ts';
import {
  generateNonPgDrizzleMigrateScript,
  generateNonPgDrizzleSeedScript,
} from './generate-drizzle-non-pg-scripts.ts';

/** Generate `database/<engine>/scripts/seed.ts` with idempotent seed ledger. */
export function generateDrizzleSeedScript(options: {
  readonly configKey: string;
  readonly modelName: string;
  readonly tableName: string;
  readonly engine?: DbEngine;
  readonly spaceDir?: 'app' | 'public';
}): string {
  if (options.engine && options.engine !== 'postgres') {
    return generateNonPgDrizzleSeedScript({
      engine: options.engine,
      configKey: options.configKey,
      modelName: options.modelName,
      tableName: options.tableName,
      spaceDir: options.spaceDir,
    });
  }
  const spaceDir = options.spaceDir ?? 'app';
  const envKey = drizzleTargetEnvKey(options.configKey);
  const labelPrefix = toKebabCase(options.modelName).replace(/-/g, ' ');
  return `import { sql } from 'drizzle-orm';
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import {
  defineDatabase,
  fromAspire,
  postgres,
} from '@netscript/database-drizzle-postgres';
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
  return normalizePostgresConnectionString(direct ?? fromAspire(target)());
}

/** Run idempotent seed ledger inside an owner transaction. */
export async function runSeed(options: SeedRunOptions = {}): Promise<SeedRunResult> {
  const mode = options.mode ??
    (Deno.env.get('NETSCRIPT_DB_AUTO_SEED') === 'on-empty' ? 'on-empty' : 'manual');
  const target = options.target ?? TARGET;

  if (mode === 'on-empty') {
    if (Deno.env.get('CI') === 'true') {
      return { seeded: false, skippedReason: 'ci', insertedRows: 0 };
    }
    if (Deno.env.get('NETSCRIPT_ENV') === 'production') {
      return { seeded: false, skippedReason: 'production', insertedRows: 0 };
    }
  }

  const connection = options.connectionUrl ?? resolveOwnerConnectionUrl(target);
  const handle = await defineDatabase({
    targets: { [target]: postgres({ connection, max: 1 }) },
    spaces: { [target]: [appSpace] },
  }).connect();

  try {
    return await handle.spaces[SCHEMA_NAME].execute(async (d) => {
      await d.execute(sql.raw(\`
        CREATE TABLE IF NOT EXISTS "\${SCHEMA_NAME}"."__ns_seeds" (
          "id" text PRIMARY KEY NOT NULL,
          "applied_at" timestamptz(3) DEFAULT now() NOT NULL
        )
      \`));

      const recorded = await d.execute(sql.raw(
        \`SELECT 1 AS ok FROM "\${SCHEMA_NAME}"."__ns_seeds" WHERE "id" = '\${SEED_ID}' LIMIT 1\`,
      ));
      if (recorded.rows.length > 0) {
        return { seeded: false, skippedReason: 'already_seeded', insertedRows: 0 } as const;
      }

      if (mode === 'on-empty') {
        const existing = await d.execute(sql.raw(\`SELECT 1 AS ok FROM "\${SCHEMA_NAME}"."\${TABLE_NAME}" LIMIT 1\`));
        if (existing.rows.length > 0) {
          return { seeded: false, skippedReason: 'not_empty', insertedRows: 0 } as const;
        }
      }

      const samples = [
        { name: ${JSON.stringify(`Primary ${labelPrefix}`)}, status: 'active' },
        { name: ${JSON.stringify(`Secondary ${labelPrefix}`)}, status: 'active' },
        { name: ${JSON.stringify(`Archived ${labelPrefix}`)}, status: 'archived' },
      ];

      for (const sample of samples) {
        await d.execute(
          sql\`INSERT INTO \${sql.identifier(SCHEMA_NAME)}.\${sql.identifier(TABLE_NAME)} ("name", "status") VALUES (\${sample.name}, \${sample.status})\`,
        );
      }

      await d.execute(
        sql\`INSERT INTO \${sql.identifier(SCHEMA_NAME)}."__ns_seeds" ("id") VALUES (\${SEED_ID}) ON CONFLICT ("id") DO NOTHING\`,
      );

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
  const result = await runSeed({ mode });
  console.log(JSON.stringify(result));
}
`;
}

/** Generate `database/<engine>/scripts/migrate.ts` (migrations, role provisioning, kit tasks, AutoSeed). */
export function generateDrizzleMigrateScript(options: {
  readonly configKey: string;
  readonly engine?: DbEngine;
  readonly spaceDir?: 'app' | 'public';
}): string {
  if (options.engine && options.engine !== 'postgres') {
    return generateNonPgDrizzleMigrateScript({
      engine: options.engine,
      configKey: options.configKey,
      spaceDir: options.spaceDir,
    });
  }
  const spaceDir = options.spaceDir ?? 'app';
  const envKey = drizzleTargetEnvKey(options.configKey);
  return `import { dirname, fromFileUrl, join } from '@std/path';
import { isTable, sql } from 'drizzle-orm';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { DbError } from '@netscript/database/contracts';
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import { normalizePull, runKit } from '@netscript/database-drizzle/control-plane';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import {
  defineDatabase,
  defineDbSpace,
  fromAspire,
  postgres,
} from '@netscript/database-drizzle-postgres';
import { createPostgresMigrationPort } from '@netscript/database-drizzle-postgres/migrations';
import {
  buildPrincipalProvisioningSql,
  TENANT_ROLE_NAME,
} from '@netscript/database-drizzle-postgres/rls';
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
  const raw = direct ?? fromAspire(target)();
  return normalizePostgresConnectionString(raw);
}

function quoteIdent(identifier: string): string {
  return '"' + identifier.replaceAll('"', '""') + '"';
}

async function provisionScopedRoles(
  target: string,
  ownerUrl: string,
  schemas: readonly string[],
): Promise<void> {
  const runtimePassword = Deno.env.get('NETSCRIPT_DB_RUNTIME_PASSWORD');
  const cdcPassword = Deno.env.get('NETSCRIPT_DB_CDC_PASSWORD');
  const roleScoped = Deno.env.get('NETSCRIPT_DB_ROLE_SCOPED') === 'true' ||
    Boolean(runtimePassword);
  if (!roleScoped) return;

  const runtimeRole = Deno.env.get('NETSCRIPT_DB_RUNTIME_ROLE') ?? 'netscript_tenant_runtime';
  const cdcRole = cdcPassword
    ? (Deno.env.get('NETSCRIPT_DB_CDC_ROLE') ?? 'netscript_replication_reader')
    : undefined;

  const parsedUrl = new URL(ownerUrl);
  const dbName = decodeURIComponent(parsedUrl.pathname.replace(/^\\//, '')) || 'postgres';
  const adminSpace = defineDbSpace('ns_role_admin', { schema: {}, migrations: [], rls: { enabled: false } });

  const handle = await defineDatabase({
    targets: { [target]: postgres({ connection: ownerUrl, max: 1 }) },
    spaces: { [target]: [adminSpace] },
  }).connect();

  try {
    await handle.spaces.ns_role_admin.execute(async (d) => {
      const statements = buildPrincipalProvisioningSql({
        tenantRuntimeRole: runtimeRole,
        ...(cdcRole ? { replicationReaderRole: cdcRole } : {}),
        schemas,
        passwords: {
          ...(runtimePassword ? { tenantRuntime: runtimePassword } : {}),
          ...(cdcPassword ? { replicationReader: cdcPassword } : {}),
        },
      });
      for (const stmt of statements) await d.execute(sql.raw(stmt));
      await d.execute(
        sql.raw(\`GRANT CONNECT ON DATABASE \${quoteIdent(dbName)} TO \${quoteIdent(runtimeRole)}\`),
      );
      if (cdcRole) {
        await d.execute(
          sql.raw(\`GRANT CONNECT ON DATABASE \${quoteIdent(dbName)} TO \${quoteIdent(cdcRole)}\`),
        );
      }
      for (const schemaName of schemas) {
        const schema = quoteIdent(schemaName);
        const rt = quoteIdent(runtimeRole);
        const tenant = quoteIdent(TENANT_ROLE_NAME);
        await d.execute(sql.raw(\`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA \${schema} TO \${rt}, \${tenant}\`));
        await d.execute(sql.raw(\`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA \${schema} TO \${rt}, \${tenant}\`));
        await d.execute(sql.raw(\`ALTER DEFAULT PRIVILEGES IN SCHEMA \${schema} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO \${rt}, \${tenant}\`));
        await d.execute(sql.raw(\`ALTER DEFAULT PRIVILEGES IN SCHEMA \${schema} GRANT USAGE, SELECT ON SEQUENCES TO \${rt}, \${tenant}\`));
        if (cdcRole) {
          const cdc = quoteIdent(cdcRole);
          await d.execute(sql.raw(\`GRANT SELECT ON ALL TABLES IN SCHEMA \${schema} TO \${cdc}\`));
          await d.execute(sql.raw(\`ALTER DEFAULT PRIVILEGES IN SCHEMA \${schema} GRANT SELECT ON TABLES TO \${cdc}\`));
        }
      }
    });
  } finally {
    await handle.close();
  }
}

function normalizePgSnapshotType(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/\\s+/g, ' ')
    .replace(/\\s+\\(/g, '(')
    .replace(/^(?:pg_catalog|public)\\./, '')
    .replace(/^"([^"]+)"$/, '$1');
  if (cleaned === 'serial' || cleaned === 'int' || cleaned === 'int4') return 'integer';
  if (cleaned === 'bigserial' || cleaned === 'int8') return 'bigint';
  if (cleaned === 'smallserial' || cleaned === 'int2') return 'smallint';
  if (cleaned === 'bool') return 'boolean';
  if (cleaned === 'float4') return 'real';
  if (cleaned === 'float8') return 'double precision';
  if (cleaned === 'timestamptz') return 'timestamp with time zone';
  if (cleaned === 'timestamp') return 'timestamp without time zone';
  const tstzPrec = /^timestamptz\\((\\d+)\\)$/.exec(cleaned);
  if (tstzPrec) return \`timestamp(\${tstzPrec[1]}) with time zone\`;
  const tsNoTzPrec = /^timestamp\\((\\d+)\\)(?:\\s+without time zone)?$/.exec(cleaned);
  if (tsNoTzPrec) return \`timestamp(\${tsNoTzPrec[1]}) without time zone\`;
  if (cleaned === 'timetz') return 'time with time zone';
  if (cleaned === 'time') return 'time without time zone';
  const tzPrec = /^timetz\\((\\d+)\\)$/.exec(cleaned);
  if (tzPrec) return \`time(\${tzPrec[1]}) with time zone\`;
  const tNoTzPrec = /^time\\((\\d+)\\)(?:\\s+without time zone)?$/.exec(cleaned);
  if (tNoTzPrec) return \`time(\${tNoTzPrec[1]}) without time zone\`;
  const vc = /^varchar\\((\\d+)\\)$/.exec(cleaned);
  if (vc) return \`character varying(\${vc[1]})\`;
  const ch = /^char\\((\\d+)\\)$/.exec(cleaned);
  if (ch) return \`character(\${ch[1]})\`;
  const dec = /^(?:decimal|numeric)\\((\\d+)\\s*,\\s*(\\d+)\\)$/.exec(cleaned);
  if (dec) return \`numeric(\${dec[1]},\${dec[2]})\`;
  if (cleaned === 'text[]' || cleaned === '_text') return 'text[]';
  return cleaned;
}

function buildSpaceSnapshotJson(): string {
  const entries: Array<[string, { columns: Record<string, { type: string; notNull: boolean }> }]> = [];
  for (const value of Object.values(appSpace.schema)) {
    if (!isTable(value)) continue;
    const cfg = getTableConfig(value as PgTable);
    const pkCols = new Set<string>([
      ...cfg.columns.filter((c) => c.primary).map((c) => c.name),
      ...cfg.primaryKeys.flatMap((pk) => pk.columns.map((c) => c.name)),
    ]);
    const columns: Record<string, { type: string; notNull: boolean }> = {};
    for (const col of cfg.columns) {
      columns[col.name] = {
        type: normalizePgSnapshotType(col.getSQLType()),
        notNull: Boolean(col.notNull || pkCols.has(col.name)),
      };
    }
    entries.push([cfg.name, { columns }]);
  }
  entries.sort(([a], [b]) => a.localeCompare(b));
  const tables = Object.fromEntries(entries);
  return \`\${JSON.stringify({ version: 1, dialect: 'postgresql', space: appSpace.id, tables }, null, 2)}\\n\`;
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
      space: appSpace.id,
      name: kitName,
      schema,
      migrations: existing,
    });
    if (result.status === 'ok') {
      const updated = [...appSpace.migrations];
      for (const [relPath, rawContent] of Object.entries(result.files).sort(([a], [b]) => a.localeCompare(b))) {
        const content = relPath.endsWith('.sql')
          ? rawContent.replace(
            /^(\\s*)CREATE\\s+SCHEMA\\s+(?!IF\\s+NOT\\s+EXISTS\\b)("?[a-zA-Z_][a-zA-Z0-9_]*"?\\s*;)/gim,
            '$1CREATE SCHEMA IF NOT EXISTS $2',
          )
          : rawContent;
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

  if (args.has('--pull')) {
    const pulled = await runKit({ operation: 'pull', live: true, url: ownerUrl, space: appSpace.id });
    if (pulled.status === 'ok') {
      const files = normalizePull(pulled.files);
      for (const [rel, text] of Object.entries(files)) {
        const outFile = join(SPACE_DIR, 'pulled', rel);
        await Deno.mkdir(dirname(outFile), { recursive: true });
        await Deno.writeTextFile(outFile, text);
      }
      console.log(JSON.stringify({ status: 'ok', files: Object.keys(files) }, null, 2));
    } else {
      Deno.exitCode = pulled.status === 'no_changes'
        ? 0
        : pulled.status === 'missing_hints'
        ? 4
        : 2;
      console.log(JSON.stringify(pulled, null, 2));
    }
    return;
  }

  if (args.has('--reset')) {
    if (Deno.env.get('CI') === 'true' || Deno.env.get('NETSCRIPT_ENV') === 'production') {
      throw new DbError('db.policy.denied', { target });
    }
    const adminSpace = defineDbSpace('ns_reset_admin', { schema: {}, migrations: [], rls: { enabled: false } });
    const handle = await defineDatabase({
      targets: { [target]: postgres({ connection: ownerUrl, max: 1 }) },
      spaces: { [target]: [adminSpace] },
    }).connect();
    try {
      await handle.spaces.ns_reset_admin.execute(async (d) => {
        for (const sp of registeredSpaces) {
          await d.execute(sql.raw(\`DROP SCHEMA IF EXISTS \${quoteIdent(sp.id)} CASCADE\`));
          if (sp.id === 'public') await d.execute(sql.raw('CREATE SCHEMA "public"'));
        }
      });
    } finally {
      await handle.close();
    }
  }

  await using port = createPostgresMigrationPort({
    target,
    connection: ownerUrl,
    spaces: [...registeredSpaces],
  });

  if (args.has('--plan') || args.has('--status')) {
    const plan = await port.plan(target);
    console.log(JSON.stringify(plan, null, 2));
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
  await provisionScopedRoles(target, ownerUrl, registeredSpaces.map((sp) => sp.id));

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
