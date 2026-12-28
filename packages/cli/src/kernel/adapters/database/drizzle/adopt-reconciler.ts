/**
 * @module kernel/adapters/database/drizzle/adopt-reconciler
 *
 * Phase 0 read-only preflight (with column-type & CHECK verification) and
 * Phase 1 per-space atomic adoption + Phase 2 runnable workspace cutover for
 * `netscript db adopt` (0.0.x Prisma -> Drizzle PostgreSQL 18).
 */

import { basename, join, resolve } from '@std/path';
import { sql } from 'drizzle-orm';
import { DbError } from '@netscript/database/contracts';
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import { migrationDigest, splitPostgresSql } from '@netscript/database-drizzle/migrations';
import { defineDatabase, defineDbSpace, postgres } from '@netscript/database-drizzle-postgres';
import { createPostgresMigrationStore } from '@netscript/database-drizzle-postgres/migrations';
import type {
  AdoptCheckViolation,
  AdoptExecutionResult,
  AdoptIncompatibleColumn,
  AdoptPreflightReport,
  AdoptSpacePlan,
  AdoptUnknownColumn,
} from '../../../application/database/adopt-prisma-database.ts';
import { normalizePgTypeName, parseExpectedCatalogFromDdl } from './catalog-matcher.ts';
import { buildSpaceReconciliationStatements } from './adopt-sql-builder.ts';
import { PLUGIN_ADOPT_CATALOG } from './plugin-adopt-catalog.ts';
import { convertPrismaToDrizzleSpace, parsePrismaSchema } from './prisma-schema-parser.ts';
import { generateDrizzleConfig } from '../../../templates/drizzle/generate-drizzle-config.ts';
import {
  generateDrizzleAppSpaceBundle,
  generateDrizzleDatabaseDenoJson,
  generateDrizzleDatabaseFacadeMod,
  generateDrizzleDatabaseRegistry,
  generateDrizzleEngineMod,
  generateDrizzleMigrateScript,
  generateDrizzleSeedScript,
  generateDrizzleSpacesRegistry,
} from '../../../templates/drizzle/generate-drizzle-workspace.ts';

export { buildSpaceReconciliationStatements } from './adopt-sql-builder.ts';
export type {
  AdoptCheckViolation,
  AdoptExecutionResult,
  AdoptIncompatibleColumn,
  AdoptPreflightReport,
  AdoptSpacePlan,
  AdoptUnknownColumn,
} from '../../../application/database/adopt-prisma-database.ts';

const LOCK_NOTICE =
  'PostgreSQL ALTER COLUMN TYPE conversions (timestamp(3) -> timestamptz(3), uuid -> varchar(191)) ' +
  'rewrite affected plugin tables under an ACCESS EXCLUSIVE lock. Review planned SQL before confirming.';

function quoteIdent(id: string): string {
  return '"' + id.replaceAll('"', '""') + '"';
}

function isCompatibleLegacyType(
  table: string,
  col: string,
  actualNorm: string,
  expectedNorm: string,
): boolean {
  if (actualNorm === expectedNorm) return true;
  if (
    expectedNorm === 'timestamp(3) with time zone' &&
    (actualNorm === 'timestamp(3) without time zone' ||
      actualNorm === 'timestamp without time zone')
  ) {
    return true;
  }
  if (
    (table === 'job_execution_history' || table === 'trigger_events') &&
    col === 'id' &&
    actualNorm === 'uuid'
  ) {
    return true;
  }
  return false;
}

/** Run Phase 0 strictly read-only preflight across all 4 first-party plugin spaces. */
export async function preflightAdoptDatabase(options: {
  readonly target: string;
  readonly ownerUrl: string;
}): Promise<AdoptPreflightReport> {
  const url = normalizePostgresConnectionString(options.ownerUrl);
  const inspectSpace = defineDbSpace('ns_adopt_inspect', {
    schema: {},
    migrations: [],
    rls: { enabled: false },
  });
  const handle = await defineDatabase({
    targets: { [options.target]: postgres({ connection: url, max: 1 }) },
    spaces: { [options.target]: [inspectSpace] },
  }).connect();

  try {
    return await handle.spaces.ns_adopt_inspect!.execute(async (d) => {
      const spaces: AdoptSpacePlan[] = [];
      const unknownColumns: AdoptUnknownColumn[] = [];
      const incompatibleColumns: AdoptIncompatibleColumn[] = [];
      const checkViolations: AdoptCheckViolation[] = [];

      const publicTableRes = await d.execute(sql`
        SELECT c.relname AS name
          FROM pg_catalog.pg_class c
          JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
      `);
      const publicAll = new Set(
        publicTableRes.rows.map((r: unknown) => String((r as { name: string }).name)),
      );

      for (const spec of PLUGIN_ADOPT_CATALOG) {
        const specMigrations = await Promise.all(
          spec.migrations.map(async (m) => ({
            id: m.id,
            sql: m.sql,
            digest: await migrationDigest(m.sql),
          })),
        );
        const canonicalDigest = specMigrations[0]!.digest;
        const expectedCatalog = parseExpectedCatalogFromDdl(
          spec.migrations.map((m) => m.sql).join('\n'),
        );
        const tablesInPublic = spec.legacyTables.filter((t) => publicAll.has(t));

        const targetTableRes = await d.execute(sql`
          SELECT c.relname AS name
            FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = ${spec.spaceId} AND c.relkind IN ('r', 'p')
        `);
        const targetAll = new Set(
          targetTableRes.rows.map((r: unknown) => String((r as { name: string }).name)),
        );
        const tablesInTargetSchema = spec.tables.filter((t) => targetAll.has(t));

        const appliedDigests = new Map<string, string>();
        if (targetAll.has('__ns_migrations')) {
          const migRows = await d.execute(
            sql.raw(
              `SELECT id, digest FROM ${quoteIdent(spec.spaceId)}."__ns_migrations"`,
            ),
          );
          for (const rawRow of migRows.rows) {
            const row = rawRow as { id?: string; digest?: string };
            if (row.id !== undefined && row.digest !== undefined) {
              appliedDigests.set(String(row.id), String(row.digest));
            }
          }
        }
        const pendingMigrations = specMigrations.filter(
          (m) => appliedDigests.get(m.id) !== m.digest,
        );
        const baselined = pendingMigrations.length === 0;

        if (
          baselined && tablesInPublic.length === 0 &&
          tablesInTargetSchema.length === spec.tables.length
        ) {
          spaces.push({
            spaceId: spec.spaceId,
            status: 'already_adopted',
            tablesInPublic: [],
            tablesInTargetSchema,
            w5OnlyTablesToCreate: [],
            canonicalDigest,
            plannedSql: [],
          });
          continue;
        }
        if (tablesInPublic.length === 0 && tablesInTargetSchema.length === 0) {
          spaces.push({
            spaceId: spec.spaceId,
            status: 'not_present',
            tablesInPublic: [],
            tablesInTargetSchema: [],
            w5OnlyTablesToCreate: [...spec.w5OnlyTables],
            canonicalDigest,
            plannedSql: [],
          });
          continue;
        }

        for (const table of tablesInPublic) {
          const colRes = await d.execute(sql`
            SELECT a.attname AS col,
                   pg_catalog.format_type(a.atttypid, a.atttypmod) AS typ
              FROM pg_catalog.pg_attribute a
              JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
              JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relname = ${table}
               AND a.attnum > 0 AND NOT a.attisdropped
          `);
          const expectedTable = expectedCatalog.get(table);
          const legacyOnly = new Set(spec.legacyOnlyColumns[table] ?? []);
          for (const row of colRes.rows) {
            const col = String((row as { col: string }).col);
            const actualNorm = normalizePgTypeName(
              String((row as { typ: string }).typ),
            );
            if (legacyOnly.has(col)) continue;
            const expectedCol = expectedTable?.get(col);
            if (!expectedCol) {
              unknownColumns.push({ space: spec.spaceId, table, column: col });
            } else if (
              !isCompatibleLegacyType(
                table,
                col,
                actualNorm,
                expectedCol.typeNorm,
              )
            ) {
              incompatibleColumns.push({
                space: spec.spaceId,
                table,
                column: col,
                actualType: actualNorm,
                expectedType: expectedCol.typeNorm,
              });
            }
          }
        }

        for (const probe of spec.checkProbes) {
          const schemaForProbe = tablesInPublic.includes(probe.table)
            ? 'public'
            : tablesInTargetSchema.includes(probe.table)
            ? spec.spaceId
            : undefined;
          if (!schemaForProbe) continue;
          const cntRes = await d.execute(
            sql.raw(
              `SELECT count(*)::int AS cnt FROM ${quoteIdent(schemaForProbe)}.${
                quoteIdent(probe.table)
              } WHERE ${probe.violationWhere}`,
            ),
          );
          const offendingRows = Number(
            (cntRes.rows[0] as { cnt?: number } | undefined)?.cnt ?? 0,
          );
          if (offendingRows > 0) {
            checkViolations.push({
              space: spec.spaceId,
              table: probe.table,
              constraint: probe.constraint,
              offendingRows,
            });
          }
        }

        const needsInit = pendingMigrations.some((m) => m.id === '0001_init');
        const plannedSql: string[] = needsInit
          ? [
            ...buildSpaceReconciliationStatements(spec, {
              tablesInPublic,
              tablesInTargetSchema,
            }),
          ]
          : [];
        for (const migration of pendingMigrations) {
          if (migration.id === '0001_init') continue;
          plannedSql.push(...splitPostgresSql(migration.sql));
        }
        spaces.push({
          spaceId: spec.spaceId,
          status: 'ready',
          tablesInPublic,
          tablesInTargetSchema,
          w5OnlyTablesToCreate: spec.w5OnlyTables.filter((t) => !targetAll.has(t)),
          canonicalDigest,
          plannedSql,
          pendingMigrationIds: pendingMigrations.map((m) => m.id),
        });
      }

      return {
        ok: unknownColumns.length === 0 && incompatibleColumns.length === 0 &&
          checkViolations.length === 0,
        target: options.target,
        spaces,
        unknownColumns,
        incompatibleColumns,
        checkViolations,
        lockNotice: LOCK_NOTICE,
      };
    });
  } finally {
    await handle.close();
  }
}

/**
 * Execute Phase 1 per-space atomic adoption under the target advisory lock.
 * Re-verifies preflight inside the lock before mutating any space.
 */
export async function executeAdoptSpaces(options: {
  readonly target: string;
  readonly ownerUrl: string;
  readonly preflight: AdoptPreflightReport;
}): Promise<AdoptExecutionResult> {
  if (!options.preflight.ok) {
    throw new DbError('db.policy.denied', { target: options.target });
  }
  const url = normalizePostgresConnectionString(options.ownerUrl);
  const adoptedSpaces: string[] = [];
  const skippedSpaces: string[] = [];

  await using store = createPostgresMigrationStore({
    target: options.target,
    connection: url,
  });
  await store.withLock(async (session) => {
    const lockedPreflight = await preflightAdoptDatabase({
      target: options.target,
      ownerUrl: url,
    });
    if (!lockedPreflight.ok) {
      throw new DbError('db.policy.denied', { target: options.target });
    }
    for (const spacePlan of lockedPreflight.spaces) {
      if (spacePlan.status === 'already_adopted') {
        skippedSpaces.push(spacePlan.spaceId);
        continue;
      }
      if (spacePlan.status === 'not_present') continue;
      const spec = PLUGIN_ADOPT_CATALOG.find((s) => s.spaceId === spacePlan.spaceId)!;
      const pendingIds = new Set(
        spacePlan.pendingMigrationIds ?? spec.migrations.map((m) => m.id),
      );
      for (const migration of spec.migrations) {
        if (!pendingIds.has(migration.id)) continue;
        const digest = await migrationDigest(migration.sql);
        const statements = migration.id === '0001_init'
          ? buildSpaceReconciliationStatements(spec, spacePlan)
          : splitPostgresSql(migration.sql);
        await session.commit({
          namespace: spec.spaceId,
          id: migration.id,
          digest,
          statements,
        });
      }
      adoptedSpaces.push(spec.spaceId);
    }
  });

  return { target: options.target, adoptedSpaces, skippedSpaces };
}

/** Phase 2 runnable workspace cutover executed strictly after all DB spaces commit. */
export async function performAdoptWorkspaceCutover(input: {
  readonly projectRoot: string;
  readonly target: string;
  readonly preflight: AdoptPreflightReport;
}): Promise<{ readonly filesWritten: readonly string[] }> {
  const root = resolve(input.projectRoot);
  const filesWritten: string[] = [];
  const workspaceDir = join(root, 'database', 'postgres');
  const scriptsDir = join(workspaceDir, 'scripts');
  await Deno.mkdir(scriptsDir, { recursive: true });

  const projectName = await readProjectName(root);
  const write = async (path: string, content: string): Promise<void> => {
    await Deno.writeTextFile(path, content);
    filesWritten.push(path);
  };

  await write(
    join(workspaceDir, 'drizzle.config.ts'),
    generateDrizzleConfig({ configKey: input.target }),
  );

  // Convert and clean up legacy `.prisma` schemas.
  const schemaDir = join(workspaceDir, 'schema');
  const prismaFiles: string[] = [];
  let prismaCombined = '';
  try {
    for await (const entry of Deno.readDir(schemaDir)) {
      if (entry.isFile && entry.name.endsWith('.prisma')) {
        const fp = join(schemaDir, entry.name);
        prismaFiles.push(fp);
        prismaCombined += '\n' + (await Deno.readTextFile(fp));
      }
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }

  let primarySpaceDir: 'public' | 'app' = 'app';
  let seedModelName = 'ExampleRecord';
  let seedTableName = 'example_records';

  if (prismaCombined.trim().length > 0) {
    const parsed = parsePrismaSchema(prismaCombined);
    if (parsed.models.length > 0 || parsed.enums.length > 0) {
      primarySpaceDir = 'public';
      seedModelName = parsed.models[0]?.name ?? seedModelName;
      seedTableName = parsed.models[0]?.tableName ?? seedTableName;
      const converted = convertPrismaToDrizzleSpace(parsed, {
        pgSchemaName: 'public',
      });
      const pubDir = join(workspaceDir, 'spaces', 'public');
      await Deno.mkdir(pubDir, { recursive: true });
      await write(join(pubDir, 'schema.ts'), converted.schemaTs);
      await write(join(pubDir, 'dto.ts'), converted.dtoTs);
      await write(join(pubDir, 'snapshot.json'), converted.snapshotJson);
      await write(
        join(pubDir, 'migrations.generated.ts'),
        `// deno-fmt-ignore-file\nimport type { SpaceMigration } from '@netscript/database-drizzle';\n\nexport const migrations: readonly SpaceMigration[] = [];\n`,
      );
      await write(
        join(pubDir, 'space.ts'),
        `import { defineDbSpace } from '@netscript/database-drizzle-postgres';\nimport * as schema from './schema.ts';\nimport { migrations } from './migrations.generated.ts';\n\nexport const appSpace = defineDbSpace('public', {\n  adoptPublic: true,\n  schema,\n  migrations,\n  dependsOn: [],\n  rls: { enabled: false },\n});\n`,
      );
    }
  }

  if (primarySpaceDir === 'app') {
    const appDir = join(workspaceDir, 'spaces', 'app');
    const initMigDir = join(appDir, 'migrations', '0001_init');
    await Deno.mkdir(initMigDir, { recursive: true });
    const bundle = await generateDrizzleAppSpaceBundle({
      modelName: seedModelName,
    });
    seedTableName = bundle.tableName;
    await write(join(appDir, 'schema.ts'), bundle.schemaTs);
    await write(join(appDir, 'dto.ts'), bundle.dtoTs);
    await write(join(appDir, 'space.ts'), bundle.spaceTs);
    await write(join(appDir, 'migrations.generated.ts'), bundle.migrationsTs);
    await write(join(appDir, 'snapshot.json'), bundle.snapshotJson);
    await write(join(initMigDir, 'migration.sql'), bundle.initSql);
    await write(join(initMigDir, 'snapshot.json'), bundle.kitSnapshotJson);
  }

  await write(
    join(workspaceDir, 'spaces', 'registry.generated.ts'),
    generateDrizzleSpacesRegistry([
      { spaceId: primarySpaceDir, entryFile: 'space.ts', exportName: 'appSpace' },
    ]),
  );

  // Remove legacy `.prisma` schema files after Drizzle space files are committed.
  for (const fp of prismaFiles) {
    await Deno.remove(fp).catch(() => {});
  }

  await write(
    join(workspaceDir, 'deno.json'),
    generateDrizzleDatabaseDenoJson({
      projectName,
      configKey: input.target,
      importMode: 'jsr',
      spaceDir: primarySpaceDir,
    }),
  );
  await write(
    join(workspaceDir, 'mod.ts'),
    generateDrizzleEngineMod(input.target, primarySpaceDir),
  );
  await write(
    join(scriptsDir, 'migrate.ts'),
    generateDrizzleMigrateScript({
      configKey: input.target,
      spaceDir: primarySpaceDir,
    }),
  );
  await write(
    join(scriptsDir, 'seed.ts'),
    generateDrizzleSeedScript({
      configKey: input.target,
      modelName: seedModelName,
      tableName: seedTableName,
      spaceDir: primarySpaceDir,
    }),
  );
  await write(
    join(root, 'database', 'registry.ts'),
    generateDrizzleDatabaseRegistry(input.target),
  );
  await write(
    join(root, 'database', 'mod.ts'),
    generateDrizzleDatabaseFacadeMod(),
  );

  await updateAppsettingsAndRootDenoJson(root, input.target, filesWritten);
  return { filesWritten };
}

async function readProjectName(root: string): Promise<string> {
  try {
    const raw = JSON.parse(
      await Deno.readTextFile(join(root, 'appsettings.json')),
    ) as {
      NetScript?: { Name?: string };
    };
    if (raw.NetScript?.Name) return raw.NetScript.Name;
  } catch { /* fallback below */ }
  return basename(root) || 'app';
}

async function updateAppsettingsAndRootDenoJson(
  root: string,
  target: string,
  filesWritten: string[],
): Promise<void> {
  const appsettingsPath = join(root, 'appsettings.json');
  try {
    const rootJson = JSON.parse(
      await Deno.readTextFile(appsettingsPath),
    ) as Record<string, unknown>;
    const ns = (rootJson.NetScript ?? {}) as Record<string, unknown>;
    const dbs = (ns.Databases ?? {}) as Record<string, Record<string, unknown>>;
    if (dbs[target]) {
      dbs[target] = {
        ...dbs[target],
        AutoMigrate: dbs[target].AutoMigrate ?? 'on-start',
        AutoSeed: dbs[target].AutoSeed ?? 'on-empty',
        RoleScoped: dbs[target].RoleScoped ?? true,
      };
    }
    const tools = (ns.Tools ?? {}) as Record<string, unknown>;
    delete tools['prisma-studio'];
    ns.Tools = tools;
    rootJson.NetScript = ns;
    await Deno.writeTextFile(
      appsettingsPath,
      JSON.stringify(rootJson, null, 2) + '\n',
    );
    filesWritten.push(appsettingsPath);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }

  const rootDenoPath = join(root, 'deno.json');
  try {
    const denoJson = JSON.parse(await Deno.readTextFile(rootDenoPath)) as {
      tasks?: Record<string, string>;
    };
    if (denoJson.tasks && /prisma/i.test(denoJson.tasks['db:generate'] ?? '')) {
      denoJson.tasks['db:generate'] = 'deno task --cwd database/postgres db:generate';
      await Deno.writeTextFile(
        rootDenoPath,
        JSON.stringify(denoJson, null, 2) + '\n',
      );
      filesWritten.push(rootDenoPath);
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
}
