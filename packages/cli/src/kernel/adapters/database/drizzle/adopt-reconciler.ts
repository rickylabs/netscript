/**
 * @module kernel/adapters/database/drizzle/adopt-reconciler
 *
 * Phase 0 read-only preflight and Phase 1 per-space atomic adoption executor for
 * `netscript db adopt` (0.0.x Prisma -> Drizzle PostgreSQL 18).
 */

import { join, resolve } from '@std/path';
import { sql } from 'drizzle-orm';
import { DbError } from '@netscript/database/contracts';
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import {
  defineDatabase,
  defineDbSpace,
  postgres,
} from '@netscript/database-drizzle-postgres';
import { createPostgresMigrationStore } from '@netscript/database-drizzle-postgres/migrations';
import { parseExpectedCatalogFromDdl } from './catalog-matcher.ts';
import { buildSpaceReconciliationStatements } from './adopt-sql-builder.ts';
import {
  PLUGIN_ADOPT_CATALOG,
  type PluginAdoptSpaceSpec,
} from './plugin-adopt-catalog.ts';
import {
  convertPrismaToDrizzleSpace,
  parsePrismaSchema,
} from './prisma-schema-parser.ts';
import { generateDrizzleConfig } from '../../../templates/drizzle/generate-drizzle-config.ts';
import {
  generateDrizzleDatabaseFacadeMod,
  generateDrizzleDatabaseRegistry,
} from '../../../templates/drizzle/generate-drizzle-workspace.ts';

export { buildSpaceReconciliationStatements } from './adopt-sql-builder.ts';

/** Single CHECK constraint violation detected during Phase 0 read-only preflight. */
export interface AdoptCheckViolation {
  readonly space: string;
  readonly table: string;
  readonly constraint: string;
  readonly offendingRows: number;
}

/** Unknown column detected on a plugin table during Phase 0 preflight. */
export interface AdoptUnknownColumn {
  readonly space: string;
  readonly table: string;
  readonly column: string;
}

/** Per-space plan computed during Phase 0 preflight. */
export interface AdoptSpacePlan {
  readonly spaceId: PluginAdoptSpaceSpec['spaceId'];
  readonly status: 'ready' | 'already_adopted' | 'not_present';
  readonly tablesInPublic: readonly string[];
  readonly tablesInTargetSchema: readonly string[];
  readonly w5OnlyTablesToCreate: readonly string[];
  readonly canonicalDigest: string;
}

/** Complete Phase 0 read-only preflight report. */
export interface AdoptPreflightReport {
  readonly ok: boolean;
  readonly target: string;
  readonly spaces: readonly AdoptSpacePlan[];
  readonly unknownColumns: readonly AdoptUnknownColumn[];
  readonly checkViolations: readonly AdoptCheckViolation[];
}

/** Summary emitted after Phase 1 commits all ready plugin spaces. */
export interface AdoptExecutionResult {
  readonly target: string;
  readonly adoptedSpaces: readonly string[];
  readonly skippedSpaces: readonly string[];
}

function quoteIdent(id: string): string {
  return '"' + id.replaceAll('"', '""') + '"';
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
      const checkViolations: AdoptCheckViolation[] = [];

      const publicTableRes = await d.execute(sql`
        SELECT c.relname AS name
          FROM pg_catalog.pg_class c
          JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
      `);
      const publicAll = new Set(
        publicTableRes.rows.map((r: unknown) =>
          String((r as { name: string }).name)
        ),
      );

      for (const spec of PLUGIN_ADOPT_CATALOG) {
        const canonicalDigest = await migrationDigest(spec.initSql);
        const expectedCatalog = parseExpectedCatalogFromDdl(spec.initSql);
        const tablesInPublic = spec.legacyTables.filter((t) =>
          publicAll.has(t)
        );

        const targetTableRes = await d.execute(sql`
          SELECT c.relname AS name
            FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = ${spec.spaceId} AND c.relkind IN ('r', 'p')
        `);
        const targetAll = new Set(
          targetTableRes.rows.map((r: unknown) =>
            String((r as { name: string }).name)
          ),
        );
        const tablesInTargetSchema = spec.tables.filter((t) =>
          targetAll.has(t)
        );

        let baselined = false;
        if (targetAll.has('__ns_migrations')) {
          const migRows = await d.execute(
            sql.raw(
              `SELECT id, digest FROM ${
                quoteIdent(spec.spaceId)
              }."__ns_migrations" WHERE id = '0001_init' LIMIT 1`,
            ),
          );
          const row = migRows.rows[0] as { digest?: string } | undefined;
          if (row && String(row.digest) === canonicalDigest) baselined = true;
        }

        if (
          baselined &&
          tablesInPublic.length === 0 &&
          tablesInTargetSchema.length === spec.tables.length
        ) {
          spaces.push({
            spaceId: spec.spaceId,
            status: 'already_adopted',
            tablesInPublic: [],
            tablesInTargetSchema,
            w5OnlyTablesToCreate: [],
            canonicalDigest,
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
          });
          continue;
        }

        for (const table of tablesInPublic) {
          const colRes = await d.execute(sql`
            SELECT a.attname AS col
              FROM pg_catalog.pg_attribute a
              JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
              JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relname = ${table}
               AND a.attnum > 0 AND NOT a.attisdropped
          `);
          const allowed = new Set<string>([
            ...(expectedCatalog.get(table)?.keys() ?? []),
            ...(spec.legacyOnlyColumns[table] ?? []),
          ]);
          for (const row of colRes.rows) {
            const col = String((row as { col: string }).col);
            if (!allowed.has(col)) {
              unknownColumns.push({ space: spec.spaceId, table, column: col });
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

        spaces.push({
          spaceId: spec.spaceId,
          status: 'ready',
          tablesInPublic,
          tablesInTargetSchema,
          w5OnlyTablesToCreate: spec.w5OnlyTables.filter((t) =>
            !targetAll.has(t)
          ),
          canonicalDigest,
        });
      }

      return {
        ok: unknownColumns.length === 0 && checkViolations.length === 0,
        target: options.target,
        spaces,
        unknownColumns,
        checkViolations,
      };
    });
  } finally {
    await handle.close();
  }
}

/**
 * Execute Phase 1 per-space atomic adoption under the target advisory lock.
 * Refuses fail-closed with `DbError('db.policy.denied')` if preflight is not ok.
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
    for (const spacePlan of options.preflight.spaces) {
      if (spacePlan.status === 'already_adopted') {
        skippedSpaces.push(spacePlan.spaceId);
        continue;
      }
      if (spacePlan.status === 'not_present') continue;
      const spec = PLUGIN_ADOPT_CATALOG.find((s) =>
        s.spaceId === spacePlan.spaceId
      )!;
      await session.commit({
        namespace: spec.spaceId,
        id: '0001_init',
        digest: spacePlan.canonicalDigest,
        statements: buildSpaceReconciliationStatements(spec, spacePlan),
      });
      adoptedSpaces.push(spec.spaceId);
    }
  });

  return { target: options.target, adoptedSpaces, skippedSpaces };
}

/** Phase 2 workspace cutover executed strictly after all DB spaces commit. */
export async function performAdoptWorkspaceCutover(input: {
  readonly projectRoot: string;
  readonly target: string;
  readonly preflight: AdoptPreflightReport;
}): Promise<{ readonly filesWritten: readonly string[] }> {
  const root = resolve(input.projectRoot);
  const filesWritten: string[] = [];
  const workspaceDir = join(root, 'database', 'postgres');
  await Deno.mkdir(workspaceDir, { recursive: true });

  const drizzleConfigPath = join(workspaceDir, 'drizzle.config.ts');
  await Deno.writeTextFile(
    drizzleConfigPath,
    generateDrizzleConfig({ configKey: input.target }),
  );
  filesWritten.push(drizzleConfigPath);

  const schemaDir = join(workspaceDir, 'schema');
  let prismaCombined = '';
  try {
    for await (const entry of Deno.readDir(schemaDir)) {
      if (entry.isFile && entry.name.endsWith('.prisma')) {
        prismaCombined += '\n' +
          (await Deno.readTextFile(join(schemaDir, entry.name)));
      }
    }
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }

  if (prismaCombined.trim().length > 0) {
    const parsed = parsePrismaSchema(prismaCombined);
    if (parsed.models.length > 0 || parsed.enums.length > 0) {
      const converted = convertPrismaToDrizzleSpace(parsed, {
        pgSchemaName: 'public',
      });
      const pubDir = join(workspaceDir, 'spaces', 'public');
      await Deno.mkdir(pubDir, { recursive: true });
      await Deno.writeTextFile(join(pubDir, 'schema.ts'), converted.schemaTs);
      await Deno.writeTextFile(join(pubDir, 'dto.ts'), converted.dtoTs);
      await Deno.writeTextFile(
        join(pubDir, 'snapshot.json'),
        converted.snapshotJson,
      );
      filesWritten.push(
        join(pubDir, 'schema.ts'),
        join(pubDir, 'dto.ts'),
        join(pubDir, 'snapshot.json'),
      );
    }
  }

  const registryPath = join(root, 'database', 'registry.ts');
  try {
    await Deno.stat(registryPath);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      await Deno.writeTextFile(
        registryPath,
        generateDrizzleDatabaseRegistry(input.target),
      );
      filesWritten.push(registryPath);
    }
  }
  const modPath = join(root, 'database', 'mod.ts');
  await Deno.writeTextFile(modPath, generateDrizzleDatabaseFacadeMod());
  filesWritten.push(modPath);

  const appsettingsPath = join(root, 'appsettings.json');
  try {
    const rootJson = JSON.parse(
      await Deno.readTextFile(appsettingsPath),
    ) as Record<
      string,
      unknown
    >;
    const ns = (rootJson.NetScript ?? {}) as Record<string, unknown>;
    const dbs = (ns.Databases ?? {}) as Record<string, Record<string, unknown>>;
    if (dbs[input.target]) {
      dbs[input.target] = {
        ...dbs[input.target],
        AutoMigrate: dbs[input.target].AutoMigrate ?? 'on-start',
        AutoSeed: dbs[input.target].AutoSeed ?? 'on-empty',
        RoleScoped: dbs[input.target].RoleScoped ?? true,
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

  return { filesWritten };
}
