/**
 * @module kernel/adapters/database/drizzle/adopt-reconciler
 *
 * Phase 0 read-only preflight (with column-type & CHECK verification) and
 * Phase 1 per-space atomic adoption of the plugin tables for `netscript db adopt`
 * (0.0.x Prisma -> Drizzle PostgreSQL 18).
 */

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
