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
import type { TableChange } from '../adoption/catalog/catalog-dependencies.ts';
import {
  type CatalogColumn,
  type CatalogTable,
  describeColumnKind,
  OWN_SEQUENCE,
  type SchemaCatalog,
} from '../adoption/catalog/schema-catalog.ts';
import { extractBalancedParens } from './catalog-matcher.ts';
import type { PluginAdoptSpaceSpec } from './plugin-adopt-catalog.ts';

/** Tables of one space as the live database has them, and as the plugin defines them. */
export interface AdoptSpaceCatalogs {
  /**
   * Tables that move from `public`. Absent for a space that is adopted already: its tables only get
   * the definitions that they lack, and its other columns stay.
   */
  readonly tablesInPublic?: readonly string[];
  /** Tables of the plugin that exist, from `public` or from the schema of the space. */
  readonly live: SchemaCatalog;
  /** Tables after the last migration of the plugin that the space has, or after the first one. */
  readonly wanted: SchemaCatalog;
}

/** Statements for one space, and what becomes of the definitions that a person added. */
export interface AdoptSpaceStatements {
  /** Statements that move the tables from `public`, before all others. */
  readonly moves: readonly string[];
  readonly statements: readonly string[];
  /** Indexes and constraints that stay on the tables. */
  readonly kept: readonly AdoptExtraDefinition[];
  /** Indexes and constraints that PostgreSQL drops together with a column of 0.0.x. */
  readonly dropped: readonly AdoptExtraDefinition[];
  /** What the statements change in each table that exists. */
  readonly changes: readonly Pick<TableChange, 'table' | 'columns' | 'definitions'>[];
  /** Rows of a table as the statements leave them, as a query in parentheses. */
  rowsOf(table: string, schema: string): string | undefined;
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
    actualType === 'timestamp(3) without time zone'
  ) return `${name} AT TIME ZONE 'UTC'`;
  if (expectedType === 'character varying(191)' && actualType === 'uuid') return `${name}::text`;
  return undefined;
}

/** Column of a finished job that takes the values of the columns that the space does not have. */
export const LEGACY_VALUES_COLUMN = 'record';

const utc = (column: string): string =>
  `to_char("${column}" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const optionalUtc = (column: string): string =>
  `CASE WHEN "${column}" IS NULL THEN NULL ELSE ${utc(column)} END`;

/** Build the record of a finished job from the columns that 0.0.x had for it. */
function executionRecord(columns: ReadonlyMap<string, CatalogColumn>): string {
  const read = (column: string, value: string, missing: string): string =>
    columns.has(column) ? value : missing;
  const attempt = read('attempt', `COALESCE("attempt", 0)`, '0');
  const optional = [['payload', 'payload'], ['correlationId', 'correlation_id']] as const;
  return [
    `jsonb_build_object('id', "id"::text, 'concept', "concept", 'jobId', "job_id", 'topic', "topic",
    'status', "status", 'triggeredBy', "triggered_by", 'triggeredAt', ${utc('triggered_at')},
    'startedAt', ${optionalUtc('started_at')}, 'completedAt', ${optionalUtc('completed_at')},
    'exitCode', "exit_code", 'duration', "duration", 'error', "error", 'result', "result",
    'progressPercent', NULL, 'progressMessage', NULL,
    'workerId', ${read('worker_id', '"worker_id"', 'NULL')}, 'attempt', ${attempt},
    'maxAttempts', GREATEST(${attempt} + 1, 1)${
      read('archived_at', `, 'archivedAt', ${optionalUtc('archived_at')}`, '')
    })`,
    ...optional.filter(([, column]) => columns.has(column)).map(([key, column]) =>
      `CASE WHEN "${column}" IS NOT NULL THEN jsonb_build_object('${key}', "${column}") ELSE '{}'::jsonb END`
    ),
  ].join(' || ');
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
  /** Columns that get another type. */
  readonly changed: readonly string[];
  /** Expression for each column of the wanted table, before `backfills`. */
  readonly values: readonly string[];
  /** Expression for the empty cells of a column. */
  readonly backfills: ReadonlyMap<string, string>;
}

/** Change the column types, add the new columns, and fill the empty cells of one table. */
function convertColumns(name: string, live: CatalogTable, wanted: CatalogTable): ConvertedTable {
  const alter = `ALTER TABLE ${quoteIdent(name)}`;
  const columns = new Map(live.columns);
  const clauses: string[] = [];
  const backfills = new Map<string, string>();
  const changed: string[] = [];
  const values: string[] = [];
  for (const [column, target] of wanted.columns) {
    const id = quoteIdent(column);
    const from = live.columns.get(column);
    const backfill = target.notNull && !from?.notNull
      ? BACKFILLS[`${name}.${column}`]?.(live.columns)
      : undefined;
    let value = id;
    if (!from) {
      const serial = target.default === OWN_SEQUENCE;
      const starts = target.default !== undefined && !serial && !backfill;
      clauses.push(
        [
          `ADD COLUMN ${id} ${describeColumnKind(target)}`,
          ...(starts ? [`DEFAULT ${target.default}`] : []),
          ...(target.notNull && !backfill ? ['NOT NULL'] : []),
        ].join(' '),
      );
      columns.set(column, backfill ? { type: target.type, notNull: false } : target);
      value = target.generated || serial ? '0' : starts ? target.default! : 'NULL';
    } else if (from.type !== target.type) {
      const cast = legacyColumnCast(column, from.type, target.type) ?? id;
      if (from.default !== undefined) clauses.push(`ALTER COLUMN ${id} DROP DEFAULT`);
      clauses.push(`ALTER COLUMN ${id} TYPE ${target.type} USING ${cast}`);
      columns.set(column, { type: target.type, notNull: from.notNull });
      changed.push(column);
      value = cast;
    }
    if (backfill) backfills.set(column, backfill);
    values.push(value === id ? id : `(${value})::${target.type} AS ${id}`);
  }
  return {
    table: { ...live, columns },
    // One statement for all columns, so that PostgreSQL writes the rows again only once.
    statements: [
      ...(clauses.length > 0 ? [`${alter} ${clauses.join(', ')}`] : []),
      ...[...backfills].map(([column, value]) =>
        `UPDATE ${quoteIdent(name)} SET ${quoteIdent(column)} = ${value} ` +
        `WHERE ${quoteIdent(column)} IS NULL`
      ),
    ],
    changed,
    values,
    backfills,
  };
}

/** Text of the named checks in the migrations of a plugin, by constraint name. */
export function checkTexts(spec: PluginAdoptSpaceSpec): ReadonlyMap<string, string> {
  const texts = new Map<string, string>();
  for (const { sql } of spec.migrations) {
    for (const match of sql.matchAll(/CONSTRAINT\s+"([^"]+)"\s+CHECK\s*\(/gi)) {
      const text = extractBalancedParens(sql, match.index + match[0].length - 1);
      if (text !== undefined) texts.set(match[1], `CHECK (${text})`);
    }
  }
  return texts;
}

/** Columns of 0.0.x whose values go into the record of the space. */
function obsoleteColumns(
  spec: PluginAdoptSpaceSpec,
  name: string,
  live: CatalogTable,
): readonly string[] {
  return Object.keys(spec.legacyOnlyColumns[name] ?? {}).filter((column) =>
    live.columns.has(column)
  );
}

/**
 * Build the ordered statements for one plugin space.
 *
 * For a space that is not adopted yet, the statements belong in the transaction that records the
 * first migration. The schema of the space must be first in the search path.
 */
export function buildSpaceReconciliationStatements(
  spec: PluginAdoptSpaceSpec,
  { tablesInPublic, live, wanted }: AdoptSpaceCatalogs,
): AdoptSpaceStatements {
  const starts = tablesInPublic !== undefined;
  const converted = new Map<string, ConvertedTable>();
  const obsolete = new Map<string, readonly string[]>();
  for (const [name, table] of live.tables) {
    const target = wanted.tables.get(name);
    if (!target) continue;
    converted.set(name, convertColumns(name, table, target));
    obsolete.set(name, starts ? obsoleteColumns(spec, name, table) : []);
  }
  const tables = new Map([...converted].map(([name, { table }]) => [name, table]));
  const alignment = alignCatalog({ ...live, tables }, wanted, {
    obsoleteIndexes: new Set(spec.legacyIndexes),
    constraintTexts: checkTexts(spec),
  });
  const goes = ({ table, text }: AdoptExtraDefinition): boolean =>
    (obsolete.get(table) ?? []).some((column) =>
      // The part before `USING` has the name of the index and of the table.
      new RegExp(`(?<![\\w$])${column}(?![\\w$])`).test(text.replace(/^.*? USING /, ''))
    );
  const attachments = [...live.tables].flatMap(([table, { attachments }]) =>
    attachments
      .filter((definition) => !wanted.tables.get(table)?.attachments.includes(definition))
      .map((definition) => ({ table, definition, text: definition }))
  );
  return {
    moves: (tablesInPublic ?? []).map((table) =>
      `ALTER TABLE "public".${quoteIdent(table)} SET SCHEMA ${quoteIdent(spec.spaceId)}`
    ),
    statements: [
      ...[...converted.values()].flatMap(({ statements }) => statements),
      ...alignment.statements,
      ...[...obsolete].filter(([, columns]) => columns.length > 0).map(([name, columns]) =>
        `ALTER TABLE ${quoteIdent(name)} ${
          columns.map((column) => `DROP COLUMN ${quoteIdent(column)}`).join(', ')
        }`
      ),
      // The tables that 0.0.x did not have. `IF NOT EXISTS` leaves the other ones alone.
      ...(starts
        ? splitPostgresSql(spec.initSql).filter((statement) =>
          !/^\s*CREATE\s+SCHEMA\b/i.test(statement)
        )
        : []),
    ],
    kept: [...alignment.kept.filter((found) => !goes(found)), ...attachments],
    dropped: alignment.kept.filter(goes),
    changes: [...converted].map(([table, { changed }]) => ({
      table,
      columns: [...changed, ...(obsolete.get(table) ?? [])],
      definitions: alignment.dropped.filter((dropped) => dropped.table === table)
        .map(({ name }) => name),
    })),
    rowsOf(table, schema) {
      const found = converted.get(table);
      if (!found) return undefined;
      const { backfills, values } = found;
      const target = wanted.tables.get(table)!.columns;
      const others = [...live.tables.get(table)!.columns.keys()]
        .filter((column) => !target.has(column)).map(quoteIdent);
      const gone = new Set((obsolete.get(table) ?? []).map(quoteIdent));
      const before = [...values, ...others].join(', ');
      const after = [
        ...[...target.keys()].map((column) => {
          const backfill = backfills.get(column);
          const id = quoteIdent(column);
          return backfill === undefined ? id : `COALESCE(${id}, ${backfill}) AS ${id}`;
        }),
        ...others.filter((column) => !gone.has(column)),
      ].join(', ');
      return `(SELECT ${after} FROM (SELECT ${before} FROM ${quoteIdent(schema)}.${
        quoteIdent(table)
      }) AS "converted")`;
    },
  };
}
