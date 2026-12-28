/**
 * @module kernel/adapters/database/drizzle/adopt-sql-builder
 *
 * Writes the statements that turn the 0.0.x tables of one plugin into the tables of its space.
 *
 * The wanted definitions come from the catalog that the migration of the plugin creates, so this
 * module only knows how to keep the rows: the casts between column types and the values for new
 * columns that cannot be empty.
 */

import { splitPostgresSql } from '@netscript/database-drizzle/migrations';
import type { AdoptExtraDefinition } from '../../../application/database/adopt-prisma-database.ts';
import { alignCatalog } from '../adoption/catalog/catalog-alignment.ts';
import type {
  CatalogColumn,
  CatalogTable,
  SchemaCatalog,
} from '../adoption/catalog/schema-catalog.ts';
import { extractBalancedParens } from './catalog-matcher.ts';
import type { PluginAdoptSpaceSpec } from './plugin-adopt-catalog.ts';

/** Tables of one space as the live database has them, and as the plugin defines them. */
export interface AdoptSpaceCatalogs {
  readonly tablesInPublic: readonly string[];
  /** Tables of the plugin that exist, from `public` or from the schema of the space. */
  readonly live: SchemaCatalog;
  /** Tables after the first migration of the plugin in an empty schema. */
  readonly initial: SchemaCatalog;
}

/** Statements for one space, and what becomes of the definitions that a person added. */
export interface AdoptSpaceStatements {
  readonly statements: readonly string[];
  /** Indexes and constraints that stay on the tables. */
  readonly kept: readonly AdoptExtraDefinition[];
  /** Indexes and constraints that PostgreSQL drops together with a column of 0.0.x. */
  readonly dropped: readonly AdoptExtraDefinition[];
}

function quoteIdent(id: string): string {
  return '"' + id.replaceAll('"', '""') + '"';
}

/** Expression that reads a 0.0.x column as the new type, or undefined when none exists. */
export function legacyColumnCast(
  column: string,
  actualType: string,
  expectedType: string,
): string | undefined {
  const name = quoteIdent(column);
  if (
    expectedType === 'timestamp(3) with time zone' &&
    /^timestamp(?:\(3\))? without time zone$/.test(actualType)
  ) return `${name} AT TIME ZONE 'UTC'`;
  if (expectedType === 'character varying(191)' && actualType === 'uuid') return `${name}::text`;
  return undefined;
}

const utc = (column: string): string =>
  `to_char("${column}" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const optionalUtc = (column: string): string =>
  `CASE WHEN "${column}" IS NULL THEN NULL ELSE ${utc(column)} END`;

/** Build the record of a finished job from the columns that 0.0.x had for it. */
function executionRecord(columns: ReadonlyMap<string, CatalogColumn>): string {
  const base = `'id', "id"::text, 'concept', "concept", 'jobId', "job_id", 'topic', "topic",
    'status', "status", 'triggeredBy', "triggered_by", 'triggeredAt', ${utc('triggered_at')},
    'startedAt', ${optionalUtc('started_at')}, 'completedAt', ${optionalUtc('completed_at')},
    'exitCode', "exit_code", 'duration', "duration", 'error', "error", 'result', "result",
    'progressPercent', NULL, 'progressMessage', NULL`;
  if (!columns.has('worker_id')) {
    return `jsonb_build_object(${base}, 'workerId', NULL, 'attempt', 0, 'maxAttempts', 1)`;
  }
  return `jsonb_build_object(${base}, 'workerId', "worker_id", 'attempt', COALESCE("attempt", 0),
    'maxAttempts', GREATEST(COALESCE("attempt", 0) + 1, 1), 'archivedAt', ${
    optionalUtc('archived_at')
  })
    || CASE WHEN "payload" IS NOT NULL THEN jsonb_build_object('payload', "payload") ELSE '{}'::jsonb END
    || CASE WHEN "correlation_id" IS NOT NULL THEN jsonb_build_object('correlationId', "correlation_id") ELSE '{}'::jsonb END`;
}

const emptyTags = (): string => `'{}'::text[]`;

/** Values for the empty cells of a column that cannot be empty in the space. */
const BACKFILLS: Readonly<
  Record<string, (columns: ReadonlyMap<string, CatalogColumn>) => string>
> = {
  'job_definitions.tags': emptyTags,
  'task_definitions.tags': emptyTags,
  'saga_definitions.tags': emptyTags,
  'trigger_definitions.tags': emptyTags,
  'trigger_events.detected_at': () => `COALESCE("created_at", now())`,
  'job_execution_history.record': executionRecord,
};

interface ConvertedTable {
  /** Definitions of the table after `statements`. */
  readonly table: CatalogTable;
  readonly statements: readonly string[];
}

/** Change the column types, add the new columns, and fill the empty cells of one table. */
function convertColumns(name: string, live: CatalogTable, wanted: CatalogTable): ConvertedTable {
  const alter = `ALTER TABLE ${quoteIdent(name)}`;
  const columns = new Map(live.columns);
  const clauses: string[] = [];
  const updates: string[] = [];
  for (const [column, target] of wanted.columns) {
    const id = quoteIdent(column);
    const from = live.columns.get(column);
    const backfill = target.notNull && !from?.notNull
      ? BACKFILLS[`${name}.${column}`]?.(live.columns)
      : undefined;
    if (!from) {
      clauses.push(
        [
          `ADD COLUMN ${id} ${target.type}`,
          ...(target.default === undefined || backfill ? [] : [`DEFAULT ${target.default}`]),
          ...(target.notNull && !backfill ? ['NOT NULL'] : []),
        ].join(' '),
      );
      columns.set(column, backfill ? { type: target.type, notNull: false } : target);
    } else if (from.type !== target.type) {
      const cast = legacyColumnCast(column, from.type, target.type);
      if (from.default !== undefined) clauses.push(`ALTER COLUMN ${id} DROP DEFAULT`);
      clauses.push(`ALTER COLUMN ${id} TYPE ${target.type} USING ${cast ?? id}`);
      columns.set(column, { type: target.type, notNull: from.notNull });
    }
    if (backfill) {
      updates.push(`UPDATE ${quoteIdent(name)} SET ${id} = ${backfill} WHERE ${id} IS NULL`);
    }
  }
  return {
    table: { ...live, columns },
    // One statement for all columns, so that PostgreSQL writes the rows again only once.
    statements: [...(clauses.length > 0 ? [`${alter} ${clauses.join(', ')}`] : []), ...updates],
  };
}

/** Text of the named checks in a migration, by constraint name. */
function checkTexts(migration: string): ReadonlyMap<string, string> {
  const texts = new Map<string, string>();
  for (const match of migration.matchAll(/CONSTRAINT\s+"([^"]+)"\s+CHECK\s*\(/gi)) {
    const text = extractBalancedParens(migration, match.index + match[0].length - 1);
    if (text !== undefined) texts.set(match[1], `CHECK (${text})`);
  }
  return texts;
}

/**
 * Build the ordered statements for one plugin space.
 *
 * The statements belong in the transaction that records the first migration of the space, with the
 * schema of the space first in the search path.
 */
export function buildSpaceReconciliationStatements(
  spec: PluginAdoptSpaceSpec,
  { tablesInPublic, live, initial }: AdoptSpaceCatalogs,
): AdoptSpaceStatements {
  const move = tablesInPublic.map((table) =>
    `ALTER TABLE "public".${quoteIdent(table)} SET SCHEMA ${quoteIdent(spec.spaceId)}`
  );
  const convert: string[] = [];
  const dropColumns: string[] = [];
  const droppedColumns = new Map<string, readonly string[]>();
  const tables = new Map<string, CatalogTable>();
  for (const [name, table] of live.tables) {
    const wanted = initial.tables.get(name);
    if (!wanted) continue;
    const converted = convertColumns(name, table, wanted);
    convert.push(...converted.statements);
    tables.set(name, converted.table);
    const obsolete = (spec.legacyOnlyColumns[name] ?? []).filter((column) =>
      table.columns.has(column) && !wanted.columns.has(column)
    );
    if (obsolete.length > 0) {
      droppedColumns.set(name, obsolete);
      dropColumns.push(
        `ALTER TABLE ${quoteIdent(name)} ${
          obsolete.map((column) => `DROP COLUMN ${quoteIdent(column)}`).join(', ')
        }`,
      );
    }
  }
  const alignment = alignCatalog({ ...live, tables }, initial, {
    obsoleteIndexes: new Set(spec.legacyIndexes),
    constraintTexts: checkTexts(spec.initSql),
  });
  const goes = ({ table, text }: AdoptExtraDefinition): boolean =>
    (droppedColumns.get(table) ?? []).some((column) =>
      // The part before `USING` has the name of the index and of the table.
      new RegExp(`(?<![\\w$])${column}(?![\\w$])`).test(text.replace(/^.*? USING /, ''))
    );
  return {
    statements: [
      ...move,
      ...convert,
      ...alignment.statements,
      ...dropColumns,
      // The tables that 0.0.x did not have. `IF NOT EXISTS` leaves the other ones alone.
      ...splitPostgresSql(spec.initSql).filter((statement) =>
        !/^\s*CREATE\s+SCHEMA\b/i.test(statement)
      ),
    ],
    kept: alignment.kept.filter((found) => !goes(found)),
    dropped: alignment.kept.filter(goes),
  };
}
