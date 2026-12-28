/**
 * @module kernel/adapters/database/drizzle/adopt-reconciler
 *
 * Phase 0 preflight and Phase 1 per-space atomic adoption of the plugin tables for
 * `netscript db adopt` (0.0.x Prisma -> Drizzle PostgreSQL 18).
 *
 * PostgreSQL itself says what each space has to look like: the preflight runs the migrations of the
 * plugin in a temporary schema of a transaction that is always rolled back.
 */

import { DbError } from '@netscript/database/contracts';
import { normalizePostgresConnectionString } from '@netscript/database/connection-strings/postgres';
import { migrationDigest, splitPostgresSql } from '@netscript/database-drizzle/migrations';
import { createPostgresMigrationStore } from '@netscript/database-drizzle-postgres/migrations';
import type {
  AdoptCheckViolation,
  AdoptDuplicateTable,
  AdoptExecutionResult,
  AdoptIncompatibleColumn,
  AdoptPreflightReport,
  AdoptSpacePlan,
  AdoptUnknownColumn,
} from '../../../application/database/adopt-prisma-database.ts';
import type { CatalogTable, SchemaCatalog } from '../adoption/catalog/schema-catalog.ts';
import { type CatalogInspector, inspectCatalog } from '../adoption/catalog/shadow-schema.ts';
import { buildSpaceReconciliationStatements, legacyColumnCast } from './adopt-sql-builder.ts';
import { PLUGIN_ADOPT_CATALOG, type PluginAdoptSpaceSpec } from './plugin-adopt-catalog.ts';

const LOCK_NOTICE =
  'PostgreSQL ALTER COLUMN TYPE conversions (timestamp(3) -> timestamptz(3), uuid -> varchar(191)) ' +
  'rewrite affected plugin tables under an ACCESS EXCLUSIVE lock. Review planned SQL before confirming.';

const FIRST_MIGRATION = '0001_init';

/** One migration of a space with the statements that adopt it. */
interface AdoptStep {
  readonly id: string;
  readonly digest: string;
  readonly statements: readonly string[];
}

interface PlannedSpace {
  readonly plan: AdoptSpacePlan;
  readonly steps: readonly AdoptStep[];
}

interface AdoptPlan {
  readonly report: AdoptPreflightReport;
  readonly spaces: readonly PlannedSpace[];
}

/** What the preflight finds and what stops the command. */
interface Findings {
  readonly unknownColumns: AdoptUnknownColumn[];
  readonly incompatibleColumns: AdoptIncompatibleColumn[];
  readonly checkViolations: AdoptCheckViolation[];
  readonly duplicateTables: AdoptDuplicateTable[];
}

function quoteIdent(id: string): string {
  return '"' + id.replaceAll('"', '""') + '"';
}

/** Read the schema of a space, or an empty catalog when the database does not have it. */
async function readSpaceSchema(
  inspector: CatalogInspector,
  spaceId: string,
): Promise<SchemaCatalog> {
  const found = await inspector.query(
    `SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = '${spaceId}'`,
  );
  return found.length > 0
    ? await inspector.read(spaceId)
    : { tables: new Map(), enums: new Map(), objects: [] };
}

/** Run the migrations of a plugin in an empty schema, and read it after the first and the last. */
async function readSpaceTarget(
  inspector: CatalogInspector,
  spec: PluginAdoptSpaceSpec,
): Promise<{ readonly initial: SchemaCatalog; readonly final: SchemaCatalog }> {
  const shadow = await inspector.shadow();
  const own = new RegExp(`(?<![\\w$])${spec.spaceId}(?![\\w$])`, 'g');
  let initial: SchemaCatalog | undefined;
  let final: SchemaCatalog | undefined;
  for (const { sql } of spec.migrations) {
    await shadow.run(splitPostgresSql(sql.replaceAll(own, shadow.name)));
    final = await shadow.read();
    initial ??= final;
  }
  if (!initial || !final) throw new TypeError(`Space ${spec.spaceId} has no migrations.`);
  return { initial, final };
}

function checkColumns(
  spec: PluginAdoptSpaceSpec,
  live: SchemaCatalog,
  target: SchemaCatalog,
  findings: Findings,
): void {
  for (const [table, { columns }] of live.tables) {
    const legacyOnly = new Set(spec.legacyOnlyColumns[table] ?? []);
    for (const [column, { type }] of columns) {
      if (legacyOnly.has(column)) continue;
      const expected = target.tables.get(table)?.columns.get(column);
      if (!expected) {
        findings.unknownColumns.push({ space: spec.spaceId, table, column });
      } else if (type !== expected.type && !legacyColumnCast(column, type, expected.type)) {
        findings.incompatibleColumns.push({
          space: spec.spaceId,
          table,
          column,
          actualType: type,
          expectedType: expected.type,
        });
      }
    }
  }
}

async function probeRows(
  inspector: CatalogInspector,
  spec: PluginAdoptSpaceSpec,
  schemaOf: (table: string) => string,
  live: SchemaCatalog,
  findings: Findings,
): Promise<void> {
  for (const probe of spec.checkProbes) {
    const columns = live.tables.get(probe.table)?.columns;
    const used = [...probe.violationWhere.matchAll(/"([^"]+)"/g)].map(([, name]) => name);
    // A column that an older release did not have yet is new and empty, and the checks allow that.
    if (!columns || !used.every((name) => columns.has(name))) continue;
    const [row] = await inspector.query(
      `SELECT count(*)::int AS cnt FROM ${quoteIdent(schemaOf(probe.table))}.${
        quoteIdent(probe.table)
      } WHERE ${probe.violationWhere}`,
    );
    const offendingRows = Number(row?.cnt ?? 0);
    if (offendingRows > 0) {
      findings.checkViolations.push({
        space: spec.spaceId,
        table: probe.table,
        constraint: probe.constraint,
        offendingRows,
      });
    }
  }
}

async function planSpace(
  inspector: CatalogInspector,
  spec: PluginAdoptSpaceSpec,
  inPublic: SchemaCatalog,
  findings: Findings,
): Promise<PlannedSpace> {
  const inSpace = await readSpaceSchema(inspector, spec.spaceId);
  const tablesInPublic = spec.legacyTables.filter((table) => inPublic.tables.has(table));
  const tablesInTargetSchema = spec.tables.filter((table) => inSpace.tables.has(table));
  const applied = new Map(
    inSpace.tables.has('__ns_migrations')
      ? (await inspector.query(
        `SELECT id, digest FROM ${quoteIdent(spec.spaceId)}."__ns_migrations"`,
      )).map(({ id, digest }) => [String(id), String(digest)])
      : [],
  );
  const migrations = await Promise.all(
    spec.migrations.map(async ({ id, sql }) => ({ id, sql, digest: await migrationDigest(sql) })),
  );
  const pending = migrations.filter(({ id, digest }) => applied.get(id) !== digest);
  const base = {
    spaceId: spec.spaceId,
    tablesInPublic,
    tablesInTargetSchema,
    canonicalDigest: migrations[0]!.digest,
  };
  const idle = (status: 'already_adopted' | 'not_present'): PlannedSpace => ({
    plan: {
      ...base,
      status,
      w5OnlyTablesToCreate: status === 'not_present' ? [...spec.w5OnlyTables] : [],
      plannedSql: [],
    },
    steps: [],
  });
  if (pending.length === 0) return idle('already_adopted');
  if (tablesInPublic.length === 0 && tablesInTargetSchema.length === 0) return idle('not_present');

  const starts = pending.some(({ id }) => id === FIRST_MIGRATION);
  const moved = starts ? tablesInPublic : [];
  for (const table of moved) {
    if (inSpace.tables.has(table)) {
      findings.duplicateTables.push({ space: spec.spaceId, table });
    }
  }
  const tables = new Map<string, CatalogTable>();
  for (const table of tablesInTargetSchema) tables.set(table, inSpace.tables.get(table)!);
  for (const table of moved) tables.set(table, inPublic.tables.get(table)!);
  const live: SchemaCatalog = { tables, enums: new Map(), objects: [] };

  const target = await readSpaceTarget(inspector, spec);
  checkColumns(spec, live, target.final, findings);
  const schemaOf = (table: string): string => moved.includes(table) ? 'public' : spec.spaceId;
  await probeRows(inspector, spec, schemaOf, live, findings);

  const first = starts
    ? buildSpaceReconciliationStatements(spec, {
      tablesInPublic: moved,
      live,
      initial: target.initial,
    })
    : { statements: [], kept: [], dropped: [] };
  // A definition of a later migration is not an addition of the application.
  const kept = first.kept.filter(({ table, definition }) => {
    const wanted = target.final.tables.get(table);
    const names = [...(wanted?.indexes.keys() ?? []), ...(wanted?.constraints.keys() ?? [])];
    return !names.some((name) => definition.endsWith(` ${quoteIdent(name)}`));
  });
  const steps = pending.map(({ id, digest, sql }) => ({
    id,
    digest,
    statements: id === FIRST_MIGRATION ? first.statements : splitPostgresSql(sql),
  }));
  return {
    plan: {
      ...base,
      status: 'ready',
      w5OnlyTablesToCreate: spec.w5OnlyTables.filter((table) => !inSpace.tables.has(table)),
      plannedSql: steps.flatMap(({ statements }) => statements),
      pendingMigrationIds: steps.map(({ id }) => id),
      ...(kept.length > 0 ? { keptDefinitions: kept } : {}),
      ...(first.dropped.length > 0 ? { droppedDefinitions: first.dropped } : {}),
    },
    steps,
  };
}

async function planSpaces(options: {
  readonly target: string;
  readonly ownerUrl: string;
}): Promise<AdoptPlan> {
  const findings: Findings = {
    unknownColumns: [],
    incompatibleColumns: [],
    checkViolations: [],
    duplicateTables: [],
  };
  const spaces = await inspectCatalog(options, async (inspector) => {
    const inPublic = await inspector.read('public');
    const planned: PlannedSpace[] = [];
    for (const spec of PLUGIN_ADOPT_CATALOG) {
      planned.push(await planSpace(inspector, spec, inPublic, findings));
    }
    return planned;
  });
  return {
    spaces,
    report: {
      ok: Object.values(findings).every((found) => found.length === 0),
      target: options.target,
      spaces: spaces.map(({ plan }) => plan),
      ...findings,
      lockNotice: LOCK_NOTICE,
    },
  };
}

/** Plan the adoption of the first-party plugin spaces without a change of the database. */
export async function preflightAdoptDatabase(options: {
  readonly target: string;
  readonly ownerUrl: string;
}): Promise<AdoptPreflightReport> {
  return (await planSpaces(options)).report;
}

/**
 * Execute Phase 1 per-space atomic adoption under the target advisory lock.
 * Plans again inside the lock before mutating any space.
 */
export async function executeAdoptSpaces(options: {
  readonly target: string;
  readonly ownerUrl: string;
  readonly preflight: AdoptPreflightReport;
}): Promise<AdoptExecutionResult> {
  const { target } = options;
  if (!options.preflight.ok) throw new DbError('db.policy.denied', { target });
  const adoptedSpaces: string[] = [];
  const skippedSpaces: string[] = [];

  await using store = createPostgresMigrationStore({
    target,
    connection: normalizePostgresConnectionString(options.ownerUrl),
  });
  await store.withLock(async (session) => {
    const locked = await planSpaces(options);
    if (!locked.report.ok) throw new DbError('db.policy.denied', { target });
    for (const { plan, steps } of locked.spaces) {
      if (plan.status === 'already_adopted') skippedSpaces.push(plan.spaceId);
      if (plan.status !== 'ready') continue;
      for (const step of steps) await session.commit({ namespace: plan.spaceId, ...step });
      adoptedSpaces.push(plan.spaceId);
    }
  });

  return { target, adoptedSpaces, skippedSpaces };
}
