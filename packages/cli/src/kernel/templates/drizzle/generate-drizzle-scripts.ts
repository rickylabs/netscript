/**
 * @module templates/drizzle/generate-drizzle-scripts
 *
 * Tier 1 generators for `database/postgres/scripts/migrate.ts` and
 * `database/postgres/scripts/seed.ts` in PostgreSQL 18 Drizzle workspaces.
 */

import type { DbEngine } from '../../domain/db-engine.ts';
import { TEMPLATE_KEYS } from '../../assets/manifest.ts';
import { renderTemplateAssetSync } from '../../adapters/templates/template-asset.ts';
import { drizzleTargetEnvKey } from './generate-drizzle-config.ts';
import {
  generateNonPgDrizzleMigrateScript,
  generateNonPgDrizzleSeedScript,
} from './generate-drizzle-non-pg-scripts.ts';

function deriveSeedTableSymbol(modelName: string): string {
  const base = modelName.replace(/[^A-Za-z0-9]/g, '') || 'ExampleRecord';
  const camel = base.charAt(0).toLowerCase() + base.slice(1);
  return camel.endsWith('s') ? camel : `${camel}s`;
}

/** Generate `database/<engine>/scripts/seed.ts` with representative sample records and idempotent seed ledger. */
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
  const modelName = options.modelName.trim() || 'ExampleRecord';
  const tableSymbol = deriveSeedTableSymbol(modelName);
  const sampleRecordsSource = renderTemplateAssetSync(TEMPLATE_KEYS.serviceSampleRecords, {
    modelName,
  }).trimEnd();
  const useTypedInsert = spaceDir === 'app';
  const schemaImport = useTypedInsert
    ? `import * as appSchema from '../spaces/${spaceDir}/schema.ts';\n`
    : '';
  const insertBlock = useTypedInsert
    ? `      await d.insert(appSchema.${tableSymbol}).values(
        samples.map((sample) => ({
          name: sample.name,
          status: sample.status,
          createdAt: new Date(sample.createdAt),
        })),
      );`
    : `      for (const sample of samples) {
        await d.execute(
          sql\`INSERT INTO \${sql.identifier(SCHEMA_NAME)}.\${sql.identifier(TABLE_NAME)} ("name", "status", "created_at") VALUES (\${sample.name}, \${sample.status}, \${new Date(sample.createdAt)})\`,
        );
      }`;

  return `import { fromFileUrl } from '@std/path';
import { sql } from 'drizzle-orm';
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import {
  defineDatabase,
  fromAspire,
  postgres,
} from '@netscript/database-drizzle-postgres';
${schemaImport}import { appSpace } from '../spaces/${spaceDir}/space.ts';

const TARGET = Deno.env.get('NETSCRIPT_DB_TARGET') ?? ${JSON.stringify(options.configKey)};
const SEED_ID = '0001_initial_records';
const TABLE_NAME = ${JSON.stringify(options.tableName)};
const SCHEMA_NAME = ${JSON.stringify(spaceDir)};

${sampleRecordsSource}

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
  return normalizePostgresConnectionString((direct ?? fromAspire(target)()).trim());
}

async function publishSampleSeedHandoff(): Promise<void> {
  const handoff = new URL('../../../.netscript/sample-seed.json', import.meta.url);
  await Deno.mkdir(new URL('./', handoff), { recursive: true });
  const pending = new URL(\`sample-seed.\${crypto.randomUUID()}.tmp\`, handoff);
  try {
    await Deno.writeTextFile(
      pending,
      JSON.stringify({ version: 1, seedId: crypto.randomUUID() }),
      { createNew: true },
    );
    try {
      // Atomic, no-clobber publication: readers see one complete winning request.
      await Deno.link(fromFileUrl(pending), fromFileUrl(handoff));
    } catch (error) {
      if (!(error instanceof Deno.errors.AlreadyExists)) throw error;
    }
    const request = JSON.parse(await Deno.readTextFile(handoff));
    if (
      request?.version !== 1 ||
      typeof request.seedId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(request.seedId)
    ) {
      throw new Error('Invalid sample seed handoff; inspect .netscript/sample-seed.json.');
    }
  } finally {
    await Deno.remove(pending).catch((error) => {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    });
  }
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
    const result = await handle.transaction(async () => {
      return await handle.spaces[SCHEMA_NAME].execute(async (d) => {
        await d.execute(
          sql\`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('netscript:seed', 0))\`,
        );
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

        const samples = createSampleRecords().toReversed();
${insertBlock}

        await d.execute(
          sql\`INSERT INTO \${sql.identifier(SCHEMA_NAME)}."__ns_seeds" ("id") VALUES (\${SEED_ID}) ON CONFLICT ("id") DO NOTHING\`,
        );

        return { seeded: true, insertedRows: samples.length } as const;
      });
    }, { spaces: [SCHEMA_NAME] });

    if (result.seeded || result.skippedReason === 'already_seeded') {
      await publishSampleSeedHandoff();
    }
    return result;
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
import type { DbSpaceDescriptor } from '@netscript/database-drizzle';
import {
  normalizePull,
  recordMigrations,
  runKit,
} from '@netscript/database-drizzle/control-plane';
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
import { registeredSpaces } from '../spaces/registry.generated.ts';
import { runSeed } from './seed.ts';

const TARGET = Deno.env.get('NETSCRIPT_DB_TARGET') ?? ${JSON.stringify(options.configKey)};
const DEFAULT_SPACE_ID = ${JSON.stringify(spaceDir)};
const WORKSPACE_DIR = dirname(dirname(fromFileUrl(import.meta.url)));

export function resolveOwnerConnectionUrl(target: string = TARGET): string {
  const direct =
    Deno.env.get(\`ConnectionStrings__\${target}\`) ??
    Deno.env.get(${JSON.stringify(envKey)}) ??
    Deno.env.get('DATABASE_URL');
  const raw = (direct ?? fromAspire(target)()).trim();
  return normalizePostgresConnectionString(raw);
}

function quoteIdent(identifier: string): string {
  return '"' + identifier.replaceAll('"', '""') + '"';
}

function quoteLiteral(value: string): string {
  if (value.includes('\\0')) {
    throw new TypeError('SQL string literal cannot contain NUL bytes.');
  }
  return "'" + value.replaceAll("'", "''") + "'";
}

function resolveRequestedSpace(): DbSpaceDescriptor {
  const spaceIdx = Deno.args.indexOf('--space');
  const requested = (spaceIdx >= 0 && Deno.args[spaceIdx + 1]
    ? Deno.args[spaceIdx + 1]
    : Deno.env.get('NETSCRIPT_DB_SPACE')) ?? DEFAULT_SPACE_ID;
  const found = registeredSpaces.find((sp) => sp.id === requested);
  if (!found) {
    throw new Error(
      \`Unknown Drizzle space "\${requested}". Registered spaces: \${registeredSpaces.map((sp) => sp.id).join(', ')}\`,
    );
  }
  return found;
}

async function provisionScopedRoles(
  target: string,
  ownerUrl: string,
  schemas: readonly string[],
  phase: 'roles' | 'grants' | 'all' = 'all',
): Promise<void> {
  const runtimePassword = Deno.env.get('NETSCRIPT_DB_RUNTIME_PASSWORD');
  const cdcPassword = Deno.env.get('NETSCRIPT_DB_CDC_PASSWORD');
  const explicitCdcRole = Deno.env.get('NETSCRIPT_DB_CDC_ROLE');
  const roleScoped = Deno.env.get('NETSCRIPT_DB_ROLE_SCOPED') === 'true' ||
    Boolean(runtimePassword);
  if (!roleScoped) return;

  const runtimeRole = Deno.env.get('NETSCRIPT_DB_RUNTIME_ROLE') ?? 'netscript_tenant_runtime';
  const cdcRole = cdcPassword || explicitCdcRole
    ? (explicitCdcRole ?? 'netscript_replication_reader')
    : undefined;

  const parsedUrl = new URL(ownerUrl);
  const dbName = decodeURIComponent(parsedUrl.pathname.replace(/^\\//, '')) || 'postgres';
  const adminSpace = defineDbSpace('ns_role_admin', { schema: {}, migrations: [], rls: { enabled: false } });

  const handle = await defineDatabase({
    targets: { [target]: postgres({ connection: ownerUrl, max: 1 }) },
    spaces: { [target]: [adminSpace] },
  }).connect();

  try {
    await handle.transaction(async () => {
      await handle.spaces.ns_role_admin.execute(async (d) => {
        await d.execute(
          sql\`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('netscript:provision_roles', 0))\`,
        );
        if (phase === 'roles' || phase === 'all') {
          const statements = buildPrincipalProvisioningSql({
            tenantRuntimeRole: runtimeRole,
            ...(cdcRole ? { replicationReaderRole: cdcRole } : {}),
            schemas: phase === 'roles' ? [] : schemas,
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
        }
        if (phase === 'grants' || phase === 'all') {
          const rt = quoteIdent(runtimeRole);
          const tenant = quoteIdent(TENANT_ROLE_NAME);
          for (const schemaName of schemas) {
            const schema = quoteIdent(schemaName);
            await d.execute(sql.raw(\`CREATE SCHEMA IF NOT EXISTS \${schema}\`));
            await d.execute(sql.raw(\`GRANT USAGE ON SCHEMA \${schema} TO \${rt}, \${tenant}\`));
            await d.execute(sql.raw(\`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA \${schema} TO \${rt}, \${tenant}\`));
            await d.execute(sql.raw(\`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA \${schema} TO \${rt}, \${tenant}\`));
            await d.execute(sql.raw(\`ALTER DEFAULT PRIVILEGES IN SCHEMA \${schema} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO \${rt}, \${tenant}\`));
            await d.execute(sql.raw(\`ALTER DEFAULT PRIVILEGES IN SCHEMA \${schema} GRANT USAGE, SELECT ON SEQUENCES TO \${rt}, \${tenant}\`));
            if (cdcRole) {
              const cdc = quoteIdent(cdcRole);
              await d.execute(sql.raw(\`GRANT USAGE ON SCHEMA \${schema} TO \${cdc}\`));
              await d.execute(sql.raw(\`ALTER DEFAULT PRIVILEGES IN SCHEMA \${schema} REVOKE SELECT ON TABLES FROM \${cdc}\`));
              await d.execute(sql.raw(\`
                DO $ns_cdc_grants$
                DECLARE tbl record;
                BEGIN
                  FOR tbl IN
                    SELECT c.relname AS tablename
                      FROM pg_catalog.pg_class c
                      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                     WHERE n.nspname = \${quoteLiteral(schemaName)}
                       AND c.relkind IN ('r', 'p')
                       AND NOT EXISTS (
                         SELECT 1
                           FROM pg_catalog.pg_publication_tables pt
                          WHERE pt.schemaname = n.nspname
                            AND pt.tablename = c.relname
                       )
                  LOOP
                    EXECUTE format('REVOKE SELECT ON TABLE %I.%I FROM %I', \${quoteLiteral(schemaName)}, tbl.tablename, \${quoteLiteral(cdcRole)});
                  END LOOP;
                  FOR tbl IN
                    SELECT DISTINCT schemaname, tablename
                      FROM pg_catalog.pg_publication_tables
                     WHERE schemaname = \${quoteLiteral(schemaName)}
                  LOOP
                    EXECUTE format('GRANT SELECT ON TABLE %I.%I TO %I', tbl.schemaname, tbl.tablename, \${quoteLiteral(cdcRole)});
                  END LOOP;
                END $ns_cdc_grants$;
              \`));
            }
          }
          if (cdcRole) {
            const cdcMeta = await d.execute(
              sql\`SELECT r.rolreplication,
                         r.rolbypassrls,
                         (EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'rds_replication')
                          AND pg_catalog.pg_has_role(r.oid, 'rds_replication', 'USAGE')) AS has_rds_replication
                    FROM pg_catalog.pg_roles r
                   WHERE r.rolname = \${cdcRole}\`,
            );
            const row = cdcMeta.rows[0] as {
              readonly rolreplication?: boolean;
              readonly rolbypassrls?: boolean;
              readonly has_rds_replication?: boolean;
            } | undefined;
            if (!row?.rolreplication && !row?.has_rds_replication) {
              console.warn(
                \`[netscript/db] Warning: CDC role "\${cdcRole}" on target "\${target}" lacks REPLICATION (and rds_replication). Logical WAL CDC requires REPLICATION (or rds_replication on AWS RDS).\`,
              );
            }
            if (!row?.rolbypassrls) {
              console.warn(
                \`[netscript/db] Warning: CDC role "\${cdcRole}" on target "\${target}" lacks BYPASSRLS. CDC projections with initialSnapshot: true on RLS-enabled tables will fail closed with db.rls.snapshot_filtered until BYPASSRLS is granted (set initialSnapshot: false for WAL-only streaming).\`,
              );
            }
          }
        }
      });
    }, { spaces: ['ns_role_admin'] });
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

function buildSpaceSnapshotJson(space: DbSpaceDescriptor): string {
  const entries: Array<[string, { columns: Record<string, { type: string; notNull: boolean }> }]> = [];
  for (const value of Object.values(space.schema)) {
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
  return \`\${JSON.stringify({ version: 1, dialect: 'postgresql', space: space.id, tables }, null, 2)}\\n\`;
}

async function main(): Promise<void> {
  const args = new Set(Deno.args);
  const targetIdx = Deno.args.indexOf('--target');
  const target = targetIdx >= 0 && Deno.args[targetIdx + 1] ? Deno.args[targetIdx + 1] : TARGET;

  if (args.has('--generate')) {
    const targetSpace = resolveRequestedSpace();
    const targetSpaceDir = join(WORKSPACE_DIR, 'spaces', targetSpace.id);
    const schema = await Deno.readTextFile(join(targetSpaceDir, 'schema.ts'));
    const existing: Record<string, string> = {};
    const migrationsRoot = join(targetSpaceDir, 'migrations');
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
    for (const m of targetSpace.migrations) {
      if (!(\`\${m.id}/migration.sql\` in existing)) existing[\`\${m.id}/migration.sql\`] = m.sql;
    }
    const nameIdx = Deno.args.indexOf('--name');
    const rawNameArg = (nameIdx >= 0 && Deno.args[nameIdx + 1]
      ? Deno.args[nameIdx + 1]
      : Deno.env.get('NETSCRIPT_DB_MIGRATION_NAME')) ?? 'generated';
    const rawName = rawNameArg
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'generated';
    const kitName = (/^[a-z]/.test(rawName) ? rawName : \`m_\${rawName}\`).slice(0, 63);
    const normalize = (input: Readonly<Record<string, string>>): Record<string, string> =>
      Object.fromEntries(
        Object.entries(input).map(([relPath, text]) => [
          relPath,
          relPath.endsWith('.sql')
            ? text.replace(
              /^(\\s*)CREATE\\s+SCHEMA\\s+(?!IF\\s+NOT\\s+EXISTS\\b)("?[a-zA-Z_][a-zA-Z0-9_]*"?\\s*;)/gim,
              '$1CREATE SCHEMA IF NOT EXISTS $2',
            )
            : text,
        ]),
      );
    // Before Drizzle Kit, which does not say which folder it rejects.
    const staged = normalize(existing);
    const recorded = await recordMigrations({
      space: targetSpace.id,
      entries: targetSpace.migrations,
      files: staged,
    });
    const result = await runKit({
      operation: 'generate',
      space: targetSpace.id,
      name: kitName,
      schema,
      migrations: staged,
      recorded: recorded.entries.map((m) => m.id),
    });
    if (result.status !== 'ok' && result.status !== 'no_changes') {
      Deno.exitCode = result.status === 'missing_hints' ? 4 : 2;
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    const files = normalize(result.files);
    const { entries, changed: generated } = await recordMigrations({
      space: targetSpace.id,
      entries: recorded.entries,
      files,
    });
    const changed = [...recorded.changed, ...generated];
    // Without a schema change only the files that a person wrote or edited are new.
    const output = result.status === 'ok' ? files : Object.fromEntries(
      changed.map((id) => [\`\${id}/migration.sql\`, files[\`\${id}/migration.sql\`]]),
    );
    for (const [relPath, content] of Object.entries(output)) {
      const outFile = join(targetSpaceDir, 'migrations', relPath);
      await Deno.mkdir(dirname(outFile), { recursive: true });
      await Deno.writeTextFile(outFile, content);
    }
    const status = result.status === 'ok' || changed.length > 0 ? 'ok' : 'no_changes';
    if (status === 'ok') {
      const modSrc = \`// deno-fmt-ignore-file\\nimport type { SpaceMigration } from '@netscript/database-drizzle';\\n\\nexport const migrations: readonly SpaceMigration[] = \${JSON.stringify(entries, null, 2)};\\n\`;
      await Deno.writeTextFile(join(targetSpaceDir, 'migrations.generated.ts'), modSrc);
    }
    const snapPath = join(targetSpaceDir, 'snapshot.json');
    const expectedSnap = buildSpaceSnapshotJson(targetSpace);
    const currentSnap = await Deno.readTextFile(snapPath).catch(() => undefined);
    if (currentSnap !== expectedSnap) await Deno.writeTextFile(snapPath, expectedSnap);
    const { warnings } = recorded;
    for (const warning of warnings) console.warn(warning);
    console.log(
      JSON.stringify(
        changed.length > 0
          ? { ...result, status, files: output, ...(warnings.length > 0 ? { warnings } : {}) }
          : result,
        null,
        2,
      ),
    );
    return;
  }

  if (args.has('--dto-emit')) {
    const targetSpace = resolveRequestedSpace();
    const dtoPath = join(WORKSPACE_DIR, 'spaces', targetSpace.id, 'dto.ts');
    const dtoSource = await Deno.readTextFile(dtoPath);
    console.log(JSON.stringify({ ok: !dtoSource.includes('drizzle-orm'), file: dtoPath }));
    if (dtoSource.includes('drizzle-orm')) Deno.exitCode = 4;
    return;
  }

  const ownerUrl = resolveOwnerConnectionUrl(target);

  if (args.has('--pull')) {
    const targetSpace = resolveRequestedSpace();
    const targetSpaceDir = join(WORKSPACE_DIR, 'spaces', targetSpace.id);
    const pulled = await runKit({ operation: 'pull', live: true, url: ownerUrl, space: targetSpace.id });
    if (pulled.status === 'ok') {
      const files = normalizePull(pulled.files);
      for (const [rel, text] of Object.entries(files)) {
        const outFile = join(targetSpaceDir, 'pulled', rel);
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

  await provisionScopedRoles(target, ownerUrl, registeredSpaces.map((sp) => sp.id), 'roles');
  const receipt = await port.applyLatest(target);
  await provisionScopedRoles(target, ownerUrl, registeredSpaces.map((sp) => sp.id), 'grants');

  let seedResult: unknown = undefined;
  if (Deno.env.get('NETSCRIPT_DB_AUTO_SEED') === 'on-empty') {
    seedResult = await runSeed({ mode: 'on-empty', target, connectionUrl: ownerUrl });
  }

  const { applied, alreadyBuilt } = receipt;
  console.log(JSON.stringify({ target, applied, alreadyBuilt, seed: seedResult }));
}

if (import.meta.main) {
  await main();
}
`;
}
